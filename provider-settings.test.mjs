import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Api,errors} from 'teleproto';
import {providerStore} from './provider-store.mjs';
import {transcribeRecording} from './recording-provider.mjs';
import {transcribe,transcribeAudio,wav} from './dictation.mjs';
import {askAssistant} from './openrouter.mjs';
import {assistantStore} from './assistant-store.mjs';
import {personalAssistant} from './assistant.mjs';

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'g2-providers-')),store=providerStore(root);
  t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
  return {root,store};
}
function set(store,owner,service,options){
  const current=store.settings(owner)[service];
  store.update(owner,{owner:String(owner),action:'settings',service,source:current.source,revision:current.revision,
    ...(service==='deepgram' && {mode:current.mode}),...options});
}
const personal='only-for-unit-tests-voice';
const routerKey='sk-or-v1-'+'a'.repeat(64);
test('сервер и бот разделяют дневной остаток по аккаунту, ключу приложения и дню UTC',t=>{
  let now=Date.parse('2026-11-29T23:59:59Z');
  t.mock.method(Date,'now',()=>now);
  const {root,store}=fixture(t),worker=providerStore(root);
  t.after(()=>worker.close());
  const audio=store.credentials(5,'deepgram'),botAudio=worker.credentials(5,'deepgram');
  audio.reserveDemo(598);
  assert.throws(()=>botAudio.reserveDemo(3),{status:429,demoService:'deepgram'});
  assert.equal(store.settings(5).usage.transcription.remaining,2);
  botAudio.reserveDemo(2);
  assert.throws(()=>audio.reserveDemo(1),{status:429});
  assert.deepEqual(worker.settings(5).usage,{dictation:{limit:600,remaining:600},transcription:{limit:600,remaining:0},summaries:{limit:10,remaining:10},openrouter:{limit:10,remaining:10}});
  assert.equal(worker.settings(6).usage.transcription.remaining,600);
  set(store,5,'deepgram',{source:'personal',key:personal});
  assert.deepEqual(worker.credentials(5,'deepgram'),{key:personal});
  set(worker,5,'deepgram',{source:'app'});
  assert.throws(()=>store.credentials(5,'deepgram').reserveDemo(1),{status:429});
  now+=1000;
  assert.equal(worker.settings(5).usage.transcription.remaining,600);
  assert.throws(()=>botAudio.reserveDemo(601),{status:429});
  botAudio.reserveDemo(1);
  assert.equal(store.settings(5).usage.transcription.remaining,599);
});

test('отказ по демо-лимиту предшествует внешнему вызову, личный ключ сохраняет остаток',async t=>{
  const {store}=fixture(t);
  for(const name of ['DEEPGRAM_API_KEY','OPENROUTER_API_KEY']){
    const prior=process.env[name];process.env[name]='unit-demo';
    t.after(()=>{if(prior===undefined)delete process.env[name];else process.env[name]=prior;});
  }
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push(options.headers.Authorization);
    if(String(url).includes('deepgram')){
      assert.equal(options.body.toString('ascii',0,4),'RIFF');
      return Response.json({results:{channels:[{alternatives:[{transcript:'OK'}]}]}});
    }
    return Response.json({choices:[{message:{content:'OK'}}]});
  });
  const audio=store.credentials(5,'deepgram'),pcm=Buffer.alloc(32002);
  await transcribe(pcm,'en',undefined,false,audio);
  await transcribeAudio(wav(pcm),'audio/wav',undefined,'en',false,false,audio);
  assert.equal(store.settings(5).usage.transcription.remaining,596);
  await assert.rejects(transcribeAudio(wav(pcm),'audio/wav',undefined,'en',false,false,
    {...audio,beforeSend(){throw Error('consent revoked');}}),/consent revoked/);
  assert.equal(store.settings(5).usage.transcription.remaining,596);
  await assert.rejects(transcribeAudio(Buffer.from('invalid'),'audio/ogg',undefined,'en',false,false,audio),/прочитать/);
  audio.reserveDemo(595);
  await assert.rejects(transcribe(pcm,'en',undefined,false,audio),{status:429});
  assert.equal(store.settings(5).usage.transcription.remaining,1);
  const ai=store.credentials(5,'openrouter');
  await assert.rejects(askAssistant('cancelled',[],{...ai,signal:AbortSignal.abort()}),{name:'AbortError'});
  ai.reserveDemo(9);
  assert.equal(await askAssistant('last',[],ai),'OK');
  await assert.rejects(askAssistant('exhausted',[],ai),{status:429,demoService:'openrouter'});
  assert.deepEqual(calls,['Token unit-demo','Token unit-demo','Bearer unit-demo']);
  set(store,5,'openrouter',{source:'personal',key:routerKey});
  assert.equal(await askAssistant('own key',[],store.credentials(5,'openrouter')),'OK');
  assert.equal(calls.at(-1),'Bearer '+routerKey);
  assert.equal(store.settings(5).usage.openrouter.remaining,0);
});

