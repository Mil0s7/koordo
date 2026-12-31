import test from 'node:test';
import assert from 'node:assert/strict';
import { checked, instagramLogin } from './instagramLogin.ts';
import { instagramHandler } from '../supabase/functions/instagram-oauth/handler.ts';

const config = {
  url: 'https://test.supabase.co', admin: 'server-only', appId: '123', appSecret: 'meta-secret',
  key: btoa('x'.repeat(32)),
};
const owner = crypto.randomUUID();
const project = crypto.randomUUID();
const redirect = 'http://127.0.0.1:40217/account/' + 'a'.repeat(43);
const endpoint = config.url + '/functions/v1/instagram-oauth';

test('missing OAuth endpoint and missing Meta credentials both require server setup', () => {
  for (const issue of ['missing', 'setup']) {
    assert.throws(() => checked({ issue }), { name: 'InstagramSetupError' });
  }
  assert.throws(() => checked({ issue: 'denied' }), { name: 'Error' });
});

function fixture() {
  let saved: any;
  let exchanges = 0;
  let nowUser = owner;
  const calls: string[] = [];
  const handle = instagramHandler(config, async (input, init) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname === '/auth/v1/user') {
      if (new Headers(init?.headers).get('authorization') !== 'Bearer user') return new Response(null, { status: 401 });
      return Response.json({ id: nowUser });
    }
    if (url.host === 'api.instagram.com') {
      exchanges++;
      const form = init!.body as FormData;
      assert.equal(form.get('redirect_uri'), endpoint + '/callback');
      assert.equal(form.get('client_secret'), config.appSecret);
      assert.equal(form.get('code'), 'meta-code');
      return Response.json({ access_token: 'short-lived' });
    }
    if (url.host === 'graph.instagram.com' && url.pathname === '/access_token') {
      assert.equal(url.searchParams.get('access_token'), 'short-lived');
      return Response.json({ access_token: 'never-return-this-token', expires_in: 5184000 });
    }
    if (url.host === 'graph.instagram.com' && url.pathname === '/me') {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer never-return-this-token');
      return Response.json({ user_id: '456', username: 'studio' });
    }
    assert.equal(url.pathname, '/rest/v1/instagram_connections');
    if (init?.method === 'POST') saved = JSON.parse(String(init.body));
    else {
      assert.equal(url.searchParams.get('owner_id'), 'eq.' + nowUser);
      assert.equal(url.searchParams.get('project_id'), 'eq.' + project);
      if (init?.method === 'DELETE') saved = undefined;
      else return Response.json(saved ? [saved] : []);
    }
    return new Response(null, { status: 204 });
  });
  const post = (body: object, auth = 'Bearer user') => handle(new Request(endpoint, {
    method: 'POST', headers: { authorization: auth }, body: JSON.stringify({ project, ...body }),
  }));
  async function call(action: string, args = {}) {
    const response = await post({ action, ...args });
    assert.equal(response.status, 200);
    return response.json();
  }
  async function callback(authUrl: string, query = 'code=meta-code') {
    const state = new URL(authUrl).searchParams.get('state');
    return handle(new Request(endpoint + '/callback?state=' + state + '&' + query));
  }
  return { call, post, callback, calls, saved: () => saved, exchanges: () => exchanges, changeUser: () => { nowUser = crypto.randomUUID(); } };
}

test('Instagram login connects, restores status and disconnects without exposing credentials', async () => {
  const f = fixture();
  let query = '';
  let closed = false;
  const profile = await instagramLogin(f.call, {
    start: async () => redirect,
    open: async url => {
      const params = new URL(url).searchParams;
      assert.equal(params.get('scope'), 'instagram_business_basic');
      assert.equal(params.get('redirect_uri'), endpoint + '/callback');
      const callback = await f.callback(url);
      assert.equal(callback.status, 303);
      const location = callback.headers.get('location')!;
      assert.ok(location.startsWith(redirect + '?ticket='));
      assert.ok(!location.includes('meta-code'));
      query = new URL(location).search;
    },
    wait: async () => query,
    cancel: async () => { closed = true; },
  }, new AbortController().signal);
  assert.equal(closed, true);
  assert.equal(profile.username, 'studio');
  assert.equal(f.saved().owner_id, owner);
  assert.equal(f.saved().project_id, project);
  assert.ok(f.saved().encrypted_token && !JSON.stringify(f.saved()).includes('never-return-this-token'));
  assert.deepEqual(await f.call('status'), profile);
  await f.call('disconnect');
  assert.deepEqual(await f.call('status'), {});
});

test('rejects bad sessions, unsafe redirects, invalid state and mismatched tickets before Meta exchange', async () => {
  const f = fixture();
  assert.equal((await f.post({ action: 'start', redirect }, 'Bearer wrong')).status, 401);
  assert.equal((await f.post({ action: 'start', redirect: 'https://other.invalid' })).status, 400);
  assert.equal((await f.callback('https://example.org/?state=wrong')).status, 400);
  const { url } = await f.call('start', { redirect });
  const denial = await f.callback(url, 'error=access_denied');
  assert.equal(denial.headers.get('location'), redirect + '?error=denied');
  const ticket = new URL((await f.callback(url)).headers.get('location')!).searchParams.get('ticket');
  for (const mismatch of [{ project: crypto.randomUUID() }, { redirect: redirect.replace('40217', '40218') }, { ticket: 'invalid' }]) {
    assert.equal((await f.call('finish', { ticket, redirect, ...mismatch })).issue, 'invalid');
  }
  f.changeUser();
  assert.equal((await f.call('finish', { ticket, redirect })).issue, 'invalid');
  assert.equal(f.exchanges(), 0);
});

test('cancelled login releases the listener and never exchanges the result', async () => {
  const f = fixture();
  const controller = new AbortController();
  let cancelled = 0;
  await assert.rejects(instagramLogin(f.call, {
    start: async () => redirect, open: async () => {}, cancel: async () => { cancelled++; },
    wait: async () => { controller.abort(); return 'ticket=late'; },
  }, controller.signal), { name: 'AbortError' });
  assert.equal(cancelled, 1);
  assert.equal(f.exchanges(), 0);
});
