import test from 'node:test';
import assert from 'node:assert/strict';
import { identify, refreshTester } from './diagnostics.ts';
import { convert, enablePerformance, pump, share, snapshot, type Page } from './workLog.ts';
import { consent, setConsent } from './reports.ts';

const about = { version: '1.2.3', revision: 'abc1234', os: 'windows' };
const line = (ts: number, type: string, data: Record<string, unknown>) => ({ ts, type, data });
const event = (ts: number, run: number, kind: string, data?: unknown) => line(ts, 'event', { run, event: { run, kind, data } });

test('keeps chat reports distinct from observed failures and the final task status', async () => {
  const replay = () => convert({ id: 'p', next: 0, open: {} }, [
    line(1, 'launch', { run: 7, tool: 'agy' }),
    event(2, 7, 'sub', { id: 'a', state: 'failed' }),
    line(3, 'tool_failed', { run: 7, subagent: 'a', step: 4, why: 'quota exceeded' }),
    event(4, 7, 'text', 'image failed to generate: no image generated in response. Too many requests.'),
    event(5, 7, 'text', 'Ready'),
    line(6, 'post', { text: 'permission denied' }),
    event(7, 7, 'done'),
  ], about);
  const { events, runs } = await replay();
  assert.deepEqual(events, (await replay()).events);
  assert.equal(runs.get('7')?.status, 'done');
  assert.deepEqual(events.map(e => e.kind), ['launch', 'agent_sub', 'subagent_failed', 'tool_failed', 'agent_text', 'chat_issue', 'agent_text', 'post', 'agent_done']);
  assert.deepEqual(events[5].data, { source: 'agent_text', event_id: events[4].id, signals: ['image_generation', 'rate_limit'] });
  assert.equal(events[5].run_id, runs.get('7')?.id);
  assert.equal(new Set(events.map(e => e.id)).size, events.length);
});

test('turns log entries into a task with its result, without prompts, sessions and changed code', async () => {
  const place = { id: 'p', next: 0, open: {} };
  const first = await convert(place, [
    line(1000, 'launch', { run: 7, to: 'Leon', tool: 'agy', model: 'm', effort: 'low', solo: true }),
    line(1100, 'send', { run: 7, prompt: 'memory', session: 'abc', dirs: ['x'], read_only: false, mcp: [] }),
    event(1200, 7, 'session', 'abc'),
    line(1300, 'flow', { queue: [{ from: 'Ty', to: 'Leon', waits: 'agent_busy' }] }),
  ], about);
  assert.equal(first.runs.get('7')!.status, 'running');
  assert.deepEqual(first.events.map((e) => [e.kind, !!e.run_id]), [['launch', true], ['send', true], ['flow', false]]);
  assert.ok(!JSON.stringify(first.events).match(/memory|abc/));

  // the task ends in a later batch, even after a restart of the app
  const second = await convert({ ...place, open: JSON.parse(JSON.stringify(first.open)) }, [
    event(2000, 7, 'error', 'limit'), event(2050, 7, 'usage', { input: 1, read: 2, write: 3, output: 4 }), event(2100, 7, 'done'),
    line(2200, 'verify', { run: 7, report: { files: ['a.ts'], changed: 'secret code', checks: [] } }),
  ], about);
  const run = second.runs.get('7')!;
  assert.deepEqual([run.id, run.status, run.ended_at, run.tokens_output], [first.runs.get('7')!.id, 'failed', new Date(2100).toISOString(), 4]);
  assert.deepEqual(second.open, {});
  assert.ok(!JSON.stringify(second.events).includes('secret code'));
  assert.deepEqual(second.events.map((e) => e.run_id), Array(4).fill(run.id));

  const again = await convert(place, [event(2000, 7, 'text', 'x'.repeat(50_000))], about);
  assert.ok(JSON.stringify(again.events[0]).length < 10_000);
});

