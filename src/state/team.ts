import { t } from '../i18n.ts';
import type { Look } from '../mentions.ts';
import { agentColor } from './posts.ts';
import { resumeOrder, starter } from './projects.ts';
import { type Agent, type Chat, type Config, type Job, type Order, type Post, type Project, type Role, TITLES, type Tool, engineOf, logoOf } from './types.ts';

/** Adresat zlecenia: po nazwie, potem po roli, potem po narzędziu (tylko gdy trafia w jednego). Wielkość liter nie gra roli. */
export function findAgent(agents: Agent[], key: string): Agent | undefined {
  const k = key.trim().toLowerCase();
  const by = (pick: (a: Agent) => string) => {
    const hits = agents.filter((a) => pick(a).toLowerCase() === k);
    return hits.length === 1 ? hits[0] : undefined;
  };
  return agents.find((a) => a.name.toLowerCase() === k) ?? by((a) => a.role) ?? by((a) => a.tool);
}

const ROLES = { coordinator: /^(coordinator|koordynator|coordinador)$/i, programmer: /^(programmer|programista|programador)$/i, reviewer: /^(reviewer|recenzent|revisor)$/i, data: /^(data|dane|datos)$/i };

/** Modele działające na tym komputerze. */
export const isLocal = (tool: Tool) => tool === 'ollama' || tool === 'llamacpp';

/** Rola „Dane” ma sens tylko z modelem lokalnym: agent w chmurze zobaczyłby to, co ma chronić. */
export const fits = (role: string, tool: Tool) => !isRole(role, 'data') || isLocal(tool);

/** Strażnik danych, czyli agent w roli „Dane”: jako jedyny czyta `private/` (private.rs). */
export const guardianOf = (config: Config) => config.agents.find((a) => isRole(a.role, 'data') && isLocal(a.tool));

/** Po nazwie roli, w obu językach. */
export const isRole = (role: string, kind: keyof typeof ROLES) => ROLES[kind].test(role.trim());

/** Nazwa roli do pokazania: domyślne role są w języku programu, własne bez zmian. */
export const roleLabel = (role: string) =>
  isRole(role, 'coordinator') ? t('Coordinator', 'Koordynator', 'Coordinador') : isRole(role, 'programmer') ? t('Programmer', 'Programista', 'Programador') : isRole(role, 'reviewer') ? t('Reviewer', 'Recenzent', 'Revisor') : isRole(role, 'data') ? t('Data', 'Dane', 'Datos') : role;

/** Agent przeciągnięty na liście: do roli `role`, obok agenta `at` albo na jej koniec. */
export function moveAgent(config: Config, name: string, role: string, at?: { name: string; after: boolean }): Config {
  const agent = config.agents.find((a) => a.name === name);
  if (!agent || at?.name === name || (agent.role !== role && role && !fits(role, agent.tool))) return config;
  const agents = config.agents.filter((a) => a !== agent);
  const near = at ? agents.findIndex((a) => a.name === at.name) : -1;
  agents.splice(near < 0 ? agents.length : near + (at!.after ? 1 : 0), 0, { ...agent, role });
  return { ...config, agents };
}

/** Usunięta rola; jej agenci zostają w zespole bez roli. */
export const deleteRole = (config: Config, role: Role): Config => ({
  ...config,
  roles: config.roles.filter((r) => r !== role),
  agents: config.agents.map((a) => (a.role === role.name ? { ...a, role: '', was: role.name } : a)),
});

/** Domyślne role (`default_roles` w engine.rs), których w zespole nie ma, w żadnym z języków. */
export const missingRoles = (config: Config, standard: Role[]): Role[] =>
  standard.filter((role) => !config.roles.some((r) => roleLabel(r.name) === roleLabel(role.name)));

/** Rola wraca na swoje miejsce, bo dowodzi pierwsza na liście, a kolor bierze się z kolejności. */
export function restoreRole(config: Config, standard: Role[], role: Role): Config {
  const place = (r: Role) => standard.findIndex((d) => roleLabel(d.name) === roleLabel(r.name));
  const mine = place(role);
  // przed pierwszą dalszą domyślną rolą, inaczej na końcu; koordynator zawsze pierwszy
  const next = mine === 0 ? 0 : config.roles.findIndex((r) => place(r) > mine);
  const at = next < 0 ? config.roles.length : next;
  return {
    ...config,
    roles: [...config.roles.slice(0, at), role, ...config.roles.slice(at)],
    agents: config.agents.map((a) => (!a.role && a.was && roleLabel(a.was) === roleLabel(role.name) ? { ...a, role: role.name, was: undefined } : a)),
  };
}

