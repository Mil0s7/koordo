// Cała logika okna bez Reacta, żeby dała się testować: `node --test src/state.test.ts`.

export type Tool = 'claude' | 'codex' | 'opencode';
export const TOOLS: Tool[] = ['claude', 'codex', 'opencode'];
export const TITLES: Record<Tool, string> = { claude: 'Claude', codex: 'ChatGPT', opencode: 'OpenCode' };

export type Role = { name: string; instructions: string };
export type Agent = { name: string; tool: Tool; model: string; effort: string; role: string };
export type Config = { folder: string; roles: Role[]; agents: Agent[] };
export type Model = { id: string; label: string; efforts: string[] };
export type Account = { loggedIn: boolean; models: Model[] };
/** brak wpisu = jeszcze sprawdzam */
export type Accounts = Partial<Record<Tool, Account>>;

export type Post = { author: string; color: string; text: string; tool?: Tool; time: string; took?: number };
export type Chat = { session?: string; run?: number; steps: string[]; started: number };
export type Project = { config: Config; channel: string; posts: Post[]; selected: string; chats: Record<string, Chat> };
export type State = { projects: Project[]; current: number };
/** To, co przeżywa zamknięcie programu, osobno dla każdego folderu. */
export type Saved = { posts: Post[]; sessions: Record<string, string>; selected: string };
export type History = Record<string, Saved>;
export type AgentEvent =
  | { run: number; kind: 'session' | 'text' | 'activity' | 'error'; data: string }
  | { run: number; kind: 'done' };

export const ROLE_COLORS = ['#c27c0e', '#9b59b6', '#3498db', '#e91e63', '#1abc9c'];
export const MUTED = '#94959c';
export const RED = '#da3e44';
export const YELLOW = '#ca9654';

export const folderName = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;

export const newProject = (config: Config): Project => ({
  config,
  channel: 'pomysły',
  posts: [],
  selected: config.agents[0]?.name ?? '',
  chats: {},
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
  return { ...project, posts: saved.posts, chats, selected };
}

/** Dopisuje bieżące projekty do historii. Usunięte z listy zostają, żeby wróciły po ponownym dodaniu. */
export function remember(history: History, projects: Project[]): History {
  const next = { ...history };
  for (const p of projects) {
    const sessions = Object.fromEntries(Object.entries(p.chats).flatMap(([name, c]) => (c.session ? [[name, c.session]] : [])));
    next[p.config.folder] = { posts: p.posts, sessions, selected: p.selected };
  }
  return next;
}

// narzędzie nie zna już zapisanej sesji (np. wyczyszczona), więc kolejna wiadomość zaczyna nową
const LOST_SESSION = /no conversation found|(session|thread|conversation)\b.*not found/i;

export function agentColor(config: Config, name: string): string {
  const role = config.agents.find((a) => a.name === name)?.role;
  const index = config.roles.findIndex((r) => r.name === role);
  return index < 0 ? MUTED : ROLE_COLORS[index % ROLE_COLORS.length];
}

export const clock = (at: number) => new Date(at).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });

/** „12 s”, „2 min 5 s”. */
export const duration = (seconds: number) =>
  seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

export function say(project: Project, author: string, color: string, text: string, now: number): Project {
  const tool = project.config.agents.find((a) => a.name === author)?.tool;
  const chat = project.chats[author];
  const took = chat ? Math.floor((now - chat.started) / 1000) : undefined;
  return { ...project, posts: [...project.posts, { author, color, text, tool, time: clock(now), took }] };
}

/** Zdarzenie z działającego agenta. Nieznany numer (zatrzymany, usunięty) jest ignorowany. */
export function applyEvent(state: State, event: AgentEvent, now: number): State {
  const projects = state.projects.map((project) => {
    const entry = Object.entries(project.chats).find(([, chat]) => chat.run === event.run);
    if (!entry) return project;
    const [name, chat] = entry;
    const update = (change: Partial<Chat>) => ({ ...project, chats: { ...project.chats, [name]: { ...chat, ...change } } });
    switch (event.kind) {
      case 'session':
        return update({ session: event.data });
      case 'activity':
        return update({ steps: [...chat.steps, event.data] });
      case 'done':
        return update({ run: undefined, steps: [] });
      case 'text':
        // kroki sprzed tej wiadomości są już za nami
        return say(update({ steps: [] }), name, agentColor(project.config, name), event.data, now);
      case 'error':
        return say(LOST_SESSION.test(event.data) ? update({ session: undefined }) : project, 'mysl', RED, `${name}: ${event.data}`, now);
    }
  });
  return { ...state, projects };
}