test('ключи изолированы по сервису и аккаунту, переживают перезапуск, в публичном ответе и БД нет открытых ключей',t=>{
  const {root,store}=fixture(t);
  assert.equal(store.mode(5),'fallback');
  set(store,5,'deepgram',{source:'personal',key:personal,mode:'always'});
  set(store,5,'openrouter',{source:'personal',key:routerKey});
  assert.equal(store.credentials(5,'deepgram').key,personal);
  assert.equal(store.credentials(5,'openrouter').key,routerKey);
  assert.throws(()=>set(store,5,'openrouter',{source:'personal',key:personal}),/Проверь ключ OpenRouter/);
  assert.throws(()=>set(store,5,'deepgram',{source:'personal',key:routerKey}),/Это ключ OpenRouter/);
  assert.equal(typeof store.credentials(6,'deepgram').reserveDemo,'function');
  assert.deepEqual(store.settings(5).deepgram,{mode:'always',source:'personal',hasKey:true,revision:1});
  assert.ok(!JSON.stringify(store.settings(5)).includes(personal));
  const directory=join(root,'providers');
  assert.ok(!readFileSync(join(directory,'settings.sqlite')).includes(personal));
  assert.equal(statSync(join(directory,'encryption.key')).mode & 0o777,0o600);
  const worker=providerStore(root);
  try{
    assert.equal(worker.credentials(5,'deepgram').key,personal);
    set(worker,5,'deepgram',{source:'app'});
    assert.equal(typeof store.credentials(5,'deepgram').reserveDemo,'function');
    assert.throws(()=>set(store,5,'deepgram',{source:'personal',revision:1}),/изменились/);
    set(store,5,'deepgram',{source:'personal'});
    assert.equal(worker.credentials(5,'deepgram').key,personal);
    assert.throws(()=>set(store,5,'deepgram',{key:'bad\nkey'}),/настройки/);
    assert.throws(()=>store.update(6,{owner:'5',action:'settings'}),/Аккаунт/);
    set(store,5,'deepgram',{clear:true});
    assert.equal(store.settings(5).deepgram.hasKey,false);
    assert.throws(()=>worker.credentials(5,'deepgram'),/Добавь личный/);
    assert.equal(store.credentials(5,'openrouter').key,routerKey);
  }finally{worker.close();}
});

