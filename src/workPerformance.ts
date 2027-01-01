import { invoke } from '@tauri-apps/api/core';
import { account, osName } from './diagnostics.ts';

type Cli = { tool: string; current: string };
type Resources = { cpu_ms: number; rss_mb: number };
const counters = () => ({ clicks: 0, repeated_clicks: 0, window_errors: 0, rejections: 0, retries: 0, handovers: 0,
  stalls: 0, longest_stall_ms: 0, commands: 0, rejected: 0, slow: 0, longest_command_ms: 0, slowest: '' });
type Sample = { id: string; project_id: string; at: string; kind: string; data: Record<string, unknown> };
let active: { owner: string; folder: string; counts: ReturnType<typeof counters>; finish: () => void } | undefined;
const queue: { folder: string; at: string; data: Record<string, unknown>; event?: Sample }[] = [];

export function resetPerformance() {
  active?.finish();
  active = undefined;
  queue.length = 0;
}

export function measureCommand(command: string) {
  const session = active;
  if (!session || ['trace', 'work_log'].includes(command)) return;
  const start = performance.now();
  return (failed: boolean) => {
    if (active !== session) return;
    const ms = Math.round(performance.now() - start);
    const c = session.counts;
    c.commands++;
    if (failed) c.rejected++;
    if (ms >= 1000) c.slow++;
    if (ms > c.longest_command_ms) {
      c.longest_command_ms = ms;
      c.slowest = /^[a-z_]{1,60}$/.test(command) ? command : 'other';
    }
  };
}

export function observePerformance(owner: string, folder: string, clis: Cli[]) {
  if (!owner || !folder || !account().tester || account().owner !== owner ||
      localStorage.getItem('koordo.performance.' + owner) !== '1') return;
  const versions = Object.fromEntries(clis.filter(c => /^[a-z0-9_-]{1,32}$/.test(c.tool))
    .map(c => [c.tool, c.current.match(/\b\d+\.\d+\.\d+\b/)?.[0] ?? 'unknown']));
  let start = performance.now(), tick = start, clicked = -Infinity;
  let button: Element | null = null;
  let previous: Resources | undefined;
  const session = { owner, folder, counts: counters(), finish };
  active = session;
  const click = (e: MouseEvent) => {
    const next = e.target instanceof Element ? e.target.closest('button,[role=button]') : null;
    if (!next) return;
    const now = performance.now();
    session.counts.clicks++;
    if (next === button && now - clicked < 500) session.counts.repeated_clicks++;
    button = next;
    clicked = now;
  };
  const error = () => session.counts.window_errors++;
  const rejection = () => session.counts.rejections++;
  const retry = () => session.counts.retries++;
  const handover = () => session.counts.handovers++;
  const visibility = () => { tick = performance.now(); };
  const resources = () => invoke<Resources | null>('process_resources').catch(() => null);
  void resources().then(value => { previous = value ?? undefined; });
  function collect(now: number, current?: Resources | null) {
    const duration_ms = Math.round(now - start);
    const cpu = current && previous && duration_ms > 0 ? Math.max(0, Math.round(100 * (current.cpu_ms - previous.cpu_ms) / duration_ms)) : undefined;
    queue.push({ folder, at: new Date().toISOString(), data: { ...session.counts, duration_ms, cli_versions: versions,
      backend_cpu_percent: cpu, backend_rss_mb: current?.rss_mb, os: osName() } });
    if (queue.length > 30) queue.shift();
    previous = current ?? undefined;
    session.counts = counters();
    start = now;
  }
  let reading = false;
  const timer = setInterval(() => {
    const now = performance.now(), lag = Math.round(now - tick - 1000);
    tick = now;
    if (document.hidden) return;
    if (lag >= 250 && lag < 30000) {
      session.counts.stalls++;
      session.counts.longest_stall_ms = Math.max(session.counts.longest_stall_ms, lag);
    }
    if (!reading && now - start >= 60000) {
      reading = true;
      void resources().then(value => {
        reading = false;
        if (active === session) collect(performance.now(), value);
      });
    }
  }, 1000);
  window.addEventListener('click', click, true);
  window.addEventListener('error', error);
  window.addEventListener('unhandledrejection', rejection);
  window.addEventListener('retry', retry);
  window.addEventListener('retry-without-browser', retry);
  window.addEventListener('handover', handover);
  document.addEventListener('visibilitychange', visibility);
  function finish() {
    if (active !== session) return;
    if (performance.now() - start >= 5000) collect(performance.now());
    active = undefined;
    clearInterval(timer);
    window.removeEventListener('click', click, true);
    window.removeEventListener('error', error);
    window.removeEventListener('unhandledrejection', rejection);
    window.removeEventListener('retry', retry);
    window.removeEventListener('retry-without-browser', retry);
    window.removeEventListener('handover', handover);
    document.removeEventListener('visibilitychange', visibility);
  }
  return finish;
}

export function performanceBatch(owner: string, folder: string, project_id: string, version: string) {
  if (!account().tester || account().owner !== owner || localStorage.getItem('koordo.performance.' + owner) !== '1') return;
  const row = queue.find(row => row.folder === folder);
  if (!row) return;
  row.event ??= { id: crypto.randomUUID(), project_id, at: row.at, kind: 'performance', data: { ...row.data, version } };
  return { event: row.event, ack() {
    const index = queue.indexOf(row);
    if (index >= 0) queue.splice(index, 1);
  } };
}
