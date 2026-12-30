import type { AgentEvent, Tokens, Tool } from './state/types.ts';

export const services = ['general', 'cloud', 'vercel', 'netlify', 'sentry', 'railway', 'resend', 'stripe', 'magic', 'neon', 'supabase', 'gitlab', 'github', 'roblox', 'blender', 'gcloud', 'oauth'] as const;
import { failureReason } from './failureReason.ts';
type Service = typeof services[number];
export type Feedback = 'feedback_steps' | 'feedback_card' | 'feedback_confusing' | 'feedback_missing' | 'feedback_slow';
/** How the task was started. */
export type Setup = { model: string | null; effort: string | null; mode: 'solo' | 'team' | null; resumed: boolean | null };
type Measured = Setup & {
  start_ms: number | null;
  tokens_input: number | null; tokens_read: number | null; tokens_write: number | null; tokens_output: number | null;
};
export type Insight = Measured & {
  service: Service; agent: Tool | null; signals: string[]; steps: number;
  card: boolean | null; first_ms: number | null; duration_ms: number;
};

function serviceOf(text: string): Service {
  const match = /\b(cloudflare|google cloud|vercel|netlify|sentry|railway|resend|stripe|magic|neon|supabase|gitlab|github|roblox|blender|gcloud|oauth)\b/i.exec(text)?.[0].toLowerCase();
  return match === 'cloudflare' ? 'cloud' : match === 'google cloud' ? 'gcloud' : (match as Service) ?? 'general';
}

const unknown: Setup = { model: null, effort: null, mode: null, resumed: null };

/** Names of local models can be file paths, so they never leave the computer. */
export function setupOf(tool: Tool, model: string, effort: string, solo: boolean, resumed: boolean): Setup {
  const name = model.trim();
  return {
    model: tool === 'ollama' || tool === 'llamacpp' ? 'local' : !name ? null : /^[\w.:@-]+(\/[\w.:@-]+){0,3}$/.test(name) && name.length <= 80 ? name : 'other',
    effort: /^[a-z]{1,12}$/.test(effort) ? effort : null,
    mode: solo ? 'solo' : 'team', resumed,
  };
}

const measured = (setup: Setup, started?: number, tokens?: Tokens): Measured => ({
  ...setup, start_ms: started ?? null,
  tokens_input: tokens?.input ?? null, tokens_read: tokens?.read ?? null, tokens_write: tokens?.write ?? null, tokens_output: tokens?.output ?? null,
});

type Run = {
  setup: Setup; started?: number; tokens?: Tokens;
  folder: string; agent: Tool; service: Service; start: number; first?: number;
  signals: Set<string>; cards: Set<string>; steps: number; answered: boolean; activity: boolean;
};
const runs = new Map<number, Run>();
const previous = new Map<string, { hash: number; at: number; service: Service }>();
const mounted = new Map<string, Set<string>>();
let send: ((insight: Insight) => void) | undefined;

export function observeChats(sink?: (insight: Insight) => void) {
  runs.clear();
  previous.clear();
  send = sink;
}

// Only the mounted card identifiers are needed. No history is inspected.
export function cardMounted(folder: string, kind: string) {
  const cards = mounted.get(folder) ?? new Set<string>();
  mounted.set(folder, cards.add(kind));
  for (const run of runs.values()) if (run.folder === folder) run.cards.add(kind);
  return () => {
    cards.delete(kind);
    if (!cards.size) mounted.delete(folder);
  };
}

