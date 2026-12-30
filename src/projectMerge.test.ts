import test from 'node:test';
import assert from 'node:assert/strict';
import { queueMerges, wantsProjectMerge, type PickedBranch } from './projectMerge.ts';
import { held, newProject, remember, type State } from './state.ts';

const chat = (folder: string) => newProject({ folder, agents: [], roles: [], mcp: [] });
const pick = (n: number): PickedBranch => ({ folder: 'app/.koordo/chats/' + n, preview: {
  base: 'main', branch: 'koordo-chat/' + n, status: 'ready', revision: 'abc',
} });
const a = pick(2), b = pick(3);
const state: State = { projects: [chat('app'), chat(a.folder), chat(b.folder), chat('other')], current: 0 };

test('only direct project merge requests open the card', () => {
  for (const text of ['Scal projekt', 'scal cały projekt!', 'scal wszystkie zmiany', 'merge all branches', 'fusiona el proyecto']) assert.ok(wantsProjectMerge(text), text);
  for (const text of ['nie scal projektu', 'jak scalić projekt?', 'scal pliki', 'scal projekt i wdroż', 'merge branches?']) assert.ok(!wantsProjectMerge(text), text);
});

test('bulk merge queues selected chats and holds new work until checks finish', () => {
  const next = queueMerges(state, 'app', [a, b]);
  assert.deepEqual(next.projects.map(p => p.manualBranch), [undefined, a.preview.branch, b.preview.branch, undefined]);
  assert.ok(held(next.projects[0], { from: 'Me', to: 'Agent', text: 'next', left: 0 }));
  assert.equal(queueMerges(next, 'app', [a]), next);
  assert.equal(remember({}, next.projects)[a.folder]?.merge, undefined);
});

test('unverified changes require individual action and conflicts cannot be queued', () => {
  const manual = { ...a, preview: { ...a.preview, status: 'manual' as const } };
  assert.equal(queueMerges(state, 'app', [manual, b]), state);
  assert.equal(queueMerges(state, 'app', [manual]).projects[1].manualBranch, a.preview.branch);
  assert.equal(queueMerges(state, 'app', [{ ...a, preview: { ...a.preview, status: 'conflict' } }]), state);
  assert.equal(queueMerges(state, 'other', [a]), state);
  const busy = structuredClone(state);
  busy.projects[1].chats.Leon = { run: 1, started: 0, steps: [] };
  assert.equal(queueMerges(busy, 'app', [a]), busy);
  assert.equal(queueMerges(busy, 'app', [b]).projects[2].manualBranch, b.preview.branch);
});
