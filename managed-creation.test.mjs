import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Api} from 'teleproto';
import {assistantStore} from './assistant-store.mjs';
import {checkAssistantUsername,createManagedAssistant,managedBotCapacity,recoverManagedAssistant,startPersonalChat} from './managed-creation.mjs';
import {assistantIdentity} from './src/assistant-identity.js';

test('проверка имени до подтверждения различает занятое имя, ошибку формата и сбой связи',async()=>{
  const calls=[];
  const check=(value,outcome)=>checkAssistantUsername({invoke:async rpc=>{
    assert.ok(rpc instanceof Api.bots.CheckUsername);
    calls.push(rpc.username);
    if(typeof outcome==='boolean')return outcome;
    throw outcome;
  }},value);
  assert.equal(await check('имя бота'), 'invalid');
  assert.deepEqual(calls,[]);
  assert.equal(await check('@StudyPilotBot',true),'available');
  assert.equal(await check('StudyPilotBot',{errorMessage:'USERNAME_OCCUPIED'}),'occupied');
  assert.equal(await check('StudyPilotBot',{errorMessage:'USERNAME_INVALID'}),'invalid');
  assert.equal(await check('StudyPilotBot',false),'unavailable');
  await assert.rejects(check('StudyPilotBot',Error('Try later')),/Try later/);
  assert.deepEqual(calls,Array(5).fill('StudyPilotBot'));
});

test('после BotFather сверяются свои действующие боты и текущий лимит без регистрации нового бота',async()=>{
  let premium=true,configured=true;
  let bots=[{id:1n,bot:true},{id:1n,bot:true},{id:2n,bot:true},{id:3n,deleted:true}];
  const client={getMe:async()=>({premium}),invoke:async req=>{
    if(req instanceof Api.bots.GetAdminedBots)return bots;
    assert.ok(req instanceof Api.help.GetAppConfig);
    if(!configured)throw Error('Offline');
    return {config:{value:[{key:'bots_create_limit_default',value:{value:2}},{key:'bots_create_limit_premium',value:{value:4}}]}};
  }};
  assert.deepEqual(await managedBotCapacity(client),{owned:2,limit:4});
  premium=false;
  assert.deepEqual(await managedBotCapacity(client),{owned:2,limit:2});
  bots=[];configured=false;
  assert.deepEqual(await managedBotCapacity(client),{owned:0,limit:null});
  bots=[{id:9n}];
  await assert.rejects(managedBotCapacity(client),/Не удалось проверить/);
});

