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
  assert.equal(args.instructions, '');
  assert.equal(args.agent.solo, true);
  assert.equal(args.agent.model, 'two');
  assert.equal(args.agent.subagents, true);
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

test('Solo asks a mentioned agent for help and gets the result back', () => {
  const text = 'fix and ask @Rev and @Dev';
  const rev: s.Agent = { ...coder, name: 'Rev', role: 'Recenzent' };
  const base: s.Project = { ...solo, config: { ...config, agents: [coder, lead, rev] } };
  assert.match(s.sendArgs(base, lead, text, { run: 1 }).prompt, /"zlec"/);
  assert.doesNotMatch(s.sendArgs(base, lead, 'fix, mail a@Rev', { run: 1 }).prompt, /"zlec"/);
  const last: s.Order = { from: s.ME, to: 'Lead', text, left: 0, mine: true, solo: solo.solo };
  let state: s.State = { projects: [{ ...base, chats: { Lead: { last, run: 1, left: 0, steps: [], started: 1 } } }], current: 0 };
  const block = (...to: string[]) => 'ok\n```koordo\n' + JSON.stringify({ zlec: to.map((komu) => ({ komu, zadanie: 'look' })) }) + '\n```';
  state = s.applyEvent(state, { kind: 'text', run: 1, data: block('Rev', 'Dev') }, 2);
  assert.equal(s.held(state.projects[0], state.projects[0].queue[0]), true);
  let p = s.applyEvent(state, { kind: 'done', run: 1 }, 3).projects[0];
  assert.deepEqual(p.queue.map((o) => o.to), ['Rev', 'Dev']);
  for (const o of p.queue) assert.equal(s.held(p, o), false);
  const [ask, code] = p.queue;
  assert.equal(s.teamJob(p, coder, code.text, {}, code), undefined);
  assert.equal(s.sendArgs(p, rev, ask.text, { run: 2, order: ask }).readOnly, true);
  assert.equal(s.sendArgs(p, coder, code.text, { run: 3, order: code }).readOnly, false);
  const helper = (order: s.Order, run: number): s.Chat => ({ last: order, boss: 'Lead', run, left: 0, steps: [], started: 4 });
  p = { ...p, queue: [], chats: { ...p.chats, Rev: helper(ask, 2), Dev: helper(code, 3) } };
  for (const run of [2, 3]) {
    p = s.applyEvent({ projects: [p], current: 0 }, { kind: 'text', run, data: 'looks fine' }, 5).projects[0];
    p = s.applyEvent({ projects: [p], current: 0 }, { kind: 'done', run }, 6).projects[0];
    // pierwszy wynik czeka na drugiego pomocnika, a potem oba ruszają zamiast blokować się nawzajem
    assert.equal(s.held(p, p.queue[0]), run === 2);
  }
  assert.deepEqual(p.queue.map((o) => [o.to, o.report, o.solo]), [['Lead', true, solo.solo], ['Lead', true, solo.solo]]);
  assert.equal(p.checking, undefined);
  // raport nie zleca dalej, choć jego treść oznacza kogoś z zespołu
  p = { ...p, queue: [], chats: { Lead: { last: { ...p.queue[0] ?? last, mine: undefined, text: '@Rev' }, run: 4, left: 0, steps: [], started: 7 } } };
  assert.equal(s.applyEvent({ projects: [p], current: 0 }, { kind: 'text', run: 4, data: block('Rev') }, 8).projects[0].queue.length, 0);
});

test('generated images show up during the work and stay with the answer', () => {
  const last: s.Order = { from: s.ME, to: 'Lead', text: 'draw', left: 0, mine: true };
  const start: s.State = { projects: [{ ...team, chats: { Lead: { last, run: 1, steps: [], started: 1 } } }], current: 0 };
  const play = (...events: [string, string][]) => events.reduce((st, [kind, data]) => s.applyEvent(st, { kind, data, run: 1 } as s.AgentEvent, 2), start).projects[0];
  const live = play(['image', 'a.png'], ['text', 'Next one.'], ['activity', 'x'], ['image', 'b.png']);
  assert.deepEqual(live.chats.Lead.images, ['a.png', 'b.png']);
  const pictures = (text: string) => {
    const p = play(['image', 'a.png'], ['image', 'b.png'], ...(text ? [['text', text] as [string, string]] : []), ['done', '']);
    assert.equal(p.chats.Lead.images, undefined);
    return p.posts.at(-1)!.images;
  };
  assert.deepEqual(pictures('Ready'), ['a.png', 'b.png']);
  assert.deepEqual(pictures(''), ['a.png', 'b.png']);
  assert.deepEqual(pictures('![one](1.png)'), ['a.png', 'b.png']);
  assert.equal(pictures('![one](1.png) ![two](2.png)'), undefined);
});

test('handover uses the most recent solo task, attachments and response exactly once', () => {
  const waiting = s.queueMine(solo, coder.name, 'fix', ['screen.png'], 1);
  assert.equal(s.soloTask(waiting), undefined);
  const ready = s.say({ ...waiting, queue: [] }, coder.name, '', 'partial fix', 2);
  assert.deepEqual(s.soloTask(ready), { text: 'fix', images: ['screen.png'], reply: { author: 'Dev', text: 'partial fix' } });
  assert.equal(s.soloTask({ ...ready, solo: undefined }), undefined);
  assert.equal(s.soloTask(s.say(ready, s.ME, '', 'another task', 3)), undefined);
});
