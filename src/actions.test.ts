import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, dismiss, FRESH, placeOf, rows, summary, system, took, type Job, type Phase, type Run } from './actions.ts';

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
  assert.equal(placeOf(posts, Date.parse(run(1, 'done').started)), 2);
  assert.equal(placeOf(posts.slice(0, 2), Date.parse(run(1, 'now').started)), 2);
  assert.equal(placeOf([], Date.parse(run(1, 'now').started)), 0);
  // zapis przeżywa JSON, a przebieg zakończony przy zamkniętym programie dostaje kartę i linię
  const saved = JSON.parse(JSON.stringify(advance(FRESH, [run(1, 'now')]).watch));
  const back = advance(saved, [run(1, 'done')]);
  assert.deepEqual([ids(back.shown), ids(back.finished)], [[1], [1]]);
});

test('dwa przebiegi tego samego workflow naraz: zostaje karta nowszego, a starsze stoją wyżej', () => {
  const old = (state: Phase) => run(1, state, { started: '2026-12-20T02:00:00Z' });
  const recent = (state: Phase) => run(2, state, { started: '2026-12-20T02:01:00Z' });
  // GitHub podaje najnowsze najpierw
  const both = advance(FRESH, [recent('now'), old('now')]);
  assert.deepEqual(ids(both.shown), [1, 2]);
  const first = advance(both.watch, [recent('done'), old('now')]);
  assert.deepEqual([ids(first.shown), ids(first.finished)], [[1, 2], [2]], 'nowszy skończył pierwszy i zostaje');
  const last = advance(first.watch, [recent('done'), old('done')]);
  assert.deepEqual([ids(last.shown), ids(last.finished)], [[2], [1]], 'starszy zostawia samą linię');
  assert.deepEqual(ids(advance(both.watch, [recent('now'), old('done')]).shown), [2]);
});

test('kilka trwających zadań: jeden wiersz na zadanie z bieżącym krokiem', () => {
  const job = (name: string, state: Phase, step = 'Build'): Job => ({ name, state, steps: [{ name: 'Set up job', state: 'done' }, { name: step, state }] });
  const jobs = [job('windows', 'done'), job('macos (x64)', 'now', 'Build DMG'), job('linux', 'now', 'Build deb'), job('docs', 'failed'), { name: 'deploy', state: 'now' as const, steps: [] }];
  assert.deepEqual(rows(run(1, 'now', { jobs })).map((r) => [r.name, r.os, !!r.inner]), [
    ['windows', 'Windows', false], ['macos (x64) · Build DMG', 'macOS', false], ['linux · Build deb', 'Linux', false],
    ['docs', undefined, false], ['Set up job', undefined, true], ['Build', undefined, true], ['deploy', undefined, false],
  ]);
});

test('czas zadania i kroku: trwający liczy się na żywo, czekający i stary zapis bez czasu', () => {
  const started = '2026-12-23T03:26:48Z';
  const now = Date.parse('2026-12-23T03:27:31Z');
  assert.equal(took({ name: 'a', state: 'now', started }, now), '43 s');
  assert.equal(took({ name: 'a', state: 'done', started, ended: '2026-12-23T03:31:53Z' }, now), '5 min 5 s');
  assert.equal(took({ name: 'a', state: 'now', started }, now - 60_000), '0 s', 'zegar komputera się spóźnia');
  assert.equal(took({ name: 'a', state: 'wait', started }, now), undefined);
  assert.equal(took({ name: 'a', state: 'done' }, now), undefined);
  const job = (name: string, state: Phase): Job => ({ name, state, steps: [{ name: 'Set up job', state: 'done' }, { name: 'Build', state }] });
  assert.deepEqual(rows(run(1, 'now', { jobs: [job('linux', 'now'), job('macos', 'done')] })).map((r) => r.count), ['1/2', undefined, undefined, undefined]);
});
