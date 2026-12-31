import { t } from '../i18n.ts';
import { readProgress } from '../reviewReport.ts';
import { cleanFacts, learned } from '../memory.ts';
import { LOST_SESSION } from './accounts.ts';
import { folderKey } from './folders.ts';
import { aside, agentColor, mentionedFolders, say } from './posts.ts';
import { resumeOrder } from './projects.ts';
import { leads, mentioned } from './prompts.ts';
import { reviewed, settle } from './review.ts';
import { findAgent, guardianOf, isRole } from './team.ts';
import { type AgentEvent, type Chat, type Commit, type Config, type Job, type Kind, type Note, type Project, RED, type State, type Subagent, YELLOW } from './types.ts';

// blok dla programu, o który prosi instrukcja w engine.rs
// Małe modele (Ollama) piszą „json” zamiast „koordo” i wrzucają kilka obiektów do jednego bloku
const BLOCK = /```(koordo|json)[ \t]*\r?\n([\s\S]*?)\r?\n```/g;
const KEYS = ['zlec', 'pomysly', 'zadania', 'decyzje', 'commit', 'uruchom', 'usun', 'wiedza', 'wynik'];

/** Obiekty z bloku. Zwykły „json” liczy się tylko wtedy, gdy ma same klucze protokołu; inaczej to treść odpowiedzi. */
function blockData(fence: string, body: string): Record<string, any>[] {
  let list: any;
  try {
    list = [JSON.parse(body)];
  } catch {
    // „słowo" z prostym cudzysłowem na końcu rozcina napis w JSON, a po polsku modele piszą tak często
    const quoted = body.trim().replace(/„([^"„”\\\n]*)"/g, '„$1”');
    list = JSON.parse(`[${quoted.replace(/\}\s*\n\s*\{/g, '},{')}]`);
  }
  const ours = (data: object) => Object.keys(data).every((key) => KEYS.includes(key));
  if (fence === 'json' && !list.every((data: unknown) => data && typeof data === 'object' && Object.keys(data).length && ours(data))) throw new Error('not a protocol block');
  return list;
}

/** Ponowne wpisanie ścieżki włącza folder, który wcześniej wyłączyłeś. */
export const reopened = (config: Config, text: string): Config => {
  if (!config.closed?.length) return config;
  const named = mentionedFolders([], text).map(folderKey);
  return { ...config, closed: config.closed.filter((key) => !named.includes(key)) };
};

/** Wyjmuje z odpowiedzi to, co ma trafić na kanały. Niezrozumiały blok zostaje w tekście. */
export function sortOut(text: string, by: string, now: number): { text: string; notes: Note[]; orders: { to: string; text: string; title?: string }[]; commit?: string; facts: string[]; result?: string; broken: boolean } {
  const notes: Note[] = [];
  let orders: { to: string; text: string; title?: string }[] = [];
  let commit: string | undefined;
  const facts: string[] = [];
  let result: string | undefined;
  let broken = false;
  const add = (kind: Kind, value: unknown, options?: unknown) => {
    if (typeof value !== 'string' || !value.trim()) return;
    const list = Array.isArray(options) ? options.filter((o): o is string => typeof o === 'string' && !!o.trim()) : undefined;
    notes.push({ id: `${now}-${notes.length}`, kind, text: value.trim(), by, options: list });
  };
  const rest = text.replace(BLOCK, (block, fence, json) => {
    try {
      for (const data of blockData(fence, json)) {
        for (const idea of data.pomysly ?? []) add('idea', idea);
        for (const task of data.zadania ?? []) add('task', task);
        for (const d of data.decyzje ?? []) add('decision', d?.pytanie, d?.opcje);
        if (typeof data.commit === 'string') commit = data.commit.replace(/\s+/g, ' ').trim().slice(0, 100) || commit;
        facts.push(...cleanFacts(data.wiedza));
        if (typeof data.wynik === 'string') result = data.wynik.replace(/\s+/g, ' ').trim().slice(0, 240) || result;
        const wanted = [data.zlec ?? []].flat().flatMap(({ komu, zadanie, tytul }) => (typeof komu === 'string' && typeof zadanie === 'string' && zadanie.trim() ? [{ to: komu, text: zadanie.trim(), ...(typeof tytul === 'string' && tytul.trim() && { title: tytul.replace(/\s+/g, ' ').trim().slice(0, 100) }) }] : []));
        if (wanted.length) orders = wanted;
      }
      return '';
    } catch {
      broken ||= json.includes('"zlec"');
      return block;
    }
  });
  return { text: rest.trim(), notes, orders, commit, facts, result, broken };
}

/** Kolejny opis tego samego zadania (poprawka albo recenzent, który czytał różnicę) zastępuje poprzedni. */
function noteCommit(project: Project, task: string, text: string): Project {
  const others = (project.commits ?? []).filter((c) => c.task !== task);
  return { ...project, commits: [...others, { task, text }].slice(-20) };
}

/** Propozycja na kartę GitHub: tytuł z ostatniej zmiany, a pod nim wszystkie, gdy jest ich więcej. */
export function commitMessage(commits: Commit[] | undefined, files: string[]): string {
  const texts = [...new Set((commits ?? []).map((c) => c.text))];
  if (texts.length > 1) return `${texts.at(-1)}\n\n${texts.map((text) => `- ${text}`).join('\n')}`;
  if (texts.length) return texts[0];
  const names = files.map((f) => f.split('/').pop());
  return names.length ? `Update ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` : '';
}

/** Pytanie w treści wiadomości; czat pokazuje je jako kartę i wycina ten wiersz. */
export const askedLine = (n: Note) => `❓ ${n.text}${n.options?.length ? ` (${n.options.join(' / ')})` : ''}`;

function reply(project: Project, name: string, raw: string, now: number): Project {
  const { text, notes } = sortOut(raw, name, now);
  const fresh = notes.filter((n) => !project.notes.some((old) => old.kind === n.kind && old.text === n.text));
  const count = (kind: Kind) => fresh.filter((n) => n.kind === kind).length;
  const filed = ([['idea', t('ideas', 'pomysły', 'ideas')], ['task', t('build', 'budowa', 'desarrollo')], ['decision', t('decisions', 'decyzje', 'decisiones')]] as const)
    .flatMap(([kind, channel]) => (count(kind) ? [`${channel}: ${count(kind)}`] : []))
    .join(' · ');
  // decyzja zostaje też w rozmowie, żeby można było odpowiedzieć od razu; #decyzje to historia budowy
  const asked = fresh.filter((n) => n.kind === 'decision').map(askedLine);
  const said = say(project, name, agentColor(project.config, name), [text, ...asked].filter(Boolean).join('\n\n'), now);
  if (!fresh.length) return said;
  const ids = fresh.filter((n) => n.kind === 'decision').map((n) => n.id);
  const posts = [...said.posts.slice(0, -1), { ...said.posts.at(-1)!, filed, ...(ids.length && { asked: ids }) }];
  return { ...said, posts, notes: [...project.notes, ...fresh] };
}

/** Skleja nowinę o podagencie z tym, co o nim wiadomo; czas pracy liczy okno. */
export function withSubagent(list: Subagent[] = [], data: Partial<Subagent> & { id: string }, now: number): Subagent[] {
  const old = list.find((x) => x.id === data.id);
  // nowina o kimś, kto już trafił do odpowiedzi albo jeszcze się nie przedstawił
  if (!old && data.title === undefined) return list;
  const next: Subagent = { title: '', state: 'working', started: now, ...old, ...data };
  if (next.state === 'working') delete next.ended;
  else next.ended ??= now;
  return old ? list.map((x) => (x === old ? next : x)) : [...list, next];
}

/** Dopina podagentów do ostatniej odpowiedzi agenta, tak jak kroki. */
function keepSubagents(project: Project, name: string, list: Subagent[]): Project {
  const at = project.posts.map((p) => p.author).lastIndexOf(name);
  if (at < 0 || !list.length) return project;
  return { ...project, posts: project.posts.map((p, i) => (i === at ? { ...p, subagents: [...(p.subagents ?? []), ...list] } : p)) };
}

const errorSaid = (error: string) => `${t('Error', 'Błąd', 'Error')}: ${error}`;
export const report = (from: string, text: string) => `${t('Report from', 'Raport od', 'Informe de')} ${from}:\n${text}`;

/**
 * Claude i inni zapowiadają zdaniem, co zaraz zrobią. Gdy po takiej wiadomości rusza kolejny krok, nie była odpowiedzią,
 * więc wraca z całą swoją listą do kroków, a czat pokazuje ją jako tekst nad krokami, które zapowiada. Dłuższe wypowiedzi, pytania i odłożone rzeczy zostają w czacie.
 * ponytail: tylko gdy to ostatni wpis; słowo kogoś innego po drodze zostawia ją w czacie, bo numery wpisów są w użyciu
 */
function foldAside(project: Project, name: string): Project {
  const chat = project.chats[name];
  const post = project.posts.at(-1);
  if (!post || !chat.said || chat.ordered || chat.steps.length || post.author !== name || post.text !== chat.said) return project;
  if (post.filed || post.review || (post.created ?? 0) < chat.started || post.text.length > 400 || /\n|\?$/.test(post.text)) return project;
  const subagents = [...(post.subagents ?? []), ...(chat.subagents ?? [])];
  const steps = [...(post.steps ?? []), aside(post.text)];
  return { ...project, posts: project.posts.slice(0, -1), chats: { ...project.chats, [name]: { ...chat, steps, ...(subagents.length && { subagents }) } } };
}

/** Praca skończyła się bez dalszych słów: ostatnie zdanie jest jednak odpowiedzią i wraca do czatu. */
export function unfoldAside(project: Project, name: string, now: number): Project {
  const chat = project.chats[name];
  const at = chat.said ? chat.steps.lastIndexOf(aside(chat.said)) : -1;
  if (at < 0) return project;
  const said = say(project, name, agentColor(project.config, name), chat.said!, now);
  const steps = chat.steps.filter((_, i) => i !== at);
  const posts = steps.length ? [...said.posts.slice(0, -1), { ...said.posts.at(-1)!, steps }] : said.posts;
  return { ...said, posts, chats: { ...said.chats, [name]: { ...chat, steps: [] } } };
}

/** Zużycie całej pracy trafia do jej ostatniej odpowiedzi. */
function withTokens(project: Project, name: string): Project {
  const { tokens, started } = project.chats[name];
  const mine = project.posts.filter((x) => x.author === name && (x.created ?? 0) >= started).at(-1);
  return tokens && mine ? { ...project, posts: project.posts.map((x) => (x === mine ? { ...x, tokens } : x)) } : project;
}

/** Obrazy z pracy zostają przy jej ostatniej odpowiedzi, chyba że agent sam pokazał w niej wszystkie. */
function withPictures(project: Project, name: string, now: number): Project {
  const { images, started } = project.chats[name];
  if (!images?.length) return project;
  const answered = project.posts.some((x) => x.author === name && (x.created ?? 0) >= started);
  const said = answered ? project : say(project, name, agentColor(project.config, name), '', now);
  const at = said.posts.map((x) => x.author).lastIndexOf(name);
  if (said.posts[at].text.split('![').length > images.length) return said;
  return { ...said, posts: said.posts.map((x, i) => (i === at ? { ...x, images: [...(x.images ?? []), ...images] } : x)) };
}

/** Zdarzenie z działającego agenta. Nieznany numer (zatrzymany, usunięty) jest ignorowany. */
export function applyEvent(state: State, event: AgentEvent, now: number): State {
  const projects = state.projects.map((before) => {
    const name = Object.keys(before.chats).find((key) => before.chats[key].run === event.run);
    if (name === undefined) return before;
    const project = event.kind === 'activity' ? foldAside(before, name) : event.kind === 'done' ? withTokens(withPictures(unfoldAside(before, name, now), name, now), name) : event.kind === 'error' ? unfoldAside(before, name, now) : before;
    const chat = project.chats[name];
    const update = (change: Partial<Chat>) => ({ ...project, chats: { ...project.chats, [name]: {
      ...chat, ...change, lastProgressAt: event.kind === 'worktree' ? chat.lastProgressAt : now,
    } } });
    switch (event.kind) {
      case 'worktree': {
        const next = update({ worktree: event.data, orderPost: undefined });
        const index = chat.orderPost;
        if (index === undefined || !project.posts[index]?.text.startsWith(`@${name} `)) return next;
        const posts = project.posts.slice();
        posts[index] = { ...posts[index], worktree: event.data };
        return { ...next, posts };
      }
      case 'session':
        return update({ session: event.data });
      case 'activity':
        return update({ steps: [...chat.steps, event.data], ...(chat.live !== undefined && { live: '' }) });
      case 'live':
        return update({ live: event.data });
      case 'image':
        return update({ images: [...(chat.images ?? []), event.data] });
      case 'usage':
        return update({ tokens: event.data });
      case 'sub':
        return update({ subagents: withSubagent(chat.subagents, event.data, now) });
      case 'note':
        // słowo od samego programu, np. co usunął na prośbę agenta
        return say(project, 'koordo', YELLOW, event.data, now);
      case 'done': {
        // kto nie zdążył skończyć przed agentem, ten już nie pracuje
        const cut = (chat.subagents ?? []).map((x): Subagent => (x.state === 'working' ? { ...x, state: 'failed', ended: now } : x));
        let next = keepSubagents(update({ run: undefined, steps: [], images: undefined, subagents: undefined, live: undefined, tokens: undefined, job: undefined, worktree: undefined, orderPost: undefined }), name, cut);
        const { job } = chat;
        const good = !chat.failed;
        const began = job?.since ?? chat.started;
        // zapytał i czeka: bez sprawdzeń i raportu, bo koordynator zapytałby o to samo i zlecił pracę drugi raz
        const asked = job && !job.review && good && chat.said !== undefined ? next.posts.filter((p) => p.author === name).at(-1)?.asked : undefined;
        if (asked) {
          const parked: Job = { ...job!, batch: undefined, since: began };
          return settle({ ...next, notes: next.notes.map((n) => (asked.includes(n.id) ? { ...n, job: parked } : n)) });
        }
        if (job?.batch && !job.review) {
          // zmiany liczymy od pierwszego z nich, także gdy skończył błędem i nie ma czego zgłaszać
          const pool = next.batch;
          const first = !pool || began < pool.since;
          next = { ...next, batch: { id: job.batch, since: first ? began : pool.since, run: first ? event.run : pool.run, failed: pool?.failed || !good, jobs: [...(pool?.jobs ?? []), ...(good ? [{ ...job, said: chat.said }] : [])] } };
          if (good) return settle(next);
        }
        if (job && good) {
          if (job.review) return reviewed(next, job, chat.said ?? '', now, name, chat.last, chat.worktree);
          // raport poczeka, aż praca przejdzie sprawdzenia
          return { ...next, checking: { run: event.run, since: began, job: { ...job, said: chat.said } } };
        }
        if (!chat.boss) return settle(next);
        const text = report(name, chat.said || t('Finished without a description.', 'Koniec pracy bez opisu.', 'Terminó sin descripción.'));
        return settle({ ...next, queue: [...next.queue, { from: name, to: chat.boss, text, left: chat.left ?? 0, report: true, ...(chat.last?.helps && { solo: chat.last.helps }) }] });
      }
      case 'text':
        // kroki sprzed tej wiadomości są już za nami
        {
        const progress = chat.job?.review ? readProgress(event.data, chat.job.findings) : undefined;
        const raw = progress?.text ?? event.data;
        let job = progress && chat.job ? { ...chat.job, findings: progress.findings } : chat.job;
        if (progress && !raw) return update({ job });
        const { text, orders, commit, facts, result, broken } = sortOut(raw, name, now);
        // recenzent tylko ocenia, a strażnik widzi prywatne dane: ich słowa nie trafiają do pamięci
        const teaches = facts.length > 0 && !job?.review && guardianOf(project.config)?.name !== name;
        if (teaches && job) job = { ...job, learned: [...(job.learned ?? []), ...facts] };
        if (progress && !text && commit) return { ...update({ job }), commits: [{ task: chat.job!.task, text: commit }] };
        let said = reply(update({ job, steps: [], said: text, lastCommentAt: text ? now : chat.lastCommentAt }), name, raw, now);
        if (teaches && !job) said = learned(said, facts);
        if (result && job?.note && !job.review) said = { ...said, notes: said.notes.map((n) => (n.id === job!.note ? { ...n, result } : n)) };
        // recenzent widzi całą niewysłaną różnicę, więc jego jedno zdanie zastępuje listę
        if (commit) said = chat.job?.review ? { ...said, commits: [{ task: chat.job.task, text: commit }] } : noteCommit(said, chat.job?.task ?? commit, commit);
        // zrobione kroki zostają przy odpowiedzi, którą poprzedziły
        if (chat.steps.length) said = { ...said, posts: [...said.posts.slice(0, -1), { ...said.posts.at(-1)!, steps: chat.steps }] };
        // kto jeszcze pracuje, zostaje na żywo i trafi do następnej odpowiedzi
        const finished = chat.subagents?.filter((x) => x.state !== 'working') ?? [];
        if (finished.length) {
          said = keepSubagents(said, name, finished);
          said = { ...said, chats: { ...said.chats, [name]: { ...said.chats[name], subagents: chat.subagents!.filter((x) => x.state === 'working') } } };
        }
        const { config } = said;
        const solo = chat.last?.solo;
        // solo zleca tylko osobom oznaczonym w Twojej wiadomości, a raport nie pozwala zlecać dalej
        const helpers = solo && chat.last?.mine ? mentioned(config, name, chat.last.text) : [];
        if (chat.ordered || chat.last?.helps || (solo ? !helpers.length : !leads(config, name))) return said;
        // zepsuty blok nie może zatrzymać pracy po cichu: wraca do zlecającego
        if (broken && !orders.length) {
          const warn = t(`The task from ${name} could not be read (broken JSON).`, `Nie udało się odczytać zlecenia od ${name} (zepsuty JSON).`, `No se pudo leer la tarea de ${name} (JSON roto).`);
          const bounce = t('[koordo: your "koordo" block is not valid JSON, so nobody got the task. Send the block again. Escape every " inside the text as \\", or use single quotes.]', '[koordo: Twój blok "koordo" nie jest poprawnym JSON-em, więc nikt nie dostał zadania. Wyślij blok jeszcze raz. Każdy znak " w treści zapisz jako \\" albo użyj apostrofów.]', '[koordo: tu bloque "koordo" no es un JSON válido, así que nadie recibió la tarea. Envíalo otra vez. Escapa cada " del texto como \\" o usa comillas simples.]');
          const back = chat.left ? { ...said, queue: [...said.queue, { from: 'koordo', to: name, text: bounce, left: chat.left - 1 }] } : said;
          return say(back, 'koordo', YELLOW, warn, now);
        }
        if (!orders.length) return said;
        if (solo) {
          const handed = orders.flatMap((o) => {
            const to = findAgent(helpers, o.to);
            return to ? [{ from: name, to: to.name, text: o.text, left: 0, helps: solo, ...(o.title && { title: o.title }) }] : [];
          });
          if (!handed.length) return said;
          return { ...said, queue: [...said.queue, ...handed], chats: { ...said.chats, [name]: { ...said.chats[name], ordered: true } } };
        }
        const found = orders.map((order) => ({ ...order, target: findAgent(config.agents.filter((a) => a.name !== name), order.to) }));
        const order = found.find((o) => !o.target);
        if (order) {
          const team = config.agents.filter((a) => a.name !== name).map((a) => `${a.name} (${a.role || a.tool})`).join(', ');
          const warn = t(`${name} tried to hand off to "${order.to}", but nobody matches. Team: ${team}.`, `${name} chciał zlecić pracę „${order.to}”, ale nikt taki nie pasuje. Zespół: ${team}.`, `${name} intentó pasar la tarea a "${order.to}", pero no coincide nadie. Equipo: ${team}.`);
          const bounce = t(`[koordo: nobody matches "${order.to}". Your team: ${team}. Hand it over again, with "komu" set to one of these names.]`, `[koordo: nikt nie pasuje do „${order.to}”. Twój zespół: ${team}. Zleć jeszcze raz, w polu "komu" wpisz jedną z tych nazw.]`, `[koordo: nadie coincide con "${order.to}". Tu equipo: ${team}. Pásala de nuevo, con "komu" igual a uno de estos nombres.]`);
          const back = chat.left ? { ...said, queue: [...said.queue, { from: 'koordo', to: name, text: bounce, left: chat.left - 1 }] } : said;
          return say(back, 'koordo', YELLOW, warn, now);
        }
        if (!chat.left) return say(said, 'koordo', YELLOW, t('The hand-off limit is used up. Write if they should go on.', 'Limit zleceń wyczerpany. Napisz, jeśli mają działać dalej.', 'Se agotó el límite de traspasos. Escribe si deben continuar.'), now);
        const coding = found.filter((o) => isRole(o.target!.role, 'programmer'));
        const batch = new Set(coding.map((o) => o.target!.name)).size > 1 ? now : undefined;
        const others = t(
          'Other programmers are working in this folder at the same time: change only the files your task needs.',
          'W tym folderze pracują naraz inni programiści: zmieniaj tylko pliki potrzebne do Twojego zadania.',
          'Otros programadores trabajan en esta carpeta al mismo tiempo: cambia solo los archivos que tu tarea necesite.',
        );
        const handed = found.map((o) => {
          const shared = batch !== undefined && coding.includes(o);
          return { from: name, to: o.target!.name, text: shared ? `${o.text}\n\n${others}` : o.text, left: chat.left! - 1, ...(o.title && { title: o.title }), ...(chat.note && { note: chat.note }), ...(shared && { batch }) };
        });
        return {
          ...said,
          queue: [...said.queue, ...handed],
          chats: { ...said.chats, [name]: { ...said.chats[name], ordered: true } },
        };
      }
      case 'error':
{
        const failed = say(update({ failed: true, steps: [], said: errorSaid(event.data), ...(LOST_SESSION.test(event.data) && { session: undefined }) }), 'koordo', RED, `${name}: ${event.data}`, now);
        if (chat.steps.length) failed.posts[failed.posts.length - 1].steps = chat.steps;
        if (chat.last) failed.posts[failed.posts.length - 1].retry = resumeOrder(chat);
        return failed;
      }
    }
  });
  return { ...state, projects };
}
