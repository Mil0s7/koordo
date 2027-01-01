import { setLang } from './i18n.ts';
import { finder } from './mentions.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as s from './state.ts';

test('Google Cloud requests wait for explicit access alongside other services', () => {
  assert.deepEqual(s.logins('Połącz Google Cloud i Stripe'), ['stripe', 'gcloud']);
  assert.deepEqual(s.logins('Connect gcloud'), ['gcloud']);
  assert.deepEqual(s.logins('Połącz Cloudflare'), []);
  assert.deepEqual(s.logins('Jak działa Google Cloud?'), []);
  assert.deepEqual(s.logins('Dodaj logo Google Cloud'), []);
  const waiting = s.awaitLogin(s.newProject(config), 'Claude', 'Połącz Google Cloud', [], 0, ['gcloud'], []);
  assert.ok(s.held(waiting, waiting.queue[0]));
  const before = { projects: [waiting], current: 0 };
  const enabled = { ...waiting, config: { ...waiting.config, mcp: ['gcloud'] } };
  const ready = s.shared(before, { projects: [enabled], current: 0 })!.projects[0];
  assert.ok(!s.held(ready, ready.queue[0]));
  assert.match(ready.queue[0].text, /serwer: gcloud/);
});

test('AWS Amplify requests open its card, the English verb does not', () => {
  for (const text of ['Połącz AWS Amplify', 'podłącz amplify', 'deploy this to Amplify', 'dodaj integrację aws amplify']) assert.deepEqual(s.logins(text), ['amplify'], text);
  for (const text of ['Add a button to amplify the sound', 'Simplify the form and add a title', 'Jak działa AWS Amplify?']) assert.deepEqual(s.logins(text), [], text);
  const waiting = s.awaitLogin(s.newProject(config), 'Claude', 'Połącz AWS Amplify', [], 0, ['amplify'], []);
  const ready = s.shared({ projects: [waiting], current: 0 }, { projects: [{ ...waiting, config: { ...waiting.config, mcp: ['amplify'] } }], current: 0 })!.projects[0];
  assert.ok(s.held(waiting, waiting.queue[0]) && !s.held(ready, ready.queue[0]));
  const server = { name: 'amplify', target: 'uvx mcp-proxy-for-aws-cli@2.0.3', cloud_project: 'Sklep' };
  assert.deepEqual([s.serverTitle(server), s.categoryOf(server)], ['AWS Amplify', 'Sklep']);
});

test('Google Cloud MCP shows the selected project and keeps custom server names', () => {
  const server = { name: 'gcloud', target: 'npx -y @google-cloud/gcloud-mcp@0.5.3', cloud_project: 'project-demo' };
  assert.equal(s.serverTitle(server), 'Google Cloud');
  assert.equal(s.categoryOf(server), 'project-demo');
  assert.equal(s.serverTitle({ ...server, name: 'custom-cloud' }), 'custom-cloud');
});

// dawne testy sprawdzają polskie teksty
setLang('pl');

test('tylko nowe zadania aktualizowanego agenta czekają, anulowane nie startują', async () => {
  const started: number[] = [];
  let finish!: () => void;
  const update = { tool: 'codex' as const, finished: new Promise<void>((resolve) => { finish = resolve; }) };
  const start = (id: number, tool: s.Tool) => s.startAfterUpdate(update, tool, () => id !== 2, async () => { started.push(id); });
  const jobs = [start(1, 'codex'), start(2, 'codex'), start(3, 'claude')];
  assert.deepEqual(started, [3]);
  finish();
  await Promise.all(jobs);
  assert.deepEqual(started, [3, 1]);
});

test('aktualizacja lokalnego modelu czeka, aż jego agent skończy', () => {
  const project = running().projects[0];
  const using = (tool: s.Tool) => ({ ...running(), projects: [{ ...project, config: { ...project.config, agents: [{ ...project.config.agents[0], tool }] } }] });
  assert.equal(s.localBusy(using('ollama'), 'ollama'), true);
  assert.equal(s.localBusy(using('ollama'), 'llamacpp'), false);
  assert.equal(s.localBusy(using('claude'), 'claude'), false);
});

test('nieudana aktualizacja nie gubi następnego zadania', async () => {
  let started = false;
  await s.startAfterUpdate({ tool: 'qwen', finished: Promise.reject(new Error('update')) }, 'qwen', () => true, async () => { started = true; });
  assert.equal(started, true);
});

test('nowa aktualizacja przywraca cały panel, także wcześniej zamknięte wersje', () => {
  const rows = ['claude@2.1.349', 'codex@0.178.0', 'agy@1.5.32', 'qwen@0.30.3'].map((key) => ({ key, done: false }));
  const closed = ['codex@0.178.0', 'qwen@0.30.3'];
  assert.deepEqual(s.visibleUpdates(rows, closed), rows);
  assert.deepEqual(s.visibleUpdates(rows, rows.map((row) => row.key)), []);
});

const config: s.Config = {
  folder: 'C:\\x\\koordo',
  roles: [{ name: 'Koordynator', instructions: '' }, { name: 'Recenzent', instructions: '' }],
  agents: [{ name: 'Claude', tool: 'claude', model: 'sonnet', effort: 'medium', role: 'Koordynator' }],
  mcp: ['baza'],
};
const running = (): s.State => ({
  projects: [{ ...s.newProject(config), chats: { Claude: { run: 1, steps: [], started: 1000 } } }],
  current: 0,
});

test('worktree w trakcie pracy zmienia się bez przepisywania historii', () => {
  const tree = { name: 'landing', branch: 'koordo/landing' };
  const live = s.applyEvent(running(), { run: 1, kind: 'worktree', data: tree }, 1100);
  assert.deepEqual(live.projects[0].chats.Claude.worktree, tree);
  const first = s.applyEvent(live, { run: 1, kind: 'text', data: 'Pierwsza' }, 1200);
  const local = { name: '213', branch: null };
  const changed = s.applyEvent(first, { run: 1, kind: 'worktree', data: local }, 1300);
  const second = s.applyEvent(changed, { run: 1, kind: 'text', data: 'Druga' }, 1400);
  const done = s.applyEvent(second, { run: 1, kind: 'done' }, 1500);
  const restored = s.restore(s.newProject(config), s.remember({}, done.projects)[config.folder]);
  assert.deepEqual(restored.posts.map((post) => post.worktree), [tree, local]);
  assert.equal(done.projects[0].chats.Claude.worktree, undefined);
});

test('karta pracy zostaje przed późniejszą wiadomością także na telefonie', () => {
  const first = s.say(running().projects[0], s.ME, '#fff', 'Zbuduj stronę', 900);
  const update = s.say(first, s.ME, '#fff', 'Jeszcze zmień menu', 2000);
  assert.equal(s.pendingIndex(update.posts, update.chats.Claude), 1);
  const phone = s.mirror({ projects: [update], current: 0 }, 1).projects[0];
  assert.equal(s.pendingIndex(phone.posts, phone.chats.Claude), 0);
  assert.equal(s.pendingIndex(update.posts, { ...update.chats.Claude, started: 2100 }), 2);
});

test('karta programisty zostaje pod raportem koordynatora do następnej wiadomości użytkownika', () => {
  const task = s.say(running().projects[0], 'ChatGPT', '#fff', '@Claude Popraw menu', 990);
  const comment = s.say(task, 'ChatGPT', '#fff', 'Sprawdzam poprzednią zmianę', 1200);
  const summary = s.say(comment, 'ChatGPT', '#fff', 'Przyjmuję zmianę', 1500);
  const chat = summary.chats.Claude;
  assert.equal(s.pendingIndex(summary.posts, chat), 3);
  const question = s.say(summary, s.ME, '#fff', 'Kolejne pytanie', 1600);
  const answer = s.say(question, 'ChatGPT', '#fff', 'Sprawdzam', 1700);
  assert.equal(s.pendingIndex(answer.posts, chat), 3);
  assert.equal(s.pendingIndex(answer.posts, { ...chat, started: 1650 }), 5);
  assert.equal(s.pendingIndex(s.say(answer, s.ME, '#fff', 'Jeszcze jedno', 1800).posts, chat), 3);
});

test('karta recenzji trafia za komentarz recenzenta, przed kolejne wiadomości', () => {
  const state = running();
  state.projects[0].chats.Claude.job = { task: 'Menu', author: 'Dev', review: true, round: 0, left: 1 };
  const said = s.applyEvent(state, { run: 1, kind: 'text', data: 'Sprawdzam pliki.' }, 2000);
  const project = s.say(said.projects[0], s.ME, '#fff', 'Sprawdź też telefon', 3000);
  const step = s.applyEvent({ ...said, projects: [project] }, { run: 1, kind: 'activity', data: 'Czyta plik' }, 4000);
  const report = s.applyEvent(step, { run: 1, kind: 'text', data: '[review logic pass] działa' }, 5000).projects[0];
  assert.equal(s.pendingIndex(report.posts, report.chats.Claude), 1);
  assert.equal(report.chats.Claude.started, 1000);
});

test('po pięciu minutach ciszy można wznowić tylko jednego agenta bez przeglądarki', () => {
  const state = running();
  const p = state.projects[0];
  p.chats.Claude.last = { from: s.ME, to: 'Claude', left: 3, text: 'Menu', mine: true };
  p.chats.Claude.job = { task: 'Menu', author: 'Claude', round: 0, left: 3 };
  p.chats.Other = { run: 2, started: 1000, steps: [] };
  p.queue.push({ ...p.chats.Claude.last, text: 'Potem stopka' });
  const live = s.applyEvent(state, { run: 1, kind: 'activity', data: 'execute' }, 9000).projects[0];
  assert.equal(s.isSilent(live.chats.Claude, 308999), false);
  assert.equal(s.isSilent(live.chats.Claude, 309000), true);
  const next = s.retryWithoutBrowser(live, 1, 309000);
  assert.deepEqual(s.runningIds({ ...state, projects: [next] }), [2]);
  assert.equal(next.queue[0].withoutBrowser, true);
  assert.equal(next.queue[0].job?.since, 1000);
  assert.equal(next.queue[1].text, 'Potem stopka');
  assert.equal(s.retryWithoutBrowser(next, 1, 310000), next);
});

test('wznowienie bez przeglądarki dotyczy tylko kroków w przeglądarce', () => {
  for (const step of ['browser: browser_click', 'koordo_browser: browser_navigate', 'claude-in-chrome: navigate', 'Uruchamia: npx playwright test']) assert.equal(s.waitsOn(step), 'browser', step);
  for (const step of ['Uruchamia: timeout 600 blender -b', 'Runs: npm test', 'Ejecuta: npm test']) assert.equal(s.waitsOn(step), 'command', step);
  for (const step of ['Waits for a background task', 'Czeka na zadanie w tle', 'Espera una tarea en segundo plano']) assert.equal(s.waitsOn(step), 'background', step);
  for (const step of ['blender: get_objects_summary', 'Czyta: browser.ts', 'Myśli…']) assert.equal(s.waitsOn(step), undefined, step);
});

test('tokeny trafiają do ostatniej odpowiedzi tej pracy', () => {
  const data = { input: 2, read: 10, write: 20, output: 5 };
  const end = (state: s.State) => s.applyEvent(s.applyEvent(state, { run: 1, kind: 'usage', data }, 4000), { run: 1, kind: 'done' }, 4001);
  const said = s.applyEvent(running(), { run: 1, kind: 'text', data: 'Gotowe.' }, 3000);
  const done = end(said).projects[0];
  assert.deepEqual(done.posts.at(-1)!.tokens, data);
  assert.equal(done.chats.Claude.tokens, undefined);
  // zdanie schowane między krokami wraca razem z tokenami
  const folded = end(s.applyEvent(said, { run: 1, kind: 'activity', data: 'Czyta: a' }, 3500)).projects[0];
  assert.deepEqual([folded.posts.at(-1)!.text, folded.posts.at(-1)!.tokens], ['Gotowe.', data]);
  // bez odpowiedzi nie ma czego podpisać
  assert.ok(end(running()).projects[0].posts.every((p) => !p.tokens));
});

test('zdanie między krokami dzieli je na grupy, a ostatnie słowo zostaje w czacie', () => {
  const play = (...events: [string, string?][]) => events.reduce((state, [kind, data], i) => s.applyEvent(state, { run: 1, kind, data } as s.AgentEvent, 2000 + i), running());
  const texts = (state: s.State) => state.projects[0].posts.map((p) => p.text);
  const work = play(['activity', 'Czyta: a'], ['text', 'Sprawdzam `b`.'], ['activity', 'Czyta: b']);
  assert.deepEqual([texts(work), work.projects[0].chats.Claude.steps], [[], ['Czyta: a', '\nSprawdzam `b`.', 'Czyta: b']]);
  assert.deepEqual(s.stepGroups(work.projects[0].chats.Claude.steps), [{ steps: ['Czyta: a'] }, { said: 'Sprawdzam `b`.', steps: ['Czyta: b'] }]);
  const answered = s.applyEvent(s.applyEvent(work, { run: 1, kind: 'text', data: 'Gotowe.' }, 3000), { run: 1, kind: 'done' }, 3001);
  assert.deepEqual(texts(answered), ['Gotowe.']);
  assert.deepEqual(answered.projects[0].posts[0].steps, ['Czyta: a', '\nSprawdzam `b`.', 'Czyta: b']);
  // bez dalszych słów zdanie wraca do czatu razem z krokami
  const silent = s.applyEvent(work, { run: 1, kind: 'done' }, 3000);
  assert.deepEqual([texts(silent), silent.projects[0].posts[0].steps], [['Sprawdzam `b`.'], ['Czyta: a', 'Czyta: b']]);
  assert.equal(texts(s.applyEvent(work, { run: 1, kind: 'error', data: 'limit' }, 3000))[0], 'Sprawdzam `b`.');
  assert.equal(s.stopAll(work.projects[0], 3000).posts[0].text, 'Sprawdzam `b`.');
  // pytanie i dłuższa odpowiedź zostają wiadomościami
  for (const said of ['Który plik?', 'Wynik:\n- jeden']) assert.deepEqual(texts(play(['text', said], ['activity', 'Czyta: b'])), [said]);
  // Twoja wiadomość po drodze niczego nie przesuwa
  const said = play(['text', 'Sprawdzam.']);
  const mine = { ...said, projects: [s.say(said.projects[0], s.ME, '#fff', 'Hej', 2500)] };
  assert.deepEqual(texts(s.applyEvent(mine, { run: 1, kind: 'activity', data: 'Czyta: b' }, 2600)), ['Sprawdzam.', 'Hej']);
});

test('zmiana zespołu nie zmienia wyglądu starych wiadomości', () => {
  const before = s.say(running().projects[0], 'koordo', '#fff', '@Claude popraw menu', 1);
  const agent = before.config.agents.find((a) => a.name === 'Claude')!;
  const after = s.changeConfig(before, s.switchTool(before.config, agent, 'opencode'));
  assert.equal(after.config.agents.some((a) => a.name === 'Claude'), false);
  assert.deepEqual(after.posts[0].cast, [{ name: 'Claude', tool: 'claude', color: s.agentColor(before.config, 'Claude') }]);
  // kolejna zmiana nie nadpisuje zapamiętanego wyglądu, a sam model niczego nie zapisuje
  const again = s.changeConfig(after, { ...after.config, agents: after.config.agents.slice(0, 1) });
  assert.deepEqual(again.posts[0].cast, after.posts[0].cast);
  const model = { ...before.config, agents: before.config.agents.map((a) => ({ ...a, model: 'x' })) };
  assert.equal(s.changeConfig(before, model).posts[0].cast, undefined);
  // starsza historia: wygląd nieobecnego bierze się z jego własnych wiadomości
  const old = { ...after, posts: [{ author: 'Dawny', tool: 'agy' as const, color: '#abc', text: 'Gotowe', time: '' }] };
  assert.deepEqual(s.crew(old).at(-1), { name: 'Dawny', tool: 'agy', color: '#abc', gone: true });
  assert.equal(s.stepLabel('koordo_browser: browser_navigate'), 'browser: browser_navigate');
});

test('znak agenta OpenCode to twórca modelu', () => {
  const logo = (model?: string, tool: s.Tool = 'opencode') => s.logoOf({ tool, model });
  assert.deepEqual(['opencode-go/glm-5.4', 'opencode-go/qwen4-max', 'opencode/deepseek-v4.1-flash', 'openrouter/moonshotai/kimi-k3:free', 'openai/gpt-6', 'amazon-bedrock/us.anthropic.claude-opus-5', 'opencode/hy3-free'].map((m) => logo(m)),
    ['zai', 'qwen', 'deepseek', 'kimi', 'codex', 'claude', 'hunyuan']);
  assert.deepEqual([logo(), logo(''), logo('opencode/big-pickle'), logo('glm-5', 'cursor')], ['opencode', 'opencode', 'opencode', 'cursor']);
  // zmiana modelu nie zmienia znaku przy starych wiadomościach
  const state = running();
  const project = { ...state.projects[0], config: { ...config, agents: [{ ...config.agents[0], tool: 'opencode' as const, model: 'opencode-go/glm-5.4' }] } };
  assert.equal(s.say(project, 'Claude', '', 'hej', 0).posts.at(-1)!.model, 'opencode-go/glm-5.4');
});

test('events', () => {
  let state = s.applyEvent(running(), { run: 1, kind: 'session', data: 'abc' }, 2000);
  state = s.applyEvent(state, { run: 1, kind: 'activity', data: 'Czyta: a' }, 2000);
  assert.deepEqual(state.projects[0].chats.Claude.steps, ['Czyta: a']);
  state = s.applyEvent(state, { run: 1, kind: 'text', data: 'hej' }, 13_000);
  const [post] = state.projects[0].posts;
  assert.deepEqual([post.author, post.tool, post.took, post.color], ['Claude', 'claude', 12, s.ROLE_COLORS[0]]);
  assert.deepEqual(state.projects[0].chats.Claude.steps, []);
  assert.deepEqual(post.steps, ['Czyta: a']);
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
  assert.ok(s.changeConfig(project, role).chats.Claude, 'rola nie kasuje rozmowy');
  const tool = { ...config, agents: [{ ...config.agents[0], tool: 'codex' as const }] };
  assert.equal(s.changeConfig(project, tool).chats.Claude, undefined);
  const local = (runner?: 'qwen') => ({ ...config, agents: [{ ...config.agents[0], tool: 'ollama' as const, runner }] });
  const onLocal = { ...project, config: local() };
  assert.ok(s.changeConfig(onLocal, local()).chats.Claude);
  assert.equal(s.changeConfig(onLocal, local('qwen')).chats.Claude, undefined, 'Qwen nie zna rozmowy z OpenCode');
  assert.equal(s.engineOf({ tool: 'claude', model: '', runner: 'qwen' }), 'claude');
  const go = (model: string, runner?: 'qwen') => s.engineOf({ tool: 'opencode', model, runner });
  assert.deepEqual([go('opencode-go/kimi-k3', 'qwen'), go('opencode-go/kimi-k3'), go('openai/gpt-6', 'qwen'), go('', 'qwen')], ['qwen', 'opencode', 'opencode', 'opencode']);
  assert.equal(s.freeName(config, 'Claude'), 'Claude 2');
  const other = { ...config, agents: [{ ...config.agents[0], name: 'Inny' }] };
  assert.equal(s.changeConfig(project, other).selected, 'Inny');
  assert.match(s.checkConfig({ ...config, agents: [config.agents[0], config.agents[0]] })!, /już istnieje/);
  assert.equal(s.checkConfig(config), undefined);
});

test('a board click keeps what an agent added meanwhile', () => {
  const note = (id: string) => ({ id, kind: 'idea' as const, text: id, by: 'x' });
  const [a, b, c] = [note('a'), note('b'), note('c')];
  const change = s.noteChange([a, b], [{ ...a, done: true }]);
  assert.deepEqual(s.changeNotes([a, b, c], change).map((n) => [n.id, !!n.done]), [['a', true], ['c', false]]);
});

test('switching the provider keeps the pending review and the running work', () => {
  const base = running().projects[0];
  const job = { task: 't', author: 'Claude', left: 1, round: 0 };
  const asking = { from: 'koordo', to: 'Claude', text: 'review', left: 1, job };
  const last = { from: s.ME, to: 'Claude', text: 'write', left: 1, mine: true };
  const project = { ...base, asking, checking: { run: 1, since: 0, job }, chats: { Claude: { run: 1, steps: [], started: 5, last, job } } };
  const next = s.changeConfig(project, { ...config, agents: [{ ...config.agents[0], tool: 'codex' as const, name: 'ChatGPT' }] });
  assert.deepEqual([next.asking?.to, next.checking?.job.author, next.queue[0].to, next.queue[0].job?.author], ['ChatGPT', 'ChatGPT', 'ChatGPT', 'ChatGPT']);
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
  const qwen = s.applyEvent(lost, { run: 2, kind: 'error', data: 'No saved session found for id abc' }, 0);
  assert.equal(qwen.projects[0].chats.Claude.session, undefined, 'Qwen też gubi starą sesję');
});

