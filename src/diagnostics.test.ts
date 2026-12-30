import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { feedback } from './chatInsights.ts';
import { begin, enable, flush, identify, outcome, refreshTester, rendered, snapshot } from './diagnostics.ts';

test('classifies structured failures and empty lists without forwarding text', () => {
  assert.equal(outcome({ ok: false, log: 'HTTP 403 private' }), 'permission');
  assert.equal(outcome('timeout', true), 'timeout');
  assert.equal(outcome([]), 'empty');
  assert.equal(outcome(false), 'ok');
  assert.equal(outcome('Logowanie nie zostało zatwierdzone w ciągu 5 minut.', true), 'timeout');
  assert.equal(outcome('failed', true, 'oauth_login_wait', 300065), 'timeout');
  assert.equal(outcome('failed', true, 'oauth_login_wait', 120), 'error');
  assert.equal(outcome('No login connection', true, 'vercel_connect'), 'github_link');
  assert.equal(outcome('Missing netlify.toml', true, 'netlify_connect'), 'build_config');
  assert.equal(outcome('private 14299423', true), 'error');
});

test('requires tester and consent, retries safe events, forgets pending work on account change', async () => {
  const values = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => values.get(k), setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k),
  } });
  let tester = false;
  const calls = [];
  const db = {
    from() { return this; }, select() { return this; }, eq() { return this; },
    maybeSingle: async () => ({ data: tester ? {} : null }),
    rpc: async (_, payload) => {
      calls.push(structuredClone(payload));
      return calls.length === 1 ? { error: 'offline' } : { data: tester };
    },
  };
  try {
    identify(db, 'one', '1.2.3');
    await refreshTester();
    enable(true);
    assert.equal(begin('vercel'), undefined);
    tester = true;
    await refreshTester();
    assert.equal(begin('vercel'), undefined);
    enable(true);
    assert.equal(begin('private'), undefined);
    begin('sentry_issues')(null);
    assert.equal(snapshot().pending, 0);
    begin('vercel_deploy')({ ok: false, log: '401 private' });
    begin('sentry_issues')([]);
    begin('sentry_issues')('unexpected response', true);
    rendered({ textContent: '401 private' });
    await flush();
    assert.equal(snapshot().retry, true);
    await flush();
    assert.deepEqual(calls[0], calls[1]);
    assert.ok(!JSON.stringify(calls).includes('private'));
    assert.equal(calls[0].events[0].rendered, true);
    assert.equal(calls[0].events[0].result, 'auth');
    assert.deepEqual(calls[0].events.slice(1).map(e => e.result), ['empty', 'error']);
    // one switch covers chat statistics too
    enable(false);
    feedback('vercel', 'feedback_card');
    assert.equal(snapshot().pending, 0);
    enable(true);
    feedback('vercel', 'feedback_card');
    assert.equal(snapshot().pending, 1);
    enable(false);
    assert.equal(snapshot().pending, 0);
    // consent is remembered; the older, narrower one is not enough
    values.set('koordo.diagnostics.one', '1');
    identify(db, '', '');
    identify(db, 'one', '1.2.3');
    await refreshTester();
    assert.equal(snapshot().enabled, false);
    enable(true);
    identify(db, '', '');
    identify(db, 'one', '1.2.3');
    await refreshTester();
    assert.equal(snapshot().enabled, true);
    feedback('vercel', 'feedback_card');
    begin('github')('private');
    await flush();
    assert.equal(calls[2].events.length, 2);
    assert.deepEqual(calls[2].events[0].signals, ['feedback_card']);
    assert.ok(!JSON.stringify(calls).includes('private'));
    const end = begin('github');
    enable(false);
    end('secret');
    assert.equal(snapshot().pending, 0);
    enable(true);
    begin('github')('secret');
    identify(db, 'two', '1.2.3');
    await refreshTester();
    assert.equal(snapshot().pending, 0);
    assert.equal(snapshot().enabled, false);
    enable(true);
    tester = false;
    begin('railway')('ok');
    await flush();
    assert.equal(snapshot().tester, false);
  } finally {
    identify(db, '', '');
    delete globalThis.localStorage;
  }
});

test('the database accepts every operation the app sends', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const names = (text: string) => text.match(/'[a-z_]+'/g) ?? [];
  // The newest migration that defines the list is the one in force.
  const list = readdirSync(new URL('../supabase/migrations/', import.meta.url)).sort()
    .flatMap(file => read('../supabase/migrations/' + file).match(/check \(operation in \([^)]*\)/g) ?? []).at(-1);
  assert.ok(list);
  const accepted = new Set(names(list));
  const sent = names(read('./diagnostics.ts').match(/new Set\(\[([\s\S]*?)\]\)/)![1]);
  assert.ok(sent.length > 50);
  assert.deepEqual(sent.filter(name => !accepted.has(name)), []);
});
