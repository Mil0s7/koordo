import test from 'node:test';
import assert from 'node:assert/strict';
import { observeChats, startChat, observeEvent, cardMounted, feedback, setupOf } from './chatInsights.ts';

test('consent boundary, local classification and one payload per direct run', () => {
  const events = [];
  startChat(1, 'secret-folder', 'codex', 'Supabase secret');
  observeChats(e => events.push(e));
  observeEvent({ run: 1, kind: 'done' });
  assert.equal(events.length, 0);
  startChat(2, 'secret-folder', 'codex', 'Supabase secret', 0);
  observeEvent({ run: 2, kind: 'text', data: '1. Login\n2. Set secret\n3. Deploy' }, 16000);
  observeEvent({ run: 2, kind: 'done' }, 31000);
  observeEvent({ run: 2, kind: 'interrupted' }, 32000);
  assert.equal(events.length, 1);
  const empty = { model: null, effort: null, mode: null, resumed: null, start_ms: null, tokens_input: null, tokens_read: null, tokens_write: null, tokens_output: null };
  assert.deepEqual(events[0], { ...empty, service: 'supabase', agent: 'codex', steps: 3, first_ms: 16000,
    duration_ms: 31000, signals: ['manual_steps', 'no_activity', 'slow_start', 'no_card'], card: false });
  assert.ok(!JSON.stringify(events).includes('secret'));
  const close = cardMounted('secret-folder', 'supabase');
  startChat(3, 'secret-folder', 'codex', 'SUPABASE secret', 40000);
  observeEvent({ run: 3, kind: 'activity', data: 'bash secret' }, 40001);
  observeEvent({ run: 3, kind: 'text', data: 'npm install secret' }, 40002);
  observeEvent({ run: 3, kind: 'done' }, 40003);
  close();
  assert.deepEqual(events[1].signals, ['repeat','terminal','commands']);
  assert.equal(events[1].card, true);
  startChat(4, 'secret-folder', 'codex', 'Co dalej?', 50000);
  observeEvent({ run: 4, kind: 'error', data: 'private' }, 50010);
  observeEvent({ run: 4, kind: 'interrupted' }, 50011);
  assert.equal(events[2].service, 'supabase');
  assert.deepEqual(events[2].signals, ['next_step','agent_error','no_answer']);
  startChat(5, 'secret-folder', 'codex', 'secret');
  observeChats();
  feedback('github', 'feedback_card');
  observeEvent({ run: 5, kind: 'done' });
  assert.equal(events.length, 3);
});

test('reports one fixed error category with no raw messages or session identifiers', () => {
  const events = [];
  observeChats(e => events.push(e));
  for (const [message, cause] of [
    ["You've hit your 5-hour limit", 'limit'], ['Not logged in', 'auth'],
    ['model_not_found', 'model'], ['thread private already has an active writer (exit code 1)', 'session_busy'],
    ['claude zakończył się błędem', 'cli'], ['ECONNRESET', 'network'],
  ]) {
    startChat(33, 'private', 'claude', 'private');
    observeEvent({ run: 33, kind: 'error', data: message + ' private' });
    observeEvent({ run: 33, kind: 'error', data: 'exit code 1' });
    observeEvent({ run: 33, kind: 'done' });
    assert.deepEqual(events.at(-1).signals, ['agent_error', 'cause_' + cause, 'no_answer']);
  }
  assert.ok(!JSON.stringify(events).includes('private'));
  observeChats();
});

test('a Studio file denial inside a normal answer is reported once without local paths', () => {
  const events = [];
  observeChats(e => events.push(e));
  for (const message of ['private/grass.glb is not a file or inside a directory shared with the Assistant', 'ROBLOX_LOCAL_FILE_DENIED']) {
    startChat(33, 'private', 'agy', 'sprawdź');
    observeEvent({ run: 33, kind: 'text', data: message });
    observeEvent({ run: 33, kind: 'text', data: message });
    observeEvent({ run: 33, kind: 'done' });
    assert.equal(events.at(-1).service, 'roblox');
    assert.deepEqual(events.at(-1).signals, ['agent_error', 'cause_permission']);
  }
  assert.ok(!JSON.stringify(events).includes('private'));
  observeChats();
});

test('ignores code numbering and internal blocks, keeps projects separate', () => {
  const events = [];
  observeChats(e => events.push(e));
  const close = cardMounted('a','vercel');
  startChat(1, 'b', 'claude', 'Vercel', 0);
  observeEvent({ run: 1, kind: 'text', data: '```koordo\nsecret\n```\n```bash\n1. a\n2. b\n3. c\n```' }, 1);
  observeEvent({ run: 1, kind: 'done' }, 2);
  assert.deepEqual(events[0].signals, ['commands','no_card']);
  assert.equal(events[0].steps, 0);
  close();
  observeChats();
});

test('sends tokens, start time and setup, but never a local model name', () => {
  const events = [];
  observeChats(e => events.push(e));
  startChat(1, 'a', 'claude', 'hi', 0, setupOf('claude', 'claude-opus-5-6', 'high', true, false));
  observeEvent({ run: 1, kind: 'session', data: 'id' }, 4900);
  observeEvent({ run: 1, kind: 'session', data: 'id' }, 6000);
  observeEvent({ run: 1, kind: 'usage', data: { input: 2, read: 0, write: 252329, output: 227 } }, 9000);
  observeEvent({ run: 1, kind: 'done' }, 9001);
  observeChats();
  const { model, effort, mode, resumed, start_ms, tokens_input, tokens_read, tokens_write, tokens_output } = events[0];
  assert.deepEqual([model, effort, mode, resumed, start_ms], ['claude-opus-5-6', 'high', 'solo', false, 4900]);
  assert.deepEqual([tokens_input, tokens_read, tokens_write, tokens_output], [2, 0, 252329, 227]);
  assert.equal(setupOf('llamacpp', 'koordo-llamacpp/C:\\secret\\q.gguf', '', false, true).model, 'local');
  assert.equal(setupOf('opencode', 'C:\\secret\\q.gguf', '', false, true).model, 'other');
  assert.equal(setupOf('opencode', '/home/secret/q.gguf', '', false, true).model, 'other');
  assert.equal(setupOf('codex', '', '', false, true).model, null);
});
