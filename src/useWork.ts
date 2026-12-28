import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef } from 'react';
import { t } from './i18n.ts';
import { contextFor, readMemory } from './memory.ts';
import type { Card } from './ServiceCard.tsx';
import * as s from './state.ts';
import type { Clis } from './useClis.ts';
import { web } from './web.ts';

export type SetState = (next: s.State | ((st: s.State | undefined) => s.State | undefined)) => void;
export type Update = (folder: string, change: (p: s.Project) => s.Project) => void;
export type SetCard = (from: string, kind: Card, open: boolean) => void;

// numery uruchomień nie mogą się powtórzyć po przeładowaniu okna w trybie dev
let lastRun = Date.now();

/** Flow log in the project folder (`.koordo/log.jsonl`); never allowed to disturb the work. */
export const trace = (folder: string, kind: string, data: unknown) => void invoke('trace', { folder, kind, data }).catch(() => {});

/** Praca agentów: uruchamianie, kolejka zleceń, sprawdzenia, scalanie i testy po wysyłce. */
export function useWork({ state, setState, update, accounts, card, latest, installing, pendingStarts }: {
  state?: s.State;
  setState: SetState;
  update: Update;
  accounts: s.Accounts;
  card: SetCard;
  latest: React.RefObject<s.State | undefined>;
} & Pick<Clis, 'installing' | 'pendingStarts'>) {
  /** Uruchamia agenta: na Twoją wiadomość, na zlecenie albo z raportem. */
  const launch = (p: s.Project, agent: s.Agent, text: string, extra: Partial<s.Chat>, post?: [string, string, string], order?: s.Order, images: string[] = [], reply = order?.reply) => {
    const folder = p.config.folder;
    const chat = p.chats[agent.name];
    const run = ++lastRun;
    // praca programisty idzie potem do sprawdzeń; recenzent dostaje świeżą rozmowę, bez tłumaczeń autora
    const job = order?.job ?? (s.isRole(agent.role, 'programmer') && !order?.report ? { task: text, author: agent.name, boss: extra.boss, left: extra.left ?? 0, round: 0, note: order?.note, batch: order?.batch } : undefined);
    const session = job?.review ? undefined : chat?.session;
    // lekka recenzja: niski wysiłek, o ile model go zna
    if (job?.review && job.light && s.effortsFor(accounts, agent.tool, agent.model).includes('low')) agent = { ...agent, effort: 'low' };
    trace(folder, 'launch', { run, to: agent.name, from: order?.from ?? s.ME, report: !!order?.report, review: !!job?.review, round: job?.round, task: job?.task, boss: job?.boss ?? extra.boss, left: extra.left });
    update(folder, (now) => {
      let next = { ...now, queue: now.queue.filter((o) => o !== order) };
      let work = job;
      // nowe zadanie programisty trafia do #budowa i samo oznaczy się jako zrobione po recenzji
      if (job && !job.note && !job.review) {
        const filed = s.track(next, job.task, order?.from ?? s.ME, Date.now());
        next = filed.project;
        work = { ...job, note: filed.id };
      }
      if (post) {
        next = s.say(next, ...post, Date.now());
        // czas pracy należy do odpowiedzi, nie do zlecenia
        next.posts[next.posts.length - 1].took = undefined;
        if (images.length) next.posts[next.posts.length - 1].images = images;
        if (reply) next.posts[next.posts.length - 1].reply = reply;
      }
      const orderPost = post && order && post[0] !== s.ME ? next.posts.length - 1 : undefined;
      return { ...next, ready: work ? undefined : next.ready, chats: { ...next.chats, [agent.name]: { session, run, orderPost, steps: [], started: Date.now(), ...extra, job: work, last: { ...(order ?? { from: s.ME, to: agent.name, text, left: extra.left ?? 0, mine: true, images, reply }), role: agent.role } } } };
    });
    const args = s.sendArgs(p, agent, text, { run, session, job, order, images, reply });
    if (installing.current[agent.tool]) pendingStarts.current.add(run);
    // zadanie programisty dostaje własny branch, zanim agent dotknie plików; poprawki i recenzja zostają na nim
    const branch = async () => {
      if (p.memory?.enabled) {
        const data = await readMemory(invoke, p).catch(() => undefined);
        if (data) args.prompt += contextFor(data.docs, data.notes,
          s.isRole(agent.role, 'reviewer') ? 'reviewer' : s.isRole(agent.role, 'programmer') ? 'programmer' : 'coordinator');
      }
      if (!job || job.review) return;
      const note = await invoke<string | null>('task_start', { folder, task: text }).catch((error) => String(error));
      if (note) update(folder, (now) => s.say(now, 'koordo', s.YELLOW, note, Date.now()));
    };
    s.startAfterUpdate(installing.current[agent.tool], agent.tool, () => pendingStarts.current.delete(run), () => branch().then(() => invoke<void>('send', args))).catch((error) => {
      const now = Date.now();
      setState((st) => st && s.applyEvent(s.applyEvent(st, { run, kind: 'error', data: String(error) }, now), { run, kind: 'done' }, now));
    });
  };

  // zadanie przeszło: commit i scalenie jego brancha
  const merging = useRef(new Set<string>());
  useEffect(() => {
    for (const p of web ? [] : (state?.projects ?? [])) {
      const folder = p.config.folder;
      if (p.merge === undefined || p.paused || merging.current.has(folder)) continue;
      if (Object.values(p.chats).some((c) => c.run !== undefined && c.job && !c.job.review)) continue;
      merging.current.add(folder);
      invoke<string | null>('task_finish', { folder, message: p.merge })
        .then((said) => ({ said }), (error) => ({ error: String(error) }))
        .then((result) => {
          merging.current.delete(folder);
          update(folder, (now) => s.merged(now, p.merge!, result, Date.now()));
          if ('said' in result && result.said) setState((st) => st && s.handUp(st, folder));
        });
    }
  }, [state, update]);

  // zlecenia i raporty ruszają, gdy adresat jest wolny
  useEffect(() => {
    for (const p of web ? [] : (state?.projects ?? [])) {
      if (p.paused) continue;
      // paczka, z której ktoś odpadł bez słowa (usunięty z zespołu), też musi trafić do sprawdzeń
      if (s.settle(p) !== p) {
        update(p.config.folder, s.settle);
        continue;
      }
      const order = p.queue.find((o) => p.chats[o.to]?.run === undefined && !s.held(p, o));
      if (!order) continue;
      const agent = p.config.agents.find((a) => a.name === order.to);
      if (!agent) {
        // zlecenie do kogoś, kogo już nie ma w zespole, nie może przepaść bez śladu
        const team = p.config.agents.map((a) => a.name).join(', ') || t('nobody', 'nikt', 'nadie');
        update(p.config.folder, (now) => s.say({ ...now, queue: now.queue.filter((o) => o !== order) }, 'koordo', s.YELLOW, t(`The task for ${order.to} was dropped: ${order.to} is no longer on the team. The team now: ${team}.`, `Zlecenie dla ${order.to} przepadło: ${order.to} nie ma już w zespole. Zespół teraz: ${team}.`, `La tarea para ${order.to} se ha descartado: ${order.to} ya no está en el equipo. El equipo ahora: ${team}.`), Date.now()));
        continue;
      }
      // Twoja wiadomość jest już na czacie i nie ma zleceniodawcy
      if (order.mine) {
        launch(p, agent, order.text, { left: order.left }, undefined, order, order.images);
        continue;
      }
      const post: [string, string, string] | undefined = order.report || order.resumed
        ? undefined
        : [order.from, s.agentColor(p.config, order.from), `@${order.to} ${order.text}`];
      launch(p, agent, order.text, { left: order.left, boss: s.bossOf(p.config, order) }, post, order);
    }
  }, [state]);

  const pushes = JSON.stringify((web ? undefined : state)?.projects.flatMap((p) => (p.ci ? [[p.config.folder, p.ci.sha]] : [])) ?? []);
  // po nieudanym budowaniu odpowiedź trwa długo (sprawdzenia na miejscu), więc nie pytamy drugi raz
  const asking = useRef(new Set<string>());
  useEffect(() => {
    const list = JSON.parse(pushes) as [string, string][];
    if (!list.length) return;
    const timer = setInterval(() => {
      for (const [folder, sha] of list) {
        if (asking.current.has(sha)) continue;
        asking.current.add(sha);
        invoke<s.Ci>('github_ci', { folder, sha })
          // brak sieci nie kończy śledzenia, tylko limit czasu
          .catch((): s.Ci => ({ state: 'running', name: '', url: '', log: '' }))
          .then((result) => {
            asking.current.delete(sha);
            const since = latest.current?.projects.find((p) => p.config.folder === folder && p.ci?.sha === sha)?.ci?.since;
            update(folder, (p) => s.ciResult(p, sha, result, Date.now()));
            // wdrożone: po chwili ruchu na stronie pytamy Sentry, czy pojawiło się coś nowego
            // ponytail: czeka w pamięci (restart programu gubi) i tylko po wysyłce, nie po ręcznym wdrożeniu
            if (result.state === 'passed' && result.host && since) {
              setTimeout(() => {
                invoke<s.SentryIssue[]>('sentry_issues', { folder }).then((list) => {
                  const fresh = s.newIssues(list, since);
                  if (fresh.length) update(folder, (p) => s.sentryPost(p, fresh, Date.now(), true));
                }, () => {});
              }, 5 * 60_000);
            }
            // karta z przyciskiem „Wyślij” czeka na poprawkę
            if (result.state === 'failed') card(folder, 'github', true);
          });
      }
    }, 10_000);
    return () => clearInterval(timer);
  }, [pushes]);

  const verifying = useRef(new Set<number>());
  useEffect(() => {
    if (web || !state) return;
    for (const run of verifying.current) {
      if (!state.projects.some(p => p.checking?.run === run)) {
        verifying.current.delete(run);
        void invoke('stop_verification', { run });
      }
    }
    for (const p of web ? [] : (state?.projects ?? [])) {
      const { folder } = p.config;
      const check = p.checking;
      if (p.paused || !check || verifying.current.has(check.run)) continue;
      verifying.current.add(check.run);
      invoke<s.Verified>('verify', { folder, run: check.run, since: check.since, trusted: check.trusted })
        .catch((error) => ({ files: ['?'], checks: [], note: String(error) }))
        .then((result) => {
          verifying.current.delete(check.run);
          update(folder, (now) => s.checked(now, check.run, result, Date.now()));
          // nie było czym sprawdzić: karta z „Zainstaluj” wraca pod tę wiadomość, także zamknięta
          if (result.note && !result.checks.length) void invoke<s.Program[]>('missing_programs', { folder }).then((missing) => {
            if (missing.some((program) => program === 'node' || program === 'python' || program === 'rust')) window.dispatchEvent(new Event('programs-needed'));
          }, () => {});
        });
    }
  }, [state]);

  return launch;
}

export type Launch = ReturnType<typeof useWork>;