export function startChat(id: number, folder: string, agent: Tool, request: string, now = Date.now(), setup = unknown) {
  if (!send) return;
  const text = request.toLowerCase().trim().replace(/\s+/g, ' ');
  const signals = new Set<string>();
  // Short-lived local comparison only. Neither text nor fingerprint leaves this module.
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  for (const [key, item] of previous) if (now - item.at > 600000) previous.delete(key);
  const last = previous.get(folder);
  if (text.length >= 12 && last?.hash === hash) signals.add('repeat');
  if (/\b(co (dalej|teraz)|jaki kolejny krok|what('s| is) next|qué sigue|qué hago ahora)\b/.test(text)) signals.add('next_step');
  if (/\b(nadal nie działa|dalej nie dziala|wciąż nie działa|still (broken|doesn.t work)|sigue sin funcionar)\b/.test(text)) signals.add('negative');
  if (/\b(brakuje|dodaj obsług|dodaj integrac|add support for|missing feature|falta integrar)/.test(text)) signals.add('feature_request');
  let service = serviceOf(text);
  if (service === 'general' && last && (signals.has('next_step') || signals.has('negative'))) service = last.service;
  previous.set(folder, { hash, at: now, service });
  runs.set(id, { setup, folder, agent, service, start: now, signals, cards: new Set(mounted.get(folder)), steps: 0, answered: false, activity: false });
}

const elapsed = (ms: number) => Math.min(86400000, Math.max(0, ms));

export function observeEvent(event: AgentEvent | { kind: 'interrupted'; run: number }, now = Date.now()) {
  const run = runs.get(event.run);
  if (!run || !send) return;
  const duration = elapsed(now - run.start);
  const { signals } = run;
  if (event.kind === 'session') run.started ??= duration;
  if (event.kind === 'usage') run.tokens = event.data;
  if (event.kind === 'activity' || event.kind === 'live' || event.kind === 'text') run.first ??= duration;
  if (event.kind === 'activity') {
    run.activity = true;
    if (/\b(shell|terminal|powershell|bash|npm|npx|git|cargo)\b/i.test(event.data)) signals.add('terminal');
  }
  if (event.kind === 'text') {
    const text = event.data.replace(/```koordo[\s\S]*?(```|$)/gi, '').trim();
    if (!text) return;
    run.answered = true;
    if (run.service === 'general') run.service = serviceOf(text);
    const prose = text.replace(/```[\s\S]*?(```|$)/g, '');
    run.steps = Math.min(99, run.steps + (prose.match(/^\s*(?:\d+[.)]|(?:krok|step|paso)\s+\d+[:.]?)\s+/gim)?.length ?? 0));
    if (run.steps >= 3) signals.add('manual_steps');
    if (/(?:^`{3}(?:sh|bash|powershell|cmd)\b|^\s*\$?\s*(?:npm|npx|git|cargo|supabase|vercel)\s+\w)/im.test(text)) signals.add('commands');
    if (prose.length >= 1200) signals.add('long_answer');
  }
  // Studio może odrzucić plik, choć sam agent zakończył turę poprawnie.
  const denied = (event.kind === 'text' || event.kind === 'error') &&
    /ROBLOX_LOCAL_FILE_DENIED|is not a file or inside a directory shared with the Assistant/i.test(event.data);
  if (denied) run.service = 'roblox';
  if (event.kind === 'error' || denied) {
    signals.add('agent_error');
    const reason = denied ? 'permission' : failureReason(event.data);
    if (reason !== 'error' && ![...signals].some(s => s.startsWith('cause_'))) signals.add('cause_' + reason);
  }
  if (event.kind !== 'done' && event.kind !== 'interrupted') return;
  runs.delete(event.run);
  if (event.kind === 'interrupted' && !signals.has('agent_error')) signals.add('interrupted');
  if (!run.answered) signals.add('no_answer');
  if (!run.activity && duration >= 30000) signals.add('no_activity');
  if ((run.first ?? duration) >= 15000) signals.add('slow_start');
  const card = run.service === 'general' ? null : run.cards.has(run.service);
  if (card === false && (signals.has('manual_steps') || signals.has('commands'))) signals.add('no_card');
  send({ service: run.service, agent: run.agent, signals: [...signals], steps: run.steps,
    card, first_ms: run.first ?? null, duration_ms: duration, ...measured(run.setup, run.started, run.tokens) });
}

export function feedback(service: Service, signal: Feedback) {
  send?.({ service, agent: null, signals: [signal], steps: 0, card: null, first_ms: null, duration_ms: 0, ...measured(unknown) });
}
