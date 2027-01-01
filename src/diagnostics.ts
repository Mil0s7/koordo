import type { SupabaseClient } from '@supabase/supabase-js';

import { observeChats, type Insight } from './chatInsights.ts';
import { failureReason } from './failureReason.ts';

const operations = new Set([
  'github', 'gitlab', 'vercel', 'cloudflare', 'mcp_servers', 'blender_status', 'blender_connect',
  'blender_open', 'roblox_status', 'roblox_open', 'agent_login', 'account_name', 'account_switch',
  'cloud_status', 'cloud_mcp', 'cloud_login', 'cloud_deploy', 'vercel_site', 'vercel_refresh',
  'sentry', 'sentry_status', 'sentry_projects', 'sentry_domains', 'sentry_allow', 'sentry_choose',
  'sentry_login', 'sentry_create', 'sentry_wired', 'cloud_env_names', 'cloud_secret_names',
  'cloud_send_secrets', 'host_secret_names', 'host_send_secrets', 'cloud_wait_build', 'sentry_issues',
  'sentry_trace', 'vercel_login', 'vercel_deploy', 'vercel_connect', 'vercel_logged_in',
  'railway', 'railway_status', 'railway_install', 'railway_login', 'railway_deploy', 'netlify',
  'netlify_status', 'netlify_login', 'netlify_deploy', 'netlify_auto', 'netlify_connect',
  'supabase_status', 'supabase_linked', 'supabase_login_start', 'supabase_login_code', 'supabase_connect',
  'supabase_create', 'smtp_status', 'smtp_domains', 'smtp_domain', 'smtp_domain_add', 'smtp_domain_verify',
  'smtp_enable', 'social_status', 'social_enable', 'social_github', 'social_google', 'resend_status',
  'stripe_status', 'magic_status', 'magic_email', 'neon_status', 'firebase_status', 'firebase_login', 'firebase_projects', 'firebase_select', 'firebase_create', 'firebase_setup', 'firebase_prepare', 'oauth_connect', 'oauth_disconnect',
  'oauth_status', 'oauth_login_start', 'oauth_login_wait'
]);

export function outcome(value: unknown, rejected = false, operation = '', duration = 0) {
  const data = value as { ok?: boolean; log?: unknown; error?: unknown } | null;
  if (!rejected && data?.ok !== false && !data?.error)
    return Array.isArray(value) && !value.length ? 'empty' : 'ok';
  const message = String(rejected ? value : data?.error || data?.log || '');
  if (operation === 'netlify_connect' && /netlify\.toml/i.test(message)) return 'build_config';
  if (operation === 'vercel_connect' && /login connection/i.test(message)) return 'github_link';
  const reason = failureReason(message);
  return reason === 'error' && operation === 'oauth_login_wait' && duration >= 300000 ? 'timeout' : reason;
}

type Entry = {
  id: string; version: string; os: string; operation: string;
  result: string; duration_ms: number; rendered: boolean | null;
};
type EventRow = Entry | (Insight & { id: string; version: string });
type State = { tester: boolean; enabled: boolean; pending: number; retry: boolean; last?: EventRow };
const initial: State = { tester: false, enabled: false, pending: 0, retry: false };
let state = initial;
const listeners = new Set<() => void>();
export const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
export const snapshot = () => state;
/** The signed-in account, for the other things a tester can send. */
let verifiedSince = 0;
export const account = () => ({ client, owner, version, tester: state.tester, verifiedSince });
export const osName = (agent = navigator.userAgent) => /Windows/.test(agent) ? 'windows' : /Macintosh/.test(agent) ? 'mac' : /Linux/.test(agent) ? 'linux' : 'other';
function update(next: State) {
  state = next;
  listeners.forEach(fn => fn());
}

let owner = '';
let client: SupabaseClient | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let queue: EventRow[] = [];
let generation = 0;
let version = '0.0.0';
// One consent for integrations and chat statistics. Older keys covered less, so they do not count.
const key = () => 'koordo.diagnostics.' + owner + '.chats2';
const pending = new Map<EventRow, { message: string; until: number }>();

function reset(keepRole = false) {
  observeChats();
  generation++;
  queue = [];
  pending.clear();
  update(keepRole ? { ...initial, tester: true } : initial);
}

export function identify(db: SupabaseClient, id: string, appVersion: string) {
  if (owner === id && client === db) return;
  clearInterval(timer);
  owner = id;
  client = db;
  version = appVersion.match(/^\d{1,6}\.\d{1,6}\.\d{1,6}/)?.[0] ?? '0.0.0';
  verifiedSince = 0;
  reset();
  if (!id) return;
  // Leave the auth callback before querying Supabase.
  setTimeout(refreshTester, 0);
  timer = setInterval(() => {
    void refreshTester().then(() => { if (queue.length) void flush(); });
  }, 60_000);
}

