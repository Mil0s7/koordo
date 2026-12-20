import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, dismiss, FRESH, placeOf, rows, summary, system, type Job, type Phase, type Run } from './actions.ts';

const run = (id: number, state: Phase, more: Partial<Run> = {}): Run => ({
  id, state, name: 'test', title: 'Add x', branch: 'main', sha: `sha${id}`, url: 'u', started: '2026-12-20T02:00:00Z', updated: '2026-12-20T02:03:40Z', jobs: [], ...more,
});
const ids = (list: Run[]) => list.map((r) => r.id);

test('karta zostaje po sukcesie, a linia na czacie pojawia się raz', () => {
  const first = advance(FRESH, [run(1, 'now'), run(9, 'done')]);
  assert.deepEqual(ids(first.shown), [1], 'zakończone wcześniej nie wracają');
  assert.deepEqual(first.finished, []);
  const end = advance(first.watch, [run(1, 'done')]);
  assert.deepEqual([ids(end.shown), end.finished.map(summary)], [[1], ['✓ GitHub Actions: test · 3 min 40 s']]);
  const later = advance(end.watch, [run(1, 'done')]);
  assert.deepEqual([ids(later.shown), later.finished], [[1], []], 'jedna karta, ogłoszone raz');
  assert.deepEqual(ids(advance(end.watch, [run(2, 'now', { name: 'installer' })]).shown), [1, 2], 'inny workflow jej nie zastępuje');
  assert.deepEqual(ids(advance(end.watch, [run(2, 'now', { branch: 'inna' })]).shown), [2], 'nowszy tego samego zastępuje');
  assert.deepEqual(ids(advance(end.watch, [run(1, 'now')]).shown), [1], 'ponowiony ma nadal jedną kartę');
  assert.deepEqual(advance(dismiss(end.watch, 1), [run(1, 'done')]).shown, []);
  assert.equal(summary(run(1, 'skipped')), 'GitHub Actions: test · cancelled');
});

test('o wysyłce z koordo pisze ciResult, także gdy skończył przed tą kartą', () => {
  const first = advance(FRESH, [run(1, 'wait')], 'sha1');
  const later = advance(first.watch, [run(1, 'now')]);
  assert.deepEqual(advance(later.watch, [run(1, 'done')]).finished, []);
});

test('nieudany zostaje do zamknięcia albo do nowszego przebiegu z tej samej gałęzi', () => {
  const started = advance(FRESH, [run(1, 'now')]);
  const broken = advance(started.watch, [run(1, 'failed')]);
  assert.deepEqual([ids(broken.shown), broken.finished], [[1], []]);
  assert.deepEqual(ids(advance(broken.watch, []).shown), [1]);
  assert.deepEqual(ids(advance(broken.watch, [run(2, 'now', { branch: 'inna' })]).shown), [1, 2]);
  assert.deepEqual(ids(advance(broken.watch, [run(2, 'now')]).shown), [2]);
  assert.deepEqual(advance(dismiss(broken.watch, 1), []).shown, []);
});

test('zamknięta karta trwającego przebiegu nie wraca', () => {
  const closed = dismiss(advance(FRESH, [run(1, 'now')]).watch, 1);
  const next = advance(closed, [run(1, 'now')]);
  assert.deepEqual([next.shown, next.watch.mine], [[], {}]);
  assert.deepEqual(advance(next.watch, [run(1, 'done')]).finished, []);
});

test('kroki: jedno zadanie wprost, przy kilku rozwija się trwające i nieudane', () => {
  const job = (name: string, state: Phase): Job => ({ name, state, steps: [{ name: 'Set up job', state: 'done' }, { name: 'Run npm test', state }, { name: 'Post Run checkout', state: 'wait' }, { name: 'Complete job', state: 'wait' }] });
  const names = (jobs: Job[]) => rows(run(1, 'now', { jobs })).map((r) => (r.inner ? '  ' : '') + r.name);
  assert.deepEqual(names([job('test', 'now')]), ['Set up job', 'Run npm test']);
  assert.deepEqual(names([job('windows', 'done'), job('linux', 'now'), job('macos', 'failed'), job('dmg', 'wait')]),
    ['windows', 'linux', '  Set up job', '  Run npm test', 'macos', '  Set up job', '  Run npm test', 'dmg']);
  assert.deepEqual(names([{ name: 'test', state: 'wait', steps: [] }]), ['test']);
  assert.deepEqual(names([]), ['Waiting for a machine…']);
  const post: Job = { name: 'test', state: 'failed', steps: [{ name: 'Post Run cache', state: 'failed' }] };
  assert.deepEqual(names([post]), ['Post Run cache'], 'nieudany krok techniczny widać');
});

test('zadanie dostaje logo systemu po nazwie', () => {
  assert.deepEqual(['windows', 'macos (aarch64-apple-darwin)', 'linux', 'test (ubuntu-latest, 24)', 'build (x86_64-pc-windows-msvc)', 'test / test', 'window tests'].map(system),
    ['Windows', 'macOS', 'Linux', 'Linux', 'Windows', undefined, undefined]);
});

test('karta stoi tam, gdzie przebieg się zaczął, także po ponownym otwarciu', () => {
  const start = Date.parse(run(1, 'done').started);
  const posts = [{}, { created: start - 1 }, { created: start + 1 }, { created: start + 2 }];
  assert.equal(placeOf(posts, run(1, 'done')), 2);
  assert.equal(placeOf(posts.slice(0, 2), run(1, 'now')), 2);
  assert.equal(placeOf([], run(1, 'now')), 0);
  // zapis przeżywa JSON, a przebieg zakończony przy zamkniętym programie dostaje kartę i linię
  const saved = JSON.parse(JSON.stringify(advance(FRESH, [run(1, 'now')]).watch));
  const back = advance(saved, [run(1, 'done')]);
  assert.deepEqual([ids(back.shown), ids(back.finished)], [[1], [1]]);
});
