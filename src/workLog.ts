// A tester's shared course of work: reads the flow log of every open chat and sends it to `runs` and `run_events`.
// Only entries written after the consent on this computer. File contents, prompts with project memory and paths stay here.
import { account, osName, subscribe as accountChanges } from './diagnostics.ts';
import { performanceBatch, resetPerformance } from './workPerformance.ts';
import { invoke } from './invoke.ts';

type Line = { ts: number; type: string; data: Record<string, unknown> };
export type Page = { lines: Line[]; next: number };
type Run = {
  id: string; project_id: string; agent: string; model?: string; effort?: string; mode: string; version: string; revision: string; os: string;
  status: 'running' | 'done' | 'failed' | 'stopped'; started_at: string; ended_at?: string;
  tokens_input?: number; tokens_read?: number; tokens_write?: number; tokens_output?: number;
};
type RunEvent = { id: string; project_id: string; run_id?: string; at: string; kind: string; data: unknown };
/** Unfinished tasks by their number on this computer, with the time of the last entry. */
const counters = () => ({ steps: 0, sub_steps: 0, tool_failures: 0, sub_failures: 0, chat_issues: 0,
  images: 0, answers: 0, mcp_calls: 0, longest_gap_ms: 0, first_answer_ms: null as number | null,
  first_step_ms: null as number | null, repetitions: 0, longest_repeat: 0, last_step: '' });
type Open = Record<string, { row: Run; seen: string; stats?: ReturnType<typeof counters> }>;
type Place = { id: string; next: number; open: Open };
/** `off`: sharing has ended here, but the server has not confirmed yet that it deleted the data. */
type Share = { since: number; places: Record<string, Place>; off?: boolean };

// tasks from before this start of the window can no longer be running
const opened = Date.now();
const key = (owner: string) => `koordo.work.${owner}`;
const load = (owner: string): Share | undefined => {
  try { return JSON.parse(localStorage.getItem(key(owner)) ?? '') as Share; } catch { return undefined; }
};
const save = (owner: string, share: Share) => localStorage.setItem(key(owner), JSON.stringify(share));

export type Sharing = { state: 'off' | 'on' | 'removing'; failed: boolean; skipped: number; performanceOwner?: string };
let sharing: Sharing = { state: 'off', failed: false, skipped: 0 };
const listeners = new Set<() => void>();
export const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
export const snapshot = () => sharing;
let activeOwner = '';
accountChanges(() => {
  const { owner, tester } = account();
  const current = tester ? owner : '';
  if (current === activeOwner) return;
  activeOwner = current;
  resetPerformance();
  const saved = current && load(current);
  show({ state: !saved ? 'off' : saved.off ? 'removing' : 'on', failed: false, skipped: 0 });
});
function show(change: Partial<Sharing>) {
  const next = { ...sharing, ...change };
  next.performanceOwner = next.state === 'on' && activeOwner && localStorage.getItem('koordo.performance.' + activeOwner) === '1' ? activeOwner : undefined;
  if (next.performanceOwner === sharing.performanceOwner && next.state === sharing.state && next.failed === sharing.failed && next.skipped === sharing.skipped) return;
  sharing = next;
  listeners.forEach((fn) => fn());
}

export function enablePerformance(enabled: boolean) {
  if (!activeOwner || sharing.state !== 'on') return;
  resetPerformance();
  localStorage.setItem('koordo.performance.' + activeOwner, enabled ? '1' : '0');
  show({});
}

