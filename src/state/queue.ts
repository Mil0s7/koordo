import { t } from '../i18n.ts';
import { isFailure, isSilent, say } from './posts.ts';
import { runMode } from './prompts.ts';
import { resumeOrder, unpause } from './projects.ts';
import { titles_ } from './services.ts';
import { isRole } from './team.ts';
import { type Agent, type Config, HANDOFFS, type Job, type Login, ME, type Order, type Post, type Project, ROLE_COLORS, type Reply, YELLOW } from './types.ts';
import { addressee, withLogins } from './wants.ts';

export function teamJob(p: Project, agent: Agent, text: string, extra: Pick<Job, 'boss'> & { left?: number; note?: string }, order?: Order): Job | undefined {
  if (runMode(p, order) || order?.helps) return;
  if (order?.job) return order.job;
  if (!isRole(agent.role, 'programmer') || order?.report) return;
  if (!order || order.mine) {
    // odpowiedź na pytanie, także wpisana ręcznie, wznawia odłożone zadanie: recenzent widzi całe, a raport wraca do zlecającego
    const asked = p.posts.filter((x) => x.author === agent.name).at(-1)?.asked;
    const parked = p.notes.filter((n) => n.job && (asked?.includes(n.id) || text.includes(`“${n.text}”`) || text.includes(`„${n.text}”`))).at(-1)?.job;
    if (parked) return { ...parked, author: agent.name, task: `${parked.task}\n\n${text}` };
  }
  return { task: text, author: agent.name, boss: extra.boss, left: extra.left ?? 0, round: 0, note: order?.note ?? extra.note, batch: order?.batch, ...(order?.title && { title: order.title }) };
}

/**
 * Rozmowa, którą agent ma kontynuować. Recenzent zawsze zaczyna od nowa, bez tłumaczeń autora. Programista z `fresh` też,
 * ale tylko przy nowym zleceniu od zespołu: poprawki, wznowienia i Twoje wiadomości nawiązują do tego, co już zrobił.
 */
export function sessionFor(p: Project, agent: Agent, job?: Job, order?: Order): string | undefined {
  if (job?.review) return;
  if (p.fresh && order && !order.mine && !order.job && !order.resumed && isRole(agent.role, 'programmer') && bossOf(p.config, order)) return;
  return p.chats[agent.name]?.session;
}

/** Only the latest user request may be passed on. Keep its attachments and the agent's result. */
export function soloTask(p: Project) {
  if (!p.solo || p.queue.length || p.checking || p.asking || p.merge !== undefined || p.batch ||
      Object.values(p.chats).some(c => c.run !== undefined)) return;
  for (let i = p.posts.length - 1; i >= 0; i--) {
    const post = p.posts[i];
    if (post.author !== ME) continue;
    if (!post.solo) return;
    const { text } = addressee(p.config.agents, post.text);
    const result = p.posts.slice(i + 1).reverse().find(x => p.config.agents.some(a => a.name === x.author) && x.text);
    const reply = result ? { author: result.author, text: result.text.slice(0, 4000) } : post.reply;
    return { text, images: post.images, reply };
  }
}

export function retryOrder(project: Project, post: Post): Order | undefined {
  if (post.retry) return post.retry;
  // błąd zaczyna się od „Nazwa: ”; zwykła odpowiedź agenta ma go w polu autora
  const name = isFailure(post) ? post.text.split(': ')[0] : post.author;
  const at = project.posts.indexOf(post);
  for (let i = at - 1; i >= 0; i--) {
    const before = project.posts[i];
    // Service notices also start with @name, but are never assignments.
    if (before.author === 'koordo' && before.color === YELLOW) continue;
    // „@Ollama 2 …” zaczyna się też od „@Ollama ”, więc adresata wybiera najdłuższa pasująca nazwa
    if (addressee(project.config.agents, before.text).to !== name) continue;
    const text = before.text.slice(name.length + 2);
    return before.author === ME ? { from: ME, to: name, text, ...(before.solo && { solo: before.solo }), left: before.solo ? 0 : HANDOFFS, mine: true, reply: before.reply } : { from: before.author, to: name, text, left: 0 };
  }
}