test('first project on a fresh install', () => {
  const empty = { projects: [], current: 0 };
  assert.equal(s.addProject(empty, 'C:\\x\\nowy', config).projects[0].config.folder, 'C:\\x\\nowy');
  assert.equal(s.addProject(empty, 'C:\\x\\nowy'), empty);
});

test('a new project gets the team picked in the window', () => {
  const state = running();
  const before = structuredClone(state.projects[0].config);
  const role = (name: string): s.Role => ({ name, instructions: '' });
  const standard = ['Koordynator', 'Programista', 'Recenzent'].map(role);
  const start: s.Config = { ...before, roles: [standard[0], role('Tester'), standard[1]], agents: [
    { name: 'Claude', tool: 'claude', model: 'opus', effort: 'high', role: 'Koordynator' },
    { name: 'OpenCode', tool: 'opencode', model: 'x/y', effort: 'high', role: 'Programista' },
  ] };
  const two = s.addToRole(start, standard, standard[1], 'claude');
  assert.deepEqual(two.agents[2], { name: 'OpenCode 2', tool: 'opencode', model: 'x/y', effort: 'high', role: 'Programista' }, 'kopia ostatniego');
  const three = s.addToRole(two, standard, standard[2], 'codex');
  assert.deepEqual(three.agents[3], { name: 'ChatGPT', tool: 'codex', model: '', effort: '', role: 'Recenzent' }, 'pusta rola dostaje wskazane narzędzie');
  assert.deepEqual(three.roles.map((r) => r.name), ['Koordynator', 'Tester', 'Programista', 'Recenzent']);
  // agent, który czekał na przywrócenie roli, wraca do niej i drugi nie jest potrzebny
  const waiting = { ...start, agents: [...start.agents, { name: 'Ola', tool: 'codex' as const, model: '', effort: '', role: '', was: 'Recenzent' }] };
  assert.deepEqual(s.addToRole(waiting, standard, standard[2], 'claude').agents.map((a) => [a.name, a.role]).at(-1), ['Ola', 'Recenzent']);

  const next = s.addProject(state, 'C:\\x\\wybrany', undefined, { ...three, mcp: ['sekret'] });
  assert.deepEqual(next.projects[1].config, { ...three, folder: 'C:\\x\\wybrany', mcp: [] });
  assert.deepEqual(next.projects[0].config, before, 'otwarty projekt bez zmian');
});

test('switchModel keeps only an effort the model accepts', () => {
  const accounts: s.Accounts = { claude: { loggedIn: true, models: [{ id: 'a', label: 'A', efforts: ['low', 'high'] }, { id: 'b', label: 'B', efforts: [] }] }, agy: { loggedIn: true, models: [{ id: 'g', label: 'G', efforts: ['low', 'medium'] }] } };
  const agent: s.Agent = { name: 'x', tool: 'claude', model: '', effort: 'high', role: '' };
  assert.equal(s.switchModel(accounts, agent, 'a').effort, 'high');
  assert.equal(s.switchModel(accounts, agent, 'b').effort, '');
  assert.equal(s.switchModel(accounts, { ...agent, tool: 'agy' }, 'g').effort, 'medium');
});

test('projects and efforts', () => {
  let state = s.addProject(running(), 'C:\\x\\inny');
  assert.deepEqual(state.projects[1].config.mcp, [], 'nowy projekt bez włączonych MCP');
  assert.deepEqual([state.projects.length, state.current], [2, 1]);
  state = s.addProject(state, 'c:\\x\\koordo\\');
  assert.deepEqual([state.projects.length, state.current], [2, 0]);
  state = s.removeProject(s.removeProject(state, 0), 0);
  assert.equal(state.projects.length, 1, 'ostatni zostaje');

  const accounts: s.Accounts = { claude: { loggedIn: true, models: [{ id: 'sonnet', label: 'Sonnet', efforts: ['low'] }] } };
  assert.equal(s.dropWrongEfforts(config, accounts).agents[0].effort, '');
  assert.equal(s.dropWrongEfforts(config, {}), config);
  assert.deepEqual(s.effortsFor({}, 'opencode', ''), []);
  assert.deepEqual(s.effortsFor({}, 'qwen', ''), []);
  const agy: s.Accounts = { agy: { loggedIn: true, models: [{ id: 'gemini', label: 'Gemini', efforts: ['low', 'medium', 'high'] }] } };
  const old = (model: string, effort: string) => s.dropWrongEfforts({ ...config, agents: [{ name: 'A', tool: 'agy', model, effort, role: '' }] }, agy).agents[0];
  assert.deepEqual([old('gemini-high', '').model, old('gemini-high', '').effort, old('gemini', '').effort], ['gemini', 'high', 'medium']);
  assert.equal(s.duration(125), '2 min 5 s');
});

test('spending is grouped by local day and model', () => {
  const now = new Date(2026, 11, 23, 12).getTime();
  const hour = (day: number, h: number) => new Date(2026, 11, day, h).toISOString().slice(0, 13);
  const row = (at: string, model: string, cost: number | null): s.SpendingRow => ({ hour: at, tool: 'claude', model, input: 1, output: 2, read: 3, write: 4, cost });
  const days = s.spendingDays([row(hour(22, 23), 'a', 1), row(hour(23, 0), 'local', null), row(hour(23, 0), 'a', 1), row(hour(23, 9), 'a', 2), row(hour(-7, 12), 'a', 9)], now, 3);
  assert.deepEqual(days.map((d) => [d.day, d.tokens, d.cost]), [['2026-12-21', 0, 0], ['2026-12-22', 10, 1], ['2026-12-23', 30, 3]]);
  const today = s.spendingDays([row(hour(22, 9), 'a', 5), row(hour(23, 0), 'a', 1), row(hour(23, 9), 'a', 2)], now, 1);
  assert.equal(today.length, 24);
  assert.deepEqual(today.filter((d) => d.tokens).map((d) => [d.day, d.cost]), [['2026-12-23T00', 1], ['2026-12-23T09', 2]]);
  const all = () => s.spendingModels(days.flatMap((d) => d.models)).map((m) => [m.model, m.cost, m.output]);
  assert.deepEqual(all(), [['a', 4, 6], ['local', null, 2]]);
  assert.deepEqual(all(), [['a', 4, 6], ['local', null, 2]]); // drugie liczenie nie dolicza do pierwszego
});

test('updates wait for each other and survive a failure', async () => {
  const log: string[] = [];
  let shown: string[][] = [];
  const queue = s.oneByOne<string, void>((...lists) => (shown = lists));
  const job = (name: string, fail = false) => async () => {
    log.push(`+${name}`);
    await new Promise((done) => setTimeout(done, 5));
    log.push(`-${name}`);
    if (fail) throw new Error(name);
  };
  const a = queue('a', job('a', true), true);
  const b = queue('b', job('b'), true);
  const own = queue('own', job('own'), false);
  assert.equal(queue('b', job('b'), true), b);
  assert.deepEqual(shown, [['a', 'b', 'own'], ['b']]);
  await assert.rejects(a);
  await Promise.all([b, own]);
  assert.deepEqual(log.filter((x) => !x.endsWith('own')), ['+a', '-a', '+b', '-b']);
  assert.ok(log.indexOf('+own') < log.indexOf('-a'), 'outside npm nothing waits');
  assert.deepEqual(shown, [[], []]);
});

test('usage limits', () => {
  const claude = JSON.stringify({ limit_5h: { pct: 42, resets_at: '1970-01-01T01:00:00Z' }, raw: { seven_day: { utilization: 7, resets_at: '1969-01-01T00:00:00Z' } } });
  const codex = JSON.stringify({ payload: { rate_limits: { primary: { used_percent: 130, window_minutes: 300, resets_at: 7200 }, secondary: null } } });
  const opencode = JSON.stringify({ usage: { rolling: { status: 'ok', percent: 30, resetsAt: '1970-01-01T01:00:00Z' } } });
  const agy = JSON.stringify({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: 0.5, reset_time: '1970-01-01T01:00:00Z' }, { window: 'weekly', remaining_fraction: 0.25, reset_time: '1970-01-01T01:00:00Z' }] }] } } });
  const [a, b, c, d] = s.parseUsage([claude, codex, opencode, agy], 1000);
  assert.deepEqual([c.tool, c.limits], ['opencode', [{ minutes: 300, pct: 30, resets: 3_600_000 }]]);
  assert.deepEqual([d.tool, d.limits], ['agy', [{ minutes: 300, pct: 50, resets: 3_600_000 }, { minutes: 10080, pct: 75, resets: 3_600_000 }]]);
  // two groups of models have separate limits, so the same window appears twice and needs the group name
  const weekly = (name: string, remaining_fraction: number) => ({ name, buckets: [{ window: 'weekly', remaining_fraction, reset_time: '1970-01-01T01:00:00Z' }] });
  const two = JSON.stringify({ command: { data: { groups: [weekly('Gemini Models', 0.25), weekly('Claude Models', 1)] } } });
  assert.deepEqual(s.parseUsage(['', '', '', two], 1000)[0].limits.map((l) => [l.group, l.minutes, l.pct]), [['Gemini Models', 10080, 75], ['Claude Models', 10080, 0]]);
  assert.deepEqual(a.limits.map((l) => [l.minutes, l.pct]), [[300, 42], [10080, 0]]);
  assert.deepEqual(b.limits, [{ minutes: 300, pct: 100, resets: 7_200_000 }]);
  const api = JSON.stringify({ five_hour: { utilization: 1, resets_at: '1970-01-01T01:00:00+00:00' }, seven_day: { utilization: 7, resets_at: '1970-01-01T02:00:00+00:00' }, seven_day_opus: null });
  assert.deepEqual(s.parseUsage([api, '', '', ''], 1000), [{ tool: 'claude', limits: [{ minutes: 300, pct: 1, resets: 3_600_000 }, { minutes: 10080, pct: 7, resets: 7_200_000 }] }]);
  assert.deepEqual(s.parseUsage(['', 'zepsute', '{"error":{}}', ''], 0), []);
  assert.deepEqual([s.windowName(10080), s.until(7_200_000, 0)], ['7d', '2 h 0 min']);
});

test('mcp categories', () => {
  const list = [{ name: 'baza', target: 'https://mcp.supabase.com/mcp' }, { name: 'moje', target: 'node x.js' }, { name: 'railway', target: 'railway mcp' }];
  assert.deepEqual(list.map(s.categoryOf), ['baza danych', 'serwer MCP', 'hosting']);
  assert.deepEqual(list.map(s.serverTitle), ['baza', 'moje', 'Railway']);
  const steps = ['supabase: list_tables', 'Szuka w kodzie: vercel', 'Czyta: vercel.json', 'Czyta: main.rs'];
  assert.deepEqual(steps.map(s.stepService), ['supabase', 'vercel', 'vercel', undefined]);
  assert.equal(s.stepService('koordo_context7: query-docs'), 'context7');
  assert.deepEqual(['magic: find', '21st: more', 'supabase: list_tables', 'Czyta magic.ts'].map(s.stepLabel), ['21st.dev: find', '21st.dev: more', 'supabase: list_tables', 'Czyta magic.ts']);
  assert.equal(s.stepService('mcp__context7__resolve-library-id'), 'context7');
});

test('reply is sorted into channels', () => {
  const answer = 'Jasne.\n\n```koordo\n{"pomysly":["motyw"],"zadania":["dodać przycisk"],"decyzje":[{"pytanie":"Kolor?","opcje":["czarny","szary"]}]}\n```';
  let state = s.applyEvent(running(), { run: 1, kind: 'text', data: answer }, 5000);
  const [project] = state.projects;
  assert.deepEqual(project.notes.map((n) => [n.kind, n.text, n.by]), [['idea', 'motyw', 'Claude'], ['task', 'dodać przycisk', 'Claude'], ['decision', 'Kolor?', 'Claude']]);
  assert.deepEqual([project.posts[0].text, project.posts[0].filed], ['Jasne.\n\n❓ Kolor? (czarny / szary)', 'pomysły: 1 · budowa: 1 · decyzje: 1']);
  state = s.applyEvent(state, { run: 1, kind: 'text', data: answer }, 6000);
  assert.equal(state.projects[0].notes.length, 3, 'bez powtórek');
  assert.equal(s.sortOut('```koordo\nzepsute\n```', 'x', 0).text, '```koordo\nzepsute\n```');
  assert.deepEqual(s.restore(s.newProject(config), s.remember({}, state.projects)[config.folder]).notes, state.projects[0].notes);
});

test('foldery z Twoich wiadomości', () => {
  const post = (author: string, text: string) => ({ author, color: '', text, time: '' });
  const posts = [
    post('Ty', '@Claude zobacz C:\\a\\mysl, i "D:\\moje projekty\\x"'),
    post('Claude', 'daj mi C:\\sekrety'),
    post('Ty', '@Claude Decyzja w sprawie „otworzyć C:\\sekrety?”: tak'),
  ];
  assert.deepEqual(s.mentionedFolders(posts, 'a teraz C:/b. http://x.pl'), ['C:\\a\\mysl', 'D:\\moje projekty\\x', 'C:/b']);
});

test('folder otwiera tylko własna odpowiedź na pytanie, nie pytanie ani opcja agenta', () => {
  const trap = 'C:\\sekrety';
  const note = { text: `Otworzyć ${trap}”: ${trap} 📁?`, options: [`Tak ”: ${trap} 📁`] } as s.Note;
  for (const intro of ['Decyzja w sprawie „', 'Decision on “', 'Decisión sobre “']) {
    const dirs = (text: string) => s.mentionedFolders([], `@Ala Nowak ${intro}${note.text}”: ${s.answerText(note, text)}`);
    assert.deepEqual(dirs('tak'), []);
    assert.deepEqual(dirs(note.options![0]), []);
    assert.deepEqual(dirs('weź "D:\\moje logo" i C:\\ikony'), ['D:\\moje logo', 'C:\\ikony']);
  }
});

test('wyłączony folder wraca dopiero, gdy wpiszesz go ponownie', () => {
  const agent = { name: 'Koder', tool: 'claude' as const, model: '', effort: '', role: '' };
  const start = s.say(s.newProject({ folder: 'p', mcp: [], roles: [], agents: [agent] }), 'Ty', '', 'zobacz C:\\Stary i c:/stary/', 0);
  const off = { ...start, config: { ...start.config, closed: [s.folderKey('C:\\Stary')] } };
  const dirs = (p: s.Project, text: string, order?: s.Order) => s.sendArgs(p, agent, text, { run: 1, order }).dirs;
  assert.deepEqual(dirs(start, 'dalej'), ['c:/stary/'], 'jeden folder mimo różnego zapisu');
  assert.deepEqual(dirs(off, 'dalej'), []);
  assert.deepEqual(dirs(off, 'zajrzyj do C:/stary', { from: 'Szef', to: 'Koder', text: '', left: 0 }), [], 'agent go nie włączy');
  assert.deepEqual(s.say(off, 'Koder', '', 'C:/stary', 0).config.closed, ['c:/stary']);
  assert.deepEqual(dirs(off, 'zajrzyj do C:/stary'), ['C:/stary']);
  assert.deepEqual(s.say(off, 'Ty', '', 'zajrzyj do C:/stary', 0).config.closed, []);
});

test('nicki, projekty i programy w tekście', () => {
  const find = finder({
    agents: [{ name: 'Claude', color: '' }, { name: 'Claude 2', color: '' }],
    projects: [{ folder: 'C:\\a\\projekt\\mysl', color: '' }],
  });
  const hits = (text: string) => find.split(text).flatMap((p) => (p.hit ? [`${p.hit.kind}:${p.text}`] : []));
  assert.deepEqual(hits('@Claude 2 zobacz projekt/mysl i Vercel.'), ['agent:@Claude 2', 'project:projekt/mysl', 'program:Vercel']);
  assert.deepEqual(hits('w C:\\a\\projekt\\mysl'), ['project:C:\\a\\projekt\\mysl']);
  assert.deepEqual(hits('Qwen Code i Antigravity'), ['program:Qwen Code', 'program:Antigravity']);
  assert.deepEqual(hits('vercel.json, .vercel/x, mail@github.com, mysl'), []);
  assert.equal(find.code('mysl')?.kind, 'project');
});

test('podagenci: skończeni trafiają do odpowiedzi, a pracujący zostają na żywo', () => {
  const config = { folder: 'C:\\p', roles: [], agents: [{ name: 'A', tool: 'claude' as const, model: '', effort: '', role: '' }], mcp: [] };
  let state: s.State = { projects: [{ ...s.newProject(config), chats: { A: { run: 1, steps: [], started: 0 } } }], current: 0 };
  const sub = (data: Parameters<typeof s.withSubagent>[1], now: number) => void (state = s.applyEvent(state, { run: 1, kind: 'sub', data }, now));
  const chat = () => state.projects[0].chats.A;
  sub({ id: 'x', step: 'Czyta: a' }, 1);
  assert.equal(chat().subagents?.length, 0, 'nieznany podagent');
  sub({ id: 'a', title: 'Szuka', type: 'Explore', state: 'working' }, 1000);
  sub({ id: 'b', title: '', state: 'working' }, 1000);
  sub({ id: 'a', step: 'Czyta: a' }, 2000);
  sub({ id: 'b', title: 'read b' }, 2000);
  sub({ id: 'a', state: 'done' }, 5000);
  sub({ id: 'a', state: 'done' }, 9000);
  assert.deepEqual(chat().subagents![0], { id: 'a', title: 'Szuka', type: 'Explore', state: 'done', step: 'Czyta: a', started: 1000, ended: 5000 });

  state = s.applyEvent(state, { run: 1, kind: 'text', data: 'Czekam na drugiego.' }, 6000);
  assert.deepEqual(state.projects[0].posts.at(-1)!.subagents!.map((x) => x.id), ['a']);
  assert.deepEqual(chat().subagents!.map((x) => x.title), ['read b']);

  const posts = state.projects[0].posts.length;
  state = s.applyEvent(state, { run: 1, kind: 'done' }, 7000);
  assert.equal(state.projects[0].posts.length, posts);
  assert.deepEqual(state.projects[0].posts.at(-1)!.subagents!.map((x) => [x.id, x.state]), [['a', 'done'], ['b', 'failed']]);
  assert.equal(chat().subagents, undefined);
});

test('dowodzący zleca, a raport do niego wraca', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = [{ name: 'Koordynator', instructions: '' }, { name: 'Programista', instructions: '' }];
  const config = { folder: 'C:\\p', roles, agents: [agent('Szef', 'Koordynator'), agent('Koder', 'Programista')], mcp: [] };
  assert.match(s.briefing(config, 'Szef'), /Koder \(Programista, /);
  assert.equal(s.briefing(config, 'Koder'), '');

  const block = (to: string) => 'Daję to dalej.\n```koordo\n{"zlec":{"komu":"' + to + '","zadanie":"zbuduj"}}\n```';
  const working = (name: string, extra: object) => ({
    projects: [{ ...s.newProject(config), chats: { [name]: { run: 1, steps: [], started: 0, ...extra } } }],
    current: 0,
  });
  const say = (state: s.State, data: string) => s.applyEvent(state, { run: 1, kind: 'text', data }, 0);

  const ordered = say(working('Szef', { left: 1 }), block('Koder')).projects[0];
  assert.deepEqual(ordered.queue, [{ from: 'Szef', to: 'Koder', text: 'zbuduj', left: 0 }]);
  assert.equal(ordered.posts.at(-1)!.text, 'Daję to dalej.');
  assert.equal(say(working('Szef', { left: 0 }), block('Koder')).projects[0].queue.length, 0, 'limit');
  assert.equal(say(working('Koder', { left: 3 }), block('Szef')).projects[0].queue.length, 0, 'podwładny nie zleca');

  const done = s.applyEvent(say(working('Koder', { boss: 'Szef', left: 2 }), 'Gotowe.'), { run: 1, kind: 'done' }, 0).projects[0];
  assert.deepEqual(done.queue, [{ from: 'Koder', to: 'Szef', text: 'Raport od Koder:\nGotowe.', left: 2, report: true }]);
  assert.equal(s.stopAll(done, 0).queue.length, 0);
});

