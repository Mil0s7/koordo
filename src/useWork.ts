import { invoke } from './invoke.ts';
import { prepareAssets } from './assetsStart.ts';
import { prepareBranch, type Draft } from './branchStart.ts';
import { setupOf, startChat, observeEvent } from './chatInsights.ts';
import { enabledEditor } from './editors.ts';
import { useEffect, useRef } from 'react';
import { t } from './i18n.ts';
import { contextFor, memoryNote, readMemory } from './memory.ts';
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
  // co agent dostał ostatnio z pamięci projektu
  const told = useRef(new Map<string, string>());
  /** Uruchamia agenta: na Twoją wiadomość, na zlecenie albo z raportem. */
  const launch = (p: s.Project, agent: s.Agent, text: string, extra: Partial<s.Chat>, post?: [string, string, string], order?: s.Order, images: string[] = [], reply = order?.reply) => {
    const folder = p.config.folder;
    const run = ++lastRun;
    // praca programisty idzie potem do sprawdzeń
    const solo = s.runMode(p, order);
    const job = s.teamJob(p, agent, text, extra, order);
    const session = s.sessionFor(p, agent, job, order);
    if (order?.mine || post?.[0] === s.ME) {
      const used = s.soloAgent(agent, solo);
      startChat(run, folder, agent.tool, post?.[2].replace(/^@\S+\s+/, '') ?? text, undefined, setupOf(used.tool, used.model, used.effort, !!solo, !!session));
    }
    // lekka recenzja: niski wysiłek, o ile model go zna
    if (job?.review && job.light && s.effortsFor(accounts, agent.tool, agent.model).includes('low')) agent = { ...agent, effort: 'low' };
    trace(folder, 'launch', { run, to: agent.name, from: order?.from ?? s.ME, report: !!order?.report, solo: !!solo, review: !!job?.review, resumed: !!session, round: job?.round, task: job?.task, boss: job?.boss ?? extra.boss, left: extra.left });
    update(folder, (now) => {
      let next = { ...now, queue: now.queue.filter((o) => o !== order) };
      let work = job;
      // nowe zadanie programisty trafia do #budowa i samo oznaczy się jako zrobione po recenzji
      if (job && !job.note && !job.review) {
        const filed = s.track(next, job.title ?? job.task, order?.from ?? s.ME, Date.now());
        next = filed.project;
        work = { ...job, note: filed.id };
      }
      if (post) {
        next = s.say(next, ...post, Date.now());
        // czas pracy należy do odpowiedzi, nie do zlecenia
        next.posts[next.posts.length - 1].took = undefined;
        if (solo) next.posts[next.posts.length - 1].solo = solo;
        if (images.length) next.posts[next.posts.length - 1].images = images;
        if (reply) next.posts[next.posts.length - 1].reply = reply;
      }
      const orderPost = post && order && post[0] !== s.ME ? next.posts.length - 1 : undefined;
      return { ...next, ready: work ? undefined : next.ready, chats: { ...next.chats, [agent.name]: { session, run, orderPost, steps: [], started: Date.now(), ...extra, ...(solo && { left: 0 }), job: work, last: { ...(order ?? { from: s.ME, to: agent.name, text, left: extra.left ?? 0, mine: true, solo, images, reply }), role: agent.role } } } };
    });
    const args = s.sendArgs(p, agent, text, { run, session, job, order, images, reply });
    const windows = s.chatsOf(state?.projects ?? [], folder);
    if (windows.length > 1) {
      args.prompt += '\n\n' + t(
        'Each Koordo chat has a separate working copy. A merge result covers only this chat. For a project-wide merge, check each chat’s result. If unknown, say so and direct the user to Merge in each pending chat. Never copy files between chats.',
        'Każda rozmowa Koordo ma osobną kopię plików. Wynik scalenia dotyczy tylko tej rozmowy. Przy scalaniu całego projektu sprawdź wynik każdej rozmowy. Jeśli brakuje potwierdzenia, powiedz o tym i wskaż przycisk „Scal” w rozmowach z oczekującymi zmianami. Nie kopiuj plików między rozmowami.',
        'Cada chat de Koordo tiene su propia copia de trabajo. El resultado de la fusión solo cubre este chat. Para fusionar todo el proyecto, comprueba el resultado de cada chat. Si falta confirmación, indícalo y señala el botón Fusionar en cada chat pendiente. No copies archivos entre chats.',
      );
    }
    pendingStarts.current.add(run);
    // zadanie programisty dostaje własny branch, zanim agent dotknie plików; poprawki i recenzja zostają na nim
    const branch = async () => {
      if (p.memory?.enabled) {
        const data = await readMemory(invoke, p).catch(() => undefined);
        if (data) {
          const role = job?.review ? 'reviewer' : solo ? 'programmer' : s.isRole(agent.role, 'reviewer') ? 'reviewer' : s.isRole(agent.role, 'programmer') ? 'programmer' : 'coordinator';
          const context = contextFor(data.docs, data.notes, role, text) + memoryNote(role, s.mainOf(folder), !!job);
          // trwająca rozmowa ma już ten sam wyciąg w historii; po błędzie nie wiadomo, czy doszedł
          const key = `${folder}|${agent.name}`;
          if (!session || p.chats[agent.name]?.failed || told.current.get(key) !== context) args.prompt += context;
          told.current.set(key, context);
        }
      }
      if (!job || job.review || !pendingStarts.current.has(run)) return;
      await prepareBranch(folder, run, request => invoke<Draft | null>('task_start', { folder, task: text, ...request }), (choice, base) => {
        const detail = choice === 'save'
          ? t('Changes saved locally. Task branch created.', 'Zapisano zmiany lokalnie i utworzono gałąź zadania.', 'Cambios guardados localmente y rama creada.')
          : t(`Continuing on ${base} without a commit`, `Praca na ${base} bez commita`, `Trabajo en ${base} sin commit`);
        update(folder, now => s.say(now, 'koordo', s.MUTED, '✓ Git · ' + detail, Date.now()));
      });
      if (!pendingStarts.current.has(run) || !enabledEditor(p.config.mcp, 'roblox')) return;
      await prepareAssets(
        folder,
        run,
        async () => {
          const access = await invoke<{ games: { allowed: boolean | null; local?: boolean }[] }>('roblox_assets', { folder, create: true }).catch(() => undefined);
          return !!access?.games.some(g => !g.local && g.allowed === false);
        },
        (choice) => {
          if (choice === 'granted') {
            update(folder, now => s.say(now, 'koordo', s.MUTED, '✓ Roblox · ' + t('Studio has access to assets', 'Studio ma dostęp do assets', 'Studio tiene acceso a assets'), Date.now()));
          } else {
            args.prompt += '\n\n' + t(
              'Roblox Studio does not have upload access to the assets folder. Use manual import or skip importing local models; do not ask for permission again.',
              'Roblox Studio nie ma dostępu do wysyłania plików z folderu assets. Użyj ręcznego importu albo pomiń import modeli z dysku; nie ponawiaj prośby o zgodę.',
              'Roblox Studio no tiene permiso para subir archivos de la carpeta assets. Usa importación manual u omite la importación de modelos locales; no vuelvas a pedir permiso.',
            );
          }
        },
      );
    };
    s.startAfterUpdate(installing.current[agent.tool], agent.tool, () => pendingStarts.current.has(run), async () => {
      await branch();
      if (pendingStarts.current.delete(run)) await invoke<void>('send', args);
    }).catch((error) => {
      pendingStarts.current.delete(run);
      observeEvent({ run, kind: 'error', data: String(error) });
      observeEvent({ run, kind: 'done' });
      const now = Date.now();
      setState((st) => st && s.applyEvent(s.applyEvent(st, { run, kind: 'error', data: String(error) }, now), { run, kind: 'done' }, now));
    });
  };

  // zadanie przeszło: commit i scalenie jego brancha
  const merging = useRef(new Set<string>());
  const checkAfterMerge = useRef(new Set<string>());
  useEffect(() => {
    for (const p of web ? [] : (state?.projects ?? [])) {
      const folder = p.config.folder;
      const root = s.mainOf(folder);
      if (p.mergeChecks === 'merging' && !state?.projects.some(x => s.mainOf(x.config.folder) === root && x.mergePreview)) {
        if (!checkAfterMerge.current.delete(root)) {
          update(root, now => ({ ...now, mergeChecks: undefined }));
          continue;
        }
        update(root, now => ({ ...now, mergeChecks: 'checking' }));
        invoke<number>('project_checks', { folder: root }).then(
          count => update(root, now => s.say({ ...now, mergeChecks: undefined }, 'koordo', s.MUTED, count
            ? t(`Checks passed after merge (${count})`, `Sprawdzenia po scaleniu zakończone pomyślnie (${count})`, `Comprobaciones superadas tras la fusión (${count})`)
            : t('No project checks available.', 'Brak dostępnych sprawdzeń projektu.', 'No hay comprobaciones disponibles.'), Date.now())),
          error => update(root, now => s.say({ ...now, mergeChecks: undefined, ready: undefined }, 'koordo', s.RED, t('Checks failed after merge', 'Sprawdzenia po scaleniu nie powiodły się', 'Fallaron las comprobaciones tras la fusión') + '\n' + String(error), Date.now())),
        );
      }
      if (p.merge === undefined || p.paused || merging.current.has(folder)) continue;
      if (!p.mergePreview && state?.projects.some(x => x.config.folder === root && x.mergeChecks)) continue;
      if (p.mergePreview && [...merging.current].some(dir => s.mainOf(dir) === root)) continue;
      if (Object.values(p.chats).some((c) => c.run !== undefined && c.job && !c.job.review)) continue;
      merging.current.add(folder);
      invoke<string | null>('task_finish', { folder, message: p.merge, manualBranch: p.manualBranch, preview: p.mergePreview })
        .then((said) => ({ said }), (error) => ({ error: String(error) }))
        .then((result) => {
          merging.current.delete(folder);
          if (p.mergePreview) {
            const ok = 'said' in result && !!result.said;
            if (ok) checkAfterMerge.current.add(root);
            const message = 'error' in result ? result.error : result.said || t('No merge confirmed', 'Brak potwierdzenia scalenia', 'Fusión sin confirmar');
            update(root, now => s.say(now, 'koordo', ok ? s.MUTED : s.RED, `#${s.chatNumber(folder)} · ${message}`, Date.now()));
          }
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
            update(folder, (p) => s.ciResult(p, sha, result, Date.now()));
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
