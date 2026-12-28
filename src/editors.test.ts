import test from 'node:test';
import assert from 'node:assert/strict';
import { enabledEditor, projectEditors, setEditor } from './editors.ts';

test('editor access preserves project choices and defaults to off', () => {
  const picked = ['context7', 'roblox', '!roblox', 'blender', '!browser'];
  assert.equal(enabledEditor([], 'roblox'), false);
  assert.equal(enabledEditor(picked, 'roblox'), false);
  const on = setEditor(picked, 'roblox', true);
  assert.deepEqual(on, ['context7', 'blender', '!browser', 'roblox']);
  assert.deepEqual(setEditor(on, 'roblox', false), ['context7', 'blender', '!browser']);
});

test('only native integrations move to Project and missing enabled apps remain manageable', () => {
  const native = { name: 'roblox', target: 'StudioMCP', editor: true };
  assert.deepEqual(projectEditors([native], []), ['roblox']);
  assert.deepEqual(projectEditors([{ ...native, found: 'Claude' }], ['roblox']), []);
  assert.deepEqual(projectEditors([{ name: 'roblox', target: 'custom' }], ['roblox']), []);
  assert.deepEqual(projectEditors([], ['blender']), ['blender']);
});