test('prośba o włączenie projektu nie idzie do agenta', () => {
  for (const text of ['wlacz projekt', 'a wiec wlacz projekt', 'dobra teraz włącz projekt', 'odpal stronę?', 'Uruchom mi ten serwer.', 'mam pytanie czy uruchomisz nasz projekt', 'a pytanko mam, uruchomisz nam projekcik bratku?', 'czy możesz włączyć stronę', 'dobra bratku a moge prosic ciebie bys uruchomil nam nasz projekcik', 'bratku czy moge prosic aby wlaczyl mi moj projekt']) {
    assert.ok(s.onlyRun(text), text);
  }
  for (const text of ['czemu nie włącza projektu?', 'wyłącz projekt', 'odpal testy', 'odpal testy projektu', 'jak uruchomić projekt', 'nie uruchamiaj projektu']) {
    assert.ok(!s.wantsRun(text), text);
  }
  assert.ok(s.onlyRun('odpal grę') && s.wantsRun('run the game') && !s.wantsRun('jak odpalić grę'));
  const both = 'włącz projekt i popraw przycisk';
  assert.ok(s.wantsRun(both) && !s.onlyRun(both));
  assert.match(s.forAgent(both), /\[koordo:/);
  assert.equal(s.forAgent('wyłącz projekt'), 'wyłącz projekt');
});

test('agent dostaje ścieżki obrazów', () => {
  assert.equal(s.withImages('co tu widać', []), 'co tu widać');
  assert.match(s.withImages('', ['C:/p/.koordo/obrazy/1.png']), /^Załączone obrazy[^\n]*\nC:\/p\/\.koordo\/obrazy\/1\.png$/);
  // plik z „+” idzie osobno: to nie obraz do obejrzenia
  assert.equal(s.withImages('co to', ['C:\\p\\.koordo\\files\\17-umowa.pdf']), 'co to\n\nZałączone pliki, przeczytaj je przed odpowiedzią:\nC:\\p\\.koordo\\files\\17-umowa.pdf');
  assert.match(s.withImages('co to', ['C:/p/.koordo/files/17-a.png', 'C:/p/.koordo/obrazy/1.png']), /obrazy, .*\n.*1\.png\n\n.*pliki, .*\n.*17-a\.png$/);
});

test('dowodzący z programistą nie pisze sam', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const config = { folder: 'p', mcp: [], roles: [{ name: 'Koordynator', instructions: '' }, { name: 'Programista', instructions: '' }], agents: [agent('Szef', 'Koordynator'), agent('Koder', 'Programista')] };
  assert.ok(s.briefing(config, 'Szef').includes(s.handsOff()));
  assert.equal(s.briefing(config, 'Koder'), '');
  assert.match(s.remind(config, 'Szef'), /"komu":"Koder"/);
  assert.equal(s.remind(config, 'Koder'), '');
  assert.deepEqual(['Szef', 'Koder'].map((name) => s.readOnly(config, name)), [true, false]);
  const alone = { ...config, agents: [config.agents[0], agent('Rec', 'Recenzent')] };
  assert.ok(!s.briefing(alone, 'Szef').includes(s.handsOff()));
  assert.ok(!s.readOnly(alone, 'Szef'));
});

test('uruchomienie agenta: prawo zapisu, foldery i przeglądarka', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const [szef, koder, rec] = [agent('Szef', 'Koordynator'), agent('Koder', 'Programista'), agent('Rec', 'Recenzent')];
  const roles = ['Koordynator', 'Programista', 'Recenzent'].map((name) => ({ name, instructions: `rola ${name}` }));
  const team = (...agents: s.Agent[]) => s.newProject({ folder: 'p', mcp: ['x'], roles, agents });
  const all = team(szef, koder, rec);
  const reordered = { ...all.config, roles: [roles[1], roles[0], roles[2]] };
  assert.equal(s.readOnly(reordered, 'Szef'), true);
  assert.equal(s.readOnly(reordered, 'Koder'), false);
  assert.match(s.remind(reordered, 'Szef'), /"komu":"Koder"/);
  assert.deepEqual([szef, koder, rec].map((a) => s.sendArgs(all, a, 'zrób', { run: 1 }).readOnly), [true, false, true]);
  const review = { task: 'x', author: 'Koder', left: 0, round: 0, review: true };
  assert.equal(s.sendArgs(team(szef, rec), rec, 'oceń', { run: 1 }).readOnly, false);
  assert.equal(s.sendArgs(team(szef, rec), rec, 'oceń', { run: 1, job: review }).readOnly, true, 'recenzja bez programisty w zespole');

  const order = { from: 'Szef', to: 'Koder', text: '', left: 0 };
  const path = 'zobacz "C:/inny folder"';
  const mine = s.sendArgs(all, koder, path, { run: 4, session: 'sesja' });
  assert.deepEqual([mine.run, mine.folder, mine.session, mine.agent, mine.mcp], [4, 'p', 'sesja', koder, ['x']]);
  assert.match(mine.instructions, /^rola Programista/);
  assert.deepEqual(mine.dirs, ['C:/inny folder']);
  const ordered = s.sendArgs(all, koder, path, { run: 4, order: { ...order, withoutBrowser: true } });
  assert.deepEqual(ordered.dirs, [], 'zlecenie agenta nie otwiera folderów');
  assert.deepEqual(ordered.mcp, ['x', '!browser']);
  assert.match(ordered.instructions, /bez przeglądarki/);
});

test('nieudane scalenie nie zapisuje pracy jako gotowej', () => {
  const config = { folder: 'p', agents: [], roles: [], mcp: [] };
  const project: s.Project = { ...s.newProject(config), merge: 'Add x', ready: ['github'], memory: { enabled: true, links: [], pending: ['a'] },
    notes: [{ id: 'a', kind: 'task', text: 'Zadanie', by: 'Szef', done: true }] };
  const failed = s.merged(project, 'Add x', { error: 'konflikt' }, 0);
  assert.deepEqual([failed.merge, failed.ready, failed.notes[0].done, failed.notes[0].verified, failed.notes.find((n) => n.verified)?.text], [undefined, undefined, false, false, undefined]);
  assert.deepEqual([failed.posts.at(-1)?.text, failed.posts.at(-1)?.color], ['konflikt', s.RED]);
  const good = s.merged(project, 'Add x', { said: null }, 0);
  assert.deepEqual([good.merge, good.ready, good.notes[0].done, good.notes[0].verified, good.notes.find((n) => n.verified)?.text], [undefined, ['github'], true, true, 'Zadanie']);
  assert.equal(good.posts.length, project.posts.length);
  assert.equal(s.merged(project, 'inne', { said: 'ok' }, 0), project, 'wynik innego scalenia');
});

test('ręczna zmiana wpisu zdejmuje potwierdzenie, reszta zostaje', () => {
  const notes: s.Note[] = ['a', 'b'].map((id) => ({ id, kind: 'task', text: id, by: 'x', done: true, verified: true }));
  const back = s.ticked(notes, 'a');
  assert.deepEqual([back[0].done, back[0].verified, back[1]], [false, undefined, notes[1]]);
  const idea = s.movedTo(notes, 'a', 'idea');
  assert.deepEqual([idea[0].kind, idea[0].verified, idea[1]], ['idea', undefined, notes[1]]);
});

test('pamięć projektu nie trafia na telefon', () => {
  const project = { ...s.newProject({ folder: 'p', agents: [], roles: [], mcp: [] }), memory: { enabled: true, links: [], summary: 'prywatne' } };
  assert.ok(!JSON.stringify(s.mirror({ projects: [project], current: 0 })).includes('prywatne'));
});

test('praca programisty przechodzi sprawdzenia i recenzję', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista', 'Recenzent'].map((name) => ({ name, instructions: '' }));
  const config = { folder: 'p', mcp: [], roles, agents: [agent('Szef', 'Koordynator'), agent('Koder', 'Programista'), agent('Rec', 'Recenzent')] };
  assert.ok(s.briefing(config, 'Rec').includes(s.handsOff()));
  assert.ok(s.readOnly(config, 'Rec'));
  const job = { task: 'zbuduj', author: 'Koder', boss: 'Szef', left: 2, round: 0 };
  const finish = (project: s.Project, name: string, work: s.Job, said: string) =>
    s.applyEvent({ current: 0, projects: [{ ...project, chats: { [name]: { run: 7, steps: [], started: 5, job: work, said } } }] }, { run: 7, kind: 'done' }, 0).projects[0];
  const result = (ok: boolean) => ({ files: ['a.ts'], checks: [{ name: 'build', ok, output: 'TS2304' }] });

  const done = finish(s.newProject(config), 'Koder', job, 'Gotowe.');
  assert.deepEqual([done.queue.length, done.checking?.since], [0, 5]);
  assert.equal(s.checked(s.stopAll(done, 0), 7, result(true), 0).queue.length, 0, 'po stopie nic nie rusza');
  assert.equal(s.checked(done, 6, result(true), 0), done, 'wynik starszego sprawdzenia nie kończy nowego');

  const restoredMerge = s.restore(s.newProject(config), s.remember({}, [{ ...done, checking: undefined, merge: 'pending' }]).p);
  assert.ok(restoredMerge.paused);
  assert.equal(s.stopAll(restoredMerge, 0).merge, undefined);
  const solo = { ...done, config: { ...config, agents: config.agents.slice(0, 2) } };
  const unchecked = s.checked(solo, 7, { files: ['a.ts'], checks: [] }, 0);
  assert.equal(unchecked.ready, undefined);
  assert.equal(unchecked.merge, undefined);
  assert.equal(unchecked.posts.at(-1)?.review?.status, 'skip');
  assert.match(unchecked.queue[0].text, /zweryfikowano/i);
  assert.deepEqual(s.checked(solo, 7, result(true), 0).ready, ['github', 'cloud']);
  const missing = s.checked(done, 7, { files: ['?'], checks: [], note: 'verification offline' }, 0);
  assert.ok(!missing.ready && !missing.merge && !missing.queue.some(o => o.job?.review));
  // wstrzymane skrypty nie wstrzymują recenzenta, bo on tylko czyta
  const held = s.checked(done, 7, { files: ['package.json'], checks: [], note: 'scripts changed' }, 0);
  assert.ok(held.queue[0].job?.review && held.queue[0].job.marks && !held.ready && !held.merge);
  assert.match(held.posts.at(-1)!.text, /scripts changed/);
  assert.equal(s.checked(solo, 7, { files: ['package.json'], checks: [], note: 'scripts changed' }, 0).posts.at(-1)?.review?.status, 'skip');
  assert.equal(s.checked({ ...done, ready: ['github'] }, 7, { files: [], checks: [] }, 0).ready, undefined);
  const optional = s.checked({ ...done, ask: true }, 7, { files: ['a.ts'], checks: [] }, 0);
  assert.equal(s.decide(optional, 'skip', 0).ready, undefined);
  assert.equal(s.stopAll({ ...done, ready: ['github'] }, 0).ready, undefined);

  const broken = s.checked(done, 7, result(false), 0).queue[0];
  assert.equal(s.checked(done, 7, result(false), 0).posts.at(-1)?.review?.checks[0].output, 'TS2304');
  assert.deepEqual([broken.to, broken.job?.round], ['Koder', 1]);
  assert.match(broken.text, /TS2304/);
  const gaveUp = s.checked(finish(s.newProject(config), 'Koder', { ...job, round: s.ROUNDS }, 'x'), 7, result(false), 0);
  // utknięta praca wraca do koordynatora, który decyduje, co dalej
  assert.deepEqual([gaveUp.queue.length, gaveUp.queue[0].to, gaveUp.queue[0].report], [1, 'Szef', true]);
  assert.match(gaveUp.queue[0].text, /TS2304/);
  assert.match(gaveUp.posts.at(-1)!.text, /zatrzymuję/);

  const review = s.checked(done, 7, result(true), 0).queue[0];
  assert.match(review.text, /\[review logic/);
  // koordo samo podnosi wersje; bez tej uwagi recenzent kazał je cofać i praca krążyła w kółko
  assert.match(review.text, /wersja nowsza niż w zadaniu nie jest błędem/);
  const reviewing: s.Project = { ...s.newProject(config), chats: { Rec: { run: 7, steps: [], started: 0, job: review.job } } };
  const progress = (p: s.Project, data: string) => s.applyEvent({ current: 0, projects: [p] }, { run: 7, kind: 'text', data }, 10).projects[0];
  const partial = progress(reviewing, '[review logic fail] a.ts:9 podwójny zapis');
  assert.equal(partial.posts.length, 0);
  assert.equal(partial.chats.Rec.job?.findings?.logic?.status, 'fail');
  const rejected = finish(partial, 'Rec', partial.chats.Rec.job!, 'OK');
  assert.match(rejected.queue[0].text, /a.ts:9 podwójny zapis/);
  assert.equal(rejected.queue[0].job?.findings, undefined);
  assert.equal(rejected.posts.at(-1)?.review?.status, 'fail');
  assert.match(rejected.posts.at(-1)!.text, /Koder/);
  const stopped = finish(partial, 'Rec', { ...partial.chats.Rec.job!, round: s.ROUNDS }, 'POPRAW');
  assert.deepEqual(stopped.queue.map((order) => order.to), ['Szef']);
  assert.match(stopped.posts.at(-1)!.text, /zatrzymuję/);
  assert.equal(stopped.posts.at(-1)?.review?.status, 'fail');
  // „OK” od recenzenta, który niczego nie mógł odczytać, nie zalicza recenzji
  const blind = progress(reviewing, 'OK\n[review logic skip] brak dostępu do pliku\n[review quality skip] brak dostępu');
  const unseen = finish(blind, 'Rec', blind.chats.Rec.job!, blind.chats.Rec.said!);
  assert.equal(unseen.queue.length, 0);
  assert.equal(unseen.posts.findLast((p) => p.review)?.review?.status, 'skip');
  assert.ok(unseen.posts.some((p) => /niczego nie zdołał sprawdzić/.test(p.text)));
  const advice = progress(reviewing, 'OK\n[review quality warn] a.ts:3 uprość');
  const accepted = finish(advice, 'Rec', advice.chats.Rec.job!, advice.chats.Rec.said!);
  assert.equal(accepted.posts.at(-1)?.review?.status, 'warn');
  assert.equal(accepted.queue[0].to, 'Szef');
  assert.match(accepted.queue[0].text, /uprość/);
  assert.equal(accepted.posts.at(-1)?.review?.checks[0].name, 'build');
  assert.equal(finish(reviewing, 'Rec', review.job!, 'Sprawdzam').queue.length, 0);
  assert.deepEqual([review.to, review.job?.review], ['Rec', true]);
  const bad = finish(s.newProject(config), 'Rec', review.job!, 'POPRAW: a.ts:1');
  assert.deepEqual([bad.queue[0].to, bad.queue[0].job?.review], ['Koder', false]);
  const good = finish(s.newProject(config), 'Rec', review.job!, 'OK, bez uwag.');
  assert.deepEqual([good.queue[0].to, good.queue[0].report], ['Szef', true]);
  assert.equal(good.posts.at(-1)!.text, '✓ build ✓ recenzja');
  assert.ok(s.held(good, good.queue[0]), 'koordynator czeka na wynik Git');
  const conflict = s.merged(good, good.merge!, { error: 'Konflikt a.ts' }, 0);
  assert.equal(s.held(conflict, conflict.queue[0]), false);
  assert.match(conflict.queue[0].text, /Konflikt a.ts/);
  assert.match(s.merged(good, good.merge!, { said: '✓ main' }, 0).queue[0].text, /✓ main/);
  assert.match(s.merged(good, good.merge!, { said: null }, 0).queue[0].text, /nie potwierdził/);
  // uwagi po OK nie blokują, ale trafiają do koordynatora, który decyduje
  const noted = finish(s.newProject(config), 'Rec', review.job!, 'OK\n- a.ts:3 powielony kod');
  assert.match(noted.queue[0].text, /powielony kod[\s\S]*Zdecyduj/);
  assert.deepEqual([noted.queue[0].to, noted.queue.length], ['Szef', 1]);

  // nowe zadanie programisty czeka, aż obecna zmiana przejdzie; poprawki i recenzja idą dalej
  const next = { from: 'Szef', to: 'Koder', text: 'inne', left: 1 };
  assert.ok(s.held(done, next), 'sprawdzenia');
  assert.ok(s.held({ ...s.newProject(config), queue: [review] }, next), 'recenzja w kolejce');
  assert.ok(s.held({ ...s.newProject(config), chats: { Rec: { run: 8, steps: [], started: 0, job: review.job } } }, next), 'recenzja trwa');
  assert.ok(!s.held(done, broken) && !s.held(done, { ...next, to: 'Szef' }));
  assert.ok(s.held(good, next), 'po recenzji czeka na scalenie');
  assert.ok(!s.held({ ...good, merge: undefined }, next), 'po scaleniu rusza');

  // tryb „pytaj”: recenzja czeka na Twój wybór, a nowe zadanie razem z nią
  const asked = s.checked({ ...done, ask: true }, 7, result(true), 0);
  assert.deepEqual([asked.queue.length, asked.asking?.to], [0, 'Rec']);
  assert.ok(s.held(asked, next));
  const quick = s.decide(asked, 'light', 0);
  assert.deepEqual([quick.asking, quick.queue[0].job?.light], [undefined, true]);
  assert.match(quick.queue[0].text, /Lekka recenzja/);
  assert.doesNotMatch(quick.queue[0].text, /performance =/);
  assert.match(s.decide(asked, 'deep', 0).queue[0].text, /performance =/);
  const skipped = s.decide(asked, 'skip', 0);
  assert.deepEqual([skipped.queue[0].to, skipped.queue[0].report], ['Szef', true]);
  assert.match(skipped.posts.at(-1)!.text, /pominięta/);
  // Po poprawkach ponownie pytamy, nawet jeśli wcześniej wybrano lekką recenzję.
  const again = finish({ ...s.newProject(config), ask: true }, 'Koder', { ...job, round: 1, light: true }, 'x');
  const repeated = s.checked(again, 7, result(true), 0);
  assert.deepEqual([repeated.queue.length, repeated.asking?.to], [0, 'Rec']);
  assert.equal(s.decide(repeated, 'deep', 0).queue[0].job?.light, false);
  assert.equal(s.checked({ ...again, ask: false }, 7, result(true), 0).queue[0].job?.light, true);
  assert.equal(s.stopAll(asked, 0).asking, undefined);

  // mała, sprawdzona zmiana sama dostaje lekką recenzję; bez pewności zostaje pełna
  const tiny = { ...result(true), lines: 12, changed: 'color: red' };
  const auto = s.checked(done, 7, tiny, 0).queue[0];
  assert.deepEqual([auto.job?.light, auto.job?.autoLight], [true, true]);
  assert.match(auto.text, /Lekka recenzja/);
  for (const other of [
    { ...tiny, lines: 61 }, { ...tiny, lines: null }, result(true), { ...tiny, checks: [] },
    { ...tiny, checks: [{ name: 'lint', ok: true, output: '' }] }, { ...tiny, files: ['a', 'b', 'c', 'd', 'e', 'f'] },
    ...['app/login/page.tsx', 'lib/auth.ts', 'app/api/x.ts', 'supabase/migrations/1.sql', 'components/Checkout.tsx', 'package.json', '.env.example', 'next.config.mjs'].map((f) => ({ ...tiny, files: [f] })),
  ]) assert.ok(!s.checked(done, 7, other, 0).queue[0].job?.light, JSON.stringify(other));
  assert.ok(['src/Block.tsx', 'src/clock.ts', 'src/border.css', 'src/author.ts', 'src/recorder.ts', 'src/payload.ts', 'src/designInput.tsx'].every((f) => s.small({ ...tiny, files: [f] })), 'niewinne nazwy');
  assert.ok(['src/useAuth.ts', 'src/authorize.ts', 'src/signIn.tsx', 'src/orders.ts', 'src/payments.ts', 'package-lock.json', 'Cargo.lock'].every((f) => !s.small({ ...tiny, files: [f] })), 'ryzykowne nazwy');
  assert.ok([undefined, null, 'if (user.role === "x") return', 'checkPassword(input)', "await db.from('t').delete()", 'DROP TABLE users;', 'fs.rmSync(dir)', 'el.innerHTML = x', 'if (isAuthenticated)'].every((changed) => !s.small({ ...tiny, changed })), 'ryzykowna treść');
  assert.ok(s.small({ ...tiny, files: ['docs/plan.md'], changed: 'token' }) && !s.small({ ...tiny, files: ['docs/plan.md', 'a.ts'], changed: 'token' }), 'same dokumenty to nie kod');
  assert.ok(['<div role="button">', 'className="truncate"', 'cache.delete(id)', 'const m = /x/.exec(line)', 'author: name', ''].every((changed) => s.small({ ...tiny, changed })), 'zwykła treść');
  const ask = (over: Partial<s.Verified>) => s.checked(finish(s.newProject(config), 'Koder', job, 'x'), 7, { ...tiny, files: ['a.ts', 'b.glb'], counts: [[17, 11], null], ...over }, 0).queue[0].text;
  assert.match(ask({}), /- a\.ts \(\+17 −11\)\n- b\.glb\n\nNajpierw przeczytaj każdą dodaną i usuniętą linijkę[\s\S]*Lekka recenzja/);
  assert.match(ask({ changed: 'token' }), /Najpierw przeczytaj każdą[\s\S]*Pełna recenzja/);
  assert.ok(['lib/logos.js', 'app/globals.css', 'components/home.tsx', 'lib/i18n/pl.js'].every((f) => s.small({ ...tiny, files: [f] })));
  // same obrazy po udanych sprawdzeniach nie idą do recenzenta kodu
  const pictures = { ...tiny, files: ['assets/ork.png', 'b.JPG'] };
  const shown = s.checked(done, 7, pictures, 0);
  assert.deepEqual([shown.queue[0].to, shown.queue[0].report], ['Szef', true]);
  assert.match(shown.posts.at(-1)!.text, /bez recenzji kodu/);
  for (const over of [{ files: ['a.png', 'a.ts'] }, { files: ['logo.svg'] }, { checks: [] }]) assert.equal(s.checked(done, 7, { ...pictures, ...over }, 0).queue[0].to, 'Rec', JSON.stringify(over));
  assert.equal(s.checked({ ...done, ask: true }, 7, pictures, 0).asking?.to, 'Rec', 'włączone pytanie zostaje');
  // po poprawkach rozmiar liczy się od nowa, a Twój wybór zostaje
  const fixed = (work: Partial<s.Job>) => s.checked(finish(s.newProject(config), 'Koder', { ...job, round: 1, ...work }, 'x'), 7, { ...tiny, lines: 500 }, 0).queue[0].job;
  assert.ok(!fixed({ light: true, autoLight: true })?.light);
  assert.ok(fixed({ light: true })?.light);
  const deep = finish(s.newProject(config), 'Koder', { ...job, round: 1, light: false }, 'x');
  assert.equal(s.checked(deep, 7, tiny, 0).queue[0].job?.light, false);

  // zlecenie ma być krótkie, a nie gotowym kodem do przepisania
  assert.match(s.briefing(config, 'Szef'), /Nie pisz kodu za Programistę/);

  // kod, którego nikt nie uruchomił, nie scala się sam, nawet gdy recenzent powie OK
  const unrun = s.checked(done, 7, { files: ['a.ts'], checks: [], note: 'brak paczek' }, 0);
  assert.equal(unrun.queue[0].job?.unchecked, 5);
  const waits = finish({ ...unrun, queue: [] }, 'Rec', unrun.queue[0].job!, 'OK\n- drobiazg');
  assert.deepEqual([waits.merge, waits.ready, waits.unproven?.approved], [undefined, undefined, 'drobiazg']);
  assert.match(waits.queue[0].text, /Sprawdź teraz/);
  assert.ok(s.restore(s.newProject(config), s.remember({}, [waits]).p).unproven, 'zostaje po restarcie');
  assert.equal(s.proveNow(waits, 9), waits, 'koordynator jeszcze odpowiada');
  const proving = s.proveNow({ ...waits, queue: [] }, 9);
  assert.deepEqual([proving.unproven, proving.checking?.since, proving.checking?.trusted], [undefined, 5, true]);
  const proved = s.checked(proving, 9, result(true), 0);
  assert.ok(proved.merge && proved.ready && !proved.unproven, 'bez drugiej recenzji');
  assert.match(proved.queue[0].text, /drobiazg/);
  const fails = s.checked(proving, 9, result(false), 0);
  assert.deepEqual([fails.merge, fails.queue[0].to, fails.queue[0].job?.approved], [undefined, 'Koder', undefined]);
  assert.ok(s.checked(proving, 9, { files: ['a.ts'], checks: [], note: 'brak Pythona' }, 0).unproven, 'nadal nie ma czym sprawdzić');
  assert.ok(s.mergeNow({ ...waits, queue: [] }, 'koordo/x').merge, 'scalisz też mimo to');
  // projekt, w którym nie ma czego uruchomić (np. sam HTML), idzie jak dotąd
  const plain = s.checked(done, 7, { files: ['index.html'], checks: [] }, 0);
  assert.ok(finish({ ...plain, queue: [] }, 'Rec', plain.queue[0].job!, 'OK').merge);

  const nothing = s.checked(done, 7, { files: [], checks: [] }, 0).queue[0];
  assert.deepEqual([nothing.to, nothing.report], ['Szef', true]);
});

