import { invoke } from './invoke.ts';
import { t } from './i18n.ts';
import * as s from './state.ts';
import type { Launch, SetCard, Update } from './useWork.ts';
import { act, web } from './web.ts';
import { wantsProjectMerge } from './projectMerge.ts';

/** Wiadomości użytkownika: zwykła, odpowiedź na pytanie i „Uruchom” przy pomyśle lub zadaniu. */
export function sender({ update, card, servers, readServers, notStarted, openSteps, launch }: {
  update: Update;
  card: SetCard;
  servers: s.Server[];
  readServers: () => void;
  notStarted: (folder: string) => (error: unknown) => void;
  openSteps: (folder: string, mail: boolean, social: s.Social[]) => Promise<boolean>;
  launch: Launch;
}) {
  const sendTo = (project: s.Project, typed: string, images: string[] = [], chosen = project.selected, note?: string, reply?: s.Reply) => {
    const { folder } = project.config;
    // napisane „@Nazwa …” kieruje wiadomość do tego agenta
    const { to = chosen, text } = s.addressee(project.config.agents, typed);
    const agent = project.config.agents.find((a) => a.name === to);
    if (!text && !images.length) return false;
    if (!web && !note && !reply && !images.length && wantsProjectMerge(typed)) {
      update(folder, p => ({ ...s.say(p, s.ME, '#fff', typed, Date.now()), channel: 'general' }));
      card(folder, 'merge', true);
      return true;
    }
    if (s.wantsCloud(text)) card(folder, 'cloud', true);
    if (s.wantsVercel(text)) card(folder, 'vercel', true);
    if (s.wantsNetlify(text)) card(folder, 'netlify', true);
    if (s.wantsRailway(text)) card(folder, 'railway', true);
    const social = s.wantsSocial(text);
    // „logowanie przez GitHub” to kroki w Supabase, a nie wysyłanie kodu
    const repos = ([['github', s.wantsGithub], ['gitlab', s.wantsGitlab]] as const).filter(([, wants]) => wants(text));
    const push = repos.filter(([site, wants]) => web || !social.includes(site) || wants(s.withoutSocial(text)));
    for (const [site] of push) card(folder, site, true);
    // z przeglądarki wiadomość idzie do komputera; karty otwierają się też tutaj
    if (web) {
      if (images.length) {
        alert(t('Send attachments on the computer.', 'Załączniki wyślij na komputerze.', 'Envía los adjuntos desde el equipo.'));
        return false;
      }
      void act('send', folder, typed, images, chosen, note, reply);
      return true;
    }
    // o serwer nie prosimy agenta: koordo włącza go sam, a agent dostaje tylko resztę zadania
    if (s.wantsRun(text) && servers.some((x) => x.folder === folder)) {
      invoke('server_start', { folder })
        .catch(notStarted(folder))
        .finally(readServers);
      if (!images.length && s.onlyRun(text)) {
        update(folder, (p) => s.say(p, s.ME, '#fff', text, Date.now()));
        return true;
      }
    }
    // przerwana praca rusza razem z nową; agent, na którego czeka zlecenie, dostanie tę wiadomość przez kolejkę
    const owed = !!agent && !!project.paused && project.queue.some((o) => o.to === agent.name);
    if (project.paused) update(folder, s.unpause);
    if (!agent) {
      update(folder, (p) => s.say(p, 'koordo', s.RED, t('Pick who you are writing to on the right.', 'Wybierz po prawej, do kogo piszesz.', 'Elige a quién escribes a la derecha.'), Date.now()));
      return false;
    }
    const deliver = (prompt: string) => {
      const waits = s.held(project, { solo: project.solo, from: s.ME, to: agent.name, text, left: 0 });
      if (waits || owed || project.chats[agent.name]?.run !== undefined) {
        update(folder, (p) => {
          const queued = s.asked(s.queueMine(p, agent.name, text, images, Date.now(), note, reply, project.solo ?? null), p, prompt);
          return waits ? s.say(queued, 'koordo', s.MUTED, t(`${agent.name} will start when the current work is done.`, `${agent.name} zacznie po zakończeniu bieżącej pracy.`, `${agent.name} empezará cuando termine el trabajo actual.`), Date.now()) : queued;
        });
        return;
      }
      launch(project, agent, prompt, { left: project.solo ? 0 : s.HANDOFFS, note }, [s.ME, '#fff', `@${agent.name} ${text}`], undefined, images, reply);
    };
    const requested = s.logins(text);
    const disabled = requested.filter((name) => project.config.mcp.includes(`!${name}`));
    const logins = requested.filter((name) => !disabled.includes(name));
    const task = s.withLogins(text, [], disabled);
    const mail = s.wantsMail(text) && !project.config.mcp.includes('!resend');
    if (!logins.length && !mail && !social.length) {
      deliver(task);
      return true;
    }
    // praca z usługą, której nie połączono, czeka na kartę; połączonej agent po prostu używa
    const connected = (service: s.Login) =>
      service === 'gcloud'
        ? project.config.mcp.includes('gcloud') && invoke<s.McpServer[]>('mcp_servers', { folder: s.mainOf(folder) })
          .then((servers) => servers.some((server) => server.name === 'gcloud' && !!server.cloud_project), () => false)
        : invoke<{ linked?: unknown; connected?: boolean }>(service === 'supabase' ? 'supabase_linked' : `${service}_status`, { folder }).then((x) => !!(x.linked || x.connected) && (!['higgsfield', 'amplify'].includes(service) || project.config.mcp.includes(service)), () => false);
    void ((mail || social.length) && !project.config.mcp.includes('!supabase') ? openSteps(folder, mail, social) : Promise.resolve(false)).then(async (steps) => {
      if (!steps) for (const repo of repos) if (!push.includes(repo)) card(folder, repo[0], true);
      // kroki na karcie Supabase obejmują też logowanie do Resend i aplikację w Google
      const wanted = steps ? logins.filter((service) => !(mail && service === 'resend') && !(social.includes('google') && service === 'gcloud')) : logins;
      const ok = await Promise.all(wanted.map(connected));
      const missing = wanted.filter((_, i) => !ok[i]);
      const linked = wanted.filter((_, i) => ok[i]);
      if (missing.length) update(folder, (p) => s.asked(s.awaitLogin(p, agent.name, text, images, Date.now(), missing, linked, note, reply, project.solo ?? null), p, task));
      else {
        let prompt = s.withLogins(task, linked);
        if (steps && mail) prompt = s.withMail(prompt);
        if (steps && social.length) prompt = s.withSocial(prompt, social);
        deliver(prompt);
      }
      for (const service of wanted) if (steps && service === 'supabase') continue;
      else if (s.opensCard(service, missing, text)) card(folder, service, true);
    });
    return true;
  };

  /** Odpowiedź na pytanie idzie do tego, kto pytał; gdy go już nie ma, do wybranego. */
  const answerIn = (project: s.Project, note: s.Note, text: string, files: string[] = []) => {
    const { folder } = project.config;
    if (web) return void act('answer', folder, note.id, text), true;
    const to = project.config.agents.some((a) => a.name === note.by) ? note.by : project.selected;
    const said = s.answerText(note, text);
    if (!sendTo(project, t(`Decision on “${note.text}”: ${said}`, `Decyzja w sprawie „${note.text}”: ${said}`, `Decisión sobre “${note.text}”: ${said}`), files, to)) return false;
    update(folder, (p) => ({ ...p, channel: 'general', notes: p.notes.map((n) => (n.id === note.id ? { ...n, answer: text } : n)) }));
    return true;
  };

  // „Uruchom” przy pomyśle lub zadaniu: zadanie idzie prosto do programisty (wtedy zostaje tym samym wpisem), pomysł do koordynatora
  const runNote = (project: s.Project, note: s.Note) => {
    const { folder } = project.config;
    const agents = project.config.agents;
    const find = (kind: 'programmer' | 'coordinator') => agents.find((a) => s.isRole(a.role, kind));
    const target = (project.solo && agents.find(a => a.name === project.selected)) || ((note.kind === 'task' ? find('programmer') : undefined) ?? find('coordinator') ?? agents.find((a) => a.name === project.selected) ?? agents[0]);
    if (!target) return;
    const text = note.kind === 'idea' ? t(`Implement this idea: ${note.text}`, `Zrealizuj ten pomysł: ${note.text}`, `Implementa esta idea: ${note.text}`) : note.text;
    // pomysł zostaje w #pomysły ze statusem „w toku”; do #budowa przejdzie po zakończeniu pracy
    if (sendTo(project, text, [], target.name, note.id)) update(folder, (p) => ({ ...p, channel: 'general', selected: target.name }));
  };

  const handover = (p: s.Project) => {
    const task = s.soloTask(p);
    if (!task) return;
    if (web) return void act('handover', p.config.folder);
    const selected = s.starter(p.config);
    const team = { ...p, solo: undefined, selected };
    const intro = t('Continue this task as a team. Check what is already done first.', 'Dokończcie to zadanie jako zespół. Najpierw sprawdźcie, co już zrobiono.', 'Continuad esta tarea en equipo. Comprobad primero qué se ha hecho.');
    if (sendTo(team, intro + '\n\n' + task.text, task.images, selected, undefined, task.reply))
      update(p.config.folder, now => ({ ...now, solo: undefined, selected }));
  };

  return { sendTo, answerIn, runNote, handover };
}

export type Sender = ReturnType<typeof sender>;