/** Nazwy są kluczami, więc muszą być niepuste i niepowtarzalne. */
/** Role po edycji w oknie: `original` to nazwa sprzed zmiany, więc agenci idą za swoją rolą. */
export function editRoles(config: Config, drafts: (Role & { original?: string })[]): Config {
  const renamed = new Map(drafts.map((d) => [d.original, d.name.trim()]));
  return {
    ...config,
    roles: drafts.map((d) => ({ name: d.name.trim(), instructions: d.instructions })),
    agents: config.agents.map((a) => ({ ...a, role: renamed.get(a.role) ?? a.role })),
  };
}

export function checkConfig(config: Config): string | undefined {
  for (const [what, list] of [[t('A role', 'Rola', 'Un rol'), config.roles], [t('An agent', 'Agent', 'Un agente'), config.agents]] as const) {
    const seen = new Set<string>();
    for (const { name } of list) {
      if (!name.trim()) return `${what} ${t('needs a name.', 'musi mieć nazwę.', 'necesita un nombre.')}`;
      if (seen.has(name)) return t(`${what} called “${name}” already exists.`, `${what} „${name}” już istnieje.`, `${what} llamado “${name}” ya existe.`);
      seen.add(name);
    }
  }
}

/** Zmiana dostawcy podmienia agenta w tym samym miejscu listy, więc para „stara → nowa nazwa” to zmiana nazwy, nie usunięcie. */
function renames(before: Agent[], after: Agent[]): Map<string, string> {
  const moved = new Map<string, string>();
  before.forEach((agent, i) => {
    const next = after[i];
    if (!next || next.name === agent.name) return;
    // tylko podmiana w miejscu: nowa nazwa nie istniała, a stara zniknęła
    if (before.some((a) => a.name === next.name) || after.some((a) => a.name === agent.name)) return;
    moved.set(agent.name, next.name);
  });
  return moved;
}

/** Zespół oraz ci, którzy już z niego odeszli, ale podpisali wiadomości w tym czacie. */
export function crew(project: Project): Look[] {
  const looks = new Map<string, Look>();
  for (const { author, tool, model, color } of project.posts) if (tool) looks.set(author, { name: author, tool: logoOf({ tool, model }), color, gone: true });
  for (const { name } of project.config.agents) looks.delete(name);
  return [...project.config.agents.map((a) => ({ name: a.name, tool: logoOf(a), color: agentColor(project.config, a.name) })), ...looks.values()];
}

/** Przed zmianą zespołu każda wiadomość zapamiętuje wygląd agentów, o których mówi, więc zmiana nie rysuje historii od nowa. */
function castPosts(project: Project, config: Config): Post[] {
  const now = crew(project);
  if (JSON.stringify(now) === JSON.stringify(crew({ ...project, config }))) return project.posts;
  return project.posts.map((post) => {
    if (post.cast) return post;
    const text = [post.text, post.reply?.author, post.reply?.text].join('\n').toLowerCase();
    return { ...post, cast: now.filter((a) => text.includes(a.name.toLowerCase())).map(({ gone: _, ...look }) => look) };
  });
}

