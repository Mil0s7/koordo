import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assetsWaiting,
  cancelAssets,
  prepareAssets,
  releaseAssets,
  skipAssets,
  subscribeAssets,
  waitingForAssets,
} from './assetsStart.ts';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('parallel tasks in a folder share one assets gate and release on access', async () => {
  const choices: string[] = [];
  let notifications = 0;
  const unsub = subscribeAssets(() => { notifications++; });
  const first = prepareAssets('game', 1, async () => true, choice => choices.push(choice));
  const second = prepareAssets('game', 2, async () => assert.fail(), () => assert.fail());
  assert.equal(first, second);
  await tick();
  assert.equal(assetsWaiting('game'), true);
  assert.equal(waitingForAssets(1), true);
  assert.equal(waitingForAssets(2), true);
  releaseAssets('game');
  await first;
  unsub();
  assert.deepEqual(choices, ['granted']);
  assert.equal(assetsWaiting('game'), false);
  assert.equal(waitingForAssets(1), false);
  assert.ok(notifications > 0);
});

test('skipAssets releases the gate with skip', async () => {
  const choices: string[] = [];
  const waiting = prepareAssets('skip-game', 3, async () => true, choice => choices.push(choice));
  await tick();
  assert.equal(assetsWaiting('skip-game'), true);
  skipAssets('skip-game');
  await waiting;
  assert.deepEqual(choices, ['skip']);
  assert.equal(assetsWaiting('skip-game'), false);
});

test('cancelAssets releases the gate when the last task stops without calling decided', async () => {
  const choices: string[] = [];
  const first = prepareAssets('cancel-game', 4, async () => true, choice => choices.push(choice));
  const second = prepareAssets('cancel-game', 5, async () => assert.fail(), () => assert.fail());
  await tick();
  cancelAssets(4);
  assert.equal(waitingForAssets(4), false);
  assert.equal(waitingForAssets(5), true);
  cancelAssets(5);
  await Promise.all([first, second]);
  assert.deepEqual(choices, []);
  assert.equal(assetsWaiting('cancel-game'), false);
});

test('no gate needed resolves immediately without calling decided', async () => {
  const choices: string[] = [];
  await prepareAssets('open-game', 6, async () => false, choice => choices.push(choice));
  assert.deepEqual(choices, []);
  assert.equal(assetsWaiting('open-game'), false);
  assert.equal(waitingForAssets(6), false);
});

test('probe error does not block and does not call decided', async () => {
  const choices: string[] = [];
  await prepareAssets('err-game', 7, async () => { throw Error('offline'); }, choice => choices.push(choice));
  assert.deepEqual(choices, []);
  assert.equal(assetsWaiting('err-game'), false);
});
