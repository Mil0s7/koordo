import test from 'node:test';
import assert from 'node:assert/strict';
import { metaHandler } from '../supabase/functions/meta-connect/handler.ts';
import { proposal } from '../supabase/functions/meta-connect/mcp.ts';

const config = { url: 'https://test.supabase.co', admin:'admin', appId:'1234', appSecret:'fake-app', key: btoa('z'.repeat(32)) };
const url = config.url + '/functions/v1/meta-connect';
const project = crypto.randomUUID();
const redirect = 'http://127.0.0.1:41230/account/'+'x'.repeat(43);

function fixture() {
  const owner = crypto.randomUUID();
  let row: any;
  const publications: string[] = [];
  const handle = metaHandler(config, async (input, init) => {
    const address = new URL(String(input));
    const auth = new Headers(init?.headers).get('authorization');
    if (address.pathname === '/auth/v1/user') return auth === 'Bearer human' ? Response.json({ id:owner }) : Response.json({}, {status:401});
    if (address.pathname.endsWith('/oauth/access_token')) return Response.json({access_token:'user-secret',expires_in:3600});
    if (address.pathname.endsWith('/me/accounts')) return Response.json({data:[{id:'123',name:'Studio',access_token:'page-secret',instagram_business_account:{id:'321',username:'studio'}}]});
    if (address.pathname.endsWith('/meta_connections')) {
      assert.equal(auth,'Bearer admin');
      if (init?.method !== 'POST') {
        assert.equal(address.searchParams.get('owner_id'),'eq.'+owner);
        if (address.searchParams.get('project_id') !== 'eq.'+project) return Response.json([]);
        if (address.searchParams.has('draft') && row.draft) return Response.json([]);
        if (address.searchParams.has('draft->>id') && address.searchParams.get('draft->>id') !== 'eq.'+row.draft?.id) return Response.json([]);
      }
      if (init?.body) row = {...row,...JSON.parse(String(init.body))};
      if (init?.method === 'DELETE') row = null;
      return Response.json(row ? [row] : []);
    }
    assert.equal(auth,'Bearer page-secret');
    if (address.pathname.endsWith('/posts')) return Response.json({ data:[{message:'News'}],paging:{next:'never-return-this'} });
    if (address.searchParams.get('fields') === 'status_code') return Response.json({status_code:'FINISHED'});
    publications.push(address.pathname);
    return Response.json({id:'100'});
  });
  const request = (body: object, bearer = 'human', path = '') => handle(new Request(url+path,{
    method:'POST', headers:{ Authorization:'Bearer '+bearer },body:JSON.stringify({ project,...body }),
  }));
  const call = async (action: string, args = {}) => (await request({action,...args})).json();
  const rpc = (token: string, name: string, args = {}) => request({ id:1,method:'tools/call',params:{name,arguments:args} },token,'/mcp');
  async function connect() {
    const start = await call('start',{redirect});
    const login = new URL(start.url);
    assert.equal(login.origin,'https://www.facebook.com');
    assert.equal(login.searchParams.get('redirect_uri'),url+'/callback');
    const callback = await handle(new Request(url+'/callback?code=example&state='+login.searchParams.get('state')));
    const destination = new URL(callback.headers.get('Location')!);
    assert.equal(destination.origin+destination.pathname,redirect);
    const ticket = destination.searchParams.get('ticket');
    assert.equal((await call('finish',{ticket,redirect,project:crypto.randomUUID()})).issue,'invalid');
    const {pages} = await call('finish',{ticket,redirect});
    assert.ok(!JSON.stringify(pages).includes('secret'));
    const saved = await call('select',{choice:pages[0].choice});
    assert.equal(saved.username,'studio');
    assert.equal(saved.agents,false);
    assert.ok(!JSON.stringify(row).includes('page-secret'));
    return saved.link;
  }
  return {request,call,rpc,connect,publications};
}

