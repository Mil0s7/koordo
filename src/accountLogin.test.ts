import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { accountLogin } from './accountLogin.ts';

const redirect = 'http://127.0.0.1:45678/account/test';
for (const provider of ['github', 'google', 'gitlab', 'discord'] as const) {
  test(provider + ' uses a browser and exchanges the callback code with PKCE', async () => {
    let exchanged = false;
    const { auth } = createClient('https://example.supabase.co', 'test', {
      auth: { persistSession: false, autoRefreshToken: false, flowType: 'pkce' },
      global: { fetch: async (url, init) => {
        assert.match(String(url), /token\?grant_type=pkce/);
        const body = JSON.parse(String(init?.body));
        assert.equal(body.auth_code, 'sample');
        assert.ok(body.code_verifier);
        exchanged = true;
        return Response.json({ access_token: 'test', refresh_token: 'test', expires_in: 3600, user: { id: 'guest' } });
      } },
    });
    const session = await accountLogin(provider, auth, {
      start: async () => redirect,
      open: async (url) => {
        const params = new URL(url).searchParams;
        assert.equal(params.get('provider'), provider);
        assert.equal(params.get('redirect_to'), redirect);
        assert.ok(params.get('code_challenge'));
      },
      wait: async () => 'code=sample',
      cancel: async () => {},
    }, new AbortController().signal);
    assert.ok(exchanged);
    assert.equal(session.user.id, 'guest');
  });
}

test('a denied or cancelled login never exchanges a code', async () => {
  for (const query of ['error=access_denied&code=invalid', '', 'code=cancelled']) {
    const request = new AbortController();
    let closed = false;
    const auth = {
      signInWithOAuth: async () => ({ data: { url: 'https://example.org' } }),
      exchangeCodeForSession: async () => assert.fail('Unexpected exchange'),
    } as unknown as Parameters<typeof accountLogin>[1];
    await assert.rejects(accountLogin('google', auth, {
      start: async () => redirect, open: async () => {},
      wait: async () => { if (query === 'code=cancelled') request.abort(); return query; },
      cancel: async () => { closed = true; },
    }, request.signal), /not completed|timed out|aborted/i);
    assert.ok(closed);
  }
});