function setup(t,reply) {
  const dir=mkdtempSync(join(tmpdir(),'managed-creation-')),store=assistantStore(80,dir);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const owner=13,name=store.prepare(owner),calls=[];
  const manager=new Api.User({id:80n,accessHash:15n,bot:true,botCanManageBots:true,firstName:'Manager'});
  const client={getEntity:async()=>manager,getMe:async()=>({premium:true}),invoke:async req=>{
    if(req instanceof Api.help.GetAppConfig)return {config:{value:[{key:'bots_create_limit_premium',value:{value:40}}]}};
    assert.ok(req.getBytes().length);calls.push(req.className);
    if(req instanceof Api.bots.CheckUsername)return true;
    assert.equal(req.username,name);assert.equal(String(req.managerId.userId),'80');
    return reply(name);
  }};
  return {store,owner,name,calls,create:()=>createManagedAssistant(client,store,owner,'DemoManagerBot',80,name)};
}
test('выбранное имя переживает лимит владельца и попадает в повторный запрос Telegram', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'managed-identity-')),store=assistantStore(80,dir);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const owner=22, initial=store.prepare(owner);
  const profile={name:'Мой Пилот',username:'@Pilot_Studio_Bot'};
  const manager=new Api.User({id:80n,accessHash:15n,bot:true,botCanManageBots:true,firstName:'Manager'});
  const sent=[];
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const client={getEntity:async()=>manager,invoke:async rpc=>{
    if(rpc instanceof Api.bots.CheckUsername){assert.equal(rpc.username,'Pilot_Studio_Bot');return true;}
    assert.ok(rpc instanceof Api.bots.CreateBot);sent.push([rpc.name,rpc.username]);
    if(sent.length===1)throw {errorMessage:'BOT_CREATE_LIMIT_EXCEEDED'};
    return {bot:true,id:42,username:rpc.username};
  }};
  await assert.rejects(createManagedAssistant(client,store,owner,'Manager',80,initial,{...profile,username:'wrong'}),/5–32/);
  assert.equal(store.pending(owner).issue,null);
  await createManagedAssistant(client,store,owner,'Manager',80,initial,profile);
  assert.equal(store.pending(owner).issue,'limit');
  now+=16*60000;
  assert.equal(store.lastLimit(owner).displayName,'Мой Пилот');
  assert.equal(store.lastLimit(owner).suggestion,'Pilot_Studio_Bot');
  assert.equal(store.prepare(owner),'Pilot_Studio_Bot');
  const pending=store.pending(owner);
  assert.equal(pending.displayName,'Мой Пилот');
  await createManagedAssistant(client,store,owner,'Manager',80,pending.suggestion);
  assert.deepEqual(sent,[['Мой Пилот','Pilot_Studio_Bot'],['Мой Пилот','Pilot_Studio_Bot']]);
  assert.equal(store.pending(owner).issue,'waiting');
  await createManagedAssistant(client,store,owner,'Manager',80,pending.suggestion,{name:'Другой',username:'Other_Test_Bot'});
  assert.equal(sent.length,2);assert.equal(store.pending(owner).suggestion,'Pilot_Studio_Bot');
  for(const bad of [null,{name:' ',username:'validbot'},{name:'x'.repeat(65),username:'validbot'},{name:'A',username:'b_0бот'}]){
    assert.ok(assistantIdentity(bad).error);
  }
});
test('занятый @username можно исправить в той же заявке', async t=>{
  const s=setup(t,()=>{throw Error('Unexpected call');});
  const accepted=[];
  const client={
    getEntity:async()=>new Api.User({id:80n,accessHash:15n,bot:true,botCanManageBots:true,firstName:'Manager'}),
    invoke:async req=>{
      if(req instanceof Api.bots.CheckUsername)return req.username==='Next_Pilot_Bot';
      accepted.push([req.name,req.username]);
      return {bot:true,id:42,username:req.username};
    }
  };
  const create=(old,username)=>createManagedAssistant(client,s.store,s.owner,'Manager',80,old,{name:'Пилот',username});
  await create(s.name,'Taken_Pilot_Bot');
  assert.equal(s.store.pending(s.owner).issue,'name');
  await create('Taken_Pilot_Bot','Next_Pilot_Bot');
  assert.deepEqual(accepted,[['Пилот','Next_Pilot_Bot']]);
  assert.equal(s.store.pending(s.owner).issue,'waiting');
});
test('Telegram отклонил создание по лимиту владельца, причина сохраняется и не превращается в ошибку менеджера',async t=>{
  const s=setup(t,()=>{throw {errorMessage:'BOT_CREATE_LIMIT_EXCEEDED'};});
  await s.create();assert.equal(s.store.pending(s.owner).issue,'limit');assert.equal(s.store.pending(s.owner).detail,40);
  assert.equal(s.store.byOwner(s.owner),undefined);
  const later=Date.now()+16*60000;
  t.mock.method(Date,'now',()=>later);
  assert.equal(s.store.pending(s.owner),undefined);s.store.prepare(s.owner+1);
  assert.equal(s.store.lastLimit(s.owner)?.detail,40);
  assert.equal(s.store.prepare(s.owner),s.name);
  assert.equal(s.store.pending(s.owner).issue,'limit');assert.equal(s.store.lastLimit(s.owner),undefined);
});
test('двойное подтверждение, ожидание привязки, успешное событие от менеджера',async t=>{
  const s=setup(t,username=>({bot:true,username}));
  await Promise.all([s.create(),s.create()]);await s.create();
  assert.deepEqual(s.calls,['bots.CheckUsername','bots.CreateBot']);assert.equal(s.store.pending(s.owner).issue,'waiting');
  s.store.accept({user:{id:s.owner},bot:{id:903,is_bot:true,username:s.name}});
  await s.create();assert.equal(s.store.pending(s.owner),undefined);assert.equal(s.store.byOwner(s.owner).username,s.name);
});
test('медленный ответ о максимуме не блокирует сообщение о лимите и повтор создания', {timeout:4000},async t=>{
  const {store,owner,name}=setup(t,()=>{});
  const config=Promise.withResolvers();
  let retry=false;
  const client={
    getMe:async()=>({premium:false}),
    getEntity:async()=>new Api.User({id:80n,accessHash:15n,bot:true,botCanManageBots:true,firstName:'Manager'}),
    invoke:async req=>{
      if(req instanceof Api.help.GetAppConfig)return config.promise;
      if(req instanceof Api.bots.CheckUsername)return true;
      assert.ok(req instanceof Api.bots.CreateBot);
      if(!retry)throw {errorMessage:'BOT_CREATE_LIMIT_EXCEEDED'};
      return {bot:true,id:42,username:name};
    }
  };
  const create=()=>createManagedAssistant(client,store,owner,'Manager',80,name);
  await create();
  assert.equal(store.pending(owner).issue,'limit');
  assert.equal(store.pending(owner).detail,0);
  retry=true;
  await create();
  config.resolve({config:{value:[{key:'bots_create_limit_default',value:{value:20}}]}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(store.pending(owner).issue,'waiting');
  assert.equal(store.pending(owner).detail,42);
});
test('таймаут после отправки не создаёт ещё одного бота, занятое имя и FLOOD_WAIT различаются',async t=>{
  for(const [error,issue] of [[new Error('timeout'),'unknown'],[{errorMessage:'USERNAME_OCCUPIED'},'name'],[{seconds:40},'flood']]){
    const s=setup(t,()=>{throw error;});await s.create();await s.create();assert.equal(s.calls.length,2);
    const pending=s.store.pending(s.owner);assert.equal(pending.issue,issue);
    if(issue==='flood')assert.ok(pending.detail>Date.now());
    if(issue==='name'){s.store.renewName(s.owner);assert.notEqual(s.store.prepare(s.owner),s.name);}
  }
});

function ownerClient(bots,managerId=80n){
  const calls=[];
  return {calls,invoke:async rpc=>{
    calls.push(rpc.className);
    if(rpc instanceof Api.bots.GetAdminedBots)return bots;
    if(rpc instanceof Api.users.GetFullUser)return {fullUser:{id:rpc.id.userId,botManagerId:managerId}};
    if(rpc instanceof Api.bots.CheckUsername)return true;
    assert.fail(rpc.className);
  }};
}
const child=username=>new Api.User({id:903n,accessHash:32n,bot:true,username,firstName:'Assistant'});

test('после таймаута и истечения окна создания восстанавливается именно бот владельца у нашего менеджера',async t=>{
  const s=setup(t,()=>{throw new Error('timeout');});await s.create();
  const later=Date.now()+86400000;t.mock.method(Date,'now',()=>later);
  s.store.prepare(s.owner+1);assert.equal(s.store.prepare(s.owner),s.name);
  const api=ownerClient([child(s.name.toUpperCase())]);
  await recoverManagedAssistant(api,s.store,s.owner,80,s.name);
  await recoverManagedAssistant(api,s.store,s.owner,80,s.name);
  assert.deepEqual(api.calls,['bots.GetAdminedBots','users.GetFullUser']);
  assert.equal(s.store.byOwner(s.owner).bot,903);assert.equal(s.store.byOwner(s.owner).consent,0);
  assert.equal(s.store.pending(s.owner),undefined);
});

test('сохранённый ID позволяет восстановить переименованного бота, событие другого бота той же учётной записи игнорируется',async t=>{
  const s=setup(t,username=>child(username));await s.create();
  assert.equal(s.store.pending(s.owner).detail,903);
  assert.equal(s.store.accept({user:{id:s.owner},bot:{id:505,is_bot:true,username:s.name}}),false);
  const api=ownerClient([new Api.User({id:505n,accessHash:6n,bot:true,username:s.name}),child('RenamedOwnerBot')]);
  await recoverManagedAssistant(api,s.store,s.owner,80,s.name);
  assert.equal(s.store.byOwner(s.owner).username,'RenamedOwnerBot');
});

test('проверка не привязывает бота другого менеджера и не повторяет создание, пока Telegram обрабатывает первый запрос',async t=>{
  const s=setup(t,()=>{throw new Error('timeout');});await s.create();
  const notFound=ownerClient([]);
  const recover=api=>recoverManagedAssistant(api,s.store,s.owner,80,s.name);
  await recover(notFound);assert.equal(s.store.pending(s.owner).issue,'unknown');
  assert.deepEqual(notFound.calls,['bots.GetAdminedBots']);
  const later=Date.now()+120000;t.mock.method(Date,'now',()=>later);
  await recover(notFound);assert.equal(s.store.pending(s.owner).issue,'available');
  assert.deepEqual(notFound.calls,['bots.GetAdminedBots','bots.GetAdminedBots','bots.CheckUsername']);
  await s.create();const other=ownerClient([child(s.name)],90n);await recover(other);
  assert.equal(s.store.pending(s.owner).issue,'different');assert.equal(s.store.byOwner(s.owner),undefined);
  await s.create();assert.equal(s.calls.length,4);
});

test('отзыв во время проверки профиля и устаревшая заявка не восстанавливают связь',async t=>{
  const s=setup(t,username=>child(username));await s.create();
  const hold=Promise.withResolvers(),called=Promise.withResolvers(),api=ownerClient([child(s.name)]);
  const client={invoke:async rpc=>{
    if(rpc instanceof Api.users.GetFullUser){called.resolve();await hold.promise;}
    return api.invoke(rpc);
  }};
  const pending=recoverManagedAssistant(client,s.store,s.owner,80,s.name);await called.promise;
  s.store.revoke(s.owner);const newer=s.store.prepare(s.owner);
  hold.resolve();await pending;
  assert.equal(s.store.byOwner(s.owner),undefined);assert.equal(s.store.pending(s.owner).suggestion,newer);
});

test('поздний ответ о свободном имени не затирает привязку от мастер-бота',async t=>{
  const s=setup(t,()=>{throw new Error('timeout');});await s.create();
  const later=Date.now()+120000;t.mock.method(Date,'now',()=>later);
  const check=Promise.withResolvers(),called=Promise.withResolvers();
  const client={invoke:async rpc=>{
    if(rpc instanceof Api.bots.GetAdminedBots)return [];
    assert.ok(rpc instanceof Api.bots.CheckUsername);called.resolve();return check.promise;
  }};
  const pending=recoverManagedAssistant(client,s.store,s.owner,80,s.name);await called.promise;
  assert.ok(s.store.accept({user:{id:s.owner},bot:{id:903,is_bot:true,username:s.name}}));
  check.resolve(true);await pending;
  assert.equal(s.store.pending(s.owner),undefined);assert.equal(s.store.byOwner(s.owner).bot,903);
});


test('первый /start ждёт готовности личного бота, повторное открытие диалога ничего не отправляет',async t=>{
  const bot={id:91},calls=[];
  let history=[],linked=true,botApiReady=true,revokeWhileOpening=false;
  const client={getMessages:async()=>history,invoke:async rpc=>{
    assert.ok(rpc instanceof Api.messages.StartBot);assert.equal(rpc.peer,bot);calls.push('/start');
  }};
  t.mock.method(globalThis,'fetch',async url=>{
    const method=new URL(url).pathname.split('/').at(-1);
    calls.push(method);
    if(method==='getManagedBotToken')return Response.json({ok:true,result:'91:fixture'});
    assert.equal(method,'getMe');
    if(revokeWhileOpening)linked=false;
    return Response.json({ok:true,result:{id:botApiReady?91:92,is_bot:true}});
  });
  const open=()=>startPersonalChat(client,bot,'80:fixture',()=>linked);
  await open();
  assert.deepEqual(calls.splice(0),['getManagedBotToken','getMe','/start']);
  history=[{id:2}];await open();assert.deepEqual(calls,[]);
  history=[];botApiReady=false;
  await assert.rejects(open(),e=>e.status===503);assert.deepEqual(calls.splice(0),['getManagedBotToken','getMe']);
  botApiReady=true;revokeWhileOpening=true;await open();
  assert.deepEqual(calls,['getManagedBotToken','getMe']);
});