test('Meta OAuth binds a page to a user and project, and refuses untrusted callbacks',async () => {
  const f=fixture();
  assert.equal((await f.request({action:'status'},'invalid')).status,401);
  assert.equal((await f.request({action:'start',redirect:'https://example.com/'})).status,400);
  const link=await f.connect();
  assert.deepEqual(await f.call('status',{project:crypto.randomUUID()}),{});
  assert.equal((await f.request({action:'session'})).status,403);
  await f.call('agents',{link,enabled:true});
  const session=await f.call('session');
  assert.ok(session.read && !session.draft);
  assert.equal((await f.rpc(session.read,'connected_accounts')).status,200);
  const posts=await (await f.rpc(session.read,'recent_posts',{target:'facebook'})).text();
  assert.ok(posts.includes('News') && !posts.includes('never-return-this'));
  await f.call('agents',{link,enabled:false});
  assert.equal((await f.rpc(session.read,'connected_accounts')).status,403);
  await f.call('agents',{link,enabled:true});
  assert.equal((await f.rpc(session.read,'connected_accounts')).status,403);
  await f.call('disconnect',{link});
  assert.deepEqual(await f.call('status'),{});
});

test('Meta MCP cannot publish, overwrite a draft or bypass a read-only role',async () => {
  const f=fixture();
  const link=await f.connect();
  await f.call('agents',{link,enabled:true});
  const {read,draft}=await f.call('session',{readOnly:false});
  const args={target:'instagram',text:'Good morning!',image:'https://example.org/post.jpg'};
  const tool=async (token:string,name:string) => (await (await f.rpc(token,name,args)).json()).result;
  assert.ok((await tool(read,'prepare_post')).isError);
  assert.ok(!(await tool(draft,'prepare_post')).isError);
  assert.ok((await tool(draft,'prepare_post')).isError);
  assert.ok((await tool(draft,'publish')).isError);
  const {id}=(await f.call('status')).draft;
  assert.equal((await f.request({action:'publish',link,id},draft)).status,401);
  assert.equal((await f.request({action:'publish',link,id:crypto.randomUUID()})).status,409);
  assert.equal(f.publications.length,0);
  const results=await Promise.all([f.request({action:'publish',link,id}),f.request({action:'publish',link,id})]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.deepEqual(f.publications,['/v27.0/321/media','/v27.0/321/media_publish']);
});

test('Facebook text posts require a specific draft and an authenticated project owner',async () => {
  const f=fixture();
  const link=await f.connect();
  await f.call('agents',{link,enabled:true});
  const {draft}=await f.call('session',{readOnly:false});
  const list=await (await f.request({id:1,method:'tools/list'},draft,'/mcp')).json();
  assert.deepEqual(list.result.tools.map((tool:any)=>tool.name),['connected_accounts','recent_posts','prepare_post']);
  await f.rpc(draft,'prepare_post',{target:'facebook',text:'Approved copy'});
  const {id}=(await f.call('status')).draft;
  assert.equal((await f.request({action:'publish',link,id,project:crypto.randomUUID()})).status,403);
  const invalid=await (await f.request({action:'publish',link,id},draft,'/mcp')).json();
  assert.equal(invalid.error.code,-32601);
  assert.equal(f.publications.length,0);
  assert.equal((await f.call('publish',{link,id})).published,true);
  assert.deepEqual(f.publications,['/v27.0/123/feed']);
});

test('a draft must have a supported target, caption and Instagram image',()=>{
  const page={page_id:'1',page_name:'Demo'};
  for(const image of ['file:///tmp/x','http://example.org/x','https://user:pass@example.org']) assert.equal(proposal({target:'facebook',text:'Copy',image},page),null);
  assert.equal(proposal({target:'instagram',text:'Copy'},page),null);
  assert.equal(proposal({target:'facebook',text:'   '},page),null);
  assert.ok(proposal({target:'facebook',text:'Copy'},page));
});
