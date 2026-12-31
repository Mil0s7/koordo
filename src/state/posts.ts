import { t } from '../i18n.ts';
import { reopened } from './answers.ts';
import { folderKey } from './folders.ts';
import { topicOf } from './projects.ts';
import { soloAgent } from './prompts.ts';
import { type Chat, type Config, livePost, ME, MUTED, type Note, type Post, type Project, RED, ROLE_COLORS, type Reply, type Tool } from './types.ts';

export function agentColor(config: Config, name: string): string {
  const role = config.agents.find((a) => a.name === name)?.role;
  const index = config.roles.findIndex((r) => r.name === role);
  return index < 0 ? MUTED : ROLE_COLORS[index % ROLE_COLORS.length];
}

export type HourFormat = 'auto' | '12' | '24';

// node (tests) has no localStorage; „auto” means the locale decides
const savedHourFormat = globalThis.localStorage?.getItem('hourFormat');
export let hourFormat: HourFormat = savedHourFormat === '12' || savedHourFormat === '24' ? savedHourFormat : 'auto';

export function setHourFormat(next: HourFormat) {
  hourFormat = next;
  globalThis.localStorage?.setItem('hourFormat', next);
}

export const clock = (at: number) =>
  new Date(at).toLocaleTimeString(t('en-GB', 'pl-PL', 'es-ES'), { hour: '2-digit', minute: '2-digit', ...(hourFormat !== 'auto' && { hour12: hourFormat === '12' }) });

/** „12 s”, „2 min 5 s”. */
export const duration = (seconds: number) =>
  seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

/** Początek bieżącego etapu pracy agenta. */
export const pendingSince = (chat: Chat) => chat.lastCommentAt ?? chat.started;

/** Aktywna praca jest pod wypowiedziami zespołu, ale przed następną wiadomością użytkownika. */
export function pendingIndex(posts: Post[], chat: Chat): number {
  let index = posts.length;
  const since = pendingSince(chat);
  for (let i = posts.length - 1; i >= 0; i--) {
    if ((posts[i].created ?? 0) <= since) break;
    if (posts[i].author === ME) index = i;
  }
  return index;
}

export function say(project: Project, author: string, color: string, text: string, now: number): Project {
  const agent = project.config.agents.find((a) => a.name === author);
  const tool = agent?.tool;
  const chat = project.chats[author];
  // znak starej wiadomości ma zostać przy modelu, który ją napisał
  const model = tool === 'opencode' ? soloAgent(agent!, chat?.last?.solo).model : undefined;
  const took = chat ? Math.floor((now - chat.started) / 1000) : undefined;
  return { ...project, topic: project.topic ?? (author === ME ? topicOf(text, project.config.agents) : undefined), config: author === ME ? reopened(project.config, text) : project.config, posts: [...project.posts, { [livePost]: {}, author, color, text, tool, ...(model && { model }), time: clock(now), created: now, took, worktree: chat?.worktree }] };
}

/** Błąd agenta od programu: „Nazwa: komunikat”. */
export const isFailure = (post: Post) => post.author === 'koordo' && post.color === RED && /^[^:\n]{1,40}: /.test(post.text) && !post.text.startsWith('✗ Sentry');

const SHARED = '📁';

/** Odpowiedź na pytanie agenta. Znak folderu dostaje tylko własna, ze ścieżką; opcję napisał agent, więc jej kliknięcie niczego nie otwiera. */
export const answerText = (note: Note, text: string): string => {
  const plain = text.replaceAll(SHARED, '').trim();
  return !note.options?.includes(text) && mentionedFolders([], plain).length ? `${plain} ${SHARED}` : plain;
};

/**
 * Foldery, które wskazałeś w swoich wiadomościach (ze spacjami: w cudzysłowie). Agent dostaje je do odczytu.
 * Odpowiedź na decyzję cytuje pytanie agenta, więc mógłby sam sobie otworzyć folder: liczy się tylko to, co po cytacie wpisałeś własnymi słowami (`answerText`).
 */
export function mentionedFolders(posts: Post[], text: string): string[] {
  const mine = [...posts.filter((p) => p.author === ME).map((p) => p.text), text];
  const found = mine
    .map((m) => {
      if (!/^(@.+? )?(Decyzja w sprawie „|Decision on “|Decisión sobre “)/.test(m)) return m;
      const own = m.slice(m.lastIndexOf('”: ') + 3);
      return own.includes(SHARED) ? own : '';
    })
    .flatMap((t) => [...t.matchAll(/"([A-Za-z]:[\\/][^"\n]+)"|\b[A-Za-z]:[\\/][^\s"'`<>|*?]*/g)])
    .map((m) => m[1] ?? m[0].replace(/[.,;:!)\]”]+$/, ''));
  return [...new Map(found.map((dir) => [folderKey(dir), dir])).values()];
}

