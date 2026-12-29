import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openLayer } from './layers.ts';

const press = (key = 'Escape', isComposing = false, repeat = false) => {
  const e = { key, isComposing, repeat, taken: false, preventDefault() {}, stopImmediatePropagation() { e.taken = true; } };
  return e;
};

test('Escape closes only the top layer, then the one below, then goes on to the chat', () => {
  const closed: string[] = [];
  const window = openLayer(() => (closed.push('window'), window.remove()));
  const menu = openLayer(() => (closed.push('menu'), menu.remove()));
  const all = (e: ReturnType<typeof press>) => { for (const layer of [window, menu]) if (!e.taken) layer.key(e); return e; };
  assert.equal(all(press()).taken, true);
  assert.deepEqual(closed, ['menu']);
  assert.equal(all(press()).taken, true);
  assert.deepEqual(closed, ['menu', 'window']);
  assert.equal(all(press()).taken, false, 'no layer left: the chat gets the key');
});

test('other keys, IME input and an open system dialog leave the layer alone', () => {
  let dialog = false;
  const layer = openLayer(() => assert.fail('closed'), () => dialog);
  for (const e of [press('Enter'), press('Escape', true)]) assert.equal((layer.key(e), e.taken), false);
  dialog = true;
  const e = press();
  layer.key(e);
  assert.equal(e.taken, false);
  layer.remove();
});

test('a held Escape closes one layer only and goes no further', () => {
  const closed: string[] = [];
  const window = openLayer(() => (closed.push('window'), window.remove()));
  const menu = openLayer(() => (closed.push('menu'), menu.remove()));
  for (const e of [press(), press('Escape', false, true), press('Escape', false, true)]) {
    for (const layer of [window, menu]) if (!e.taken) layer.key(e);
    assert.equal(e.taken, true);
  }
  assert.deepEqual(closed, ['menu']);
  window.remove();
});
