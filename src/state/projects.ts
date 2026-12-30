import { t } from '../i18n.ts';
import { mergedMemory } from '../memory.ts';
import { topics } from '../reviewReport.ts';
import { unfoldAside } from './answers.ts';
import { chatNumber, folderName, mainOf, samePath } from './folders.ts';
import { say } from './posts.ts';
import { loginDone } from './queue.ts';
import { isLocal, isRole } from './team.ts';
import { type Agent, type Chat, type Config, type History, ME, MUTED, type Order, type Project, RED, type Saved, type State, type Tool, YELLOW } from './types.ts';

/** To, co przeglądarka potrzebuje, żeby narysować to samo okno co na komputerze. */
// ponytail: cały stan co zmianę; wysyłać różnice, gdyby telefon zaczął zwalniać
export const mirror = (state: State, posts = 100, chars = Infinity): State => ({ ...state, projects: state.projects.map((p) => ({ ...p, memory: undefined, posts: p.posts.slice(-posts).map((x) => (x.text.length > chars ? { ...x, text: x.text.slice(0, chars), steps: undefined, subagents: undefined } : x)) })) });

/** Migawka dla kanału Supabase: jedna wiadomość ma limit, więc w razie potrzeby ubywa historii. */
// ponytail: bardzo duża liczba projektów i tak się nie zmieści; dzielić na części, gdy ktoś to zgłosi
export function fit(state: State, rest: object, max = 180_000): string {
  let text = '';
  for (const [posts, chars] of [[100, Infinity], [40, 4000], [15, 2000], [5, 1000], [1, 300]]) {
    text = JSON.stringify({ state: mirror(state, posts, chars), ...rest });
    if (new TextEncoder().encode(text).length <= max) break;
  }
  return text;
}

/** Świeży stan z komputera, a wybrany projekt, kanał i adresat zostają te z przeglądarki. */
export function follow(here: State | undefined, host: State): State {
  if (!here) return host;
  const folder = here.projects[here.current]?.config.folder;
  const projects = host.projects.map((p) => {
    const old = here.projects.find((x) => x.config.folder === p.config.folder);
    return old ? { ...p, channel: old.channel, selected: p.config.agents.some((a) => a.name === old.selected) ? old.selected : p.selected } : p;
  });
  return { projects, current: Math.max(0, projects.findIndex((p) => p.config.folder === folder)) };
}

/** Nazwa rozmowy: wpisana ręcznie, a bez niej z pierwszej wiadomości. */
export const chatTitle = (p: Project): string =>
  p.title ?? (mainOf(p.config.folder) === p.config.folder ? t('Main chat', 'Główna rozmowa', 'Chat principal') : (p.topic ?? t('New chat', 'Nowa rozmowa', 'Chat nuevo')));

/** Projekt razem z rozmową, tam gdzie nie widać, o którą chodzi: powiadomienia i telefon. */
export const fullName = (p: Project): string =>
  mainOf(p.config.folder) === p.config.folder ? folderName(p.config.folder) : `${folderName(p.config.folder)} · ${chatTitle(p)}`;