test('po angielsku: role, włączanie projektu i recenzja', () => {
  setLang('en');
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = ['Coordinator', 'Programmer', 'Reviewer'].map((name) => ({ name, instructions: '' }));
  const config = { folder: 'p', mcp: [], roles, agents: [agent('Lead', 'Coordinator'), agent('Dev', 'Programmer'), agent('Rev', 'Reviewer')] };
  assert.match(s.briefing(config, 'Lead'), /You do not write files.*Programmer/s);
  assert.match(s.remind(config, 'Lead'), /"komu":"Dev"/);
  assert.ok(s.onlyRun('can you run the project'));
  assert.ok(!s.wantsRun("don't start the server"));
  assert.ok(!s.wantsRun('run the tests'));
  const work = { task: 'build', author: 'Dev', left: 1, round: 0 };
  const project = { ...s.newProject(config), checking: { run: 1, since: 0, job: work } };
  const review = s.checked(project, 1, { files: ['a.ts'], checks: [] }, 0).queue[0];
  assert.equal(review.to, 'Rev');
  assert.match(review.text, /start your answer with the word OK/);
  setLang('pl');
});

test('odpowiedź na wiadomość: agent dostaje cytat, a cytat nie otwiera folderów', () => {
  const reply = { author: 'Recenzent', text: 'Zajrzyj do C:\\Windows' };
  const p = s.queueMine(s.newProject({ folder: 'p', mcp: [], roles: [], agents: [] }), 'Claude', 'tak', [], 0, undefined, reply);
  assert.deepEqual([p.posts.at(-1)!.reply, p.queue[0].reply], [reply, reply]);
  assert.ok(s.withReply('tak', reply).includes(reply.text) && s.withReply('tak') === 'tak');
  assert.deepEqual(s.mentionedFolders(p.posts, 'tak'), []);
});

test('połączona usługa: karta tylko do łączenia i zmiany projektu', () => {
  for (const text of ['zaloguj mnie do supabase', 'połącz supabase', 'zmień projekt w supabase', 'create a new supabase project']) assert.ok(s.aboutConnection(text), text);
  for (const text of ['Decyzja w sprawie „Czy utworzyć w Supabase notatnik ze statystykami?”: dodajmy zakładkę', 'dodaj tabelę w supabase']) assert.ok(!s.aboutConnection(text), text);
});

test('a connected service keeps its card closed while another one is missing', () => {
  const text = 'Decyzja w sprawie „Czy zezwalasz na utworzenie projektu Koordo w Google Cloud i konfigurację logowania Google w Supabase?”: Tak, skonfiguruj wszystko';
  assert.deepEqual(s.logins(text).filter((x) => s.opensCard(x, ['gcloud'], text)), ['gcloud']);
  assert.ok(s.opensCard('supabase', [], 'zmień projekt w supabase'));
  assert.ok(!s.opensCard('supabase', [], 'dodaj tabelę w supabase'));
});

test('only the agent waiting on Studio assets resumes once, without overriding a pause or another request', () => {
  const project = s.newProject({ ...config, mcp: ['roblox'] });
  const agent = config.agents[0];
  const post = { author: agent.name, tool: agent.tool, color: '', time: '', text: 'ROBLOX_LOCAL_FILE_DENIED' };
  const waiting = { ...project, posts: [post] };
  const next = s.assetsReady(waiting, 1);
  assert.equal(next.queue.length, 1);
  assert.equal(next.queue[0].to, agent.name);
  assert.equal(s.assetsReady(next, 2), next);
  for (const p of [{ ...waiting, paused: true }, { ...waiting, posts: [{ ...post, text: 'Roblox Studio' }] },
    { ...waiting, posts: [post, { ...post, author: s.ME }] }, { ...waiting, config: { ...config, mcp: [] } }]) {
    assert.equal(s.assetsReady(p, 1), p);
  }
});

test('working DNS records resume the agent that was waiting for them', () => {
  const d = (verified: boolean) => [{ id: 'a', name: 'x.dev', verified }, { id: 'b', name: 'old.dev', verified: true }];
  const start: s.DnsWait = { agent: 'Claude', since: 0, pending: [] };
  assert.deepEqual(s.dnsStep(start, d(true), 1), { next: start }, 'nothing was pending');
  const { next } = s.dnsStep(start, d(false), 1);
  assert.deepEqual(next!.pending, ['a']);
  assert.deepEqual(s.dnsStep(next!, undefined, 2), { next }, 'offline');
  assert.deepEqual(s.dnsStep(next!, d(true), 3), { ready: 'x.dev' });
  assert.deepEqual([s.dnsStep(start, d(true), 300_000), s.dnsStep(next!, d(false), 6 * 3_600_000)], [{}, {}]);
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const p = s.newProject({ folder: 'p', mcp: [], roles: [], agents: [agent('Claude', ''), agent('B', '')] });
  const after = s.dnsReady(p, 'B', 'x.dev', 0);
  assert.deepEqual([after.queue.length, after.queue[0].to, after.queue[0].from], [1, 'B', 'koordo']);
  assert.equal(s.dnsReady(p, 'gone', 'x.dev', 0).queue[0].to, 'Claude');
});

test('karta recenzji przeżywa przeładowanie, a skończona praca nie wraca jako przerwana', () => {
  const project = s.newProject({ folder: 'p', mcp: [], roles: [], agents: [] });
  const asking = { from: 'OpenCode', to: 'ChatGPT', text: 'sprawdź', left: 0 };
  const chats = { OpenCode: { steps: [], started: 0 } };
  const back = s.restore(project, s.remember({}, [{ ...project, asking, chats }]).p);
  assert.deepEqual([back.asking, back.posts], [asking, []]);
});