function recording(store,extra={}){
  const calls=[],message={id:14,date:1700000000,out:true,document:{id:432n,attributes:[new Api.DocumentAttributeAudio({voice:true,duration:4})]}};
  const opts={store,account:{id:'5',name:'Recipient',premium:false},chat:{row:{kind:'user',id:'7',name:'Sender'}},message,
    signal:new AbortController().signal,nativeOnly:false,telegram:async()=>{calls.push('telegram');return {text:'native'};},
    download:async()=>{calls.push('download');return {bytes:Buffer.from('test'),type:'audio/ogg'};},
    deepgram:async(asset,credentials)=>{calls.push(['deepgram',asset.type,credentials]);return {text:'external'};},...extra};
  return {run:()=>transcribeRecording(opts),options:opts,calls};
}
const telegramError=code=>Object.assign(Error(code),{errorMessage:code});
const flood=()=>new errors.FloodWaitError({capture:120,request:new Api.messages.TranscribeAudio({})});
test('маршрутизация голосового учитывает ответ именно Telegram, пробный счётчик и подписку',async t=>{
  const {store}=fixture(t),r=recording(store);
  r.options.telegram=async trial=>{trial(0,Math.floor(Date.now()/1000)+3600);return {text:'last free result'};};
  assert.deepEqual(await r.run(),{text:'last free result',provider:'telegram'});
  assert.deepEqual(r.calls,[]);
  r.options.telegram=async()=>({pending:true,partial:'beginning'});
  assert.deepEqual(await r.run(),{pending:true,partial:'beginning',provider:'telegram'});
  for(const reason of ['TRANSCRIPTION_FAILED','MSG_VOICE_MISSING']){
    r.options.telegram=async()=>{throw telegramError(reason);};
    assert.deepEqual(await r.run(),{noSpeech:true,provider:'telegram'});assert.deepEqual(r.calls,[]);
  }
  for(const reason of ['NETWORK_ERROR','MSG_VOICE_TOO_LONG','MSG_ID_INVALID','SLOWMODE_WAIT_90']){
    r.options.telegram=async()=>{throw telegramError(reason);};
    await assert.rejects(r.run);assert.deepEqual(r.calls,[]);
  }
  r.options.telegram=async()=>{throw telegramError('PREMIUM_ACCOUNT_REQUIRED');};
  assert.equal((await r.run()).provider,'deepgram');
  assert.deepEqual(r.calls.slice(0,1),['download']);
  assert.deepEqual(r.calls[1].slice(0,2),['deepgram','audio/ogg']);
  assert.equal(typeof r.calls[1][2].reserveDemo,'function');
  store.noteTrial(5,0,Math.floor(Date.now()/1000)-1);
  await assert.rejects(r.run,/Telegram ограничил/);
  r.options.telegram=async()=>{throw flood();};r.options.nativeOnly=true;
  await assert.rejects(r.run,/лимит/);
  r.options.nativeOnly=false;r.options.account.premium=true;
  await assert.rejects(r.run);
  r.options.account.premium=false;
  set(store,5,'deepgram',{mode:'off'});
  await assert.rejects(r.run,/лимит/);
  assert.equal(r.calls.length,2);
  set(store,5,'deepgram',{mode:'fallback',source:'personal',key:personal});
  assert.equal((await r.run()).provider,'deepgram');assert.equal(r.calls.at(-1)[2].key,personal);
  set(store,5,'deepgram',{mode:'always'});
  r.options.telegram=()=>assert.fail('неожиданный вызов Telegram');
  assert.equal((await r.run()).text,'external');
});
test('кружок без звуковой дорожки завершается без обращения к распознавателю',async t=>{
  const {store}=fixture(t),r=recording(store);
  const video=new Api.DocumentAttributeVideo({roundMessage:true,nosound:true,duration:2});
  r.options.message.document.attributes=[video];
  assert.deepEqual(await r.run(),{noSpeech:true});
  set(store,5,'deepgram',{mode:'always'});
  video.nosound=false;r.options.message.media={nosoundVideo:true};
  assert.deepEqual(await r.run(),{noSpeech:true});
  r.options.message.media={};
  r.options.download=async()=>({noSpeech:true});
  assert.deepEqual(await r.run(),{noSpeech:true});
  assert.deepEqual(r.calls,[]);
});
test('личное входящее голосовое и кружок требуют двух разрешений на ту же запись; отзыв действует до загрузки и после неё',async t=>{
  const {store}=fixture(t);set(store,5,'deepgram',{mode:'always'});
  const r=recording(store),m=r.options.message;m.out=false;m.fromId=new Api.PeerUser({userId:7n});
  for(const type of ['voice','round']){
    m.id++;m.document.id++;
    m.document.attributes=[type==='voice'?new Api.DocumentAttributeAudio({voice:true,duration:4}):new Api.DocumentAttributeVideo({roundMessage:true,duration:7})];
    await assert.rejects(r.run,/обоих/);
    const byAuthor=store.settings(7).recordings.find(i=>i.kind===type),byViewer=store.settings(5).recordings.find(i=>i.kind===type);
    assert.equal(byAuthor.received,false);assert.equal(byAuthor.peer,'Recipient');assert.equal(byViewer.peer,'Sender');
    const id=byViewer.id;
    assert.throws(()=>store.permit(9,id,true),/недоступна/);
    store.permit(5,id,true);await assert.rejects(r.run,/обоих/);assert.deepEqual(r.calls,[]);
    store.permit(7,id,true);
    assert.equal((await r.run()).provider,'deepgram');
    const download=r.options.download;
    r.options.download=async()=>{store.permit(7,id,false);return download();};
    await assert.rejects(r.run,/обоих/);
    assert.deepEqual(r.calls.map(call=>Array.isArray(call)?call.slice(0,2):call),['download',['deepgram','audio/ogg'],'download']);
    r.calls.length=0;r.options.download=download;
    m.id++;await assert.rejects(r.run,/обоих/);m.id--;
    store.permit(7,id,true);set(store,7,'deepgram',{mode:'off'});
    assert.throws(()=>store.permit(7,id,true),/включи/);
    set(store,7,'deepgram',{mode:'fallback'});await assert.rejects(r.run,/обоих/);
  }
  assert.deepEqual(store.settings(9).recordings,[]);
});
test('пересылка, защищённая запись, чужой отправитель и входящая запись из группы не покидают Telegram',async t=>{
  const {store}=fixture(t);set(store,5,'deepgram',{mode:'always'});
  for(const [message,chat] of [[{fwdFrom:{}},{}],[{viaBotId:1n},{}],[{noforwards:true},{}],[{media:{ttlSeconds:20}},{}],
    [{out:false},{kind:'group'}],[{out:false},{kind:'channel'}],[{out:false},{kind:'bot'}],[{},{protectedContent:true}],
    [{out:false,fromId:new Api.PeerUser({userId:99n})},{}]]){
    const r=recording(store);
    Object.assign(r.options.message,message);Object.assign(r.options.chat.row,chat);
    await assert.rejects(r.run,/только расшифровка Telegram/);assert.deepEqual(r.calls,[]);
  }
  assert.deepEqual(store.settings(5).recordings,[]);
});
test('смена режима во время загрузки и отмена запроса останавливают передачу',async t=>{
  const {store}=fixture(t);set(store,5,'deepgram',{mode:'always'});
  const r=recording(store);
  r.options.download=async()=>{set(store,5,'deepgram',{mode:'off'});return {};};
  await assert.rejects(r.run,/Настройки изменились/);assert.deepEqual(r.calls,[]);
  const cancelled=new AbortController();r.options.signal=cancelled.signal;
  r.options.telegram=async()=>{cancelled.abort();throw flood();};
  await assert.rejects(r.run,{name:'AbortError'});assert.deepEqual(r.calls,[]);
});
test('диктовка использует выбранный ключ и исключает запись из улучшения моделей',async t=>{
  const {store}=fixture(t);set(store,5,'deepgram',{source:'personal',key:personal});
  t.mock.method(globalThis,'fetch',async(url,{headers})=>{
    assert.equal(headers.Authorization,'Token '+personal);assert.equal(url.searchParams.get('mip_opt_out'),'true');
    return Response.json({results:{channels:[{alternatives:[{transcript:'Tomorrow.'}]}]}});
  });
  assert.equal((await transcribe(Buffer.alloc(20000),'en',undefined,false,store.credentials(5,'deepgram'))).text,'Tomorrow.');
});
test('бот берёт текущий ключ владельца на обычный вопрос и демонстрационную сводку',async t=>{
  const {store,root}=fixture(t),bots=assistantStore(1,root);
  t.after(()=>bots.close());
  const calls=[];
  const agent=personalAssistant({owner:5,bot:3,store:{byBot:()=>({owner:5,consent:true}),providers:bots.providers},
    send:async()=>{},ask:async(text,history,options)=>{
      calls.push(options.key);
      return options.instruction?'{"decision":3,"deadline":4,"question":5}':'OK';
    }});
  const send=text=>agent({message:{chat:{type:'private',id:5},from:{id:5},text}});
  await send('Hello');
  set(store,5,'openrouter',{source:'personal',key:routerKey});
  await send('Again');await send('/brief_demo');
  set(store,5,'openrouter',{clear:true});await send('No key');
  assert.deepEqual(calls,[undefined,routerKey,routerKey]);
});

