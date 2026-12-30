import test from 'node:test';
import assert from 'node:assert/strict';
import { branchView, cancelBranch, chooseBranch, prepareBranch, waitingForBranch } from './branchStart.ts';

const draft = { branch: 'main', files: ['src/a.ts'], revision: 'v1' };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('parallel tasks in a folder wait for one decision and a changed file requires a new decision', async () => {
  const calls: unknown[] = [];
  const done: string[] = [];
  const first = prepareBranch('app', 1, async request => {
    calls.push(request);
    if (!request.revision) return draft;
    return request.revision === 'v1' ? { ...draft, revision: 'v2' } : null;
  }, choice => done.push(choice));
  const second = prepareBranch('app', 2, async () => assert.fail(), () => assert.fail());
  await tick();
  assert.equal(first, second);
  assert.deepEqual(branchView(1)?.draft, draft);
  assert.equal(branchView(2), undefined);
  assert.ok(waitingForBranch(2));
  chooseBranch(1, 'save');
  chooseBranch(1, 'save');
  await tick();
  assert.equal(branchView(1)?.changed, true);
  assert.deepEqual(done, []);
  chooseBranch(1, 'keep');
  await first;
  assert.deepEqual(calls, [{}, { revision: 'v1', keep: false }, { revision: 'v2', keep: true }]);
  assert.deepEqual(done, ['keep']);
  assert.equal(branchView(1), undefined);
});

test('Git failure waits for retry and a stopped task releases its decision', async () => {
  let calls = 0;
  const waiting = prepareBranch('other', 3, async () => {
    if (!calls++) throw Error('git: index.lock');
    return draft;
  }, () => assert.fail());
  await tick();
  assert.match(branchView(3)?.error ?? '', /index.lock/);
  chooseBranch(3, 'retry');
  await tick();
  assert.equal(branchView(3)?.draft, draft);
  cancelBranch(3);
  await waiting;
  chooseBranch(3, 'save');
  assert.equal(calls, 2);
  assert.equal(waitingForBranch(3), false);
});