/** Krótka nazwa z treści wiadomości; samo „hej” jeszcze o niczym nie mówi. */
export function topicOf(text: string, agents: Agent[]): string | undefined {
  const to = agents.map((a) => `@${a.name} `).filter((at) => text.startsWith(at)).sort((a, b) => b.length - a.length)[0] ?? '';
  const line = text.slice(to.length).split('\n').map((l) => l.replace(/[*`#]/g, '').trim()).find(Boolean) ?? '';
  const words = line.split(/\s+/);
  if (words.length < 2) return undefined;
  let name = words[0].slice(0, 36);
  for (const word of words.slice(1)) {
    if (name.length + word.length > 35) { name = `${name.replace(/[,.:;]$/, '')}…`; break; }
    name += ` ${word}`;
  }
  return name[0].toUpperCase() + name.slice(1);
}

/** Pusta nazwa przywraca tę z pierwszej wiadomości. */
export const renameChat = (p: Project, name: string): Project => ({ ...p, title: name.trim().slice(0, 60) || undefined });

/** Wszystkie rozmowy projektu, od głównej. */
export const chatsOf = (projects: Project[], folder: string) =>
  projects.filter((p) => mainOf(p.config.folder) === mainOf(folder)).sort((a, b) => chatNumber(a.config.folder) - chatNumber(b.config.folder));

/** Tablice, pamięć i włączone MCP są wspólne; `pending` zostaje, bo to zadanie czekające na scalenie w tej jednej rozmowie. */
const shareWith = (chat: Project, from: Project): Project => ({
  ...chat,
  notes: from.notes,
  memory: from.memory && { ...from.memory, pending: chat.memory?.pending, found: chat.memory?.found },
  config: { ...chat.config, mcp: from.config.mcp },
});

/** Po każdej zmianie: to, co wspólne, trafia z rozmowy, w której się zmieniło, do pozostałych rozmów projektu. */
export function shared(before: State | undefined, after: State | undefined): State | undefined {
  if (!before || !after || before.projects === after.projects) return after;
  const old = new Map(before.projects.map((p) => [p.config.folder, p]));
  let projects = after.projects;
  for (const p of after.projects) {
    const { folder } = p.config;
    const was = old.get(folder);
    if (!was || (was.notes === p.notes && was.memory === p.memory && was.config.mcp === p.config.mcp)) continue;
    // Dostęp można włączyć na karcie w czacie albo przełącznikiem MCP.
    const enabled = ['gcloud', 'amplify', 'higgsfield'].filter((name) => !was.config.mcp.includes(name) && p.config.mcp.includes(name));
    projects = projects.map((x) => {
      if (mainOf(x.config.folder) !== mainOf(folder)) return x;
      const next = x.config.folder === folder ? x : shareWith(x, p);
      return enabled.reduce((all, name) => loginDone(all, name, true), next);
    });
  }
  return projects === after.projects ? after : { ...after, projects };
}

/** Po wczytaniu: rozmowy sprzed wspólnych tablic oddają projektowi swoje wpisy i dostają jego resztę. */
export function joined(projects: Project[]): Project[] {
  const mains = new Map(projects.filter((p) => mainOf(p.config.folder) === p.config.folder).map((main) => {
    const notes = [...main.notes];
    for (const n of chatsOf(projects, main.config.folder).flatMap((p) => p.notes))
      if (!notes.some((x) => x.id === n.id || (x.kind === n.kind && x.text === n.text))) notes.push(n);
    return [main.config.folder, notes.length === main.notes.length ? main : { ...main, notes }];
  }));
  return projects.map((p) => {
    const main = mains.get(mainOf(p.config.folder));
    return !main ? p : p.config.folder === main.config.folder ? main : shareWith(p, main);
  });
}

/** Nowa rozmowa: ten sam zespół, zgody, tablice i pamięć, ale czysta historia i własna kopia plików. */
export function addChat(state: State, from: string, folder: string, now: number): State {
  const main = state.projects.find((p) => p.config.folder === mainOf(from));
  if (!main || state.projects.some((p) => p.config.folder === folder)) return state;
  const chat = say(shareWith(newProject({ ...main.config, folder }), main), 'koordo', MUTED, t(
    'This chat works on its own copy of the project from the last commit; uncommitted changes are not in it. Finished tasks are merged into the main branch.',
    'Ta rozmowa pracuje na własnej kopii projektu z ostatniego commita; niezacommitowanych zmian w niej nie ma. Skończone zadania trafiają do głównej gałęzi.',
    'Este chat trabaja en su propia copia del proyecto desde el último commit; los cambios sin commit no están en ella. Las tareas terminadas se fusionan en la rama principal.',
  ), now);
  return { projects: [...state.projects, chat], current: state.projects.length };
}

/** Praca rozmowy jest już w głównej gałęzi, więc to projekt ją wysyła i zna jej opis. */
export function handUp(state: State, folder: string): State {
  const chat = state.projects.find((p) => p.config.folder === folder);
  if (!chat || mainOf(folder) === folder) return state;
  return { ...state, projects: state.projects.map((p) =>
    p === chat ? { ...p, commits: undefined, ready: undefined }
      : p.config.folder === mainOf(folder) ? { ...p, commits: [...(p.commits ?? []), ...(chat.commits ?? [])].slice(-20), ready: chat.ready ?? p.ready }
        : p) };
}

/** Z kim zaczyna się rozmowa: koordynator, a bez niego programista; kolejność na liście zespołu nic nie znaczy. */
export const starter = ({ agents }: Config): string =>
  (agents.find((a) => isRole(a.role, 'coordinator')) ?? agents.find((a) => isRole(a.role, 'programmer')) ?? agents[0])?.name ?? '';

export const newProject = (config: Config): Project => ({
  config,
  channel: 'general',
  posts: [],
  notes: [],
  selected: starter(config),
  chats: {},
  queue: [],
});

/** Odtwarza rozmowę projektu; sesje pozwalają agentom pamiętać, o czym była mowa. */
export function restore(project: Project, saved: Saved | undefined): Project {
  if (!saved) return project;
  const agents = project.config.agents.map((a) => a.name);
  const chats = Object.fromEntries(
    Object.entries(saved.sessions)
      .filter(([name]) => agents.includes(name))
      .map(([name, session]) => [name, { session, steps: [], started: 0 }]),
  );
  const selected = agents.includes(saved.selected) ? saved.selected : project.selected;
  const back: Project = { ...project, solo: saved.solo, posts: saved.posts, notes: saved.notes ?? [], chats, selected, title: saved.title,
    // rozmowy sprzed nazw biorą ją ze starych wiadomości
    topic: saved.topic ?? saved.posts.filter((p) => p.author === ME).map((p) => topicOf(p.text, project.config.agents)).find(Boolean),
    commits: saved.commits, auto: saved.auto === true ? 'Cloudflare' : saved.auto || undefined, ask: saved.ask, fresh: saved.fresh, asking: saved.asking };
  // przerwane prace idą na początek kolejki, a całość czeka na „Wznów”
  const cut = Object.entries(saved.running ?? {}).filter(([name]) => agents.includes(name)).map(([, order]) => order);
  // karty po restarcie nie ma, więc wiadomość nie może na nią dalej czekać
  const queue = [...cut, ...(saved.queue ?? []).map(({ login, linked, ...order }) => order)];
  const ci = saved.ci && { ...saved.ci, restored: true };
  const kept: Project = { ...back, memory: saved.memory, queue, checking: saved.checking, unproven: saved.unproven, merge: saved.merge, batch: saved.batch, ci, ciFails: saved.ciFails, ready: saved.ready };
  if (!queue.length && !saved.checking && !saved.batch && saved.merge === undefined) return kept;
  const waiting = [...new Set(queue.map((o) => o.to))];
  if (saved.merge !== undefined) waiting.push(t('task branch', 'gałąź zadania', 'rama de tarea'));
  if (saved.checking) waiting.push(t('checks', 'sprawdzenia', 'comprobaciones'));
  return pause(kept, waiting, Date.now());
}

/** Wstrzymuje kolejkę i sprawdzenia z jednym przyciskiem „Wznów” na końcu czatu. */
export function pause(project: Project, waiting: string[], now: number): Project {
  const active = project.posts.findIndex((p) => p.resume && p.author === 'koordo');
  let first = active;
  // Starsze wersje przy każdym przeładowaniu zostawiały kopię bez przycisku.
  while (first > 0) {
    const previous = project.posts[first - 1];
    if (previous.author !== 'koordo' || previous.color !== RED || previous.text !== project.posts[active].text) break;
    first--;
  }
  const posts = active < 0 ? project.posts : [...project.posts.slice(0, first), ...project.posts.slice(active + 1)];
  const next = say({ ...project, posts }, 'koordo', YELLOW, `${t('The work was interrupted (the window was reloaded or closed). Waiting', 'Praca została przerwana (okno zostało przeładowane lub zamknięte). Czeka', 'El trabajo se interrumpió (la ventana se recargó o se cerró). En espera')}: ${waiting.join(', ') || '…'}. ${t('A new message from you resumes it too.', 'Nowa wiadomość od Ciebie też ją wznowi.', 'Un mensaje nuevo tuyo también lo reanuda.')}`, now);
  const notice = next.posts.at(-1)!;
  notice.resume = true;
  if (first >= 0) {
    notice.time = project.posts[first].time;
    notice.created = project.posts[first].created;
  }
  return { ...next, paused: true };
}

/** Coś od Ciebie, co uruchamia pracę, wznawia też wstrzymaną. */
export function unpause(project: Project): Project {
  if (!project.paused) return project;
  return { ...project, paused: undefined, posts: project.posts.map((p) => (p.resume ? { ...p, resume: undefined, color: MUTED } : p)) };
}

/** To samo zlecenie, ale agent ma kontynuować w swojej sesji, a nie zaczynać od nowa. */
export function resumeOrder(chat: Chat): Order {
  const order = chat.last!;
  const go = t(
    '[koordo: this work was interrupted before you finished. Check what is already done in the files and continue from there; do not start over. The task was:]',
    '[koordo: ta praca została przerwana, zanim skończyłeś. Sprawdź, co jest już zrobione w plikach, i kontynuuj od tego miejsca; nie zaczynaj od nowa. Zadanie było takie:]',
    '[koordo: este trabajo se interrumpió antes de que terminaras. Comprueba qué está ya hecho en los archivos y continúa desde ahí; no empieces de cero. La tarea era:]',
  );
  // recenzja przerwana w połowie: kroki, które już mają wynik, zostają, a recenzent robi tylko resztę
  const done = Object.entries(chat.job?.review ? chat.job.findings ?? {} : {});
  const left = topics(chat.job?.light).filter((id) => !chat.job?.findings?.[id]);
  const skip = done.length && !order.resumed
    ? '\n\n' + t(
      `Already checked before the interruption (keep these results, do not repeat them):\n${done.map(([id, f]) => `[review ${id} ${f.status}] ${f.detail.split('\n')[0]}`).join('\n')}\nStill to do: ${left.join(', ') || 'only the verdict'}.`,
      `Już sprawdzone przed przerwaniem (te wyniki zostają, nie powtarzaj ich):\n${done.map(([id, f]) => `[review ${id} ${f.status}] ${f.detail.split('\n')[0]}`).join('\n')}\nZostało: ${left.join(', ') || 'tylko werdykt'}.`,
      `Ya comprobado antes de la interrupción (conserva estos resultados, no los repitas):\n${done.map(([id, f]) => `[review ${id} ${f.status}] ${f.detail.split('\n')[0]}`).join('\n')}\nPendiente: ${left.join(', ') || 'solo el veredicto'}.`,
    )
    : '';
  return {
    ...order,
    text: order.resumed ? order.text : `${go}${skip}\n\n${order.text}`,
    resumed: true,
    ...(chat.job && { job: { ...chat.job, since: chat.job.since ?? chat.started } }),
  };
}

/** Przesuwa projekt na pasku; wybrany projekt zostaje wybrany. */
export function moveProject(state: State, from: number, to: number): State {
  if (from === to) return state;
  const projects = [...state.projects];
  projects.splice(to, 0, ...projects.splice(from, 1));
  const folder = state.projects[state.current].config.folder;
  return { ...state, projects, current: projects.findIndex((p) => p.config.folder === folder) };
}

/** Dopisuje bieżące projekty do historii. Usunięte z listy zostają, żeby wróciły po ponownym dodaniu. */
export function remember(history: History, projects: Project[]): History {
  const next = { ...history };
  for (const p of projects) {
    const sessions = Object.fromEntries(Object.entries(p.chats).flatMap(([name, c]) => (c.session ? [[name, c.session]] : [])));
    const running = Object.fromEntries(Object.entries(p.chats).flatMap(([name, c]) => (c.run !== undefined && c.last && !c.ordered ? [[name, resumeOrder(c)]] : [])));
    next[p.config.folder] = { ...(p.solo && { solo: p.solo }), posts: p.posts, notes: p.notes, ...(p.memory && {memory:p.memory}), sessions, selected: p.selected, ...(p.title && { title: p.title }), ...(p.topic && { topic: p.topic }), ...(p.commits?.length && { commits: p.commits }), ...(p.auto && { auto: p.auto }), ...(p.ask && { ask: true }), ...(p.fresh && { fresh: true }), ...(p.asking && { asking: p.asking }), ...(p.queue.length && { queue: p.queue }), ...(p.checking && { checking: p.checking }), ...(p.unproven && { unproven: p.unproven }), ...(p.merge !== undefined && !p.manualBranch && { merge: p.merge }), ...(p.batch && { batch: p.batch }), ...(p.ci && { ci: p.ci }), ...(p.ciFails && { ciFails: p.ciFails }), ...(p.ready?.length && { ready: p.ready }), ...(Object.keys(running).length && { running }) };
  }
  return next;
}

/** Nic nie pracuje i nic nie czeka, więc gałąź zadania sama się już nie scali. */
export const idle = (p: Project) => !p.mergeChecks && p.merge === undefined && !p.checking && !p.asking && !p.batch && !p.queue.length && !Object.values(p.chats).some((c) => c.run !== undefined);

export const runningIds = (state: State) =>
  state.projects.flatMap((p) => Object.values(p.chats).flatMap((c) => (c.run === undefined ? [] : [c.run])));

/** Aktualizacja Ollamy albo llama.cpp zatrzymuje serwer modelu, więc nie może ruszyć w trakcie pracy jego agenta. */
export const localBusy = (state: State, tool: Tool) =>
  isLocal(tool) && state.projects.some((p) => p.config.agents.some((a) => a.tool === tool && p.chats[a.name]?.run !== undefined));

/** Na co zespół czeka: wybór recenzji i pytania bez odpowiedzi. */
export const waitingFor = (p: Project) => [
  ...(p.asking ? [t('Choose how to review the change', 'Wybierz, jak sprawdzić zmianę', 'Elige cómo revisar el cambio')] : []),
  ...(p.unproven ? [t('Check the code nobody has run yet', 'Sprawdź kod, którego nikt jeszcze nie uruchomił', 'Comprueba el código que nadie ha ejecutado')] : []),
  ...p.notes.filter((n) => n.kind === 'decision' && !n.answer).map((n) => n.text),
];

/** To, o czym warto Cię powiadomić: ile rzeczy czeka na Twoją odpowiedź i czy zespół jeszcze pracuje. */
export const look = (p: Project) => ({
  waiting: waitingFor(p).length,
  busy: Object.values(p.chats).some((c) => c.run !== undefined) || (!p.paused && (!!p.checking || p.queue.length > 0)),
});

/** Kosz przy „# ogólny”: znikają wiadomości, a tablice i pamięć agentów zostają. Przerwanej pracy nie dałoby się już wznowić (przycisk jest wiadomością), więc ją odwołuje; trwającej nie rusza. */
export const clearChat = (p: Project): Project => ({ ...(p.paused ? stopAll(p, 0) : p), posts: [], topic: undefined });

export function stopAll(before: Project, now: number): Project {
  const project = Object.keys(before.chats).reduce((p, name) => unfoldAside(p, name, now), before);
  const chats = Object.fromEntries(
    Object.entries(project.chats).map(([name, chat]) => [name, { ...chat, run: undefined, steps: [], subagents: undefined }]),
  );
  const stopped = Object.values(project.chats).filter((c) => c.run !== undefined).length + (project.checking || project.asking ? 1 : 0) + (project.paused ? project.queue.length : 0);
  const posts = project.paused ? project.posts.map((p) => (p.resume ? { ...p, resume: undefined } : p)) : project.posts;
  const next = { ...mergedMemory(project, false), posts, chats, queue: [], ready: undefined, paused: undefined, checking: undefined, unproven: undefined, merge: undefined, manualBranch: undefined, mergePreview: undefined, batch: undefined, asking: undefined, ci: undefined };
  const dropped = project.queue.filter((o) => o.mine).length;
  const note = dropped ? ` ${t('Cancelled queued messages', 'Anulowane wiadomości z kolejki', 'Mensajes en cola cancelados')}: ${dropped}.` : '';
  return stopped ? say(next, 'koordo', YELLOW, `${t('Stopped', 'Zatrzymano', 'Parado')}: ${stopped}.${note}`, now) : next;
}

/** Dodaje folder z zespołem `chosen`, a bez niego z kopią zespołu bieżącego projektu (pierwszy projekt dostaje `first`); już dodany tylko otwiera. */
export function addProject(state: State, folder: string, first?: Config, chosen?: Config): State {
  const found = state.projects.findIndex((p) => samePath(p.config.folder, folder));
  if (found >= 0) return { ...state, current: found };
  // zgoda na MCP dotyczy jednego projektu, więc kopia zespołu jej nie przenosi
  const team = chosen ?? state.projects[state.current]?.config ?? first;
  if (!team) return state;
  const config = { ...team, folder, mcp: [] };
  return { projects: [...state.projects, newProject(config)], current: state.projects.length };
}

/** Tylko z listy; pliki projektu zostają. Ostatni projekt zostaje. */
export function removeProject(state: State, index: number): State {
  const { folder } = state.projects[index].config;
  // razem z projektem znikają z listy jego kolejne rozmowy
  const gone = mainOf(folder) === folder ? chatsOf(state.projects, folder) : [state.projects[index]];
  const projects = state.projects.filter((p) => !gone.includes(p));
  if (!projects.length) return state;
  const open = state.projects[state.current];
  // po zamkniętej rozmowie zostaje jej projekt, a po usuniętym projekcie poprzedni z listy
  const next = gone.includes(open) ? projects.findIndex((p) => p.config.folder === mainOf(folder)) : projects.indexOf(open);
  const before = state.projects.slice(0, state.current).filter((p) => !gone.includes(p)).length - 1;
  return { projects, current: next >= 0 ? next : Math.max(0, before) };
}

/** Cofnięcie usunięcia projektu z listy: wraca z rozmowami i zespołem na swoje miejsce. `before` i `index` jak przy usunięciu. */
export function returnProjects(state: State, before: State, index: number): State {
  const kept = removeProject(before, index).projects;
  const gone = before.projects.filter((p) => !kept.includes(p) && !state.projects.some((x) => x.config.folder === p.config.folder));
  if (!gone.length) return state;
  const at = before.projects.indexOf(gone[0]);
  const projects = [...state.projects.slice(0, at), ...gone, ...state.projects.slice(at)];
  const open = gone.includes(before.projects[before.current]) ? before.projects[before.current] : state.projects[state.current];
  return { projects, current: projects.indexOf(open) };
}