test('one complete digest consumes one summary, each provider attempt counts against the shared ceiling',t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-11-29T10:00Z'));
  const {root,store}=fixture(t),worker=providerStore(root);t.after(()=>worker.close());
  const report=store.summaryCredentials(5);
  for(let i=0;i<4;i++)report().reserveDemo(1);
  assert.equal(worker.settings(5).usage.summaries.remaining,9);
  assert.equal(worker.settings(5).usage.openrouter.remaining,10);
  for(let i=0;i<9;i++)worker.summaryCredentials(5)().reserveDemo(1);
  assert.throws(()=>worker.summaryCredentials(5)().reserveDemo(1),{demoService:'summaries'});
  report().reserveDemo(1);
  set(store,5,'openrouter',{source:'personal',key:routerKey});
  assert.deepEqual(store.summaryCredentials(5)(),{key:routerKey});
});

test('guest and signed-in users share a persistent contest ceiling, with separate daily audio buckets',t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-11-29T10:00Z'));
  const old=process.env.BOT_DIALOG_DEMO_AUDIO_SECONDS;process.env.BOT_DIALOG_DEMO_AUDIO_SECONDS='8';
  t.after(()=>{if(old===undefined)delete process.env.BOT_DIALOG_DEMO_AUDIO_SECONDS;else process.env.BOT_DIALOG_DEMO_AUDIO_SECONDS=old;});
  const {root,store}=fixture(t),worker=providerStore(root);t.after(()=>worker.close());
  const g=store.guestSession(null,true);
  assert.equal(worker.guestSession(g.token).owner,g.owner);
  assert.throws(()=>worker.guestSession('not-a-guest'),{status:401});
  store.credentials(g.owner,'deepgram','dictation').reserveDemo(3);
  worker.credentials(42,'deepgram','transcription').reserveDemo(5);
  assert.throws(()=>store.credentials(g.owner,'deepgram','transcription').reserveDemo(1),{demoService:'shared'});
  assert.equal(store.settings(g.owner).usage.dictation.remaining,597);
  assert.equal(store.settings(g.owner).usage.transcription.remaining,600);
  assert.equal(store.settings(42).usage.dictation.remaining,600);
  set(worker,42,'deepgram',{source:'personal',key:personal});assert.deepEqual(worker.credentials(42,'deepgram'),{key:personal});
});

