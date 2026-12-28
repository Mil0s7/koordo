import assert from 'node:assert/strict';
import test from 'node:test';
import { framesOf } from './reports.ts';

test('a window error keeps only places in Koordo files', () => {
  const stack = 'TypeError: secret C:\\Users\\Jan\n    at x (http://tauri.localhost/assets/index-Ab_1.js:12:345)\n    at y (index-Ab_1.js:1:2)';
  assert.deepEqual(framesOf(stack), ['index-Ab_1.js:12:345', 'index-Ab_1.js:1:2']);
  assert.deepEqual(framesOf(undefined), []);
});