export async function refreshTester() {
  if (!owner || !client) return;
  const token = generation;
  try {
    const { data, error } = await client.from('testers').select('user_id').eq('user_id', owner).maybeSingle();
    if (token !== generation) return;
    if (error) throw error;
    if (!data) {
      verifiedSince = 0;
      localStorage.removeItem('koordo.reports.' + owner);
      localStorage.removeItem('koordo.performance.' + owner);
      const workKey = 'koordo.work.' + owner;
      if (!JSON.parse(localStorage.getItem(workKey) || 'null')?.off) localStorage.removeItem(workKey);
      reset();
      localStorage.removeItem(key());
    } else if (!state.tester) {
      verifiedSince = Date.now();
      update({ ...initial, tester: true });
      if (localStorage.getItem(key()) === '1') enable(true);
    }
  } catch {
    if (token === generation) {
      verifiedSince = 0;
      reset();
    }
  }
}

export function enable(enabled: boolean) {
  if (!state.tester) return;
  localStorage.setItem(key(), enabled ? '1' : '0');
  reset(true);
  if (enabled) observeChats(insight => enqueue({ ...insight, id: crypto.randomUUID(), version }));
  update({ ...initial, tester: true, enabled });
}

export type ReportRow = { version: string; service: string; signal: string; hits: number; runs: number };
export async function adminReport(): Promise<ReportRow[] | undefined> {
  const account = owner;
  if (!client || !state.tester) return;
  const admin = await client.rpc('is_admin');
  if (account !== owner || !admin.data) return;
  const { data, error } = await client.rpc('chat_insights_report');
  if (account !== owner || !state.tester) return;
  if (error) throw error;
  return data;
}

export type UsageRow = {
  version: string; agent: string; runs: number; median_ms: number; p90_ms: number; start_ms: number | null;
  measured: number; input: number | null; read: number | null; written: number | null; output: number | null; total: number | null; p90_total: number | null;
};
export async function usageReport(): Promise<UsageRow[] | undefined> {
  const account = owner;
  if (!client || !state.tester) return;
  const { data, error } = await client.rpc('chat_usage_report');
  if (account !== owner || !state.tester) return;
  if (error) throw error;
  return data;
}

export const reportSession = () => state.tester ? generation : null;
export type TesterFailure = { version: string; operation: string; reason: string; hits: number; testers: number; latest: string };
export async function testerFailures(): Promise<TesterFailure[] | null> {
  if (!client || !owner || !state.tester) return null;
  const token = generation;
  const { data, error } = await client.rpc('tester_failures');
  if (token !== generation) return null;
  if (error) throw error;
  return data;
}

let sending: number | undefined;
export async function flush() {
  if (!client || !state.enabled || sending === generation) return;
  const batch = queue.filter(e => (pending.get(e)?.until ?? 0) <= Date.now()).slice(0, 50);
  if (!batch.length) return;
  const token = generation;
  sending = token;
  try {
    const { data, error } = await client.rpc(batch.some(e => 'signals' in e) ? 'submit_diagnostics' : 'submit_integration_events', { owner_id: owner, events: batch });
    if (token !== generation) return;
    if (error) throw error;
    if (data !== true) {
      reset();
      localStorage.removeItem(key());
      return;
    }
    queue = queue.filter(e => !batch.includes(e));
    batch.forEach(e => pending.delete(e));
    update({ ...state, pending: queue.length, retry: false });
  } catch {
    if (token === generation) update({ ...state, retry: true });
  } finally {
    if (sending === token) sending = undefined;
  }
}

// Match only within the current desktop session. Never put the message in the payload.
export function rendered(el: HTMLPreElement | null) {
  if (!el || !pending.size) return;
  for (const [entry, match] of pending) {
    if ('rendered' in entry && match.until >= Date.now() && match.message === el.textContent) {
      entry.rendered = true;
      pending.delete(entry);
      if (state.last === entry) update({ ...state });
      break;
    }
  }
}

export function begin(operation: string) {
  if (!state.enabled || !operations.has(operation)) return;
  const token = generation;
  const start = Date.now();
  return (value: unknown, rejected = false) => {
    if (token !== generation) return;
    // A background check skipped a project without Sentry. An empty list is a real result.
    if (operation === 'sentry_issues' && !rejected && value === null) return;
    const duration_ms = Math.min(86400000, Math.max(0, Date.now() - start));
    const result = outcome(value, rejected, operation, duration_ms);
    const entry: Entry = {
      id: crypto.randomUUID(), version, operation, result,
      os: osName(),
      duration_ms, rendered: null,
    };
    if (!['ok', 'empty'].includes(result) && /^(vercel|netlify|railway|cloud|supabase)(_|$)/.test(operation)) {
      entry.rendered = false;
      const data = value as { log?: unknown; error?: unknown };
      const message = String(rejected ? value : data.log || data.error || '');
      if (message) {
        pending.set(entry, { message, until: Date.now() + 5000 });
        setTimeout(() => pending.delete(entry), 5000);
      }
    }
    enqueue(entry);
  };
}

function enqueue(entry: EventRow) {
  if (queue.length >= 300) pending.delete(queue.shift()!);
  queue.push(entry);
  update({ ...state, pending: queue.length, last: entry });
  if (queue.length >= 50) void flush();
}