test('guest keys use personal credentials until removal, exit or session expiry',t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {store}=fixture(t),first=store.guestSession(null,true),other=store.guestSession(null,true);
  store.credentials(first.owner,'deepgram','dictation').reserveDemo(20);
  set(store,first.owner,'deepgram',{source:'personal',key:personal});
  set(store,first.owner,'openrouter',{source:'personal',key:routerKey});
  assert.deepEqual(store.credentials(first.owner,'deepgram','dictation'),{key:personal});
  assert.deepEqual(store.credentials(first.owner,'deepgram','transcription'),{key:personal});
  assert.deepEqual(store.summaryCredentials(first.owner)(),{key:routerKey});
  assert.ok(!store.settings(other.owner).deepgram.hasKey);
  const next=store.leaveGuest(first.token);
  assert.throws(()=>store.guestSession(first.token),{status:401});
  assert.equal(store.guestSession(next).owner,first.owner);
  assert.ok(!store.settings(first.owner).deepgram.hasKey);
  assert.ok(!store.settings(first.owner).openrouter.hasKey);
  assert.equal(store.settings(first.owner).usage.dictation.remaining,580);
  set(store,first.owner,'deepgram',{source:'personal',key:personal});
  now+=48*3600000;
  store.pruneGuests();
  assert.throws(()=>store.guestSession(next),{status:401});
  assert.ok(!store.settings(first.owner).deepgram.hasKey);
});
