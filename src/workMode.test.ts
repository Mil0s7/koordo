import assert from 'node:assert/strict';
import test from 'node:test';
import * as s from './state.ts';

const lead: s.Agent = { name: 'Lead', tool: 'claude', role: 'Koordynator', subagents: true, model: 'one', effort: '' };
const coder: s.Agent = { ...lead, name: 'Dev', role: 'Programista' };
const config: s.Config = { folder: 'app', roles: [], agents: [coder, lead], mcp: ['roblox'] };
const team = s.newProject(config);
const solo: s.Project = { ...team, solo: { choice: { name: lead.name, tool: lead.tool, model: 'two', effort: 'low' } } };

test('Solo is local to a chat and survives history restore with the selected model', () => {
  const history = s.remember({}, [solo, { ...team, config: { ...config, folder: 'second' } }]);
  assert.deepEqual(s.restore(team, history.app).solo, solo.solo);
  assert.equal(s.restore(team, history.second).solo, undefined);
  assert.equal(s.starter(config), lead.name);
  const args = s.sendArgs(solo, lead, 'fix', { run: 1, session: 'existing' });
  assert.equal(args.session, 'existing');
  assert.equal(args.prompt, 'fix');
  assert.match(args.instructions, /Work alone|Pracujesz solo|Trabaja en solitario/);
  assert.equal(args.agent.model, 'two');
  assert.equal(args.agent.subagents, false);
  assert.equal(args.readOnly, false);
  assert.deepEqual(args.mcp, config.mcp);
  assert.doesNotMatch(args.prompt + args.instructions, /"zlec"/);
  assert.equal(s.soloAgent(coder, solo.solo).model, coder.model);
  assert.equal(lead.model, 'one');
  assert.equal(s.sendArgs(team, lead, 'fix', { run: 2 }).readOnly, true);
});

test('queued tasks keep their workflow through mode switches, login and retry', () => {
  const waiting = s.awaitLogin(solo, coder.name, 'fix', [], 10, ['gcloud'], []);
  const ready = s.loginDone({ ...waiting, solo: undefined }, 'gcloud', true);
  const order = ready.queue[0];
  assert.equal(order.left, 0);
  assert.equal(s.teamJob(ready, coder, 'fix', {}, order), undefined);
  assert.equal(s.teamJob(solo, coder, 'fix', {}), undefined);
  const queued = s.queueMine(team, coder.name, 'fix', [], 10).queue[0];
  assert.equal(s.teamJob(solo, coder, 'fix', {}, queued)?.author, coder.name);
  assert.equal(s.sendArgs(solo, lead, 'fix', { run: 1, order: { ...queued, to: lead.name } }).readOnly, true);
  assert.equal(s.sendArgs(team, lead, 'fix', { run: 2, order: { ...order, to: lead.name } }).agent.model, 'two');
  const reply = s.say(ready, coder.name, '', 'ok', 12);
  assert.deepEqual(s.retryOrder(reply, reply.posts.at(-1)!)?.solo, solo.solo);
});

test('Solo cannot delegate even after the UI returns to Team and holds other work until done', () => {
  const last = s.queueMine(solo, lead.name, 'fix', [], 1).queue[0];
  const running = { ...team, chats: { Lead: { last, run: 1, left: 4, steps: [], started: 1 } } };
  assert.equal(s.held(running, { ...last, to: coder.name, solo: undefined }), true);
  const data = 'ok\n```koordo\n{"zlec":{"komu":"Dev","zadanie":"fix"}}\n```';
  const after = s.applyEvent({ projects: [running], current: 0 }, { kind: 'text', run: 1, data }, 2);
  const done = s.applyEvent(after, { kind: 'done', run: 1 }, 3).projects[0];
  assert.equal(done.queue.length, 0);
  assert.equal(done.checking, undefined);
  assert.equal(s.held(done, last), false);
});

test('handover uses the most recent solo task, attachments and response exactly once', () => {
  const waiting = s.queueMine(solo, coder.name, 'fix', ['screen.png'], 1);
  assert.equal(s.soloTask(waiting), undefined);
  const ready = s.say({ ...waiting, queue: [] }, coder.name, '', 'partial fix', 2);
  assert.deepEqual(s.soloTask(ready), { text: 'fix', images: ['screen.png'], reply: { author: 'Dev', text: 'partial fix' } });
  assert.equal(s.soloTask({ ...ready, solo: undefined }), undefined);
  assert.equal(s.soloTask(s.say(ready, s.ME, '', 'another task', 3)), undefined);
});
