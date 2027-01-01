import { t } from '../i18n.ts';
import { clock, isFailure } from './posts.ts';
import { retryOrder } from './queue.ts';
import { type Account, type Accounts, type Agent, type Config, MUTED, type Post, type Project, RED, type Tool } from './types.ts';

// narzędzie nie zna już zapisanej sesji (np. wyczyszczona) albo Codex nie odczyta jej na innym koncie, więc kolejna wiadomość zaczyna nową
export const LOST_SESSION = /no conversation found|no saved session|(session|thread|conversation)\b.*not found|invalid_encrypted_content|encrypted content .*could not be/i;

/**
 * Zlecenie do ponowienia po błędzie. Nowsze błędy niosą je ze sobą; w starszych wpisach bierzemy ostatnią
 * wiadomość skierowaną do tego agenta („@Nazwa treść”), bez kontekstu sprawdzeń.
 */
// wyczerpany limit konta: „Ponów” u tego samego nic nie da do resetu
const LIMIT = /usage limit|rate limit|limit reached|hit your .{0,20}limit|quota|out of credits|credit balance|too many requests|try again at|resets? at/i;

/** Godzina odnowienia z komunikatu programu, w zapisie użytkownika: „3:02 AM” → „03:02”, „Dec 22nd, 2026 12:26 AM” → „22 gru, 00:26”. */
function resetTime(text: string): string | undefined {
  // ponytail: godzina w strefie tego komputera, bo programy podają ją lokalnie; nieznany zapis zostaje w szczegółach
  const [, month, day, hour, minute, half] = /(?:try again at|resets?(?: at)?)\s+(?:([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?,?(?: \d{4},?)?(?: at)? )?(\d{1,2})(?::(\d\d))?\s*([ap])m\b/i.exec(text) ?? [];
  if (!hour) return;
  const at = new Date(month ? `${month} ${day}, ${new Date().getFullYear()}` : Date.now());
  if (Number.isNaN(at.getTime())) return;
  at.setHours((Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0), Number(minute ?? 0));
  return (month ? at.toLocaleDateString(t('en-GB', 'pl-PL', 'es-ES'), { day: 'numeric', month: 'short' }) + ', ' : '') + clock(at.getTime());
}

/** Błąd wyczerpanego limitu, także już obsłużony (szary): czyj to limit i kiedy się odnowi. */
export function limitHit(post: Post): { name: string; resets?: string } | undefined {
  if (!isFailure(post) && !(post.color === MUTED && isFailure({ ...post, color: RED }))) return;
  return LIMIT.test(post.text) ? { name: post.text.split(': ')[0], resets: resetTime(post.text) } : undefined;
}

/** Kto może przejąć zadanie po limicie lub przerwaniu z zapisanym zleceniem: każdy z zespołu w innym programie (ten sam program to to samo konto), także w innej roli. */
export function standIns(project: Project, post: Post): Agent[] {
  if (!isFailure(post) || post.fix || (!post.retry?.resumed && !LIMIT.test(post.text))) return [];
  const name = retryOrder(project, post)?.to;
  // po zmianie składu zlecenie ma już kogoś innego, ale limit skończył się temu z komunikatu
  const spent = [name, post.text.split(': ')[0]];
  const tools = [...(post.cast ?? []), ...project.config.agents].filter((a) => spent.includes(a.name)).map((a) => a.tool);
  return name ? project.config.agents.filter((a) => !spent.includes(a.name) && !tools.includes(a.tool)) : [];
}

/** Program, do którego trzeba się zalogować, żeby „Ponów” pod tym błędem miało sens. */
export function signInFor(project: Project, post: Post, accounts: Accounts): Tool | undefined {
  if (!post.retry && !isFailure(post)) return;
  const name = retryOrder(project, post)?.to;
  const tool = project.config.agents.find((a) => a.name === name)?.tool;
  return tool && signedOut(tool, accounts[tool]) ? tool : undefined;
}

/** Codex odmówił obrazu, bo darmowy plan ChatGPT nie daje mu generatora; nazwa narzędzia jest ta sama w każdym języku odpowiedzi. */
export const noImagesOnFree = (post: Post, accounts: Accounts) =>
  post.tool === 'codex' && accounts.codex?.plan === 'free' && !post.images?.length && /\bimage_?gen(eration)?\b/i.test(post.text);

/** Zainstalowany, ale bez logowania; lokalne modele się nie logują. */
export const signedOut = (tool: Tool, account?: Account) => tool !== 'ollama' && tool !== 'llamacpp' && !!account && !account.loggedIn && !account.missing;

/** Model wybrany dla agenta OpenCode, do którego żaden połączony dostawca nie daje dostępu; praca z nim skończy się błędem. */
export const modelGone = (agent: Agent, account?: Account) =>
  agent.tool === 'opencode' && !!agent.model && !!account?.loggedIn && account.models.length > 0 && !account.models.some((m) => m.id === agent.model);

/** Pole formularza dostawcy OpenCode, takie jak podaje je jego serwer. */
export type Field = { key: string; type: string; title?: string; description?: string; placeholder?: string; required?: boolean; hidden?: boolean; custom?: boolean; default?: unknown;
  options?: { value: string; label: string }[]; when?: { key: string; op: 'eq' | 'neq'; value: unknown }[] };
export type FormValues = Record<string, string>;

const activeFields = (form: Field[], values: FormValues) =>
  form.filter((f) => (f.when ?? []).every((w) => {
    const now = values[w.key] ?? form.find((x) => x.key === w.key)?.default;
    return (String(now ?? '') === String(w.value)) === (w.op === 'eq');
  }));
export const shownFields = (form: Field[], values: FormValues) => activeFields(form, values).filter((f) => !f.hidden);

/** Odpowiedź dla serwera OpenCode: także ukryte pola z wartością domyślną; puste zostają pominięte. */
export function formAnswer(form: Field[], values: FormValues): Record<string, unknown> | null {
  const answer: Record<string, unknown> = {};
  for (const f of activeFields(form, values)) {
    const value = values[f.key]?.trim() ?? f.default ?? (f.type === 'boolean' ? false : '');
    if (value === '') continue;
    answer[f.key] = f.type === 'number' || f.type === 'integer' ? Number(value) : f.type === 'boolean' ? String(value) === 'true' : value;
  }
  return form.length ? answer : null;
}

const findModel = (accounts: Accounts, tool: Tool, id: string) => accounts[tool]?.models.find((m) => m.id === id);

export const modelLabel = (accounts: Accounts, agent: Agent) =>
  (findModel(accounts, agent.tool, agent.model)?.label ?? agent.model).split('/').pop() ?? '';

/** Poziomy wysiłku modelu, a gdy go nie znamy (np. „domyślny”), typowe dla narzędzia. */
export function effortsFor(accounts: Accounts, tool: Tool, model: string): string[] {
  const known = findModel(accounts, tool, model);
  if (known) return known.efforts;
  // w OpenCode wysiłek dokleja się do nazwy modelu, więc bez modelu go nie ma; w Antigravity jest częścią nazwy modelu, a Qwen go nie przyjmuje
  if (tool === 'opencode' || tool === 'agy' || tool === 'qwen' || tool === 'cursor' || tool === 'ollama' || tool === 'llamacpp') return [];
  return tool === 'claude' ? ['low', 'medium', 'high', 'xhigh', 'max'] : ['low', 'medium', 'high', 'xhigh'];
}

export const defaultEffort = (efforts: string[]) => (efforts.includes('medium') ? 'medium' : efforts[0]);

/** Inny model dla agenta; wysiłek, którego nowy model nie zna, wraca do domyślnego. */
export function switchModel(accounts: Accounts, agent: Agent, model: string): Agent {
  const efforts = effortsFor(accounts, agent.tool, model);
  return { ...agent, model, effort: efforts.includes(agent.effort) ? agent.effort : agent.tool === 'agy' && efforts.length ? defaultEffort(efforts) : '' };
}

/** Czyści zapisany wysiłek, którego model nie przyjmuje (narzędzie odrzuciłoby wiadomość). */
export function dropWrongEfforts(config: Config, accounts: Accounts): Config {
  const agents = config.agents.map((agent) => {
    const model = findModel(accounts, agent.tool, agent.model);
    // zapisane przed scaleniem poziomów Antigravity: „model-high” to model z wysiłkiem high
    const [, base, level] = (agent.tool === 'agy' && !model && /^(.+)-(none|low|medium|high|xhigh|max)$/.exec(agent.model)) || [];
    if (base && findModel(accounts, 'agy', base)?.efforts.includes(level)) return { ...agent, model: base, effort: level };
    // Antigravity nie ma „domyślnego” wysiłku: nazwa modelu bez poziomu nie istnieje
    if (agent.tool === 'agy' && model?.efforts.length && !model.efforts.includes(agent.effort)) return { ...agent, effort: defaultEffort(model.efforts) };
    return agent.effort && model && !model.efforts.includes(agent.effort) ? { ...agent, effort: '' } : agent;
  });
  return agents.some((a, i) => a !== config.agents[i]) ? { ...config, agents } : config;
}