test('summaries retain counters across batches without persisting command text', async () => {
  const place = { id: 'p', next: 0, open: {} };
  const first = await convert(place, [line(100, 'launch', { run: 2, tool: 'codex' }),
    event(120, 2, 'activity', 'secret command'), event(200, 2, 'activity', 'secret command'),
    line(300, 'mcp_call', { run: 2 }), line(301, 'tool_failed', { run: 2 })], about);
  assert.ok(!JSON.stringify(first.open).includes('secret command'));
  const second = await convert({ ...place, open: first.open }, [
    event(501, 2, 'text', 'Permission denied'), event(510, 2, 'done')], about);
  const summary = (second.events.at(-1)!.data as any).summary;
  assert.deepEqual([summary.steps, summary.first_step_ms, summary.first_answer_ms, summary.longest_gap_ms,
    summary.longest_repeat, summary.mcp_calls, summary.tool_failures, summary.chat_issues], [2,20,401,200,2,1,1,1]);
});

test('sends only with consent, repeats an unconfirmed batch and stops at once', async () => {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k),
  } });
  const calls: [string, any][] = [];
  let answer: (name: string) => unknown = () => ({ data: true });
  const db = {
    from() { return this; }, select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: {} }),
    rpc: async (name: string, args: unknown) => { calls.push([name, structuredClone(args)]); return answer(name); },
  };
  let reads = 0;
  const page = async (_: string, from: number): Promise<Page> => { reads++; return from ? { lines: [], next: from } : { lines: [line(5000, 'launch', { run: 1, tool: 'codex' })], next: 50 }; };
  try {
    values.set('koordo.reports', 'on');
    values.set('koordo.work.one', JSON.stringify({ since: 1, places: {} }));
    identify(db as never, 'one', '1.2.3');
    await pump(['C:/a'], page);
    assert.equal(reads, 0);
    assert.equal(consent(), undefined);
    values.delete('koordo.work.one');
    await refreshTester();
    assert.equal(consent(), undefined);
    setConsent(true);
    assert.equal(consent(), true);
    await pump(['C:/a'], page);
    assert.deepEqual([reads, calls.length, snapshot().state], [0, 0, 'off']);

    await share(true);
    assert.equal(snapshot().state, 'on');
    assert.equal(snapshot().performanceOwner, undefined);
    enablePerformance(true);
    assert.equal(snapshot().performanceOwner, 'one');
    answer = () => ({ error: 'offline' });
    await pump(['C:/a'], page);
    assert.equal(snapshot().failed, true);
    answer = () => ({ data: { accepted: 2, rejected: 1 } });
    await pump(['C:/a'], page);
    const batches = calls.filter(([name]) => name === 'submit_work').map(([, args]) => args);
    assert.deepEqual(batches[0], batches[1]);
    const stopped = await convert({ id: 'p', from: 0, open: {} } as never, [
      line(1, 'launch', { run: 1, tool: 'codex' }), line(2, 'launch', { run: 2, tool: 'claude' }),
      line(3, 'stopped', { run: 1 }), line(4, 'event', { run: 1, event: { kind: 'done' } }),
    ], {} as never);
    assert.deepEqual(stopped.runs.values().map((r) => r.status).toArray(), ['stopped', 'running'], 'stopping one agent leaves the other working');
    // run 1 is older than this window, so the task cannot be running any more
    assert.deepEqual(batches.slice(1).map((b) => b.runs[0]?.status), ['running', 'stopped']);
    assert.deepEqual([snapshot().failed, snapshot().skipped], [false, 2]);

    // the server is away: nothing more is sent and the deletion waits for it
    answer = () => ({ error: 'offline' });
    await share(false);
    assert.equal(snapshot().performanceOwner, undefined);
    assert.equal(snapshot().state, 'removing');
    reads = 0;
    answer = () => ({ data: false });
    await pump(['C:/a'], page);
    assert.deepEqual([reads, snapshot().state, calls.at(-1)], [0, 'off', ['share_work', { enabled: false }]]);

    answer = () => ({ data: true });
    await share(true);
    answer = () => ({ data: null });
    await pump(['C:/a'], page);
    assert.equal(snapshot().state, 'off');
    identify(db as never, 'two', '1.2.3');
    await refreshTester();
    assert.equal(consent(), undefined);
    await share(true);
    db.maybeSingle = async () => ({ data: null } as never);
    await refreshTester();
    const before = reads;
    await pump(['C:/a'], page);
    assert.equal(reads, before);
    assert.equal(snapshot().state, 'off');
  } finally {
    identify(db as never, '', '1.2.3');
  }
});