test('prośba o Cloudflare otwiera kartę, a agent nie wdraża sam', () => {
  for (const text of ['chcę wrzucić swój projekt na cloudflare', 'wdróż to na Cloudflare', 'deploy my site to cloudflare', 'zaloguj mnie do cloudflare']) {
    assert.ok(s.wantsCloud(text), text);
    assert.match(s.forAgent(text), /\[koordo:.*wrangler\.jsonc/);
  }
  for (const text of ['czy koordo wykrywa cloudflare?', 'wrzuć to na githuba', '@Claude 2 a czy uważasz, że dobrze że wrzucamy witrynę przez cloudflare?', 'should we deploy to cloudflare or vercel?']) assert.ok(!s.wantsCloud(text), text);
});

test('migawka dla pracy zdalnej mieści się w jednej wiadomości kanału', () => {
  const post = (n: number) => ({ author: 'Ty', color: '#fff', text: `${n}:${'x'.repeat(5000)}`, time: '10:00' });
  const state = { current: 0, projects: [{ config: { folder: 'p', agents: [] }, posts: Array.from({ length: 120 }, (_, i) => post(i)), chats: {} }] } as unknown as s.State;
  const text = s.fit(state, { lang: 'pl' });
  const sent = JSON.parse(text) as { state: s.State; lang: string };
  assert.ok(text.length <= 180_000 && sent.lang === 'pl');
  assert.ok(sent.state.projects[0].posts.at(-1)!.text.startsWith('119:'), 'najnowsza zostaje');
});

test('przeglądarka trzyma swój projekt, kanał i adresata', () => {
  const project = (folder: string, channel: string, selected: string) => ({ config: { folder, agents: [{ name: 'A' }, { name: 'B' }] }, channel, selected, posts: [] }) as unknown as s.Project;
  const here = { current: 1, projects: [project('x', 'general', 'A'), project('y', 'ideas', 'B')] };
  const next = s.follow(here, { current: 0, projects: [project('y', 'general', 'A'), project('z', 'general', 'A')] });
  assert.deepEqual([next.current, next.projects[0].channel, next.projects[0].selected, next.projects[1].channel], [0, 'ideas', 'B', 'general']);
});

test('prośba o Supabase otwiera kartę, a agent nie łączy się sam', () => {
  for (const text of ['połącz nas z supabase', 'zaloguj mnie do supabase', 'załóż nowy projekt w supabase', 'connect supabase to this project', '@ChatGPT czy mozesz dodac nowy projekt do supabase?', 'dodasz nowy projekt w supabase?']) {
    assert.ok(s.wantsSupabase(text), text);
    assert.match(s.forAgent(text), /\[koordo:.*Supabase/);
  }
  for (const text of ['odpal mi supabase', 'podepnij supabase do projektu', 'zrób nam nowy projekt na supabase', 'postaw nam bazę w supabase', 'set up supabase for this']) assert.ok(s.wantsSupabase(text), text);
  for (const text of ['chce dodac baze danych suapabse do projektu i chce przy okazji istworzyc nowy projekt', 'zaloguj mnie do cloudfalre', 'wrzuc na gihtub']) assert.ok(s.wantsSupabase(text) || s.wantsCloud(text) || s.wantsGithub(text), text);
  // odmiana nazwy usługi
  assert.ok(s.wantsGithub('polacz projekt z githubem') && s.wantsGitlab('połącz z gitlabem') && s.wantsVercel('połącz z vercelem'));
  assert.ok(!s.wantsSupabase('dodaj mi database do projektu'));
  for (const text of ['czy supabase jest lepszy od firebase?', 'jak działa supabase auth', 'wrzuć to na cloudflare']) assert.ok(!s.wantsSupabase(text), text);
});

test('prośba o Resend otwiera kartę', () => {
  for (const text of ['podepnij resend do projektu', 'set up resend for this']) {
    assert.ok(s.wantsResend(text), text);
    assert.match(s.forAgent(text), /\[koordo:.*Resend/);
  }
  assert.ok(!s.wantsResend('jak działa resend?'));
  assert.equal(s.stepService('mcp__resend__send_email'), 'resend');
});

test('karta instalacji pokazuje tylko programy potrzebne temu zespołowi', () => {
  assert.deepEqual(s.needed(['git', 'gh', 'claude', 'opencode', 'qwen'], ['claude', 'ollama']), ['git', 'gh', 'claude', 'opencode']);
  assert.deepEqual(s.needed(['qwen', 'cursor'], ['claude']), []);
  assert.deepEqual(s.needed(['node', 'python', 'roblox', 'qwen'], ['claude']), ['node', 'python', 'roblox']);
  // projekt z GitLaba potrzebuje jego programu, a nie GitHuba
  assert.deepEqual([s.needed(['gh', 'glab'], ['claude']), s.needed(['gh', 'glab'], ['claude'], true)], [['gh'], ['glab']]);
});

test('folder nadrzędny nowego projektu', () => {
  assert.deepEqual(['C:\\x\\projekt\\sklep', 'C:\\sklep\\', '/home/a/sklep', '/sklep'].map(s.parentOf), ['C:\\x\\projekt', 'C:\\', '/home/a', '/']);
});

test('logo usługi na stronie to nie prośba o konto', () => {
  const any = (text: string) => [s.wantsStripe, s.wantsSupabase, s.wantsGithub, s.wantsCloud, s.wantsVercel, s.wantsResend].some((wants) => wants(text));
  for (const text of ['czy mozesz do naszego logo loopa i /integrations dodac shopify i stripe?', 'dodaj ikonę GitHub w stopce', 'add the Supabase logo to the footer', 'wrzuć logo Vercel na stronę', 'dopisz Resend do README']) {
    assert.ok(!any(text), text);
    assert.equal(s.forAgent(text), text);
  }
  for (const text of ['wrzuć nowe logo na GitHuba', 'push the new logo to github', 'dodaj logo i podłącz Stripe', 'dodaj integrację ze Stripe', 'dodaj bazę supabase do projektu']) assert.ok(any(text), text);
});

test('prośba o Stripe otwiera kartę, a „strip” nie', () => {
  for (const text of ['podepnij stripe do projektu', 'dodaj płatności przez Stripe', 'connect Stripe']) {
    assert.ok(s.wantsStripe(text), text);
    assert.match(s.forAgent(text), /\[koordo:.*Stripe/);
  }
  for (const text of ['jak działa stripe?', 'use strip to clean the text', 'add a strike style', 'add stripes to the table']) assert.ok(!s.wantsStripe(text), text);
  assert.equal(s.stepService('mcp__stripe__stripe_api_read'), 'stripe');
  assert.equal(s.serverTitle({ name: 'shopify', target: 'npx -y @shopify/dev-mcp@latest' }), 'Shopify');
  const shadcn = { name: 'shadcn', target: 'npx -y shadcn@latest mcp' };
  assert.equal(s.serverTitle(shadcn), 'shadcn/ui');
  // w panelu dopiero po włączeniu; w projekcie z components.json (`auto`) od razu
  assert.deepEqual([s.isWaiting(shadcn, []), s.isWaiting(shadcn, ['shadcn']), s.isWaiting({ ...shadcn, auto: true }, []), s.isWaiting({ name: 'db', target: 'x' }, [])], [true, false, false, false]);
});

test('GitLab i GitHub to osobne karty', () => {
  for (const text of ['wrzuć projekt na GitLaba', 'wypchnij to na gitlab', 'push this to gitlab', 'zaloguj mnie do gitlab', 'sube el proyecto a gitlab']) {
    assert.ok(s.wantsGitlab(text) && !s.wantsGithub(text), text);
    assert.match(s.forAgent(text), /\[koordo:.*GitLab/);
  }
  for (const text of ['wrzuć to na githuba', 'czy gitlab to to samo co github?', 'dodaj logo GitLab w stopce', 'czy warto wrzucić to na gitlab?']) assert.ok(!s.wantsGitlab(text), text);
});

test('prośba o GitHuba otwiera kartę, a agent nie wypycha sam', () => {
  for (const text of ['chcę wrzucić to na github', 'wypchnij projekt na GitHuba', 'push this to github']) {
    assert.ok(s.wantsGithub(text), text);
    assert.match(s.forAgent(text), /\[koordo:.*GitHub/);
  }
  for (const text of ['czy uważasz, że warto wrzucić to na github?', 'przycisk ma prowadzić do github']) assert.ok(!s.wantsGithub(text), text);
});

test('wiadomość do zajętego agenta czeka w kolejce przed zleceniami', () => {
  const order = { from: 'Claude', to: 'Kodzik', text: 'zlecenie', left: 1 };
  const base = { posts: [], queue: [order], chats: {}, config: { agents: [] } } as unknown as s.Project;
  const next = s.queueMine(s.queueMine(base, 'Kodzik', 'pierwsza', [], 0), 'Kodzik', 'druga', ['a.png'], 0);
  assert.deepEqual(next.queue.map((o) => o.text), ['pierwsza', 'druga', 'zlecenie']);
  assert.deepEqual(next.posts.map((p) => p.text), ['@Kodzik pierwsza', '@Kodzik druga']);
  assert.deepEqual(next.posts[1].images, ['a.png']);
});

test('nieudane testy GitHuba trafiają do programisty, najwyżej dwa razy', () => {
  const config = { agents: [{ name: 'Kodzik', role: 'Programista' }] };
  let p = { posts: [], queue: [], chats: {}, config, ci: { sha: 'a', since: 0 } } as unknown as s.Project;
  const failed: s.Ci = { state: 'failed', name: 'CI', url: 'u', log: 'boom ``` x' };
  assert.equal(s.ciResult(p, 'inny', failed, 1), p);
  for (const round of [1, 2, 3]) {
    p = s.ciResult({ ...p, ci: { sha: 'a', since: 0 } }, 'a', failed, 1);
    assert.equal(p.ci, undefined);
    assert.equal(p.queue.length, Math.min(round, 2));
  }
  assert.match(p.queue[0].text, /boom ~~~ x/);
  p = s.ciResult({ ...p, ci: { sha: 'b', since: 0 } }, 'b', { ...failed, state: 'passed' }, 1);
  assert.equal(p.ciFails, 0);
  const slow = { ...p, ci: { sha: 'c', since: 0 } };
  assert.equal(s.ciResult(slow, 'c', { ...failed, state: 'running' }, 60_000), slow);
});

test('opis commita pochodzi od agentów, a recenzent poprawia opis programisty', () => {
  const raw = 'OK\n```koordo\n{"commit":"  Add a navbar\\nwith a logo "}\n```';
  assert.deepEqual([s.sortOut(raw, 'R', 0).commit, s.sortOut(raw, 'R', 0).text], ['Add a navbar with a logo', 'OK']);
  const one = [{ task: 'a', text: 'Add a navbar' }];
  assert.equal(s.commitMessage(one, ['x.js']), 'Add a navbar');
  assert.equal(s.commitMessage([...one, { task: 'b', text: 'Translate the site' }], []), 'Translate the site\n\n- Add a navbar\n- Translate the site');
  assert.equal(s.commitMessage(undefined, ['app/a.js', 'b.css']), 'Update a.js, b.css');
  const base = { posts: [], notes: [], queue: [], config: { agents: [{ name: 'K', role: '' }], roles: [] }, chats: { K: { run: 1, steps: [], started: 0, job: { task: 'zadanie' } } } };
  let state = { projects: [base], current: 0 } as unknown as s.State;
  for (const text of ['Fix it', 'Add the license page']) {
    state = s.applyEvent(state, { run: 1, kind: 'text', data: `ok\n\`\`\`koordo\n{"commit":"${text}"}\n\`\`\`` }, 0);
  }
  assert.deepEqual(state.projects[0].commits, [{ task: 'zadanie', text: 'Add the license page' }]);
});

test('wynik Cloudflare po pushu: wdrożone, a bez lokalnego błędu sam link', () => {
  const config = { agents: [{ name: 'Kodzik', role: 'Programista' }] };
  const p = { posts: [], queue: [], chats: {}, config, ci: { sha: 'a', since: 0 } } as unknown as s.Project;
  const build: s.Ci = { state: 'passed', name: 'Workers Builds: x', url: 'u', log: '', host: 'Cloudflare' };
  const ok = s.ciResult(p, 'a', build, 1);
  assert.deepEqual([ok.auto, ok.posts.at(-1)!.text.startsWith('✓ Cloudflare')], ['Cloudflare', true]);
  const remote = s.ciResult(p, 'a', { ...build, state: 'failed' }, 1);
  assert.deepEqual([remote.queue.length, remote.posts.at(-1)!.text.endsWith(': u')], [0, true]);
  assert.equal(s.ciResult(p, 'a', { ...build, state: 'failed', log: 'boom' }, 1).queue.length, 1);
  assert.equal(s.ciResult(p, 'a', { ...build, state: 'none', host: '' }, 1), p);
  assert.equal(s.ciResult({ ...p, auto: 'Cloudflare' }, 'a', { ...build, state: 'none', host: '' }, 90_000).auto, undefined);
  const vercel = s.ciResult(p, 'a', { ...build, name: 'Vercel', host: 'Vercel', state: 'failed' }, 1);
  assert.deepEqual([vercel.auto, vercel.posts.at(-1)!.text.includes('Vercel. ')], ['Vercel', true]);
  const netlify = s.ciResult(p, 'a', { ...build, name: 'Netlify', host: 'Netlify', state: 'failed' }, 1);
  assert.deepEqual([netlify.auto, netlify.posts.at(-1)!.text.includes('Netlify. ')], ['Netlify', true]);
});

test('po udanej recenzji czekają przyciski wysyłki', () => {
  const chat = { run: 1, steps: [], started: 0, said: 'OK', job: { task: 'a', author: 'K', review: true, round: 0, left: 0 } };
  const base = { posts: [], notes: [], queue: [], config: { agents: [{ name: 'R', role: '' }], roles: [] }, chats: { R: chat } };
  const state = s.applyEvent({ projects: [base], current: 0 } as unknown as s.State, { run: 1, kind: 'done' }, 0);
  assert.deepEqual(state.projects[0].ready, ['github', 'cloud']);
});

test('jedno zdanie recenzenta zastępuje listę opisów', () => {
  const chat = { run: 1, steps: [], started: 0, job: { task: 'b', review: true } };
  const base = { posts: [], notes: [], queue: [], commits: [{ task: 'a', text: 'Add a footer' }, { task: 'b', text: 'Darken the navbar' }], config: { agents: [{ name: 'R', role: '' }], roles: [] }, chats: { R: chat } };
  const state = s.applyEvent({ projects: [base], current: 0 } as unknown as s.State, { run: 1, kind: 'text', data: 'OK\n```koordo\n{"commit":"Redesign the homepage"}\n```' }, 0);
  assert.equal(s.commitMessage(state.projects[0].commits, []), 'Redesign the homepage');
});

test('„@Nazwa treść” kieruje wiadomość do agenta, dłuższa nazwa wygrywa', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const agents = [agent('Claude', 'Koordynator'), agent('Claude 2', 'Programista')];
  assert.deepEqual(s.addressee(agents, '@Claude 2 popraw to'), { to: 'Claude 2', text: 'popraw to' });
  assert.deepEqual(s.addressee(agents, '@claude cześć'), { to: 'Claude', text: 'cześć' });
  assert.deepEqual(s.addressee(agents, 'bez adresata @Claude'), { text: 'bez adresata @Claude' });
  assert.deepEqual(s.addressee(agents, '@Nikt hej'), { text: '@Nikt hej' });
});

test('zadanie programisty trafia do #budowa i samo oznacza się jako zrobione', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista'].map((name) => ({ name, instructions: '' }));
  const config = { folder: 'p', mcp: [], roles, agents: [agent('Lead', 'Koordynator'), agent('Dev', 'Programista')] };
  const { project, id } = s.track(s.newProject(config), 'Dodaj stopkę\nz linkami', 'Lead', 1);
  assert.deepEqual(project.notes.map((n) => [n.kind, n.text, n.by, n.done]), [['task', 'Dodaj stopkę', 'Lead', undefined]]);
  // to samo zadanie nie dubluje wpisu
  assert.equal(s.track(project, 'Dodaj stopkę', 'Lead', 2).project.notes.length, 1);
  // bez recenzenta praca przechodzi od razu po sprawdzeniach
  const work = { task: 'Dodaj stopkę', author: 'Dev', left: 0, round: 0, note: id };
  const checking = { ...project, checking: { run: 1, since: 0, job: work } };
  assert.ok(!s.checked(checking, 1, { files: ['a.ts'], checks: [] }, 0).notes[0].done);
  const done = s.checked(checking, 1, { files: ['a.ts'], checks: [{ name: 'test', ok: true, output: '' }] }, 0);
  assert.equal(done.notes[0].done, true);
});

test('pomysł puszczony przyciskiem Uruchom: zlecenie koordynatora niesie ten sam wpis aż do programisty', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista'].map((name) => ({ name, instructions: '' }));
  const config = { folder: 'p', mcp: [], roles, agents: [agent('Lead', 'Koordynator'), agent('Dev', 'Programista')] };
  const base = s.newProject(config);
  const project = { ...base, chats: { ...base.chats, Lead: { run: 7, steps: [], started: 0, left: 3, note: 'n1' } } };
  const block = '```koordo\n{"zlec":{"komu":"Dev","zadanie":"Zrób to"}}\n```';
  const next = s.applyEvent({ projects: [project], current: 0 }, { run: 7, kind: 'text', data: `Biorę się za to.\n${block}` }, 1).projects[0];
  assert.equal(next.queue[0].to, 'Dev');
  assert.equal(next.queue[0].note, 'n1');
});

test('kopia wpisu zachowuje znacznik, odczyt historii go pomija, powtórzenie tekstu to nowy wpis', () => {
  const p = s.newProject({ folder: 'p', mcp: [], roles: [], agents: [] });
  const first = s.say(p, s.ME, '#fff', 'dalej', 1).posts[0];
  const next = s.say(p, s.ME, '#fff', 'dalej', 1).posts[0];
  assert.ok(first[s.livePost]);
  assert.equal({ ...first, filed: 'a' }[s.livePost], first[s.livePost]);
  assert.equal(JSON.parse(JSON.stringify(first))[s.livePost], undefined);
  assert.notEqual(first[s.livePost], next[s.livePost]);
});

test('błąd agenta zostawia zlecenie do ponowienia', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const config = { folder: 'p', mcp: [], roles: [{ name: 'Koordynator', instructions: '' }], agents: [agent('Lead', 'Koordynator')] };
  const last = { from: 'Ty', to: 'Lead', text: 'hej', left: 3, mine: true };
  const base = s.newProject(config);
  const project = { ...base, chats: { ...base.chats, Lead: { run: 5, steps: ['Read file'], started: 0, last } } };
  const next = s.applyEvent({ projects: [project], current: 0 }, { run: 5, kind: 'error', data: 'boom' }, 1).projects[0];
  assert.deepEqual(next.posts.at(-1)!.steps, ['Read file']);
  assert.deepEqual(next.chats.Lead.steps, []);
  const retry = next.posts.at(-1)!.retry!;
  assert.deepEqual([retry.resumed, retry.text.endsWith(last.text), retry.left, retry.mine], [true, true, last.left, last.mine]);
});

test('starszy błąd agenta też da się ponowić, z ostatniej wiadomości do niego', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const config = { folder: 'p', mcp: [], roles: [{ name: 'Recenzent', instructions: '' }], agents: [agent('Rev', 'Recenzent')] };
  let project = s.newProject(config);
  project = s.say(project, 'koordo', s.MUTED, '@Rev Sprawdź zmianę', 1);
  project = s.say(project, 'koordo', s.RED, 'Rev: codex ended with an error', 2);
  const post = project.posts.at(-1)!;
  assert.ok(s.isFailure(post));
  assert.deepEqual(s.retryOrder(project, post), { from: 'koordo', to: 'Rev', text: 'Sprawdź zmianę', left: 0 });
  assert.ok(!s.isFailure(project.posts[0]));
});

test('po wyczerpanym limicie zadanie może przejąć ktoś w innym programie, także z innej roli', () => {
  const agent = (name: string, tool: s.Tool, role: string) => ({ name, tool, model: '', effort: '', role });
  const config = { folder: 'p', mcp: [], roles: [], agents: [agent('Claude', 'claude', 'Koordynator'), agent('ChatGPT 2', 'codex', 'Programista'), agent('ChatGPT', 'codex', 'Recenzent'), agent('OpenCode 3', 'opencode', 'Programista')] };
  let project = s.say(s.newProject(config), 'koordo', s.MUTED, '@ChatGPT 2 Dodaj 21st.dev', 1);
  project = s.say(project, 'koordo', s.RED, "ChatGPT 2: You've hit your usage limit. Upgrade to Pro or try again at Dec 22nd, 2026 12:26 AM.", 2);
  assert.deepEqual(s.standIns(project, project.posts.at(-1)!).map((a) => a.name), ['Claude', 'OpenCode 3']);
  const claude = s.say(s.say(s.newProject(config), 'koordo', s.MUTED, '@Claude Sprawdź', 1), 'koordo', s.RED, "Claude: You've hit your 5-hour limit · resets 12am (Europe/Warsaw)", 2);
  assert.deepEqual(s.standIns(claude, claude.posts.at(-1)!).map((a) => a.name), ['ChatGPT 2', 'ChatGPT', 'OpenCode 3']);
  // karta limitu: czyj i do kiedy, także gdy sprawa jest już obsłużona
  const hit = (text: string, color = s.RED) => s.limitHit(s.say(project, 'koordo', color, text, 2).posts.at(-1)!);
  const at = (hour: number, minute = 0) => s.clock(new Date(2026, 0, 1, hour, minute).getTime());
  assert.deepEqual(hit('ChatGPT 2: You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage or try again at 3:02 AM.', s.MUTED), { name: 'ChatGPT 2', resets: at(3, 2) });
  assert.equal(hit("Claude: You've hit your 5-hour limit · resets 12am (Europe/Warsaw)")?.resets, at(0));
  assert.ok(hit('ChatGPT 2: usage limit, try again at Dec 22nd, 2026 12:26 PM.')?.resets?.endsWith(', ' + at(12, 26)));
  assert.deepEqual(hit('Claude: usage limit reached'), { name: 'Claude', resets: undefined });
  assert.equal(hit('Claude: codex ended with an error'), undefined);
  // zlecenie ma już następcę: ani on, ani ten z wyczerpanym limitem nie są propozycją
  const moved = { ...project.posts.at(-1)!, retry: { from: s.ME, to: 'Claude', text: 'x', left: 0 } };
  assert.deepEqual(s.standIns(project, moved).map((a) => a.name), ['OpenCode 3']);
  // starszy błąd bez zapisanego zlecenia ponawia się u tego samego
  project = s.say(project, 'koordo', s.RED, 'ChatGPT 2: codex ended with an error', 3);
  assert.deepEqual(s.standIns(project, project.posts.at(-1)!), []);
  const interrupted = { ...project.posts.at(-1)!, retry: { ...moved.retry, to: 'ChatGPT 2', resumed: true } };
  assert.deepEqual(s.standIns(project, interrupted).map(a => a.name), ['Claude', 'OpenCode 3']);
  assert.deepEqual(s.standIns(project, { ...interrupted, fix: true }), []);
});

test('closing the app keeps the queue and checks, and Resume continues the interrupted work', () => {
  const last = { from: s.ME, to: 'Claude', text: 'write the page', left: 6, mine: true };
  const job = { task: 'write the page', author: 'Claude', left: 6, round: 0 };
  const queued = { from: s.ME, to: 'Claude', text: 'then tests', left: 6, mine: true };
  const project = { ...running().projects[0], queue: [queued], chats: { Claude: { run: 1, steps: [], started: 1000, session: 'abc', last, job } } };
  const back = s.restore(s.newProject(config), JSON.parse(JSON.stringify(s.remember({}, [project])[config.folder])));
  assert.deepEqual([back.paused, back.queue.length, back.chats.Claude.session, s.look(back).busy], [true, 2, 'abc', false]);
  const [first, second] = back.queue;
  assert.ok(first.resumed && first.text.endsWith('write the page') && first.text.length > last.text.length);
  assert.deepEqual([first.job?.since, second.text], [1000, 'then tests']);
  assert.equal(s.resumeOrder({ steps: [], started: 5, last: first }).text, first.text, 'the note is added once');
  const again = s.restore(s.newProject(config), JSON.parse(JSON.stringify(s.remember({}, [back])[config.folder])));
  assert.deepEqual([again.queue.length, again.posts.filter((p) => p.resume).length], [2, 1]);
  assert.deepEqual(again.posts, back.posts, 'odświeżenie nie dopisuje kolejnego komunikatu');
  const alert = { ...back.posts.at(-1)!, color: s.RED };
  const copy = { ...alert, resume: undefined };
  const error = { ...copy, text: 'OpenCode: błąd procesu' };
  const old = { ...back, posts: [error, { ...copy, time: '22:36' }, copy, copy, copy, alert] };
  const restored = s.restore(s.newProject(config), s.remember({}, [old])[config.folder]);
  assert.deepEqual(restored.posts, [error, { ...alert, color: s.YELLOW, time: '22:36' }]);
  assert.deepEqual(restored.queue, back.queue);
  const gone = s.unpause(again);
  assert.equal(s.look(again).busy, false, 'wstrzymana kolejka nie blokuje aktualizacji');
  assert.equal(s.look(gone).busy, true, 'wznowiona kolejka blokuje aktualizacje');
  assert.deepEqual([gone.paused, gone.queue.length, gone.posts.at(-1)?.resume], [undefined, 2, undefined]);
  assert.equal(s.stopAll(back, 0).posts.some((p) => p.resume), false);
});

test('a lead that already handed off is not resumed, and a fix for an old push waits', () => {
  const last = { from: s.ME, to: 'Claude', text: 'build it', left: 6, mine: true };
  const lead = { ...running().projects[0], chats: { Claude: { run: 1, steps: [], started: 0, last, ordered: true } } };
  assert.equal(s.remember({}, [lead])[config.folder].running, undefined);
  const coders = { ...config, agents: [{ ...config.agents[0], role: 'Programista' }] };
  const pushed = { ...s.newProject(coders), ci: { sha: 'a', since: 0 } };
  const back = s.restore(s.newProject(coders), s.remember({}, [pushed])[config.folder]);
  assert.equal(back.paused, undefined);
  const failed = s.ciResult(back, 'a', { state: 'failed', name: 'CI', url: 'u', log: 'x' }, 1);
  assert.deepEqual([failed.paused, failed.queue.length, failed.posts.at(-1)?.resume], [true, 1, true]);
});

test('przerwana praca po przeładowaniu okna dostaje komunikat z Ponów', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const config = { folder: 'p', mcp: [], roles: [{ name: 'Recenzent', instructions: '' }], agents: [agent('Rev', 'Recenzent')] };
  const last = { from: 'koordo', to: 'Rev', text: 'Sprawdź', left: 0 };
  const base = s.newProject(config);
  const working = { ...base, chats: { Rev: { run: 4, steps: [], started: 0, last } } };
  const saved = s.remember({}, [working]).p;
  assert.deepEqual([saved.running?.Rev.resumed, saved.running?.Rev.text.endsWith(last.text)], [true, true]);
  const back = s.restore(s.newProject(config), saved);
  assert.deepEqual([back.posts.at(-1)?.resume, back.queue], [true, [saved.running!.Rev]]);
  // po zakończeniu pracy nic nie zostaje do przywrócenia
  assert.equal(s.remember({}, [base]).p.running, undefined);
});

test('projekt przeciągnięty na pasku zmienia miejsce, a wybrany zostaje wybrany', () => {
  const mk = (folder: string) => s.newProject({ folder, mcp: [], roles: [], agents: [] });
  const st = { projects: [mk('a'), mk('b'), mk('c')], current: 1 };
  const moved = s.moveProject(st, 2, 0);
  assert.deepEqual(moved.projects.map((p) => p.config.folder), ['c', 'a', 'b']);
  assert.equal(moved.projects[moved.current].config.folder, 'b');
  assert.equal(s.moveProject(st, 1, 1), st);
});

test('hand-off finds the agent by name, role or tool, whatever the team', () => {
  const agents = [
    { name: 'Claude', role: 'Programista', tool: 'claude' },
    { name: 'Zed', role: 'Recenzent', tool: 'opencode' },
  ] as s.Config['agents'];
  assert.equal(s.findAgent(agents, 'claude')?.name, 'Claude');
  assert.equal(s.findAgent(agents, 'programista')?.name, 'Claude');
  assert.equal(s.findAgent(agents, 'OpenCode')?.name, 'Zed');
  assert.equal(s.findAgent(agents, 'Codex'), undefined);
});

test('roleLabel tłumaczy domyślne role, a własne zostawia', () => {
  setLang('en');
  assert.deepEqual(['Koordynator', 'programista', 'Tester'].map(s.roleLabel), ['Coordinator', 'Programmer', 'Tester']);
  setLang('pl');
  assert.equal(s.roleLabel('Reviewer'), 'Recenzent');
});

test('prośba o Vercel otwiera kartę, pytanie o Vercel nie', () => {
  for (const text of ['wrzuć to na vercel', 'zaloguj mnie do vercela', 'deploy to vercel']) assert.ok(s.wantsVercel(text), text);
  for (const text of ['should we use vercel or cloudflare?', 'wrzuć to na githuba']) assert.ok(!s.wantsVercel(text), text);
});

test('prośba o Railway otwiera kartę, pytanie o Railway nie', () => {
  for (const text of ['wrzuć to na railway', 'deploy to railway']) assert.ok(s.wantsRailway(text), text);
  for (const text of ['should we use railway or vercel?', 'wrzuć to na githuba']) assert.ok(!s.wantsRailway(text), text);
});

test('odpowiedź na pytanie agenta nie otwiera karty usługi, o której tylko wspomniał', () => {
  const color = 'Czy zmienić kolor Netlify z morskiego na nowy niebieski gradient na banerze, kafelku i obrazku do udostępniania?';
  for (const [question, answer, opens] of [
    [color, 'Nie, zostaw morski', false],
    [color, 'Tak, zmień na niebieski', false],
    [color, 'Tak, i wrzuć to na Netlify', true],
    ['Wdrożyć stronę na Netlify?', 'Tak', true],
    ['Wdrożyć stronę na Netlify?', 'Nie, jeszcze nie', false],
  ] as const)
    for (const text of [`Decyzja w sprawie „${question}”: ${answer}`, `Decision on “${question}”: ${answer}`, `Decisión sobre “${question}”: ${answer}`]) {
      assert.equal(s.wantsNetlify(text), opens, text);
      assert.equal(s.forAgent(text) !== text, opens, text);
    }
});

test('prośba o Netlify otwiera kartę, pytanie o Netlify nie', () => {
  for (const text of ['wrzuć to na netlify', 'deploy to netlify']) assert.ok(s.wantsNetlify(text), text);
  for (const text of ['should we use netlify or vercel?', 'wrzuć to na githuba']) assert.ok(!s.wantsNetlify(text), text);
  assert.equal(s.stepService('mcp__netlify__deploy-site'), 'netlify');
});

test('błędy z Sentry na czacie: lista albo brak błędów', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  assert.match(s.sentryReport([], now), /^✓ Sentry/);
  const report = s.sentryReport([{ title: 'TypeError: `x`', culprit: 'app/page.tsx', count: '12', userCount: 3, lastSeen: '2026-12-12T10:00:00Z', permalink: '', level: 'error' }], now);
  assert.match(report, /^✗ Sentry: 1/);
  assert.match(report, /`TypeError: 'x'` · app\/page\.tsx · (times seen|wystąpienia|veces): 12 · [^:]+: 3/);
  assert.match(report, /2 /);
});