/** The same entry always gets the same id, so sending it again after a lost answer adds nothing. */
async function uuid(text: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const hex = [...hash.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

/** The server takes 40 kB per entry. */
function fit(data: unknown) {
  const json = JSON.stringify(data);
  return new TextEncoder().encode(json).length <= 30_000 ? data : { cut: [...json].slice(0, 8000).join('') };
}

/** What of a log entry is sent; `undefined` for nothing. */
function sent(type: string, data: Record<string, unknown>): { kind: string; data: Record<string, unknown> } | undefined {
  if (type === 'event') {
    const event = data.event as { kind: string; data?: unknown };
    if (event.kind === 'session') return;
    return { kind: 'agent_' + event.kind, data: event.data === undefined ? {} : typeof event.data === 'object' ? event.data as Record<string, unknown> : { text: event.data } };
  }
  // the prompt repeats the chat and adds the project's memory
  if (type === 'send') return { kind: type, data: { read_only: data.read_only, mcp: data.mcp } };
  if (type === 'verify') {
    const { changed: _, ...report } = data.report as Record<string, unknown>;
    return { kind: type, data: report };
  }
  const { run: _, ...rest } = data;
  return { kind: type, data: rest };
}

// These are mentions in an answer, not proof of a provider failure.
const signals = [
  ['image_generation', /image failed to generate|no image generated in response|nie udało się wygenerować obrazu/i],
  ['rate_limit', /rate_limit_exceeded|too many requests|quota exceeded|przekroczono limit zapytań/i],
  ['permission', /permission denied|access denied|odmowa dostępu|acceso denegado/i],
  ['timeout', /request timed out|deadline exceeded|przekroczono czas oczekiwania/i],
  ['tool_unavailable', /tool not found|unknown tool|nie mam (?:w tej sesji )?dostępnego narzędzia/i],
  ['connection', /econnrefused|enotfound|connection refused|failed to fetch/i],
] as const;

export async function convert(place: Place, lines: Line[], about: Pick<Run, 'version' | 'revision' | 'os'>) {
  const open: Open = structuredClone(place.open);
  const runs = new Map<string, Run>();
  const events: RunEvent[] = [];
  const close = (number: string, status: Run['status'], at: string) => {
    if (!open[number]) return;
    const row = { ...open[number].row, status, ended_at: at };
    runs.set(number, row);
    delete open[number];
  };
  for (const line of lines) {
    const { ts, type, data } = line;
    const at = new Date(ts).toISOString();
    const number = data?.run === undefined ? undefined : String(data.run);
    const run_id = number && await uuid(`${place.id}/${number}`);
    const inner = type === 'event' ? data.event as { kind: string; data?: Record<string, number> } : undefined;
    if (type === 'launch' && number) {
      const row: Run = {
        id: run_id!, project_id: place.id, agent: String(data.tool ?? 'unknown'), model: data.model as string, effort: data.effort as string,
        mode: data.review ? 'review' : data.solo ? 'solo' : 'team', ...about, status: 'running', started_at: at,
      };
      open[number] = { row, seen: at };
      runs.set(number, row);
    }
    const task = number ? open[number] : undefined;
    const part = sent(type, data ?? {});
    const answer = part?.kind === 'agent_text' ? part.data.text : undefined;
    const mentions = typeof answer === 'string' ? signals.filter(([, pattern]) => pattern.test(answer)).map(([name]) => name) : [];
    if (task) {
      const stats = task.stats ??= counters();
      const elapsed = Math.max(0, ts - Date.parse(task.row.started_at));
      stats.longest_gap_ms = Math.max(stats.longest_gap_ms, ts - Date.parse(task.seen));
      task.seen = at;
      if (part?.kind === 'agent_activity' || (part?.kind === 'agent_sub' && part.data.step)) {
        stats.first_step_ms ??= elapsed;
        if (part.kind === 'agent_sub') stats.sub_steps++;
        else stats.steps++;
        // A per-task fingerprint keeps commands and paths out of persisted counters.
        const step = await uuid(task.row.id + JSON.stringify(part.data));
        stats.repetitions = stats.last_step === step ? stats.repetitions + 1 : 1;
        stats.last_step = step;
        stats.longest_repeat = Math.max(stats.longest_repeat, stats.repetitions);
      }
      if (part?.kind === 'agent_text') {
        stats.answers++;
        stats.first_answer_ms ??= elapsed;
        if (mentions.length) stats.chat_issues++;
      }
      if (part?.kind === 'agent_image') stats.images++;
      if (part?.kind === 'agent_sub' && part.data.state === 'failed') stats.sub_failures++;
      if (type === 'tool_failed') stats.tool_failures++;
      if (type === 'mcp_call') stats.mcp_calls++;
      if (part && (inner?.kind === 'done' || type === 'start_failed' || type === 'stopped')) {
        const { last_step, repetitions, ...summary } = stats;
        part.data = { ...part.data, summary };
      }
    }
    if (number && open[number] && inner?.kind === 'usage' && inner.data) {
      const { input, read, write, output } = inner.data;
      Object.assign(open[number].row, { tokens_input: input, tokens_read: read, tokens_write: write, tokens_output: output });
    }
    // an agent that reported an error still ends with `done`
    if (number && open[number] && inner?.kind === 'error') open[number].row.status = 'failed';
    if (number && inner?.kind === 'done') close(number, open[number]?.row.status === 'failed' ? 'failed' : 'done', at);
    if (number && type === 'start_failed') close(number, 'failed', at);
    // stopping the chat names no run and ends them all
    if (type === 'stopped') for (const each of number ? [number] : Object.keys(open)) close(each, 'stopped', at);
    if (!part) continue;
    const id = await uuid(place.id + JSON.stringify(line));
    const base = { project_id: place.id, run_id, at };
    events.push({ ...base, id, kind: part.kind, data: fit(part.data) });
    // At most one extra event per line (100 lines per page, 200 events per RPC).
    if (mentions.length) {
      events.push({ ...base, id: await uuid(id + '/chat_issue'), kind: 'chat_issue',
        data: { source: 'agent_text', event_id: id, signals: mentions } });
    } else if (part.kind === 'agent_sub' && part.data.state === 'failed') {
      events.push({ ...base, id: await uuid(id + '/subagent_failed'), kind: 'subagent_failed',
        data: { source: 'agent_sub', event_id: id, subagent: part.data.id } });
    }
  }
  return { open, runs, events, close };
}

export async function share(on: boolean) {
  const { client, owner, tester } = account();
  if (!client || !owner) return;
  if (!on) {
    resetPerformance();
    localStorage.removeItem('koordo.performance.' + owner);
    // sending stops at once; the server deletes the data now or at the next try
    save(owner, { since: 0, places: {}, off: true });
    show({ state: 'removing', failed: false });
    return pump([]);
  }
  if (!tester) return;
  try {
    const { data, error } = await client.rpc('share_work', { enabled: true });
    if (error || data !== true) throw error;
    if (account().owner !== owner || !account().tester) return;
    save(owner, { since: Date.now(), places: {} });
    show({ state: 'on', failed: false, skipped: 0 });
  } catch {
    show({ failed: true });
  }
}

const read = (folder: string, from: number, since: number) => invoke<Page>('work_log', { folder, from, since });
let busy = false;

/** Sends what is new in these folders. Nothing moves forward until the server has confirmed it. */
export async function pump(folders: string[], page = read) {
  const { client, owner, version, tester, verifiedSince } = account();
  const share = owner ? load(owner) : undefined;
  if (!share || (!share.off && (!tester || !verifiedSince))) return show({ state: 'off', failed: false, skipped: 0 });
  show({ state: share.off ? 'removing' : 'on' });
  if (busy || !client) return;
  busy = true;
  const current = () => { const now = load(owner); return account().tester && account().verifiedSince === verifiedSince && account().owner === owner && now?.since === share.since && !now.off; };
  try {
    if (share.off) {
      const { error } = await client.rpc('share_work', { enabled: false });
      if (error) throw error;
      localStorage.removeItem(key(owner));
      if (account().owner === owner) show({ state: 'off', failed: false, skipped: 0 });
      return;
    }
    const about = { version, revision: typeof __REVISION__ === 'undefined' ? '' : __REVISION__, os: osName() };
    for (const folder of folders) {
      for (let more = true; more;) {
        if (!share.places[folder]) {
          // the ids of entries come from this one, so it is kept before the first try
          share.places[folder] = { id: crypto.randomUUID(), next: 0, open: {} };
          save(owner, share);
        }
        const place = share.places[folder];
        const { lines, next } = await page(folder, place.next, Math.max(share.since, verifiedSince));
        const part = await convert(place, lines, about);
        more = next !== place.next;
        if (!more) for (const [number, { seen }] of Object.entries(part.open)) if (Number(number) < opened) part.close(number, 'stopped', seen);
        if (!current()) return;
        const sample = performanceBatch(owner, folder, place.id, version);
        if (sample && part.events.length < 200) part.events.push(sample.event);
        if (part.runs.size || part.events.length) {
          const { data, error } = await client.rpc('submit_work', { runs: [...part.runs.values()], events: part.events });
          if (error) throw error;
          if (!current()) return;
          // the consent was withdrawn on another computer, or the account is no longer a tester's
          if (data === null) {
            resetPerformance();
            localStorage.removeItem('koordo.performance.' + owner);
            localStorage.removeItem(key(owner));
            return show({ state: 'off', failed: false, skipped: 0 });
          }
          if (sample && part.events.includes(sample.event)) sample.ack();
          show({ skipped: sharing.skipped + data.rejected });
        }
        share.places[folder] = { id: place.id, next, open: part.open };
        save(owner, share);
      }
    }
    show({ failed: false });
  } catch {
    show({ failed: true });
  } finally {
    busy = false;
  }
}

export type SharedRun = Run & { user_id: string; users: { handle: string | null } | null; summary?: Omit<ReturnType<typeof counters>, 'last_step' | 'repetitions'> };
export type SharedEvent = { at: string; kind: string; run_id: string | null; project_id: string; data: Record<string, unknown>; users?: { handle: string | null } | null };

/** The latest tasks of all testers and, for each chat, what its orders wait for. The database lets only an admin see others. */
export async function sharedRuns(): Promise<{ runs: SharedRun[]; waiting: SharedEvent[] }> {
  const { client } = account();
  const [runs, flows] = await Promise.all([
    client!.from('runs').select('*, users(handle)').order('started_at', { ascending: false }).limit(50),
    client!.from('run_events').select('at, kind, run_id, project_id, data, users(handle)').eq('kind', 'flow').order('at', { ascending: false }).limit(200),
  ]);
  if (runs.error || flows.error) throw runs.error ?? flows.error;
  const latest = new Map<string, SharedEvent>();
  for (const flow of flows.data as unknown as SharedEvent[]) if (!latest.has(flow.project_id)) latest.set(flow.project_id, flow);
  const rows = runs.data as unknown as SharedRun[];
  if (rows.length) {
    const summaries = await client!.from('run_events').select('run_id,data->summary').eq('kind', 'agent_done').in('run_id', rows.map(row => row.id));
    for (const row of rows) {
      const summary = summaries.data?.find(s => s.run_id === row.id && s.summary)?.summary;
      if (summary && typeof summary === 'object' && !Array.isArray(summary) && typeof summary.steps === 'number')
        row.summary = summary as SharedRun['summary'];
    }
  }
  return { runs: rows, waiting: [...latest.values()].filter((flow) => (flow.data.queue as unknown[] | undefined)?.length) };
}

/** One task from start to end, with what happened in its chat meanwhile. */
export async function timeline(run: SharedRun): Promise<SharedEvent[]> {
  const until = run.ended_at ? `,at.lte."${run.ended_at}"` : '';
  const { data, error } = await account().client!.from('run_events').select('at, kind, run_id, project_id, data').eq('project_id', run.project_id)
    .or(`run_id.eq.${run.id},and(run_id.is.null,at.gte."${run.started_at}"${until})`).order('at', { ascending: false }).limit(1000);
  if (error) throw error;
  return (data as SharedEvent[]).reverse();
}
