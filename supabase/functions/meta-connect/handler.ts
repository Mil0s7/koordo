import { rpc, type Draft } from './mcp.ts';

type Config = { url: string; admin: string; appId?: string; appSecret?: string; configId?: string; key?: string };
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const json = (body: object, status = 200) => Response.json(body, { status, headers });
const uuid = (id: unknown) => typeof id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id);
const utf8 = new TextEncoder();
const graph = 'https://graph.facebook.com/v27.0/';
const decode = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));

export function metaHandler(config: Config, http: typeof fetch = fetch) {
  const { url, admin, appId, appSecret, configId, key } = config;
  const callback = url + '/functions/v1/meta-connect/callback';
  const secret = () => crypto.subtle.importKey('raw', decode(key!), 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function seal(purpose: string, value: object) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(purpose) },
      await secret(), utf8.encode(JSON.stringify(value)));
    return btoa(String.fromCharCode(...iv, ...new Uint8Array(data))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
  }
  async function open(purpose: string, token: string) {
    if (!token || typeof token !== 'string' || token.length > 16000) return null;
    try {
      const bytes = decode(token);
      const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0,12), additionalData: utf8.encode(purpose) },
        await secret(), bytes.slice(12));
      const body = JSON.parse(new TextDecoder().decode(data));
      return body.until > Date.now() ? body : null;
    } catch { return null; }
  }
  async function api(path: string, token: string, params?: Record<string, string>) {
    const r = await http(graph + path, { method: params ? 'POST' : 'GET', redirect: 'error',
      headers: { Authorization: 'Bearer ' + token }, body: params ? new URLSearchParams(params) : undefined });
    if (!r.ok) throw Error('Graph');
    return r.json();
  }
  return async (req: Request): Promise<Response> => {
    const input = new URL(req.url);
    const mcp = input.pathname.endsWith('/meta-connect/mcp');
    try {
      if (req.method === 'OPTIONS') return new Response(null, { headers });
      if (req.method === 'GET' && input.pathname.endsWith('/meta-connect/callback')) {
        const state = await open('state', input.searchParams.get('state') ?? '');
        if (!state) return json({},400);
        const dest = new URL(state.redirect);
        const code = input.searchParams.get('code');
        if (input.searchParams.has('error') || !code || code.length > 3000) dest.searchParams.set('error','denied');
        else dest.searchParams.set('ticket', await seal('ticket', { ...state, code, until: Date.now()+120000 }));
        return new Response(null, { status: 303, headers: { ...headers, Location: dest.href } });
      }
      if (req.method !== 'POST') return json({},405);
      const authorization = req.headers.get('authorization') ?? '';
      if (!authorization.startsWith('Bearer ')) return json({},401);
      const grant = mcp ? await open('agent', authorization.slice(7)) : null;
      let user: string;
      if (mcp) {
        if (!grant) return json({},401);
        user = grant.user;
      } else {
        const auth = await http(url+'/auth/v1/user', { headers: { apikey: admin, authorization }, redirect: 'error' });
        if (!auth.ok) return json({},401);
        const profile = await auth.json();
        if (profile.is_anonymous) return json({},403);
        user = profile.id;
      }
      const msg = await req.json();
      const { action, redirect, ticket } = msg;
      const project = mcp ? grant.project : msg.project;
      if (!uuid(user) || !uuid(project)) return json({},400);
      const binding = user+':'+project;
      const table = url+'/rest/v1/meta_connections';
      const row = '?owner_id=eq.'+user+'&project_id=eq.'+project;
      async function db(query: string, method = 'GET', data?: object) {
        const res = await http(table+query, { method, redirect: 'error', body: data && JSON.stringify(data),
          headers: { apikey: admin, Authorization: 'Bearer '+admin, 'Content-Type': 'application/json',
            Prefer: (method === 'POST' ? 'resolution=merge-duplicates,' : '')+'return=representation' } });
        if (!res.ok) throw Error('Storage');
        return (await res.json())[0];
      }
      if (!mcp && action === 'disconnect' && uuid(msg.link)) {
        await db(row+'&link_id=eq.'+msg.link, 'DELETE');
        return json({});
      }
      if (!appId || !appSecret || !key || decode(key).length !== 32) return mcp ? json({},503) : json({ issue: 'setup' });
      if (!mcp && action === 'start') {
        if (typeof redirect !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{4,5}\/account\/[\w-]{43}$/.test(redirect)
          || !URL.canParse(redirect) || Number(new URL(redirect).port) < 1024) return json({},400);
        const state = await seal('state', { binding, redirect, until: Date.now()+300000 });
        const params = new URLSearchParams({ client_id: appId, redirect_uri: callback, response_type: 'code', state });
        if (configId) params.set('config_id',configId);
        else params.set('scope','pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish');
        return json({ url: 'https://www.facebook.com/v27.0/dialog/oauth?'+params });
      }
      if (!mcp && action === 'finish') {
        const proof = await open('ticket',ticket);
        if (!proof || proof.binding !== binding || proof.redirect !== redirect) return json({ issue:'invalid' });
        const exchange = await http(graph+'oauth/access_token', { method:'POST', redirect:'error',
          body:new URLSearchParams({ client_id:appId, client_secret:appSecret, redirect_uri:callback, code:proof.code }) });
        if (!exchange.ok) return json({ issue:'exchange' });
        const short = await exchange.json();
        if (!short.access_token) return json({ issue:'exchange' });
        const extended = await http(graph+'oauth/access_token', { method:'POST', redirect:'error',
          body:new URLSearchParams({ client_id:appId, client_secret:appSecret, grant_type:'fb_exchange_token', fb_exchange_token:short.access_token }) });
        if (!extended.ok) return json({ issue:'exchange' });
        const { access_token, expires_in } = await extended.json();
        if (!access_token) return json({ issue:'exchange' });
        const expires = Date.now()+1000*(Number(expires_in)||3600);
        const pages = [];
        let after = '';
        for (let i=0; i<10; i++) {
          const result = await api('me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=100'+after, access_token);
          for (const p of result.data) {
            if (!p.access_token || !/^\d+$/.test(p.id)) continue;
            const ig = p.instagram_business_account;
            const details = { page_id: p.id, page_name:p.name, instagram_id:ig?.id ?? null, username:ig?.username ?? null };
            pages.push({ page:p.name, username:details.username, choice:await seal('choice:'+binding,
              { details, token:p.access_token, expires, until:Math.min(expires,Date.now()+300000) }) });
          }
          if (!result.paging?.next || !result.paging.cursors?.after) break;
          after = '&after='+encodeURIComponent(result.paging.cursors.after);
        }
        return json({ pages });
      }
      const view = (r: any) => r ? { page:r.page_name, username:r.username, link:r.link_id, agents:r.agents, draft:r.draft, expires:Date.parse(r.expires_at) } : {};
      if (!mcp && action === 'select') {
        const choice = await open('choice:'+binding,msg.choice);
        if (!choice) return json({ issue:'invalid' });
        const link = crypto.randomUUID();
        const saved = await db('?on_conflict=owner_id,project_id','POST',{ ...choice.details, owner_id:user, project_id:project,
          encrypted_token:await seal('page:'+binding+':'+link,{ token:choice.token, until:choice.expires }),
          expires_at:new Date(choice.expires).toISOString(), link_id:link, agents:false, draft:null });
        return json(view(saved));
      }
      const account = await db(row);
      if (!mcp && action === 'status') return json(view(account));
      if (!account || (mcp && (!account.agents || grant.link !== account.link_id || grant.grantId !== account.grant_id))) return json({},403);
      const link = account.link_id;
      const current = row+'&link_id=eq.'+link;
      if (!mcp && action === 'agents' && msg.link === link && typeof msg.enabled === 'boolean') {
        return json(view(await db(current,'PATCH',{ agents:msg.enabled, grant_id:crypto.randomUUID() })));
      }
      if (!mcp && action === 'discard' && msg.link === link && uuid(msg.id))
        return json(view(await db(current+'&draft->>id=eq.'+msg.id,'PATCH',{draft:null}) ?? await db(row)));
      const credential = await open('page:'+binding+':'+link, account.encrypted_token);
      if (!credential) return mcp ? json({},401) : json({ issue:'expired' });
      if (!mcp && action === 'session' && !account.agents) return json({},403);
      if (!mcp && action === 'session' && account.agents)
        return json({ read:await seal('agent',{ user, project, link, grantId:account.grant_id, readOnly:true, until:Date.now()+900000 }),
          draft:msg.readOnly === false ? await seal('agent',{ user, project, link, grantId:account.grant_id, readOnly:false, until:Date.now()+900000 }) : undefined });
      const token = credential.token;
      if (mcp) return await rpc(msg,account,grant.readOnly,async ig => {
        const path = ig ? account.instagram_id+'/media?fields=id,caption,permalink,timestamp,like_count,comments_count'
          : account.page_id+'/posts?fields=id,message,created_time,permalink_url,shares';
        return (await api(path+'&limit=10',token)).data;
      },async draft => !!await db(current+'&agents=eq.true&grant_id=eq.'+account.grant_id+'&draft=is.null','PATCH',{ draft }));
      if (action !== 'publish' || msg.link !== link || !uuid(msg.id) || account.draft?.id !== msg.id) return json({},409);
      const draft: Draft = account.draft;
      // Only a signed-in human can claim the precise reviewed draft. Never retry a publish automatically.
      if (!await db(current+'&draft->>id=eq.'+msg.id,'PATCH',{draft:null})) return json({},409);
      try {
        let post;
        if (draft.target === 'instagram') {
          const media = await api(account.instagram_id+'/media',token,{ image_url:draft.image!, caption:draft.text });
          if (!media.id) throw Error('Container');
          for (let attempt=0; attempt<6; attempt++) {
            const status = await api(media.id+'?fields=status_code',token);
            if (status.status_code === 'FINISHED') break;
            if (status.status_code !== 'IN_PROGRESS' || attempt === 5) throw Error('Media unavailable');
            await new Promise(resolve => setTimeout(resolve,2000));
          }
          post = await api(account.instagram_id+'/media_publish',token,{ creation_id:media.id });
        } else {
          post = draft.image ? await api(account.page_id+'/photos',token,{url:draft.image,caption:draft.text})
            : await api(account.page_id+'/feed',token,{message:draft.text});
        }
        if (!post.id && !post.post_id) throw Error('Publish');
        return json({ ...view(await db(row)), published:true });
      } catch {
        await db(current+'&draft=is.null','PATCH',{draft:{...draft,id:crypto.randomUUID()}});
        return json({ issue:'publish' });
      }
    } catch { return json({ issue:'unavailable' },502); }
  };
}
