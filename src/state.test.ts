import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as s from './state.ts';

const config: s.Config = {
  folder: 'C:\\x\\mysl',
  roles: [{ name: 'Koordynator', instructions: '' }, { name: 'Recenzent', instructions: '' }],
  agents: [{ name: 'Claude', tool: 'claude', model: 'sonnet', effort: 'medium', role: 'Koordynator' }],
};
const running = (): s.State => ({
  projects: [{ ...s.newProject(config), chats: { Claude: { run: 1, steps: [], started: 1000 } } }],
  current: 0,
});

test('events', () => {
  let state = s.applyEvent(running(), { run: 1, kind: 'session', data: 'abc' }, 2000);
  state = s.applyEvent(state, { run: 1, kind: 'activity', data: 'Czyta: a' }, 2000);
  assert.deepEqual(state.projects[0].chats.Claude.steps, ['Czyta: a']);
  state = s.applyEvent(state, { run: 1, kind: 'text', data: 'hej' }, 13_000);
  const [post] = state.projects[0].posts;
  assert.deepEqual([post.author, post.tool, post.took, post.color], ['Claude', 'claude', 12, s.ROLE_COLORS[0]]);
  assert.deepEqual(state.projects[0].chats.Claude.steps, []);
  state = s.applyEvent(state, { run: 1, kind: 'done' }, 14_000);
  assert.deepEqual(s.runningIds(state), []);
  assert.equal(state.projects[0].chats.Claude.session, 'abc');
  const ignored = s.applyEvent(state, { run: 9, kind: 'text', data: 'z zatrzymanego' }, 15_000);
  assert.equal(ignored.projects[0].posts.length, 1);
});

test('stop and team changes', () => {
  const project = running().projects[0];
  assert.deepEqual(s.runningIds({ projects: [s.stopAll(project, 0)], current: 0 }), []);
  const model = { ...config, agents: [{ ...config.agents[0], model: 'opus' }] };
  assert.ok(s.changeConfig(project, model).chats.Claude, 'sam model nie kasuje rozmowy');
  const role = { ...config, agents: [{ ...config.agents[0], role: 'Recenzent' }] };
  assert.equal(s.changeConfig(project, role).chats.Claude, undefined);
  assert.equal(s.freeName(config, 'Claude'), 'Claude 2');
  assert.match(s.checkConfig({ ...config, agents: [config.agents[0], config.agents[0]] })!, /już istnieje/);
  assert.equal(s.checkConfig(config), undefined);
});

test('history survives restart', () => {
  let state = s.applyEvent(running(), { run: 1, kind: 'session', data: 'abc' }, 2000);
  state = s.applyEvent(state, { run: 1, kind: 'text', data: 'hej' }, 3000);
  const old = { 'C:\\usuniety': { posts: [], sessions: {}, selected: '' } };
  const history: s.History = JSON.parse(JSON.stringify(s.remember(old, state.projects)));
  assert.ok(history['C:\\usuniety'], 'usunięty projekt zostaje w historii');

  const back = s.restore(s.newProject(config), history[config.folder]);
  assert.deepEqual([back.posts[0].text, back.chats.Claude.session, back.chats.Claude.run], ['hej', 'abc', undefined]);
  const lost = { projects: [{ ...back, chats: { Claude: { ...back.chats.Claude, run: 2 } } }], current: 0 };
  const after = s.applyEvent(lost, { run: 2, kind: 'error', data: 'No conversation found with session ID: abc' }, 0);
  assert.equal(after.projects[0].chats.Claude.session, undefined);
});

test('projects and efforts', () => {
  let state = s.addProject(running(), 'C:\\x\\inny');
  assert.deepEqual([state.projects.length, state.current], [2, 1]);
  state = s.addProject(state, 'c:\\x\\mysl\\');
  assert.deepEqual([state.projects.length, state.current], [2, 0]);
  state = s.removeProject(s.removeProject(state, 0), 0);
  assert.equal(state.projects.length, 1, 'ostatni zostaje');

  const accounts: s.Accounts = { claude: { loggedIn: true, models: [{ id: 'sonnet', label: 'Sonnet', efforts: ['low'] }] } };
  assert.equal(s.dropWrongEfforts(config, accounts).agents[0].effort, '');
  assert.equal(s.dropWrongEfforts(config, {}), config);
  assert.deepEqual(s.effortsFor({}, 'opencode', ''), []);
  assert.equal(s.duration(125), '2 min 5 s');
});