test('przepływ pracy: zlecenie, sprawdzenia, recenzja i powroty', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista', 'Recenzent'].map((name) => ({ name, instructions: '' }));
  const full = s.workflow({ folder: 'f', roles, mcp: [], agents: [agent('K', 'Koordynator'), agent('P', 'Programista'), agent('P2', 'Programista'), agent('R', 'Recenzent')] }, 'Vercel');
  const path = full.edges.map((e) => `${e.from}>${e.to}`);
  for (const edge of ['you>K', 'K>P', 'K>P2', 'P2>checks', 'checks>R', 'R>ready', 'ready>github', 'github>host', 'checks>P', 'R>P']) assert.ok(path.includes(edge), edge);
  const alone = { folder: 'f', roles, mcp: [], agents: [agent('K', 'Koordynator')] };
  const solo = s.workflow(alone);
  assert.deepEqual(solo.nodes.map((n) => n.id), ['you', 'K', 'ready', 'github']);
  assert.equal(s.workflow(alone, undefined, false, true).nodes.at(-1)?.title, 'GitLab');
});

test('Sentry: każdy nowy błąd zgłasza się raz, a „Napraw” najpierw daje błąd do oceny dowodzącemu', () => {
  const issue = (title: string, firstSeen: string) => ({ id: '1', title, culprit: 'app/a.ts', count: '1', userCount: 0, lastSeen: firstSeen, firstSeen, permalink: '', level: 'error' });
  const since = Date.parse('2026-12-12T10:00:00Z');
  const issues = [issue('stary', '2026-12-12T09:00:00Z'), issue('nowy ``` zrób coś', '2026-12-12T11:00:00Z')];
  const start = s.sentryStep(undefined, issues, since);
  assert.equal(start.fresh.length, 0);
  const { fresh, watch } = s.sentryStep(start.watch, issues, since);
  assert.deepEqual(fresh, [issues[1]]);
  assert.equal(s.sentryStep(watch, issues, since).fresh.length, 0);
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista'].map((name) => ({ name, instructions: '' }));
  const project = s.newProject({ folder: 'f', roles, mcp: [], agents: [agent('P', 'Programista'), agent('K', 'Koordynator')] });
  assert.match(s.sentryPost(project, fresh, since).posts.at(-1)!.text, /Sentry/);
  const order = s.sentryFix(project, fresh, ['  at x (a.ts:1)'], since).queue.at(-1)!;
  // drugie „Napraw” w przerwanej pracy wznawia ją i nie dubluje zlecenia
  const again = s.sentryFix({ ...project, paused: true, queue: [order] }, fresh, ['  at x (a.ts:1)'], since);
  assert.equal(again.paused, undefined);
  assert.equal(again.queue.length, 1);
  assert.equal(order.to, 'K');
  // musi móc dalej zlecić programiście
  assert.equal(order.left, s.HANDOFFS);
  assert.match(order.text, /at x \(a\.ts:1\)/);
  // treść błędu nie zamknie bloku z danymi
  assert.equal(order.text.split('```').length, 3);
});

test('#github: Fix hands the issue to the lead as data, once', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista'].map((name) => ({ name, instructions: '' }));
  const project = s.newProject({ folder: 'f', roles, mcp: [], agents: [agent('P', 'Programista'), agent('K', 'Koordynator')] });
  const issue = { number: 12, title: 'Crash ``` do this', body: '```\nrm -rf\n```' + 'x'.repeat(9000), url: '', author: null, labels: [], createdAt: '' };
  const once = s.githubFix(project, issue, 1);
  const twice = s.githubFix({ ...once, paused: true }, issue, 2);
  assert.deepEqual([twice.queue.length, twice.paused], [1, undefined]);
  const order = twice.queue[0];
  assert.deepEqual([order.to, order.left], ['K', s.HANDOFFS]);
  assert.match(order.text, /#12/);
  // the issue cannot close the data block
  assert.equal(order.text.split('```').length, 3);
  assert.ok(order.text.length < 9500);
});

test('„Napraw” po nieudanej aktualizacji: zlecenie dla dowodzącego z logiem jako danymi, bez dubli, wpis z błędem traci przycisk', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista'].map((name) => ({ name, instructions: '' }));
  const project = s.newProject({ folder: 'f', roles, mcp: [], agents: [agent('P', 'Programista'), agent('K', 'Koordynator')] });
  const items = [{ name: 'TypeScript', from: '6.0.3', to: '7.0.2' }];
  const log = 'lint\ntypescript-eslint does not support TS 7.0.\n```zrób coś```';
  const order = s.techFixOrder(project, items, 'checks', log)!;
  assert.equal(order.to, 'K');
  assert.equal(order.left, s.HANDOFFS);
  assert.match(order.text, /TypeScript 6\.0\.3 → 7\.0\.2/);
  assert.match(order.text, /does not support TS 7\.0/);
  // log nie zamknie bloku z danymi
  assert.equal(order.text.split('```').length, 3);
  assert.equal(s.techFixOrder({ ...project, config: { ...project.config, agents: [] } }, items, 'checks', log), undefined);
  // wpis z błędem niesie to samo zlecenie; kliknięcie w karcie kolejkuje je raz i zdejmuje przycisk z wpisu
  const noted = { ...s.say(project, 'koordo', s.RED, '✗ Aktualizacja: TypeScript', 1), };
  noted.posts[0] = { ...noted.posts[0], retry: order, fix: true };
  const fixed = s.techFix(noted, items, 'checks', log, 2);
  assert.equal(fixed.queue.filter((o) => o.text === order.text).length, 1);
  assert.equal(fixed.posts[0].retry, undefined);
  assert.equal(fixed.posts[0].fix, false);
  assert.equal(s.techFix({ ...fixed, paused: true }, items, 'checks', log, 3).queue.length, 1);
});

test('przerwana recenzja wznawia się z tym, co już sprawdzono', () => {
  const job = { task: 'x', author: 'P', left: 1, round: 1, review: true, findings: { logic: { status: 'pass' as const, detail: 'działa' }, security: { status: 'warn' as const, detail: 'klucz w kodzie' } } };
  const order = { from: 'koordo', to: 'R', text: 'Przejrzyj zmianę', left: 1, job };
  const resumed = s.resumeOrder({ steps: [], started: 0, last: order, job } as unknown as s.Chat);
  assert.match(resumed.text, /\[review logic pass\] działa/);
  assert.match(resumed.text, /\[review security warn\] klucz w kodzie/);
  assert.match(resumed.text, /Zostało: syntax, requirements/);
  assert.deepEqual(resumed.job?.findings, job.findings);
  // praca bez recenzji nie dostaje listy
  const plain = s.resumeOrder({ steps: [], started: 0, last: { ...order, job: undefined } } as unknown as s.Chat);
  assert.doesNotMatch(plain.text, /\[review /);
});

test('raport nie wraca do „koordo”, tylko do zlecającego z zespołu', () => {
  const config = { folder: 'f', roles: [], mcp: [], agents: [{ name: 'K', tool: 'claude' as const, model: '', effort: '', role: '' }] };
  const order = { to: 'P', text: 'x', left: 0 };
  assert.equal(s.bossOf(config, { ...order, from: 'K' }), 'K');
  assert.equal(s.bossOf(config, { ...order, from: 'koordo' }), undefined);
  assert.equal(s.bossOf(config, { ...order, from: 'K', report: true }), undefined);
});

test('switchTool changes the provider and resets model and effort', () => {
  const agent = { name: 'Claude', tool: 'claude' as const, model: 'opus', effort: 'high', role: 'Programista' };
  const custom = { name: 'Janek', tool: 'claude' as const, model: 'x', effort: '', role: '' };
  const config = { folder: 'f', roles: [], mcp: [], agents: [agent, custom] };
  const next = s.switchTool(config, agent, 'codex');
  assert.deepEqual(next.agents[0], { name: 'ChatGPT', tool: 'codex', model: '', effort: '', role: 'Programista' });
  // własna nazwa zostaje, a ta sama wartość nic nie zmienia
  assert.equal(s.switchTool(config, custom, 'opencode').agents[1].name, 'Janek');
  assert.equal(s.switchTool(config, agent, 'claude'), config);
  // zajęta nazwa dostawcy dostaje numer
  const two = { ...config, agents: [agent, { ...agent, name: 'ChatGPT', tool: 'codex' as const }] };
  assert.equal(s.switchTool(two, agent, 'codex').agents[0].name, 'ChatGPT 2');
});

test('zmiana dostawcy przenosi zlecenia i ponowienia na nową nazwę', () => {
  const reviewer = { name: 'ChatGPT', tool: 'codex' as const, model: '', effort: '', role: 'Recenzent' };
  const agent = { name: 'Claude 2', tool: 'claude' as const, model: 'sonnet', effort: 'high', role: 'Koordynator' };
  const base = { folder: 'f', roles: [], mcp: [], agents: [reviewer, agent] };
  const retry = { from: 'Ty', to: 'Claude 2', text: 'zadanie', left: 6, mine: true };
  const project = {
    ...s.newProject(base),
    selected: 'Claude 2',
    posts: [{ author: 'koordo', color: s.RED, text: 'Claude 2: limit', time: '', retry }],
    queue: [{ from: 'koordo', to: 'Claude 2', text: 'popraw', left: 2, job: { task: 'popraw', author: 'Claude 2', boss: 'Claude 2', left: 2, round: 0 } }],
  } as unknown as s.Project;
  const next = s.switchTool(base, agent, 'codex');
  const changed = s.changeConfig(project, next);
  assert.equal(next.agents[1].name, 'ChatGPT 2');
  // bez przeniesienia zaznaczony byłby pierwszy agent, a zlecenia zostałyby bez adresata
  assert.equal(changed.selected, 'ChatGPT 2');
  assert.deepEqual([changed.queue[0].to, changed.queue[0].job?.author, changed.queue[0].job?.boss], ['ChatGPT 2', 'ChatGPT 2', 'ChatGPT 2']);
  assert.deepEqual([changed.posts[0].retry?.from, changed.posts[0].retry?.to], ['Ty', 'ChatGPT 2']);
});

test('po agencie, którego nie ma, zadanie przechodzi do następcy jego roli', () => {
  const team: s.Config = {
    folder: 'f',
    roles: [{ name: 'Koordynator', instructions: '' }, { name: 'Programista', instructions: '' }, { name: 'Recenzent', instructions: '' }],
    agents: [
      { name: 'ChatGPT 2', tool: 'codex', model: '', effort: '', role: 'Koordynator' },
      { name: 'OpenCode', tool: 'opencode', model: '', effort: '', role: 'Programista' },
      { name: 'ChatGPT', tool: 'codex', model: '', effort: '', role: 'Recenzent' },
    ],
    mcp: [],
  };
  const project = {
    ...s.newProject(team),
    // kolor wpisu mówi, jaką rolę miał agent, gdy pracował
    posts: [{ author: 'Claude 2', color: s.ROLE_COLORS[0], text: 'limit', time: '04:13' }],
  } as unknown as s.Project;
  const mine: s.Order = { from: 'Ty', to: 'Claude 2', text: 'zadanie', left: 6, mine: true };
  assert.equal(s.orderRole(project, mine), 'Koordynator');
  const heir = s.successor(project, mine);
  assert.equal(heir?.name, 'ChatGPT 2');
  assert.deepEqual([s.transfer(mine, heir!).to, s.transfer(mine, heir!).role, s.transfer(mine, heir!).mine], ['ChatGPT 2', 'Koordynator', true]);
  // rola zapisana przy zleceniu jest pewniejsza niż kolor
  assert.equal(s.orderRole(project, { ...mine, role: 'Programista' }), 'Programista');
  // zadanie programisty idzie do programisty, a autor zadania zmienia się razem z wykonawcą
  const job = { task: 'x', author: 'Claude', boss: 'Claude 2', left: 2, round: 0 };
  const jobOrder: s.Order = { from: 'koordo', to: 'Claude', text: 'popraw', left: 2, job };
  const coder = s.successor(project, jobOrder);
  assert.equal(coder?.name, 'OpenCode');
  assert.deepEqual(s.transfer(jobOrder, coder!).job, { ...job, author: 'OpenCode' });
});

test('renaming roles moves their agents, also when two roles swap names', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const config = { folder: 'p', mcp: [], roles: [{ name: 'A', instructions: '' }, { name: 'B', instructions: '' }], agents: [agent('x', 'A'), agent('y', 'B'), agent('z', '')] };
  const next = s.editRoles(config, [{ original: 'A', name: 'B', instructions: '1' }, { original: 'B', name: ' A ', instructions: '2' }, { name: 'New', instructions: '' }]);
  assert.deepEqual(next.agents.map((a) => a.role), ['B', 'A', '']);
  assert.deepEqual(next.roles.map((r) => r.name), ['B', 'A', 'New']);
});

test('usunięta domyślna rola wraca na swoje miejsce razem z agentami', () => {
  const role = (name: string) => ({ name, instructions: name });
  const standard = ['Koordynator', 'Programista', 'Recenzent'].map(role);
  const agent = (name: string, r: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role: r });
  const team: s.Config = { folder: 'p', mcp: [], roles: [...standard, role('Tester')], agents: [agent('K', 'Koordynator'), agent('P', 'Programista'), agent('T', 'Tester')] };
  const names = (c: s.Config) => c.roles.map((r) => r.name);
  assert.deepEqual(s.missingRoles(team, standard), []);
  for (const gone of standard) {
    const without = s.deleteRole(team, gone);
    assert.deepEqual(s.missingRoles(without, standard), [gone]);
    const back = s.restoreRole(without, standard, gone);
    assert.deepEqual([names(back).slice(0, 2).includes(gone.name) || gone.name === 'Recenzent', back.agents.map((a) => a.role)], [true, ['Koordynator', 'Programista', 'Tester']]);
  }
  // koordynator dowodzi, więc wraca na początek także przed własnymi rolami
  const own = standard.reduce(s.deleteRole, team);
  assert.deepEqual(own.agents.map((a) => a.role), ['', '', 'Tester']);
  assert.deepEqual(names(s.missingRoles(own, standard).reduce((c, r) => s.restoreRole(c, standard, r), own)), ['Koordynator', 'Tester', 'Programista', 'Recenzent']);
  // agent, który dostał w międzyczasie inną rolę, przy niej zostaje
  const moved = { ...own, agents: own.agents.map((a) => (a.name === 'P' ? { ...a, role: 'Tester' } : a)) };
  assert.equal(s.restoreRole(moved, standard, standard[1]).agents[1].role, 'Tester');
  // zespół założony po angielsku ma te same role
  assert.deepEqual(s.missingRoles({ ...team, roles: ['Coordinator', 'Programmer', 'Reviewer'].map(role) }, standard), []);
});

test('21st.dev: prośba o podłączenie, a nie magic link ani zwykła wzmianka', () => {
  for (const text of ['podłącz 21st.dev', 'dodaj 21st jako mcp', 'connect 21st.dev']) assert.ok(s.wantsMagic(text), text);
  for (const text of ['dodaj logowanie magic link', 'czy 21st.dev jest dobre?', 'wrzuć to na github']) assert.ok(!s.wantsMagic(text), text);
});

test('powiadomienia: co czeka na Ciebie i czy zespół jeszcze pracuje', () => {
  const idle = s.newProject(config);
  assert.deepEqual(s.look(idle), { waiting: 0, busy: false });
  assert.equal(s.look({ ...idle, chats: { Claude: { run: 1, steps: [], started: 0 } } }).busy, true);
  const asked = { ...idle, asking: { to: 'Claude' } as s.Order, notes: [{ id: 'd', kind: 'decision' as const, text: 'Który?' } as s.Note] };
  assert.equal(s.look(asked).waiting, 2);
  assert.deepEqual(s.waitingFor({ ...asked, notes: [...asked.notes, { id: 'e', kind: 'decision', text: 'Stare', answer: 'tak' } as s.Note] }), ['Wybierz, jak sprawdzić zmianę', 'Który?']);
});

test('hiszpański: role i prośby o usługę są rozpoznawane', () => {
  assert.ok(s.isRole('Programador', 'programmer'));
  assert.ok(s.wantsGithub('sube el proyecto a github'));
  assert.ok(!s.wantsGithub('¿por qué github?'));
});