/** Piszesz do zajętego agenta: wiadomość widać od razu, a dostanie ją, gdy skończy, przed zleceniami od innych. */
export function queueMine(project: Project, to: string, text: string, images: string[], now: number, note?: string, reply?: Reply, mode: Project['solo'] | null = project.solo): Project {
  const solo = mode ?? undefined;
  const said = say(project, ME, '#fff', `@${to} ${text}`, now);
  if (solo) said.posts[said.posts.length - 1].solo = solo;
  if (images.length) said.posts[said.posts.length - 1].images = images;
  if (reply) said.posts[said.posts.length - 1].reply = reply;
  const at = said.queue.filter((o) => o.mine).length;
  const order: Order = { from: ME, to, text, ...(solo && { solo }), left: solo ? 0 : HANDOFFS, mine: true, images, ...(note && { note }), ...(reply && { reply }) };
  return { ...said, queue: [...said.queue.slice(0, at), order, ...said.queue.slice(at)] };
}

/** Twoja wiadomość czeka, aż połączysz usługi na kartach; agent nie zaczyna bez nich i nie wymyśla obejść. */
export function awaitLogin(project: Project, to: string, text: string, images: string[], now: number, login: Login[], linked: Login[], note?: string, reply?: Reply, solo: Project['solo'] | null = project.solo): Project {
  const queued = queueMine(unpause(project), to, text, images, now, note, reply, solo);
  const queue = queued.queue.map((o) => (project.queue.includes(o) ? o : { ...o, login, linked }));
  return say({ ...queued, queue }, 'koordo', YELLOW, t(`@${to} is waiting: connect ${titles_(login)} on the card below and the work starts by itself.`, `@${to} czeka: połącz ${titles_(login)} na karcie poniżej, a praca ruszy sama.`, `@${to} espera: conecta ${titles_(login)} en la tarjeta de abajo y el trabajo empezará solo.`), now);
}

/** Do wiadomości, która właśnie weszła do kolejki, dokłada dopisek dla agenta; na czacie zostaje to, co napisałeś. */
export const asked = (queued: Project, before: Project, prompt: string): Project => ({ ...queued, queue: queued.queue.map((o) => (before.queue.includes(o) ? o : { ...o, text: prompt })) });

/** Usługa połączona albo pominięta (zamknięta karta). Po ostatniej wiadomość rusza z kolejki. */
export function loginDone(project: Project, service: string, connected: boolean): Project {
  if (!project.queue.some((o) => o.login?.some((x) => x === service))) return project;
  const queue = project.queue.map((o) => {
    if (!o.login?.some((x) => x === service)) return o;
    const { login, linked = [], ...order } = o;
    const left = login.filter((x) => x !== service);
    const done = connected ? [...linked, service as Login] : linked;
    const text = connected ? o.text : withLogins(o.text, [], [service as Login]);
    return left.length ? { ...order, text, login: left, linked: done } : { ...order, text: withLogins(text, done) };
  });
  return { ...project, queue };
}

/**
 * Rola, do której szło zlecenie: zapisana przy zleceniu, potem z rodzaju pracy, a na końcu
 * z koloru ostatniej odpowiedzi adresata (kolor to miejsce roli na liście ról).
 */
export function orderRole(project: Project, order: Order): string | undefined {
  if (order.role && project.config.roles.some((r) => r.name === order.role)) return order.role;
  const kind = order.job?.review ? 'reviewer' : order.job ? 'programmer' : undefined;
  if (kind) {
    const found = project.config.roles.find((r) => isRole(r.name, kind));
    if (found) return found.name;
  }
  // raport wraca do dowodzącego, a dowodzi pierwsza rola
  if (order.report) return project.config.roles[0]?.name;
  const last = [...project.posts].reverse().find((p) => p.author === order.to);
  const i = last ? ROLE_COLORS.indexOf(last.color) : -1;
  return i < 0 ? undefined : project.config.roles[i]?.name;
}