/** Obraz zapisany z czatu (`save_image`); pozostałe załączniki leżą w `.koordo/files`. */
export const isShot = (path: string) => /[\\/]obrazy[\\/][^\\/]+$/.test(path);

export const withImages = (prompt: string, attached: string[]): string => {
  const files = attached.filter((path) => !isShot(path));
  const all = withShots(prompt, attached.filter(isShot));
  return files.length ? `${all}\n\n${t('Attached files, read them before you answer:', 'Załączone pliki, przeczytaj je przed odpowiedzią:', 'Archivos adjuntos, léelos antes de responder:')}\n${files.join('\n')}`.trim() : all;
};

const withShots = (prompt: string, images: string[]) =>
  images.length ? `${prompt}\n\n${t('Attached images, look at them before you answer:', 'Załączone obrazy, obejrzyj je przed odpowiedzią:', 'Imágenes adjuntas, míralas antes de responder:')}\n${images.join('\n')}`.trim() : prompt;

/** Odpowiadasz na konkretną wiadomość: agent dostaje jej treść, bo cudzych wiadomości sam nie widzi. */
export const withReply = (prompt: string, reply?: Reply) =>
  reply ? `${t('The user replies to this message from', 'Użytkownik odpowiada na tę wiadomość od', 'El usuario responde a este mensaje de')} ${reply.author === ME ? t('themselves', 'siebie', 'sí mismo') : reply.author}:\n"""\n${reply.text}\n"""\n\n${prompt}` : prompt;

export const isSilent = (chat: Chat, now: number) =>
  chat.run !== undefined && now - (chat.lastProgressAt ?? chat.started) >= 300_000;

/** Na czym agent mógł stanąć, sądząc po bieżącym kroku. Końca polecenia programy nie zgłaszają, więc `command` nie znaczy, że ono nadal działa. */
export const waitsOn = (step: string): 'browser' | 'command' | 'background' | undefined => {
  // napisy z `step` w engine.rs
  if (/^(?:Waits for a background task|Czeka na zadanie w tle|Espera una tarea en segundo plano)$/.test(step)) return 'background';
  const command = /^(?:Runs|Uruchamia|Ejecuta): /.test(step);
  if (command ? /\b(?:playwright|agent-browser)\b/.test(step) : /^(?:koordo_)?(?:browser|playwright|claude-in-chrome): /.test(step)) return 'browser';
  return command ? 'command' : undefined;
};

/** Treść myśli z wiersza na żywo; `undefined`, gdy agent robi coś innego. */
export const thought = (step: string) => /^(?:Thinks|Myśli|Piensa): ([\s\S]+)$/.exec(step)?.[1];

/** Zdanie agenta schowane na liście kroków; pusty wiersz na początku odróżnia je od nazwy narzędzia. */
export const aside = (text: string) => `\n${text}`;

/** Kroki podzielone zdaniami agenta: co powiedział i co potem zrobił. */
export function stepGroups(steps: string[]): { said?: string; steps: string[] }[] {
  const groups: { said?: string; steps: string[] }[] = [];
  for (const step of steps) {
    if (step.startsWith('\n')) groups.push({ said: step.slice(1), steps: [] });
    else if (groups.length) groups.at(-1)!.steps.push(step);
    else groups.push({ steps: [step] });
  }
  return groups;
}

/** Co agent już zrobił i co robi teraz. OpenCode (a przez niego modele lokalne) zgłasza narzędzie dopiero po jego zakończeniu. */
export function liveSteps(tool: Tool, steps: string[], live?: string): { done: string[]; now: string } {
  // `live` to słowo z serwera OpenCode; pusty napis: właśnie zaczął krok, który jest ostatni na liście
  if (live) return { done: steps, now: live };
  // bez kroków: agent już odpowiedział, a jeszcze nie zgłosił końca
  if (live === '' && steps.length) return { done: steps.slice(0, -1), now: steps.at(-1)! };
  const after = tool === 'opencode' || tool === 'ollama' || tool === 'llamacpp';
  if (after && steps.length) return { done: steps, now: t('Thinking or writing code…', 'Myśli albo pisze kod…', 'Pensando o escribiendo código…') };
  return { done: steps.slice(0, -1), now: steps.at(-1) ?? t('Thinking…', 'Myśli…', 'Pensando…') };
}
