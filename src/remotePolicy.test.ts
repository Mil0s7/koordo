import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allowed, channelSpec, protectedStorage } from './remotePolicy.ts';

test('Windows: sesja przechodzi migrację bez utraty oryginału przy błędzie', async () => {
  const values = new Map([['session', 'fixture']]);
  const storage = {
    getItem: (key:string) => values.get(key) ?? null,
    setItem: (key:string, value:string) => values.set(key, value),
    removeItem: (key:string) => values.delete(key)
  };
  const broken = protectedStorage(storage, async () => { throw Error('unavailable'); });
  await assert.rejects(broken.getItem('session'));
  assert.equal(values.get('session'), 'fixture');
  const vault = protectedStorage(storage, async (text, seal) => seal ? 'koordo-dpapi-v1:protected' : 'fixture');
  assert.equal(await vault.getItem('session'), 'fixture');
  assert.equal(values.get('session'), 'koordo-dpapi-v1:protected');
  assert.equal(await vault.getItem('session'), 'fixture');
  vault.removeItem('session');
  assert.equal(await vault.getItem('session'), null);
});

test('I3: prywatny kanał jest przypisany do konta', () => {
  assert.deepEqual(channelSpec('a'), ['user:a', { config: { private: true } }]);
  assert.notDeepEqual(channelSpec('a'), channelSpec('b'));
  assert.throws(() => channelSpec(''));
});

test('I4: obie polityki broadcast wiążą temat z kontem', () => {
  const sql = readFileSync(new URL('../docs/remote.sql', import.meta.url), 'utf8').replace(/--.*/g, '');
  const policies = sql.split(';').filter(s => /create policy/i.test(s));
  assert.equal(policies.length, 2);
  for (const [i, clause] of ['select to authenticated using', 'insert to authenticated with check'].entries()) {
    const p = policies[i].replace(/\s+/g,' ').trim();
    assert.ok(p.endsWith("on realtime.messages for " + clause + " (realtime.messages.extension = 'broadcast' and realtime.topic() = 'user:' || (select auth.uid())::text)"));
  }
});

test('I5: obie drogi obsługują tylko jawne operacje w otwartym projekcie', () => {
  const ok = (body: unknown) => allowed(body, folder => folder === 'p');
  assert.ok(ok({act:'send',args:['p','hello',[],null,null,null]}));
  assert.ok(ok({act:'stop',args:['p']}));
  assert.ok(ok({cmd:'github',args:{folder:'p'}}));
  assert.ok(ok({cmd:'gitlab',args:{folder:'p'}}));
  for (const cmd of ['send','lan_start','load_history','update_apply','cloud_deploy','future_command','remote_session','oauth_migrate','oauth_login_start','oauth_connect','repo_status','repo_login','repo_publish']) {
    assert.equal(ok({cmd,args:{folder:'p'}}), false);
  }
  for (const act of ['config','event','remove','add','future_action']) assert.equal(ok({act,args:['p']}), false);
  for (const body of [null, {}, {cmd:'github',act:'stop',args:['p']}, {cmd:'github',args:{folder:'x'}},
    {act:'stop',args:['x']}, {act:'send',args:['p',{},[]]}, {act:'send',args:['p','msg',['local.txt']]},
    {cmd:'github',args:{folder:'p',extra:1}}]) assert.equal(ok(body), false);
});

test('e-mail and sign-in setup work only on the computer', () => {
  for (const cmd of ['smtp_status', 'smtp_domains', 'smtp_domain', 'smtp_domain_add', 'smtp_domain_verify', 'smtp_enable', 'social_status', 'social_enable', 'social_github', 'social_google', 'social_cancel'])
    assert.equal(allowed({ cmd, args: { folder: 'C:/open' } }, () => true), false, cmd);
});