export const runningIds = (state: State) =>
  state.projects.flatMap((p) => Object.values(p.chats).flatMap((c) => (c.run === undefined ? [] : [c.run])));

export function stopAll(project: Project, now: number): Project {
  const chats = Object.fromEntries(
    Object.entries(project.chats).map(([name, chat]) => [name, { ...chat, run: undefined, steps: [] }]),
  );
  const stopped = Object.values(project.chats).filter((c) => c.run !== undefined).length;
  return stopped ? say({ ...project, chats }, 'mysl', YELLOW, `Zatrzymano: ${stopped}.`, now) : project;
}

/** Nazwy są kluczami, więc muszą być niepuste i niepowtarzalne. */
export function checkConfig(config: Config): string | undefined {
  for (const [what, list] of [['Rola', config.roles], ['Agent', config.agents]] as const) {
    const seen = new Set<string>();
    for (const { name } of list) {
      if (!name.trim()) return `${what} musi mieć nazwę.`;
      if (seen.has(name)) return `${what} „${name}” już istnieje.`;
      seen.add(name);
    }
  }
}

/** Zmiana z listy zespołu. Zmiana roli lub narzędzia to nowa rozmowa. */
export function changeConfig(project: Project, config: Config): Project {
  const key = (agents: Agent[], name: string) => {
    const agent = agents.find((a) => a.name === name);
    return agent && `${agent.tool}/${agent.role}`;
  };
  const chats = Object.fromEntries(
    Object.entries(project.chats).filter(([name]) => {
      const before = key(project.config.agents, name);
      return before !== undefined && before === key(config.agents, name);
    }),
  );
  return { ...project, config, chats };
}

export function freeName(config: Config, base: string): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!config.agents.some((a) => a.name === name)) return name;
  }
}

const findModel = (accounts: Accounts, tool: Tool, id: string) => accounts[tool]?.models.find((m) => m.id === id);

export const modelLabel = (accounts: Accounts, agent: Agent) =>
  (findModel(accounts, agent.tool, agent.model)?.label ?? agent.model).split('/').pop() ?? '';

/** Poziomy wysiłku modelu, a gdy go nie znamy (np. „domyślny”), typowe dla narzędzia. */
export function effortsFor(accounts: Accounts, tool: Tool, model: string): string[] {
  const known = findModel(accounts, tool, model);
  if (known) return known.efforts;
  // w OpenCode wysiłek dokleja się do nazwy modelu, więc bez modelu go nie ma
  if (tool === 'opencode') return [];
  return tool === 'claude' ? ['low', 'medium', 'high', 'xhigh', 'max'] : ['low', 'medium', 'high', 'xhigh'];
}

/** Czyści zapisany wysiłek, którego model nie przyjmuje (narzędzie odrzuciłoby wiadomość). */
export function dropWrongEfforts(config: Config, accounts: Accounts): Config {
  const agents = config.agents.map((agent) => {
    const model = findModel(accounts, agent.tool, agent.model);
    return agent.effort && model && !model.efforts.includes(agent.effort) ? { ...agent, effort: '' } : agent;
  });
  return agents.some((a, i) => a !== config.agents[i]) ? { ...config, agents } : config;
}

const samePath = (a: string, b: string) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();

/** Dodaje folder z kopią zespołu bieżącego projektu; już dodany tylko otwiera. */
export function addProject(state: State, folder: string): State {
  const found = state.projects.findIndex((p) => samePath(p.config.folder, folder));
  if (found >= 0) return { ...state, current: found };
  const config = { ...state.projects[state.current].config, folder };
  return { projects: [...state.projects, newProject(config)], current: state.projects.length };
}

/** Tylko z listy; pliki projektu zostają. Ostatni projekt zostaje. */
export function removeProject(state: State, index: number): State {
  if (state.projects.length < 2) return state;
  const current = state.current >= index ? Math.max(0, state.current - 1) : state.current;
  return { projects: state.projects.filter((_, i) => i !== index), current };
}
