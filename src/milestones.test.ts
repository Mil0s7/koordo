import assert from 'node:assert/strict';
import test from 'node:test';
import { cardSteps, milestones, stepCards } from './milestones.ts';
import { MUTED, type Post, RED, YELLOW } from './state/types.ts';

const post = (text: string, more: Partial<Post> = {}): Post => ({ author: 'koordo', color: YELLOW, text, time: '02:53', ...more });
const review = { status: 'pass' } as Post['review'];

test('historical branch warnings and Git failures use step cards without changing agent messages', () => {
  for (const prefix of ['This task runs without its own branch: you have uncommitted changes', 'To zadanie idzie bez własnego brancha: masz niezacommitowane zmiany', 'Esta tarea va sin rama propia: tienes cambios sin commit']) {
    const text = prefix + ' (19).';
    const [step] = cardSteps([post(text)]);
    assert.equal(step.state, 'warning');
    assert.match(step.detail!, /\(19\)/);
    assert.deepEqual(milestones(post(text, { author: 'Leon' })), []);
  }
  const error = 'Nie udało się scalić tej rozmowy do main.\ngit: conflict';
  assert.deepEqual(cardSteps([post(error, { color: RED })]), [{ state: 'failed', title: 'Git', detail: error }]);
});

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

test('a card names the step and keeps the description short', () => {
  const view = (posts: Post[], later?: Post[]) => cardSteps(posts, later).map((x) => [x.state, x.service, x.title, x.detail]);
  assert.deepEqual(view([post('✓ test ✓ build ✓ recenzja', { review }), post('✓ Scalone do main: Add GitLab: sign-in')]).map((x) => x[3]), ['test · build', 'Add GitLab: sign-in']);
  const [failed] = view([post('✗ recenzja · W kolejce do poprawy → @Leon (1/2)', { color: RED, review })]);
  assert.deepEqual(failed, ['failed', undefined, 'Recenzja', 'W kolejce do poprawy → @Leon (1/2)']);
  const sent = post('✓ GitHub: wysłane „X”'), wait = post('Cloudflare buduje z GitHuba bez Twoich kluczy z .env (A).'), built = post('✓ Cloudflare: wdrożone');
  const keyed = post('✓ Cloudflare: wdrożone z kluczami z .env'), broken = post('Cloudflare: wdrożenie z Twoimi kluczami nie wyszło\nlog', { color: RED });
  // pierwsze wdrożenie idzie z GitHuba, więc to z kluczami jeszcze trwa; oba to jeden krok
  const state = (posts: Post[], later?: Post[]) => view(posts, later).map((x) => `${x[1]} ${x[0]}`);
  assert.deepEqual(state([sent, wait]), ['github done', 'cloudflare wait']);
  assert.deepEqual(state([sent, wait, built]), ['github done', 'cloudflare wait']);
  assert.deepEqual(state([sent, wait, built, built]), ['github done', 'cloudflare done']);
  assert.deepEqual(state([sent, wait, built, keyed]), ['github done', 'cloudflare done']);
  assert.deepEqual(state([sent, wait], [keyed]), ['github done', 'cloudflare done']);
  assert.deepEqual(state([sent, wait], [broken]), ['github done', 'cloudflare failed']);
  assert.deepEqual(state([sent, built]), ['github done', 'cloudflare done']);
  assert.deepEqual(cardSteps([post('Cloudflare buduje z GitHuba bez Twoich kluczy z .env (A, B_C). Gdy')])[0].keys, ['A', 'B_C']);
});
