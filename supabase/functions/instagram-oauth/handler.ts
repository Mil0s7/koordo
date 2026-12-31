type Config = { url: string; admin: string; appId?: string; appSecret?: string; key?: string };
type State = { user: string; project: string; redirect: string; until: number };
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};
const json = (body: object, status = 200) => Response.json(body, { status, headers });
const encode = (data: Uint8Array) => btoa(String.fromCharCode(...data)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = (text: string) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
const utf8 = new TextEncoder();
const graph = 'https://graph.instagram.com';
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export function instagramHandler(config: Config, http: typeof fetch = fetch) {
  const { url, admin, appId, appSecret, key } = config;
  const callback = url + '/functions/v1/instagram-oauth/callback';
  const secret = () => crypto.subtle.importKey('raw', decode(key!), 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function seal(purpose: string, value: unknown) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(purpose) },
      await secret(), utf8.encode(JSON.stringify(value)));
    return encode(new Uint8Array([...iv, ...new Uint8Array(cipher)]));
  }
  async function open(purpose: string, input: string) {
    if (!input || input.length > 6000) return null;
    try {
      const bytes = decode(input);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: utf8.encode(purpose) },
        await secret(), bytes.slice(12));
      const data = JSON.parse(new TextDecoder().decode(plain));
      return data.until > Date.now() ? data : null;
    } catch { return null; }
  }

  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    try {
      if (request.method === 'GET') {
        const input = new URL(request.url);
        if (!input.pathname.endsWith('/instagram-oauth/callback')) return json({}, 404);
        const state: State | null = await open('state', input.searchParams.get('state') ?? '');
        if (!state) return new Response('Koordo: invalid or expired login. Please start again.', { status: 400, headers });
        const code = input.searchParams.get('code');
        const target = new URL(state.redirect);
        if (input.searchParams.has('error') || !code || code.length > 3000) target.searchParams.set('error', 'denied');
        else target.searchParams.set('ticket', await seal('ticket', { ...state, code }));
        return new Response(null, { status: 303, headers: { ...headers, Location: target.href } });
      }
      if (request.method !== 'POST') return json({}, 405);
      const authorization = request.headers.get('authorization') ?? '';
      if (!authorization.startsWith('Bearer ')) return json({}, 401);
      const auth = await http(url + '/auth/v1/user', { headers: { apikey: admin, authorization }, redirect: 'error' });
      if (!auth.ok) return json({}, 401);
      const { id: user, is_anonymous } = await auth.json();
      if (!uuid.test(user) || is_anonymous) return json({}, 403);
      const { action, project, redirect, ticket } = await request.json();
      if (typeof project !== 'string' || !uuid.test(project)) return json({}, 400);
      const table = url + '/rest/v1/instagram_connections';
      const row = table + '?owner_id=eq.' + user + '&project_id=eq.' + project;
      const db = { apikey: admin, Authorization: 'Bearer ' + admin, 'Content-Type': 'application/json' };
      if (action === 'disconnect') {
        const removed = await http(row, { method: 'DELETE', headers: db, redirect: 'error' });
        return removed.ok ? json({}) : json({}, 502);
      }
      if (!appId || !appSecret || !key || decode(key).length !== 32) return json({ issue: 'setup' });
      if (action === 'status') {
        const saved = await http(row + '&select=username,expires_at', { headers: db, redirect: 'error' });
        if (!saved.ok) return json({}, 502);
        const [account] = await saved.json();
        return json(account ? { username: account.username, expires: Date.parse(account.expires_at) } : {});
      }
      // Only the random path and ephemeral loopback port created by account_start are accepted.
      if (typeof redirect !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{4,5}\/account\/[\w-]{43}$/.test(redirect)) return json({}, 400);
      const port = Number(redirect.split(':')[2].split('/')[0]);
      if (port < 1024 || port > 65535) return json({}, 400);
      if (action === 'start') {
        const state = await seal('state', { user, project, redirect, until: Date.now() + 300_000 });
        const params = new URLSearchParams({ client_id: appId, redirect_uri: callback, response_type: 'code',
          scope: 'instagram_business_basic', state, enable_fb_login: '0', force_authentication: '1' });
        return json({ url: 'https://www.instagram.com/oauth/authorize?' + params });
      }
      if (action !== 'finish' || typeof ticket !== 'string') return json({}, 400);
      const proof = await open('ticket', ticket);
      if (!proof || proof.user !== user || proof.project !== project || proof.redirect !== redirect) return json({ issue: 'invalid' });
      const body = new FormData();
      for (const [k, v] of Object.entries({ client_id: appId, client_secret: appSecret, redirect_uri: callback,
        grant_type: 'authorization_code', code: proof.code })) body.set(k, v);
      const short = await http('https://api.instagram.com/oauth/access_token', { method: 'POST', body, redirect: 'error' });
      if (!short.ok) return json({ issue: 'exchange' });
      const { access_token } = await short.json();
      if (!access_token) return json({ issue: 'exchange' });
      const params = new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: appSecret, access_token });
      const long = await http(graph + '/access_token?' + params, { redirect: 'error' });
      if (!long.ok) return json({ issue: 'exchange' });
      const { access_token: token, expires_in: seconds } = await long.json();
      if (!token || !Number.isFinite(seconds) || seconds <= 0) return json({ issue: 'exchange' });
      const profile = await http(graph + '/me?fields=user_id,username', { headers: { Authorization: 'Bearer ' + token }, redirect: 'error' });
      if (!profile.ok) return json({ issue: 'profile' });
      const { user_id, username } = await profile.json();
      if (!user_id || !username) return json({ issue: 'profile' });
      const expires = Date.now() + seconds * 1000;
      const saved = await http(table + '?on_conflict=owner_id,project_id', {
        method: 'POST', redirect: 'error', headers: { ...db, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ owner_id: user, project_id: project, instagram_id: String(user_id), username,
          encrypted_token: await seal('token:' + user + ':' + project, { token, until: expires }), expires_at: new Date(expires).toISOString() }),
      });
      return saved.ok ? json({ username, expires }) : json({}, 502);
    } catch {
      // Throwing a fetch error can expose the token exchange URL.
      return json({ issue: 'unavailable' }, 502);
    }
  };
}
