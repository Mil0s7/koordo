import test from 'node:test';
import assert from 'node:assert/strict';
import { observeChats, startChat, observeEvent, cardMounted, feedback } from './chatInsights.ts';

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
  assert.deepEqual(events[0], { service: 'supabase', agent: 'codex', steps: 3, first_ms: 16000,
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