/** Komu wraca raport: zlecającemu z zespołu. Nie po raporcie i nie do „koordo” (Napraw, testy na GitHubie), bo to program. */
export const bossOf = (config: Config, order: Order) => (!order.report && config.agents.some((a) => a.name === order.from) ? order.from : undefined);

/** Kto dziś robi tę samą rolę, czyli następca agenta, którego nie ma już w zespole. */
export function successor(project: Project, order: Order): Agent | undefined {
  const role = orderRole(project, order);
  return role ? project.config.agents.find((a) => a.role === role) : undefined;
}

/** To samo zadanie dla następcy; praca, którą robił poprzedni agent, liczy się jako jego. */
export function transfer(order: Order, agent: Agent): Order {
  const job = order.job && { ...order.job, ...(order.job.author === order.to && { author: agent.name }) };
  return { ...order, to: agent.name, ...(order.from === order.to && { from: agent.name }), ...(job && { job }), role: agent.role };
}

/**
 * Nowe zadanie programisty czeka, aż poprzednie przejdzie sprawdzenia, recenzję i poprawki.
 * Inaczej recenzent starego zadania cofał to, co właśnie zmieniło nowe.
 */
export const held = (project: Project, order: Order) => !!heldBy(project, order);

/** Dlaczego zlecenie jeszcze nie rusza; stały kod dla dziennika (`flow.ts`). */
export function heldBy(project: Project, order: Order): string | undefined {
  if (order.login?.length) return 'service_login';
  if (project.mergeChecks) return 'merge_checks';
  if (project.mergePreview) return 'merge_preview';
  if (order.awaitingMerge && project.merge !== undefined) return 'merge';
  const running = Object.values(project.chats).filter(c => c.run !== undefined);
  if (order.solo) return running.length || project.checking || project.asking || project.batch || project.merge !== undefined || project.queue.some(o => o !== order && !o.mine && !o.solo) ? 'solo_needs_idle_team' : undefined;
  if (running.some(c => c.last?.solo)) return 'solo_running';
  const role = project.config.agents.find((a) => a.name === order.to)?.role;
  if (order.job || order.report || !role || !isRole(role, 'programmer')) return;
  // zlecenia z tej samej paczki nie czekają na siebie; wszystko inne czeka, aż paczka przejdzie
  const other = (job?: Job) => !!job && (!order.batch || job.batch !== order.batch);
  if (project.merge !== undefined) return 'merge';
  if (project.batch && project.batch.id !== order.batch) return 'other_batch';
  if (!order.batch && project.queue.some((o) => o !== order && !!o.batch && !o.job)) return 'batch_first';
  if (project.checking) return 'checks_running';
  if (project.asking) return 'review_choice';
  if (Object.values(project.chats).some((c) => c.run !== undefined && other(c.job)) || project.queue.some((o) => other(o.job))) return 'previous_task';
}

export function retryWithoutBrowser(project: Project, run: number, now: number): Project {
  const entry = Object.entries(project.chats).find(([, c]) => c.run === run);
  if (!entry) return project;
  const [name, chat] = entry;
  if (!isSilent(chat, now) || !chat.last || chat.ordered || chat.last.withoutBrowser) return project;
  const order = { ...resumeOrder(chat), withoutBrowser: true };
  const chats = { ...project.chats, [name]: { session: chat.session, steps: [], started: 0 } };
  const next = { ...project, chats, queue: [order, ...project.queue] };
  return say(next, 'koordo', YELLOW, t(
    `Restarting ${name} without the browser. Files have been kept.`,
    `Wznawiam pracę ${name} bez przeglądarki. Zapisane pliki zostają.`,
    `Reiniciando ${name} sin navegador. Se conservan los archivos.`,
  ), now);
}
