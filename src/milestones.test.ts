import assert from 'node:assert/strict';
import test from 'node:test';
import { milestones, stepCards } from './milestones.ts';
import { MUTED, type Post, RED, YELLOW } from './state/types.ts';

const post = (text: string, more: Partial<Post> = {}): Post => ({ author: 'koordo', color: YELLOW, text, time: '02:53', ...more });
const review = { status: 'pass' } as Post['review'];

test('short koordo posts become steps', () => {
  assert.deepEqual(milestones(post('✓ test ✓ build ✓ recenzja', { color: MUTED })).map((r) => r.text), ['test', 'build', 'recenzja']);
  assert.deepEqual(milestones(post('✓ test ✓ build ✓ recenzja', { review })).map((r) => r.text), ['test', 'build']);
  assert.equal(milestones(post('✓ recenzja', { review })).length, 1);
  assert.deepEqual(milestones(post('✓ build ✗ recenzja · W kolejce do poprawy → @OpenCode (1/2)', { color: RED, review })),
    [{ state: 'done', text: 'build' }, { state: 'failed', text: 'recenzja · W kolejce do poprawy → @OpenCode (1/2)' }]);
  assert.deepEqual(milestones(post('✓ GitHub: wysłane „Add ✓ marks”')), [{ state: 'done', text: 'GitHub: wysłane „Add ✓ marks”' }]);
  assert.equal(milestones(post('Cloudflare buduje z GitHuba bez Twoich kluczy z .env (A).'))[0].state, 'wait');
});

test('warnings, failures with a button and agent answers stay messages', () => {
  for (const other of [post('Zatrzymano: 1.'), post('✗ GitHub: test', { color: RED }), post('✓ x', { retry: {} as Post['retry'] }),
    post('✓ a\nb'), post('✓ gotowe', { author: 'Claude' })]) assert.deepEqual(milestones(other), []);
});

test('neighbours share a card until another card, message or review', () => {
  const ok = post('✓ a');
  assert.deepEqual([...stepCards([ok, ok, post('Hej', { author: 'Claude' }), ok, ok, ok], new Set([4]))], [[0, 2], [3, 4], [4, 6]]);
  assert.deepEqual([...stepCards([ok, post('✓ test ✓ recenzja', { review }), ok], new Set())], [[0, 1], [1, 3]]);
});
