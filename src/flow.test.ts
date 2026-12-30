import test from 'node:test';
import assert from 'node:assert/strict';
import { flowOf } from './flow.ts';
import { newProject, type Config, type Order } from './state.ts';

test('the flow log names what a queued task waits for', () => {
  const config = { folder: 'C:/x', roles: [], mcp: [], agents: [{ name: 'Leon', tool: 'codex', model: '', effort: '', role: 'Programista' }] } as unknown as Config;
  const empty = newProject(config);
  const order: Order = { from: 'Maja', to: 'Leon', text: 'private text', left: 0 };
  const project = { ...empty, paused: undefined, queue: [order] };
  const waits = (change: object) => flowOf({ ...project, ...change }).queue[0].waits;
  assert.equal(waits({}), 'nothing');
  assert.equal(waits({ paused: true }), 'paused');
  assert.equal(waits({ merge: 'x' }), 'merge');
  assert.equal(waits({ chats: { Leon: { run: 1, steps: [], started: 0 } } }), 'agent_busy');
  assert.equal(waits({ queue: [{ ...order, login: ['vercel'] }] }), 'service_login');
  assert.deepEqual(flowOf({ ...project, merge: 'x' }).state, ['merge']);
  assert.ok(!JSON.stringify(flowOf(project)).includes('private'));
});
