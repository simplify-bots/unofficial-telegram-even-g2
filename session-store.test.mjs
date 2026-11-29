import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSessionStore } from './session-store.mjs';

test('the remembered login survives a fresh store and only a valid, one-time launch ticket can select it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'bot-dialog-store-'));
  const token = randomBytes(32).toString('base64url');
  const otherToken = randomBytes(32).toString('base64url');
  const login = { session: 'test-only-session', credentials: { apiId: 12345, apiHash: 'test-hash' } };
  const first = createSessionStore(5199, directory);
  try {
    assert.equal(await first.createLaunchTicket(), null);
    const expiresAt = await first.save(token, login);
    assert.equal(expiresAt, null);
    const second = createSessionStore(5199, directory);
    const saved = await second.load(token);
    assert.equal(saved.session, login.session);
    assert.deepEqual(saved.credentials, login.credentials);
    assert.equal(await second.load(otherToken), null);
    assert.equal(await createSessionStore(5200, directory).load(token), null);
    const stored = join(directory, '5199', 'telegram.json');
    assert.equal((await stat(stored)).mode & 0o777, 0o600);
    assert.equal((await stat(join(directory, '5199'))).mode & 0o777, 0o700);

    const ticket = await first.createLaunchTicket();
    const digest=createHash('sha256').update(ticket).digest('hex');
    const ticketRecord = JSON.parse(await readFile(join(directory, '5199', 'launch-'+digest+'.json'), 'utf8'));
    assert.equal(JSON.stringify(ticketRecord).includes(ticket), false);
    assert.equal(JSON.stringify(ticketRecord).includes(token), false);
    assert.equal(await second.consumeLaunchTicket(otherToken), null);
    const results = await Promise.all([second.consumeLaunchTicket(ticket), second.consumeLaunchTicket(ticket)]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(results.find(Boolean).token, token);

    await second.forget(otherToken);
    assert.ok(await first.load(token));
    await second.forget(token);
    assert.equal(await first.load(token), null);
    assert.equal(await first.createLaunchTicket(), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('истёкший вход старого формата не восстанавливается, действующий переходит на хранение до выхода',async t=>{
  const root=await mkdtemp(join(tmpdir(),'bot-dialog-login-upgrade-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const port=5198, token=randomBytes(32).toString('base64url'), store=createSessionStore(port,root);
  const path=join(root,String(port),'telegram.json'), login={session:'fixture',credentials:{}};
  await store.save(token,login);
  const writeLegacy=expiresAt=>writeFile(path,JSON.stringify({version:1,token,...login,expiresAt}));
  await writeLegacy(Date.now()-1);
  assert.equal(await store.load(token),null);
  await store.save(token,login);
  await writeLegacy(Date.now()+60000);
  const saved=await store.load(token);
  await store.save(token,saved);
  await store.prune();
  assert.equal((await createSessionStore(port,root).loadReference(store.reference(token))).expiresAt,null);
});

test('параллельные старты независимы, каждый пропуск одноразовый и привязан к сохранённому аккаунту',async t=>{
  const root=await mkdtemp(join(tmpdir(),'bot-dialog-launch-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store=()=>createSessionStore(5199,root), secret=()=>randomBytes(32).toString('base64url');
  const digest=s=>createHash('sha256').update(s).digest('hex');
  const login={session:'test-only-session',credentials:{}}, owner=secret();
  await store().save(owner,login);
  const tickets=await Promise.all(Array.from({length:5},()=>store().createLaunchTicket()));
  const results=await Promise.all([...tickets,...tickets].map(k=>store().consumeLaunchTicket(k)));
  assert.equal(results.filter(Boolean).length,5);
  const pending=await store().createLaunchTicket();
  await store().save(secret(),login);
  assert.equal(await store().consumeLaunchTicket(pending),null);
  await store().save(owner,login);
  const old=secret();
  await writeFile(join(root,'5199','simulator-launch.json'),
    JSON.stringify({hash:digest(old),token:owner,expiresAt:Date.now()+60000}),{mode:0o600});
  assert.equal((await store().consumeLaunchTicket(old)).token,owner);
  assert.equal(await store().consumeLaunchTicket(old),null);
  const expired=await store().createLaunchTicket(),live=await store().createLaunchTicket();
  const path=join(root,'5199','launch-'+digest(expired)+'.json');
  await writeFile(path,JSON.stringify({owner:digest(owner),expiresAt:Date.now()-1}));
  await store().prune();
  await assert.rejects(stat(path),{code:'ENOENT'});
  assert.equal((await store().consumeLaunchTicket(live)).token,owner);
});

test('ссылка на запомненный вход ограничена устройством, портом, режимом и временем жизни сессии',async t=>{
  const root=await mkdtemp(join(tmpdir(),'bot-dialog-digest-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const local=createSessionStore(3010,root),hosted=createSessionStore(3010,root,{devices:true});
  const nextPort=createSessionStore(3011,root),token=randomBytes(32).toString('base64url'),next=randomBytes(32).toString('base64url');
  const record={session:'test-only',credentials:{}};
  for(const store of [local,hosted]){
    await store.save(token,record);
    const ref=store.reference(token);
    assert.ok(!ref.includes(token));
    assert.equal(await store.load(ref),null);
    assert.equal((await store.loadReference(ref)).session,record.session);
    assert.equal(await nextPort.loadReference(ref),null);
    assert.equal(await (store===local?hosted:local).loadReference(ref),null);
    await store.forget(token);assert.equal(await store.loadReference(ref),null);
  }
  await local.save(token,record);await local.save(next,record);
  assert.equal(await local.loadReference(local.reference(token)),null);
});
