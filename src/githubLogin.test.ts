import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { linkedGithub, withGithub } from './githubLogin.ts';

const BACK = 'http://127.0.0.1:5000/account/abc';
const jwt = [{ alg: 'HS256' }, { exp: Math.floor(Date.now() / 1000) + 3600, sub: 'me' }].map((p) => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.') + '.c2ln';
const session = (id: string) => ({ access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id, email: 'me@example.com', identities: [] } }) as never;

/** Udawane Supabase: zapisuje zapytania i po kodzie oddaje sesję konta `id`. */
function fake(id: string) {
  const seen: { url: URL; body: string }[] = [];
  const answer = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
  const { auth } = createClient('https://x.supabase.co', 'anon', {
    auth: { flowType: 'pkce', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      seen.push({ url, body: String(init?.body ?? '') });
      if (url.pathname.endsWith('/user')) return answer({ id: 'me' });
      if (url.pathname.endsWith('/authorize')) return answer({ url: 'https://github.com/login' });
      return answer(session(id));
    } },
  });
  return { auth, seen };
}
const browser = (answer: string, opened: string[] = []) => ({ start: async () => BACK, open: async (url: string) => opened.push(url), wait: async () => answer });

test('signing in with GitHub uses PKCE and returns to this computer', async () => {
  const { auth, seen } = fake('me');
  const opened: string[] = [];
  assert.equal((await withGithub(auth, browser('code=c1', opened)))?.user.id, 'me');
  const url = new URL(opened[0]);
  assert.deepEqual([url.pathname, url.searchParams.get('provider'), url.searchParams.get('redirect_to')], ['/auth/v1/authorize', 'github', BACK]);
  assert.ok(url.searchParams.get('code_challenge'));
  const sent = JSON.parse(seen.at(-1)!.body);
  assert.ok(sent.auth_code === 'c1' && sent.code_verifier);
});

test('connecting GitHub keeps the account and never switches to another one', async () => {
  const own = fake('me');
  const opened: string[] = [];
  assert.equal((await withGithub(own.auth, browser('code=c1', opened), session('me')))?.user.id, 'me');
  assert.ok(own.seen.some((r) => r.url.pathname === '/auth/v1/user/identities/authorize') && opened[0] === 'https://github.com/login');
  await assert.rejects(withGithub(fake('other').auth, browser('code=c1'), session('me')), /another Koordo account|innym kontem/);
});

test('cancelled and refused sign-ins', async () => {
  assert.equal(await withGithub(fake('me').auth, browser('')), null);
  await assert.rejects(withGithub(fake('me').auth, browser('error=server_error&error_code=identity_already_exists&error_description=x')), /another Koordo account|innym kontem/);
  await assert.rejects(withGithub(fake('me').auth, browser('error=access_denied')), /Nothing changed|Nic się nie zmieniło/);
});

test('GitHub can be disconnected only when another way to sign in stays', () => {
  const github = { provider: 'github', identity_data: { user_name: 'octo' } };
  const user = (...identities: unknown[]) => ({ identities }) as never;
  assert.deepEqual(linkedGithub(user(github)), { login: 'octo', alone: true });
  assert.deepEqual(linkedGithub(user({ provider: 'email' }, github)), { login: 'octo', alone: false });
  assert.equal(linkedGithub(user({ provider: 'email' })), null);
});
