import { isFailure } from './posts.ts';
import { retryOrder } from './queue.ts';
import type { Account, Accounts, Agent, Config, Post, Project, Tool } from './types.ts';

// narzędzie nie zna już zapisanej sesji (np. wyczyszczona) albo Codex nie odczyta jej na innym koncie, więc kolejna wiadomość zaczyna nową
export const LOST_SESSION = /no conversation found|no saved session|(session|thread|conversation)\b.*not found|invalid_encrypted_content|encrypted content .*could not be/i;

/**
 * Zlecenie do ponowienia po błędzie. Nowsze błędy niosą je ze sobą; w starszych wpisach bierzemy ostatnią
 * wiadomość skierowaną do tego agenta („@Nazwa treść”), bez kontekstu sprawdzeń.
 */
// wyczerpany limit konta: „Ponów” u tego samego nic nie da do resetu
const LIMIT = /usage limit|rate limit|limit reached|hit your .{0,20}limit|quota|out of credits|credit balance|too many requests|try again at|resets? at/i;

/** Kto może przejąć zadanie po wyczerpanym limicie: każdy z zespołu w innym programie (ten sam program to to samo konto), także w innej roli. */
export function standIns(project: Project, post: Post): Agent[] {
  if (!isFailure(post) || !LIMIT.test(post.text)) return [];
  const name = retryOrder(project, post)?.to;
  const tool = project.config.agents.find((a) => a.name === name)?.tool;
  return name ? project.config.agents.filter((a) => a.name !== name && a.tool !== tool) : [];
}

/** Program, do którego trzeba się zalogować, żeby „Ponów” pod tym błędem miało sens. */
export function signInFor(project: Project, post: Post, accounts: Accounts): Tool | undefined {
  if (!post.retry && !isFailure(post)) return;
  const name = retryOrder(project, post)?.to;
  const tool = project.config.agents.find((a) => a.name === name)?.tool;
  return tool && signedOut(tool, accounts[tool]) ? tool : undefined;
}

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