/** Zmiana z listy zespołu. Rozmowę kończy tylko usunięcie agenta, inne narzędzie albo inny program lokalnego modelu; rola i model ją zachowują. */
export function changeConfig(project: Project, config: Config): Project {
  const moved = renames(project.config.agents, config.agents);
  const name = (n: string) => moved.get(n) ?? n;
  // zmiana nazwy nie gubi zleceń, sprawdzeń, recenzji ani „Ponów” czekających na agenta
  const work = (job: Job): Job => ({ ...job, author: name(job.author), ...(job.boss && { boss: name(job.boss) }) });
  const order = (o: Order): Order =>
    moved.size ? { ...o, from: name(o.from), to: name(o.to), ...(o.job && { job: work(o.job) }) } : o;
  // rozmowę zna tylko program, który ją prowadził, więc „Uruchamiaj przez” też zaczyna nową
  const key = (agents: Agent[], n: string) => agents.filter((a) => a.name === n).map((a) => `${a.tool} ${engineOf(a)}`)[0];
  // praca agenta, któremu zmieniasz dostawcę, nie znika razem z rozmową: dostaje ją nowy
  const cut: Order[] = [];
  const posts = castPosts(project, config);
  const chats = Object.fromEntries(
    Object.entries(project.chats).flatMap(([n, chat]) => {
      const to = name(n);
      const before = key(project.config.agents, n);
      const after = key(config.agents, to);
      if (before !== undefined && before === after) {
        const renamed = { ...chat, ...(chat.boss && { boss: name(chat.boss) }), ...(chat.job && { job: work(chat.job) }), ...(chat.last && { last: order(chat.last) }) };
        return [[to, moved.size ? renamed : chat]] as [string, Chat][];
      }
      if (after !== undefined && chat.run !== undefined && chat.job && chat.last) cut.push(order(resumeOrder(chat)));
      return [];
    }),
  );
  // po usunięciu zaznaczonego piszesz do pierwszego z zespołu
  const picked = name(project.selected);
  const selected = config.agents.some((a) => a.name === picked) ? picked : starter(config);
  return {
    ...project,
    config,
    chats,
    selected,
    posts,
    ...(cut.length && { queue: [...cut, ...project.queue.map(order)] }),
    ...(moved.size && {
      queue: [...cut, ...project.queue.map(order)],
      posts: posts.map((p) => (p.retry ? { ...p, retry: order(p.retry) } : p)),
      asking: project.asking && order(project.asking),
      unproven: project.unproven && work(project.unproven),
      checking: project.checking && { ...project.checking, job: work(project.checking.job) },
      batch: project.batch && { ...project.batch, jobs: project.batch.jobs.map(work) },
      notes: project.notes.map((n) => (n.job ? { ...n, job: work(n.job) } : n)),
    }),
  };
}

/** Agent pracuje albo coś na niego czeka, więc jego usunięcia nie da się w pełni cofnąć. */
export const occupied = (project: Project, name: string): boolean =>
  project.chats[name]?.run !== undefined ||
  project.queue.some((o) => o.to === name || o.job?.author === name) ||
  project.checking?.job.author === name ||
  !!project.batch?.jobs.some((j) => j.author === name);

/** Cofnięcie usunięcia: agent wraca na swoje miejsce razem ze swoją rozmową. `before`: projekt sprzed usunięcia. */
export function returnAgent(project: Project, before: Project, agent: Agent): Project {
  const { config } = project;
  const at = before.config.agents.indexOf(agent);
  // w międzyczasie ktoś mógł zająć nazwę albo usunąć rolę
  const name = config.agents.some((a) => a.name === agent.name) ? freeName(config, TITLES[agent.tool]) : agent.name;
  const back = { ...agent, name, role: config.roles.some((r) => r.name === agent.role) ? agent.role : '' };
  const next = changeConfig(project, { ...config, agents: [...config.agents.slice(0, at), back, ...config.agents.slice(at)] });
  const session = before.chats[agent.name]?.session;
  return {
    ...next,
    ...(session && { chats: { ...next.chats, [name]: { session, steps: [], started: 0 } } }),
    selected: before.selected === agent.name ? name : next.selected,
  };
}

/**
 * Inny dostawca dla agenta. Model i wysiłek wracają do domyślnych (modele jednego dostawcy nie istnieją u drugiego);
 * nazwa nadana automatycznie („Claude”, „Claude 2”) zmienia się na nazwę nowego dostawcy, własna zostaje.
 */
export function switchTool(config: Config, agent: Agent, tool: Tool): Config {
  if (agent.tool === tool) return config;
  const others = { ...config, agents: config.agents.filter((a) => a !== agent) };
  const automatic = new RegExp(`^${TITLES[agent.tool]}( \\d+)?$`).test(agent.name);
  const name = automatic ? freeName(others, TITLES[tool]) : agent.name;
  return { ...config, agents: config.agents.map((a) => (a === agent ? { ...a, tool, model: '', effort: '', name } : a)) };
}

export function freeName(config: Config, base: string): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!config.agents.some((a) => a.name === name)) return name;
  }
}

/** Jeszcze jeden agent w roli: kopia ostatniego, a w pustej roli `tool`. Brakującą rolę standardową najpierw przywraca. */
export function addToRole(config: Config, standard: Role[], role: Role, tool: Tool): Config {
  const has = config.roles.some((r) => r.name === role.name);
  const base = has ? config : restoreRole(config, standard, role);
  // przywrócona rola mogła odzyskać swoich agentów
  const last = base.agents.filter((a) => a.role === role.name).at(-1);
  if (!has && last) return base;
  const agent = last ?? { tool, model: '', effort: '', role: role.name };
  return { ...base, agents: [...base.agents, { ...agent, name: freeName(base, TITLES[agent.tool]) }] };
}