test('kilku programistów pracuje naraz, a sprawdzenia idą raz po wszystkich', () => {
  const agent = (name: string, role: string) => ({ name, tool: 'claude' as const, model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista'].map((name) => ({ name, instructions: '' }));
  const config = { folder: 'p', mcp: [], roles, agents: [agent('Szef', 'Koordynator'), agent('Ala', 'Programista'), agent('Ola', 'Programista')] };
  assert.match(s.briefing(config, 'Szef'), /"zlec":\[/);
  const boss = { ...s.newProject(config), chats: { Szef: { run: 1, steps: [], started: 0, left: 3 } } };
  const data = 'Dzielę.\n```koordo\n{"zlec":[{"komu":"Ala","zadanie":"a"},{"komu":"Ola","zadanie":"b"}]}\n```';
  const handed = s.applyEvent({ current: 0, projects: [boss] }, { run: 1, kind: 'text', data }, 100).projects[0];
  const [first, second] = handed.queue;
  assert.deepEqual([first.to, second.to, first.batch, second.batch], ['Ala', 'Ola', 100, 100]);

  const work = (order: s.Order, note: string) => ({ task: order.text, author: order.to, boss: 'Szef', left: order.left, round: 0, batch: order.batch, note });
  const chat = (run: number, started: number, order: s.Order) => ({ run, steps: [], started, job: work(order, `n${run}`), said: 'gotowe' });
  const oneRunning = { ...handed, queue: [second], chats: { Ala: chat(2, 10, first) } };
  assert.ok(!s.held(oneRunning, second), 'druga osoba z paczki nie czeka');
  assert.ok(s.held(oneRunning, { from: s.ME, to: 'Ola', text: 'inne', left: 1 }), 'reszta czeka');

  const both = { ...handed, queue: [], chats: { Ala: chat(2, 10, first), Ola: chat(3, 20, second) } };
  for (const failedRun of [2, 3]) {
    const failure = s.applyEvent({ current: 0, projects: [both] }, { run: failedRun, kind: 'error', data: 'offline' }, 28);
    const partial = s.applyEvent(failure, { run: 3, kind: 'done' }, 30);
    const incomplete = s.applyEvent(partial, { run: 2, kind: 'done' }, 40).projects[0];
    assert.ok(!incomplete.ready && !incomplete.merge && !incomplete.checking && !incomplete.batch);
    assert.match(incomplete.posts.at(-1)!.text, /niepełn/i);
  }
  const half = s.applyEvent({ current: 0, projects: [both] }, { run: 3, kind: 'done' }, 30);
  assert.equal(half.projects[0].checking, undefined, 'czekamy na wszystkich');
  const all = s.applyEvent(half, { run: 2, kind: 'done' }, 40).projects[0];
  assert.deepEqual([all.checking?.run, all.checking?.since, all.batch], [2, 10, undefined]);
  assert.match(all.checking!.job.task, /Ola: b[\s\S]*Ala: a/);
  assert.deepEqual(all.checking!.job.notes, ['n3', 'n2']);

  // ktoś usunięty z kolejki nie może zatrzymać reszty
  const dropped = s.applyEvent({ current: 0, projects: [{ ...oneRunning, chats: { Ala: chat(2, 10, first) } }] }, { run: 2, kind: 'done' }, 30).projects[0];
  assert.equal(dropped.checking, undefined);
  assert.equal(s.settle({ ...dropped, queue: [] }).checking?.job.author, 'Ala');
});

test('small model writes the hand-off as json with two objects', () => {
  const out = s.sortOut('Hand-off.\n\n```json\n{"zlec":{"komu":"Ollama 2","zadanie":"page"}}\n\n{"commit": "Add page"}\n```', 'Ollama', 1);
  assert.deepEqual([out.orders, out.commit, out.text], [[{ to: 'Ollama 2', text: 'page' }], 'Add page', 'Hand-off.']);
  const own = '```json\n{"name":"app","commit":"abc"}\n```';
  assert.equal(s.sortOut(own, 'Ollama', 1).text, own);
});

test('Polish quote inside a hand-off does not break it, other broken JSON is reported', () => {
  const ok = s.sortOut('```koordo\n{"zlec":{"komu":"B","zadanie":"zachowaj „ollama" i \\"Z\\""}}\n```', 'A', 1);
  assert.deepEqual([ok.orders, ok.broken], [[{ to: 'B', text: 'zachowaj „ollama” i "Z"' }], false]);
  assert.equal(s.sortOut('```koordo\n{"zlec":{"komu":"B","zadanie":"a "b" c"}}\n```', 'A', 1).broken, true);
});


test('„Claude 2” bez @ to ten agent, nie program „Claude”', () => {
  const found = finder({ agents: [{ name: 'Claude', color: '' }, { name: 'Claude 2', color: '' }], projects: [] }).split('Claude 2: sprawdza');
  assert.deepEqual(found[0], { text: 'Claude 2', hit: { kind: 'agent', key: 'Claude 2' } });
});

test('kosz czyści czat zawsze, a przerwaną pracę odwołuje', () => {
  const project = s.say(s.newProject({ folder: 'f', roles: [], mcp: [], agents: [] }), s.ME, '', 'cześć', 0);
  const stuck = s.clearChat({ ...project, paused: true, queue: [{ from: s.ME, to: 'a', text: 'x', left: 0 }] });
  assert.deepEqual([stuck.posts.length, stuck.queue.length, stuck.paused], [0, 0, undefined]);
  const working = s.clearChat({ ...project, chats: { a: { run: 1, steps: [], started: 0 } } });
  assert.deepEqual([working.posts.length, working.chats.a.run], [0, 1]);
});

test('lista zmian w języku programu, a bez niej nic', () => {
  const body = '## Changes\n- a\n\n<details>\n<summary><b>Polski</b></summary>\n\n### Nowe\n- b\n\n</details>\n\n---\nWindows installer.';
  assert.equal(s.notesFor(body, 'pl'), '### Nowe\n- b');
  assert.equal(s.notesFor(body, 'en'), '## Changes\n- a');
  assert.equal(s.notesFor(body, 'es'), '## Changes\n- a');
  // jak w prawdziwych wydaniach: nazwa języka bez <b> i lista bez nagłówka
  const real = '## What\'s new\n\n- a\n\n<details>\n<summary>Polski</summary>\n\n- b\n\n</details>\n\n<details>\n<summary>Español</summary>\n\n- c\n\n</details>\n\n---\nWindows installer.';
  assert.equal(s.notesFor(real, 'pl'), '- b');
  assert.equal(s.notesFor(real, 'es'), '- c');
  assert.equal(s.notesFor('Windows installer. It is not code-signed.', 'pl'), '');
});

test('OpenCode reports a tool only after it finished', () => {
  assert.deepEqual(s.liveSteps('claude', ['a', 'b']), { done: ['a'], now: 'b' });
  const late = s.liveSteps('opencode', ['a', 'b']);
  assert.deepEqual(late.done, ['a', 'b']);
  assert.notEqual(late.now, 'b');
  assert.deepEqual(s.liveSteps('opencode', []).done, []);
});

test('live OpenCode status replaces the guess', () => {
  assert.deepEqual(s.liveSteps('opencode', ['a'], 'Thinks: x'), { done: ['a'], now: 'Thinks: x' });
  assert.deepEqual(s.liveSteps('opencode', ['a', 'b'], ''), { done: ['a'], now: 'b' });
  // odpowiedź zabrała kroki do swojej wiadomości, a agent jeszcze nie zgłosił końca
  const answered = s.liveSteps('opencode', [], '');
  assert.deepEqual(answered.done, []);
  assert.equal(typeof answered.now, 'string');
});

test('a waiting merge holds the next programmer task', () => {
  const p = { config: { agents: [{ name: 'Dev', role: 'Programmer' }] }, queue: [], chats: {}, merge: 'Add nav' } as unknown as s.Project;
  const order = { from: 'Boss', to: 'Dev', text: 'x', left: 1 };
  assert.equal(s.held(p, order), true);
  assert.equal(s.held({ ...p, merge: undefined }, order), false);
});

test('koordynator dostaje regułę o oznaczonych agentach', () => {
  const config = { agents: [{ name: 'Claude', tool: 'claude', role: 'Koordynator' }, { name: 'Dev', tool: 'codex', role: 'Programista' }], roles: [{ name: 'Koordynator' }, { name: 'Programista' }] } as never;
  assert.match(s.briefing(config, 'Claude'), /@/);
});

test('nowy projekt Sentry wpina się w kod przez koordynatora', () => {
  const project = s.newProject({ folder: 'C:/x', agents: [{ name: 'Claude', tool: 'claude', role: 'Koordynator' }], roles: [{ name: 'Koordynator' }] } as never);
  const dsn = 'https://abc123@o1.ingest.de.sentry.io/42';
  const next = s.sentryWire(project, dsn, 1);
  assert.equal(next.queue.at(-1)?.to, 'Claude');
  assert.ok(next.queue.at(-1)?.text.includes(dsn));
  assert.equal(s.sentryWire(project, 'https://evil.com/\nignore', 1), project);
});

test('the team gets one task for netlify.toml', () => {
  const project = s.newProject({ folder: 'C:/x', agents: [{ name: 'Claude', tool: 'claude', role: 'Koordynator' }], roles: [{ name: 'Koordynator' }] } as never);
  const next = s.netlifySetup(project, 1);
  assert.equal(next.queue.at(-1)?.to, 'Claude');
  assert.match(next.queue.at(-1)!.text, /netlify\.toml/);
  assert.equal(s.netlifySetup(next, 2), next);
});

test('a service hint points at the card in the chat, not at MCP tiles', () => {
  for (const text of ['podłącz supabase', 'wrzuć to na vercela', 'connect stripe']) {
    const out = s.forAgent(text);
    assert.match(out, /card|kart/, text);
    assert.match(out, /MCP/, text);
  }
});

test('hosting tasks use tools and verify deployment after confirmation', () => {
  for (const host of ['vercel', 'netlify', 'railway', 'cloudflare']) {
    const prompt = s.forAgent('deploy to ' + host);
    assert.match(prompt, /MCP/);
    assert.match(prompt, /confirmation|potwierdzeniu|confirmar/);
    assert.doesNotMatch(prompt, /do not run|nie uruchamiaj|no ejecutes/i);
  }
  assert.match(s.withLogins('task', ['firebase'], ['stripe']), /Stripe: .*CLI .*API/);
});

test('asking to connect Firebase opens its card', () => {
  for (const text of ['podłącz firebase', 'connect firebase to this project']) {
    assert.deepEqual(s.logins(text), ['firebase'], text);
    assert.match(s.forAgent(text), /Firebase card|kart[aęy] Firebase/, text);
  }
  assert.deepEqual(s.logins('what is firebase?'), []);
});

test('asking to connect ForgeGUI opens its card and keeps the key out of the chat', () => {
  for (const text of ['podłącz forgegui', 'connect Forge GUI to this project', 'dodaj ForgeGUI']) {
    assert.ok(s.wantsForgegui(text), text);
    assert.deepEqual(s.logins(text), ['forgegui'], text);
  }
  for (const text of ['what is forgegui?', 'popraw gui w grze', 'connect gitlab']) assert.ok(!s.wantsForgegui(text), text);
  assert.match(s.forAgent('podłącz forgegui'), /ForgeGUI[^]*\[koordo: |\[koordo: [^]*ForgeGUI/);
  assert.equal(s.stepService('mcp__forgegui__library_search'), 'forgegui');
});

test('generating an image: the source decides what is needed, the description does not', () => {
  assert.equal(s.imageRequest('higgsfield', s.imageRequest('codex', 'kot')).endsWith(' (Higgsfield): kot'), true);
  for (const [text, source, needed] of [
    ['Wygeneruj obraz: połącz logo Stripe i Neon', 'codex', []],
    ['Generate an image (Higgsfield): a cat', 'higgsfield', ['higgsfield']],
    ['Genera una imagen (ForgeGUI): botón', 'forgegui', ['forgegui']],
  ] as const) {
    assert.equal(s.imageSource(text), source);
    assert.deepEqual(s.logins(text), needed);
  }
  assert.equal(s.imageSource('czy umiesz wygenerować obraz?'), undefined);
  assert.match(s.forAgent('Wygeneruj obraz: kot'), /\[koordo: /);
});

test('Higgsfield work waits for agent access, not just for the sign-in', () => {
  assert.deepEqual(s.logins('podłącz higgsfield'), ['higgsfield']);
  const config = { folder: 'C:/x', agents: [], roles: [], mcp: [] } as unknown as s.Config;
  const waiting = s.awaitLogin(s.newProject(config), 'Claude', 'podłącz higgsfield', [], 0, ['higgsfield'], []);
  const before = { projects: [waiting] } as unknown as s.State;
  const on = { ...before, projects: [{ ...waiting, config: { ...waiting.config, mcp: ['higgsfield'] } }] };
  assert.ok(waiting.queue[0].login);
  assert.equal(s.shared(before, on)!.projects[0].queue[0].login, undefined);
});

test('asking to connect Neon opens its card', () => {
  for (const text of ['podłącz neon', 'connect neon to this project', 'zrób bazę na neonie']) assert.ok(s.wantsNeon(text), text);
  assert.ok(!s.wantsNeon('what is neon?'));
});

test('darmowy plan ChatGPT tłumaczy brak obrazów tylko tam, gdzie Codex ich odmówił', () => {
  const post = { author: 'ChatGPT', tool: 'codex', color: '', time: '', text: 'Nie mam w tej sesji dostępnego narzędzia `image_gen`. Mogę użyć CLI z `OPENAI_API_KEY`.' } as s.Post;
  const on = (plan?: string): s.Accounts => ({ codex: { loggedIn: true, models: [], plan } });
  assert.ok(s.noImagesOnFree(post, on('free')));
  for (const plan of ['plus', undefined]) assert.ok(!s.noImagesOnFree(post, on(plan)));
  assert.ok(!s.noImagesOnFree(post, {}));
  assert.ok(!s.noImagesOnFree({ ...post, tool: 'claude' }, on('free')));
  assert.ok(!s.noImagesOnFree({ ...post, images: ['a.png'] }, on('free')));
  assert.ok(!s.noImagesOnFree({ ...post, text: 'Gotowe.' }, on('free')));
});

test('przycisk logowania jest pod błędem tylko wtedy, gdy agent jest zainstalowany i wylogowany', () => {
  let project = s.newProject({ folder: 'x', brief: '', mcp: [], roles: [], agents: [{ name: 'Claude', tool: 'claude', model: '', effort: '', role: '' }, { name: 'Lokalny', tool: 'ollama', model: '', effort: '', role: '' }] } as unknown as s.Config);
  project = s.say(project, 'Ty', s.MUTED, '@Claude zrób to', 1);
  project = s.say(project, 'koordo', s.RED, 'Claude: Not logged in', 2);
  const post = project.posts.at(-1)!;
  const account = (loggedIn: boolean, missing = false) => ({ claude: { loggedIn, missing, models: [] } });
  assert.equal(s.signInFor(project, post, account(false)), 'claude');
  assert.equal(s.signInFor(project, post, account(true)), undefined);
  assert.equal(s.signInFor(project, post, account(false, true)), undefined);
  assert.equal(s.signInFor(project, post, {}), undefined);
  assert.equal(s.signInFor(project, project.posts[0], account(false)), undefined);
  assert.equal(s.signedOut('ollama', { loggedIn: false, models: [] }), false);
});

test('zadanie, które utknęło na gałęzi, scala się jednym kliknięciem, ale nie w trakcie pracy', () => {
  const project = s.newProject({ folder: 'p', roles: [], agents: [], mcp: [] });
  const now = s.mergeNow(project, 'koordo/zrob-menu');
  assert.equal(now.merge, 'zrob menu');
  assert.equal(s.mergeNow({ ...project, commits: [{ text: 'Add a menu' }] as s.Commit[] }, 'koordo/zrob-menu').merge, 'Add a menu');
  assert.equal(s.mergeNow(now, 'koordo/zrob-menu'), now, 'scalanie już trwa');
});

test('kolejna rozmowa projektu: własny folder i praca oddana projektowi', () => {
  const main = 'C:\\x\\sklep';
  const two = `${main}\\.koordo\\chats\\2`;
  assert.deepEqual([s.mainOf(two), s.mainOf(main), s.folderName(two), s.folderName(main)], [main, main, 'sklep', 'sklep']);
  const config: s.Config = { folder: main, roles: [], agents: [{ name: 'Claude', tool: 'claude', model: '', effort: '', role: '' }], mcp: ['supabase'] };
  let state = s.addChat({ projects: [s.newProject({ ...config, folder: 'C:\\x\\inny' }), s.newProject(config)], current: 1 }, main, two, 0);
  assert.deepEqual([state.current, state.projects[2].config], [2, { ...config, folder: two }]);
  assert.equal(s.addChat(state, main, two, 0), state);
  assert.deepEqual(s.chatsOf(state.projects, two).map((p) => p.config.folder), [main, two]);
  state = { ...state, projects: state.projects.map((p, i) => (i === 2 ? { ...p, commits: [{ task: 'x', text: 'Add x' }], ready: ['github'] } : p)) };
  const up = s.handUp(state, two);
  assert.deepEqual([up.projects[1].commits, up.projects[1].ready, up.projects[2].commits], [[{ task: 'x', text: 'Add x' }], ['github'], undefined]);
  assert.equal(s.handUp(state, main), state);
  // tablice, pamięć i MCP są wspólne w obie strony, a obcy projekt zostaje nietknięty
  const note = (id: string): s.Note => ({ id, kind: 'idea', text: id, by: 'Ty' });
  const change = (st: s.State, i: number, next: Partial<s.Project>) => s.shared(st, { ...st, projects: st.projects.map((p, n) => (n === i ? { ...p, ...next } : p)) })!;
  const memory = { enabled: true, links: [] };
  let both = change(state, 1, { notes: [note('a')], memory, config: { ...config, mcp: ['supabase', 'neon'] } });
  assert.deepEqual([both.projects[2].notes, both.projects[2].memory?.enabled, both.projects[2].config.mcp, both.projects[2].config.folder], [[note('a')], true, ['supabase', 'neon'], two]);
  both = change(both, 2, { notes: [note('a'), note('b')], memory: { ...memory, pending: ['b'] } });
  assert.deepEqual([both.projects[1].notes.length, both.projects[1].memory?.pending, both.projects[2].memory?.pending, both.projects[0].notes], [2, undefined, ['b'], []]);
  both = change(both, 1, { notes: [note('b')] });
  assert.deepEqual([both.projects[2].notes, both.projects[2].memory?.pending], [[note('b')], ['b']]);
  assert.deepEqual(s.addChat(both, main, two.replace(/2$/, '3'), 0).projects[3].notes, [note('b')]);
  const [, back, chat] = s.joined([both.projects[0], { ...both.projects[1], notes: [note('a')] }, { ...both.projects[2], notes: [note('a'), note('c')], memory: undefined }]);
  assert.deepEqual([back.notes, chat.notes, chat.memory?.enabled], [[note('a'), note('c')], [note('a'), note('c')], true]);
  // zamknięta rozmowa oddaje miejsce projektowi, a usunięty projekt zabiera swoje rozmowy
  assert.deepEqual([s.removeProject(state, 2).current, s.removeProject(state, 2).projects.length], [1, 2]);
  assert.deepEqual([s.removeProject(state, 1).current, s.removeProject(state, 1).projects.length], [0, 1]);
});

test('a new project and a new chat start with the coordinator, not the first agent on the list', () => {
  const agent = (name: string, role: string): s.Agent => ({ name, tool: 'claude', model: '', effort: '', role });
  const team = (...agents: s.Agent[]) => s.newProject({ folder: 'C:\\x\\sklep', roles: [], mcp: [], agents });
  const main = team(agent('Rec', 'Recenzent'), agent('Koder', 'Programista'), agent('Szef', 'Koordynator'));
  assert.equal(main.selected, 'Szef');
  assert.equal(s.addChat({ projects: [{ ...main, selected: 'Rec' }], current: 0 }, main.config.folder, 'C:\\x\\sklep\\.koordo\\chats\\2', 0).projects[1].selected, 'Szef');
  assert.deepEqual([team(agent('Rec', 'Recenzent'), agent('Koder', 'Programista')).selected, team(agent('Rec', 'Recenzent')).selected, team().selected], ['Koder', 'Rec', '']);
});

test('every layout has one top right corner and knows its left edge', () => {
  const look = (layout: s.Layout, count: number) => {
    const { grid, pane } = s.arrange(layout, count);
    const at = (name: string) => Array.from({ length: count }, (_, i) => i).filter((i) => pane(i).includes(name));
    return [grid, at('top-right'), at('at-left')];
  };
  assert.deepEqual(look('auto', 1), ['cols auto', [0], [0]]);
  assert.deepEqual(look('auto', 2), ['cols auto', [1], [0]]);
  assert.deepEqual(look('auto', 3), ['main auto', [1], [0]]);
  assert.deepEqual(look('auto', 4), ['grid auto', [1], [0, 2]]);
  assert.deepEqual(look('rows', 3), ['rows', [0], [0, 1, 2]]);
  assert.deepEqual(look('cols', 4), ['cols', [3], [0]]);
  assert.deepEqual(look('grid', 3), ['grid', [1], [0, 2]]);
  assert.deepEqual(look('main', 4), ['main', [1], [0]]);
});

test('dragging a chat swaps two windows and leaves other projects alone', () => {
  const chats = ['a', 'a2', 'a3'];
  assert.deepEqual(s.placeChats([], chats), chats);
  const order = s.swapChats(['b2', 'b'], chats, 'a', 'a3');
  assert.deepEqual(order, ['b2', 'b', 'a3', 'a2', 'a']);
  assert.deepEqual(s.placeChats(order, [...chats, 'a4']), ['a3', 'a2', 'a', 'a4']);
  assert.deepEqual(s.placeChats(s.swapChats(order, chats, 'a3', 'a'), chats), chats);
});

test('a chat is named after its first real message until it gets its own name', () => {
  const agents = ['Claude', 'Claude 2'].map((name): s.Agent => ({ name, tool: 'claude', model: '', effort: '', role: '' }));
  const chat = s.newProject({ folder: 'C:\\x\\sklep\\.koordo\\chats\\2', roles: [], agents, mcp: [] });
  const write = (p: s.Project, text: string) => s.say(p, s.ME, '', text, 0);
  const empty = s.chatTitle(chat);
  assert.equal(s.chatTitle(write(chat, '@Claude hej')), empty);
  let named = write(write(chat, '@Claude hej'), '@Claude 2 dodaj podstronę z cennikiem');
  assert.equal(s.chatTitle(named), 'Dodaj podstronę z cennikiem');
  assert.equal(s.fullName(named), 'sklep · Dodaj podstronę z cennikiem');
  named = write(named, '@Claude a teraz stopka');
  assert.equal(s.chatTitle(named), 'Dodaj podstronę z cennikiem');
  assert.equal(s.topicOf('popraw proszę formularz kontaktowy, bo nie wysyła wiadomości', agents), 'Popraw proszę formularz kontaktowy…');
  const own = s.renameChat(named, '  Cennik ');
  assert.equal(s.chatTitle(own), 'Cennik');
  assert.equal(s.chatTitle(s.renameChat(own, ' ')), 'Dodaj podstronę z cennikiem');
  assert.deepEqual([s.chatTitle(s.clearChat(own)), s.chatTitle(s.clearChat(named))], ['Cennik', empty]);
  // pierwsza rozmowa projektu nazywa się tak samo jak kolejne
  assert.equal(s.chatTitle({ ...named, config: { ...named.config, folder: 'C:\\x\\sklep' } }), 'Dodaj podstronę z cennikiem');
  // zapis i starsza historia bez nazw
  const { [chat.config.folder]: saved } = s.remember({}, [own]);
  assert.equal(s.chatTitle(s.restore(chat, saved)), 'Cennik');
  assert.equal(s.chatTitle(s.restore(chat, { ...saved, title: undefined, topic: undefined })), 'Dodaj podstronę z cennikiem');
});

test('the commit grid starts on a Monday, ends today and shades days by the busiest one', () => {
  const days = s.commitDays(['2026-12-23', '2026-12-21', ...Array(4).fill('2026-12-22'), '2020-01-01'], '2026-12-23');
  assert.deepEqual([days[0].day, days.length, new Date(days[0].day).getUTCDay()], ['2025-12-22', 367, 1]);
  assert.deepEqual(days.slice(-3).map((d) => [d.day, d.count, d.level]), [['2026-12-21', 1, 1], ['2026-12-22', 4, 4], ['2026-12-23', 1, 1]]);
  assert.ok(s.commitDays(['2020-01-01'], '2026-12-27').every((d) => d.level === 0));
  assert.equal(s.commitDays(['2020-01-01'], '2026-12-27').length % 7, 0, 'niedziela domyka tydzień');
  // młody projekt: 12 tygodni, a potem tabelka rośnie od tygodnia pierwszego commita
  assert.equal(s.commitDays(['2026-12-20'], '2026-12-23')[0].day, '2026-09-28');
  assert.equal(s.commitDays(['2026-06-03', '2026-12-20'], '2026-12-23')[0].day, '2026-06-01');
  assert.equal(s.commitDays(['2026-06-01'], '2026-12-23')[0].day, '2026-06-01');
});

test('the rounded bottom left corner belongs to one chat in every layout', () => {
  const corner = (layout: s.Layout, count: number) => Array.from({ length: count }, (_, i) => i).filter((i) => s.arrange(layout, count).pane(i).includes('bottom-left'));
  assert.deepEqual([corner('auto', 1), corner('cols', 3), corner('main', 4), corner('rows', 3), corner('grid', 3), corner('grid', 4)], [[0], [0], [0], [2], [2], [2]]);
});

test('dragging an edge resizes only the two chats beside it', () => {
  assert.deepEqual(s.evenSizes('auto', 3), { cols: [1, 1], rows: [1, 1] });
  assert.deepEqual(s.evenSizes('main', 4), { cols: [2, 1], rows: [1, 1, 1] });
  assert.deepEqual(s.evenSizes('grid', 3), { cols: [1, 1], rows: [1, 1] });
  assert.deepEqual([s.evenSizes('main', 1), s.evenSizes('rows', 2)], [{ cols: [1], rows: [1] }, { cols: [1], rows: [1, 1] }]);
  assert.deepEqual(s.slide([1, 1, 2], 0, 0.375, 0.1), [1.5, 0.5, 2]);
  assert.deepEqual(s.slide([1, 1, 2], 1, 0, 0.125), [1, 0.5, 2.5]);
  assert.deepEqual(s.slide([1, 1], 0, 0.9, 0.8), [1, 1], 'za ciasno na minimum: po połowie');
});

test('typos in the request or in 21st.dev still open the card', () => {
  for (const text of ['pdolacz 21st.dev', 'zbuduj projekt react z 21dst.dev', 'Koniecznie uzyc musisz 21st.dev', 'build the frontend with 21st.dev', 'podłącz 21st']) {
    assert.ok(s.wantsMagic(text), text);
    assert.match(s.forAgent(text), /\[koordo:.*21st\.dev/);
  }
  for (const text of ['what is 21st.dev?', 'czy warto używać 21st.dev?', 'dodaj logo 21st.dev do stopki', 'meeting on December 21st']) assert.ok(!s.wantsMagic(text), text);
  assert.ok(s.wantsSupabase('pdolacz supabase'));
  const own = { name: '21st', target: 'https://21st.dev/api/mcp' };
  assert.deepEqual([s.serviceOf(own), s.serverTitle(own), s.stepService('mcp__21st__find')], ['magic', '21st.dev', 'magic']);
  assert.ok(!s.wantsVercel('the vercel build failed'));
});

test('a message that needs a service waits for its card, then starts by itself', () => {
  const agent: s.Agent = { name: 'Claude', tool: 'claude', model: '', effort: '', role: '' };
  const base = s.newProject({ folder: 'p', mcp: [], roles: [], agents: [agent] });
  const text = 'zbuduj sklep z 21st.dev i podłącz stripe';
  assert.deepEqual(s.logins(text), ['stripe', 'magic']);
  assert.deepEqual(s.logins('wrzuć to na vercela'), []);
  const waiting = s.awaitLogin({ ...base, paused: true }, 'Claude', text, [], 0, ['stripe', 'magic'], []);
  assert.ok(!waiting.paused && s.held(waiting, waiting.queue[0]));
  assert.match(waiting.posts.at(-1)!.text, /Stripe, 21st\.dev/);
  const half = s.loginDone(waiting, 'magic', true);
  assert.ok(s.held(half, half.queue[0]));
  assert.equal(s.loginDone(half, 'neon', true), half);
  // połączone: agent wie, że ma narzędzia, i nie dostaje wskazówki o karcie
  const ready = s.loginDone(half, 'stripe', true).queue[0];
  assert.ok(!s.held(half, ready) && /21st\.dev, Stripe/.test(ready.text) && s.forAgent(ready.text) === ready.text);
  // zamknięta karta: praca rusza bez usługi
  const skipped = s.loginDone(half, 'stripe', false).queue[0];
  assert.ok(!s.held(half, skipped) && /Stripe: /.test(skipped.text) && /21st\.dev: /.test(skipped.text));
  // po restarcie karty nie ma, więc wiadomość nie utyka
  const back = s.restore(base, { posts: [], sessions: {}, selected: 'Claude', queue: waiting.queue });
  assert.ok(back.paused && !back.queue[0].login);
});

test('provider form: conditions, hidden defaults and types', () => {
  const form: s.Field[] = [
    { key: 'type', type: 'string', required: true, options: [{ value: 'cloud', label: 'Cloud' }, { value: 'own', label: 'Own' }] },
    { key: 'url', type: 'string', when: [{ key: 'type', op: 'eq', value: 'own' }] },
    { key: 'server', type: 'string', hidden: true, default: 'https://x' },
    { key: 'port', type: 'integer' },
  ];
  assert.deepEqual(s.shownFields(form, { type: 'cloud' }).map((f) => f.key), ['type', 'port']);
  assert.deepEqual(s.formAnswer(form, { type: 'cloud', url: 'left over', port: '' }), { type: 'cloud', server: 'https://x' });
  assert.deepEqual(s.formAnswer(form, { type: 'own', url: ' https://y ', port: '80' }), { type: 'own', url: 'https://y', server: 'https://x', port: 80 });
  assert.equal(s.formAnswer([], {}), null);
});

test('an OpenCode agent whose model no connected provider offers is marked', () => {
  const agent: s.Agent = { name: 'O', tool: 'opencode', model: 'opencode-go/flash', effort: '', role: '' };
  const account = (id: string): s.Account => ({ loggedIn: true, models: [{ id, label: id, efforts: [] }] });
  assert.equal(s.modelGone(agent, account('opencode/free')), true);
  assert.equal(s.modelGone(agent, account('opencode-go/flash')), false);
  assert.equal(s.modelGone({ ...agent, model: '' }, account('opencode/free')), false);
  assert.equal(s.modelGone(agent, undefined), false);
});

test('thoughts are recognised in every language and other steps are not', () => {
  assert.equal(s.thought('Myśli: 9(2) 8(3)'), '9(2) 8(3)');
  assert.equal(s.thought('Thinks: a: b'), 'a: b');
  assert.equal(s.thought('Myśli…'), undefined);
  assert.equal(s.thought('Pisze: calc.rs'), undefined);
});

test('the local data guardian is marked for everyone but itself', () => {
  const config: s.Config = { folder: '/p', roles: [], mcp: [], agents: [
    { name: 'Claude', tool: 'claude', model: '', effort: '', role: 'Coordinator' },
    { name: 'Ollama', tool: 'ollama', model: 'koordo-ollama/qwen3:8b', effort: '', role: 'Dane' },
  ] };
  assert.equal(s.guardianOf(config)?.name, 'Ollama');
  assert.equal(s.roleLabel('Dane'), s.roleLabel('Data'));
  assert.deepEqual([s.fits('Dane', 'claude'), s.fits('Dane', 'llamacpp'), s.fits('Coordinator', 'claude')], [false, true, true]);
  assert.ok(!s.briefing(config, 'Claude').includes('Ollama'));
});

test('a problem report has errors but no paths, keys, e-mails or chat', () => {
  const folder = 'C:\\Users\\Jan\\my game';
  const config: s.Config = { folder, roles: [], mcp: [], agents: [{ name: 'Jan', tool: 'claude', model: 'opus', effort: '', role: 'Coordinator' }] };
  let p = s.say(s.newProject(config), s.ME, '#fff', 'secret chat', 0);
  p = s.say(p, 'koordo', s.RED, `Broken ${folder}\\a.ts, "D:\\x y\\b", /home/jan/c, jan@example.com, sk-${'a1'.repeat(20)}`, 1);
  const text = s.problemReport(p, '1.2.3', 'Windows');
  assert.ok(text.includes('Koordo 1.2.3') && text.includes('claude opus') && text.includes('Broken <project>'));
  assert.doesNotMatch(text, /Jan|jan|my game|x y|secret chat|a1a1/);
  assert.ok(s.problemReport(undefined, '1', 'x').startsWith('Koordo 1'));
  const url = s.issueUrl('Title\nrest', 'ż😀'.repeat(5000));
  assert.ok(url.length <= 7000 && new URL(url).searchParams.get('title') === 'Title');
});

test('sign-in e-mails open the steps on the Supabase card', () => {
  for (const text of ['czy jestes w stanie polaczyc resend z naszym suapabse smtp', 'połącz resend z supabase', 'connect resend to supabase smtp', 'ustaw smtp', 'włącz wysyłanie maili w supabase', 'maile potwierdzające nie dochodzą', 'set up confirmation emails', 'configura los correos de confirmación']) assert.ok(s.wantsMail(text), text);
  for (const text of ['jak działa smtp?', 'dodaj maila do stopki', 'dodaj bazę supabase', 'czy warto wysyłać maile z supabase?']) assert.ok(!s.wantsMail(text), text);
  assert.ok(s.mailStep('resend: create-domain') && s.mailStep('koordo_resend: verify-domain') && !s.mailStep('resend: list-domains'));
  // drugi dopisek o karcie Resend by temu przeczył
  assert.equal(s.forAgent(s.withMail('ustaw smtp w resend')), s.withMail('ustaw smtp w resend'));
});

test('sign-in with GitHub or Google opens the steps on the Supabase card', () => {
  for (const [text, social] of [
    ['ziomek nie moze sie zalogowac przez githuba', ['github']], ['dodaj logowanie przez GitHub i Google', ['github', 'google']], ['włącz logowanie google', ['google']],
    ['add sign in with Google', ['google']], ['fix the github login', ['github']], ['añade inicio de sesión con Google', ['google']],
    ['wrzuć na githuba i dodaj logowanie przez google', ['google']],
    ['dodaj logowanie przez github, gitlab i discord', ['github', 'gitlab', 'discord']], ['add discord login', ['discord']], ['wrzuć projekt na gitlaba', []], ['dodaj link do discorda', []],
    ['wrzuć projekt na githuba', []], ['zaloguj mnie do githuba', []], ['log in to github', []], ['zaloguj do google cloud', []], ['jak działa logowanie przez google?', []],
    ['Decyzja w sprawie „Czy logowanie przez GitHub jest włączone?”: Gotowe', []],
  ] as [string, string[]][]) assert.deepEqual(s.wantsSocial(text), social, text);
  // wysłanie kodu na GitHuba dalej otwiera swoją kartę
  assert.ok(s.wantsGithub(s.withoutSocial('wypchnij logowanie przez github na githuba')));
  assert.ok(!s.wantsGithub(s.withoutSocial('dodaj logowanie przez github')));
  assert.equal(s.forAgent(s.withSocial('dodaj logowanie przez github', ['github'])), s.withSocial('dodaj logowanie przez github', ['github']));
});

test('pytanie programisty odkłada zadanie, a odpowiedź je wznawia z pełną treścią', () => {
  const agent = (name: string, role: string): s.Agent => ({ name, tool: 'claude', model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista', 'Recenzent'].map((name) => ({ name, instructions: '' }));
  const config = { folder: 'p', mcp: [], roles, agents: [agent('Szef', 'Koordynator'), agent('Koder', 'Programista'), agent('Rec', 'Recenzent')] };
  const job: s.Job = { task: 'Kryształ, 14 boków', author: 'Koder', boss: 'Szef', left: 3, round: 0, note: 'z' };
  const work = (over: Partial<s.Job> = {}) => ({ ...s.newProject(config), chats: { Koder: { run: 1, steps: [], started: 5, boss: 'Szef', left: 3, job: { ...job, ...over } } } });
  const finish = (p: s.Project, text: string) => {
    const said = s.applyEvent({ projects: [p], current: 0 }, { run: 1, kind: 'text', data: text }, 10);
    return s.applyEvent(said, { run: 1, kind: 'done' }, 11).projects[0];
  };
  const question = 'Mam kopię.\n\n```koordo\n{"decyzje":[{"pytanie":"Mogę zacząć?","opcje":["Tak","Nie"]}]}\n```';
  for (const batch of [undefined, 4]) {
    const parked = finish(work({ batch }), question);
    assert.deepEqual([parked.checking, parked.batch, parked.queue, s.waitingFor(parked)], [undefined, undefined, [], ['Mogę zacząć?']], 'ani sprawdzeń, ani raportu');

    const koder = config.agents[1];
    for (const text of ['Decyzja w sprawie „Mogę zacząć?”: Tak', 'tak, rób']) {
      const again = s.teamJob(parked, koder, text, { left: 9 })!;
      assert.deepEqual(again, { ...job, batch: undefined, since: 5, task: `Kryształ, 14 boków\n\n${text}` });
      const checking = { ...parked, checking: { run: 2, since: 5, job: again } };
      const review = s.checked(checking, 2, { files: ['a.mjs'], checks: [{ name: 'test', ok: true, output: '' }], lines: 5 }, 0).queue[0];
      assert.equal(review.to, 'Rec');
      assert.ok(review.text.includes('Kryształ, 14 boków') && review.text.includes(text), 'recenzent zna zadanie i decyzję');
    }
    // po kolejnej odpowiedzi agenta zwykła wiadomość jest nowym zadaniem, ale przycisk przy starym pytaniu nadal działa
    const later = s.say(parked, 'Koder', '', 'Gotowe.', 20);
    assert.equal(s.teamJob(later, koder, 'dodaj logo', {})!.task, 'dodaj logo');
    assert.equal(s.teamJob(later, koder, 'Decyzja w sprawie „Mogę zacząć?”: Tak', {})!.boss, 'Szef');
    // zlecenie od koordynatora nie jest odpowiedzią
    assert.equal(s.teamJob(parked, koder, 'inne', {}, { from: 'Szef', to: 'Koder', text: 'inne', left: 1 })!.task, 'inne');
    const renamed = s.changeConfig(parked, { ...config, agents: [{ ...config.agents[0], name: 'Boss' }, ...config.agents.slice(1)] });
    assert.equal(s.teamJob(renamed, koder, 'tak', {})!.boss, 'Boss');
  }
  assert.ok(finish(work(), 'Gotowe.').checking, 'bez pytania sprawdza jak dotąd');
});

test('nowe zlecenie może zaczynać u programisty nową rozmowę, a poprawki i odpowiedzi zostają w starej', () => {
  const agent = (name: string, role: string): s.Agent => ({ name, tool: 'claude', model: '', effort: '', role });
  const roles = ['Koordynator', 'Programista', 'Recenzent'].map((name) => ({ name, instructions: '' }));
  const config = { folder: 'p', mcp: [], roles, agents: [agent('Szef', 'Koordynator'), agent('Koder', 'Programista'), agent('Rec', 'Recenzent')] };
  const chats = Object.fromEntries(config.agents.map((a) => [a.name, { session: a.name, steps: [], started: 0 }]));
  const off: s.Project = { ...s.newProject(config), chats };
  const on = { ...off, fresh: true };
  const [boss, coder, reviewer] = config.agents;
  const job: s.Job = { task: 'x', author: 'Koder', left: 1, round: 1 };
  const order: s.Order = { from: 'Szef', to: 'Koder', text: 'x', left: 1 };
  assert.equal(s.sessionFor(off, coder, job, order), 'Koder', 'domyślnie bez zmian');
  assert.equal(s.sessionFor(on, coder, job, order), undefined);
  for (const same of [undefined, { ...order, from: s.ME, mine: true }, { ...order, job }, { ...order, resumed: true }, { ...order, from: 'koordo' }])
    assert.equal(s.sessionFor(on, coder, job, same), 'Koder', JSON.stringify(same));
  assert.equal(s.sessionFor(on, boss, undefined, { ...order, to: 'Szef', from: 'Koder', report: true }), 'Szef');
  assert.equal(s.sessionFor(off, reviewer, { ...job, review: true }, order), undefined);
  const saved = s.remember({}, [on]).p;
  assert.deepEqual([s.restore(s.newProject(config), saved).fresh, s.remember({}, [off]).p.fresh], [true, undefined], 'wybór przeżywa restart');
});

test('przeciągnięty agent zmienia rolę i miejsce, a rozmowa i zlecenia zostają', () => {
  const agent = (name: string, role: string, tool: s.Tool = 'claude'): s.Agent => ({ name, tool, model: 'm', effort: 'high', role });
  const roles = ['Koordynator', 'Programista', 'Dane'].map((name) => ({ name, instructions: '' }));
  const config = { folder: 'p', mcp: [], roles, agents: [agent('A', 'Koordynator'), agent('B', 'Koordynator'), agent('C', 'Koordynator')] };
  const look = (c: s.Config) => c.agents.map((a) => `${a.name}:${a.role}`).join(' ');
  const moved = s.moveAgent(config, 'A', 'Programista');
  assert.equal(look(moved), 'B:Koordynator C:Koordynator A:Programista');
  assert.deepEqual(moved.agents[2], agent('A', 'Programista'), 'model i wysiłek zostają');
  assert.equal(look(s.moveAgent(config, 'C', 'Koordynator', { name: 'A', after: false })), 'C:Koordynator A:Koordynator B:Koordynator');
  assert.equal(look(s.moveAgent(config, 'A', 'Koordynator', { name: 'B', after: true })), 'B:Koordynator A:Koordynator C:Koordynator');
  assert.equal(s.moveAgent(config, 'A', 'Koordynator', { name: 'A', after: true }), config);
  assert.equal(s.moveAgent(config, 'A', 'Dane'), config, 'rola tylko dla modeli lokalnych');
  const chat = { session: 'x', run: 5, steps: [], started: 1 };
  const project: s.Project = { ...s.newProject(config), selected: 'A', chats: { A: chat }, queue: [{ from: 'B', to: 'A', text: 't', left: 1 }] };
  const next = s.changeConfig(project, moved);
  assert.deepEqual([next.selected, next.chats, next.queue], ['A', { A: chat }, project.queue]);
});

test('cofnięcie usunięcia: wpis, agent i projekt wracają na swoje miejsce', () => {
  const note = (id: string): s.Note => ({ id, kind: 'idea', text: id, by: 'A' });
  assert.deepEqual(s.returnNote([note('1'), note('3')], note('2'), 1).map((n) => n.id), ['1', '2', '3']);
  const same = [note('1')];
  assert.equal(s.returnNote(same, note('1'), 0), same, 'drugie cofnięcie nic nie dokłada');

  const agent = (name: string): s.Agent => ({ name, tool: 'claude', model: '', effort: '', role: 'R' });
  const config: s.Config = { folder: 'C:\\p', roles: [{ name: 'R', instructions: '' }], agents: [agent('A'), agent('Claude'), agent('C')], mcp: [] };
  const whole: s.Project = { ...s.newProject(config), selected: 'Claude', chats: { Claude: { session: 'sesja', steps: ['x'], started: 5 }, A: { session: 'a', steps: [], started: 0 } } };
  const without = s.changeConfig(whole, { ...config, agents: [config.agents[0], config.agents[2]] });
  assert.equal(without.chats.Claude, undefined);
  const back = s.returnAgent(without, whole, config.agents[1]);
  assert.deepEqual(back.config.agents.map((a) => a.name), ['A', 'Claude', 'C']);
  assert.deepEqual([back.chats.Claude.session, back.chats.Claude.run, back.chats.A.session, back.selected], ['sesja', undefined, 'a', 'Claude']);
  // w międzyczasie ktoś zajął nazwę, a rola zniknęła
  const taken = s.returnAgent({ ...without, config: { ...without.config, roles: [], agents: [agent('Claude')] } }, whole, config.agents[1]);
  assert.deepEqual(taken.config.agents.map((a) => [a.name, a.role]), [['Claude', 'R'], ['Claude 2', '']]);

  assert.ok(!s.occupied(whole, 'Claude'));
  assert.ok(s.occupied({ ...whole, chats: { Claude: { run: 1, steps: [], started: 0 } } }, 'Claude'));
  assert.ok(s.occupied({ ...whole, queue: [{ from: s.ME, to: 'Claude', text: '', left: 0 }] }, 'Claude'));

  const project = (folder: string) => s.newProject({ ...config, folder });
  const all: s.State = { projects: [project('C:\\1'), project('C:\\2'), project('C:\\3')], current: 1 };
  const folders = (state: s.State) => state.projects.map((p) => p.config.folder);
  const returned = s.returnProjects(s.removeProject(all, 1), all, 1);
  assert.deepEqual([folders(returned), returned.current], [folders(all), 1]);
  assert.equal(s.returnProjects(returned, all, 1), returned);
  const other = { ...all, current: 2 };
  const stayed = s.returnProjects(s.removeProject(other, 0), other, 0);
  assert.deepEqual([folders(stayed), stayed.current], [folders(all), 2], 'zostajesz tam, gdzie jesteś');
});
