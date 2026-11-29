import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {assistantStore,lockAssistantManager} from './assistant-store.mjs';
import {personalAssistant,runManager} from './assistant.mjs';
import {downloadBotVoice} from './bot-api.mjs';
import {freeModels,askAssistant} from './openrouter.mjs';
import {encodeVoice} from './voice.mjs';
import {assistantCommands,syncAssistantMenu} from './assistant-menu.mjs';

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'even-assistant-test-'));
 const store=assistantStore(80,dir);
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
 return {dir,store};
}
const event=(owner,bot)=>({user:{id:owner},bot:{id:bot,is_bot:true,username:'PrivateEvenBot'}});

test('работающий менеджер подхватывает восстановленного бота и отвечает владельцу без повторного события создания',async t=>{
  const {store,dir}=fixture(t);
  const settings={BOT_DIALOG_SESSION_DIR:dir,TELEGRAM_MANAGER_TOKEN:'80:manager-fixture',OPENROUTER_API_KEY:'fixture',DEEPGRAM_API_KEY:'fixture'};
  const previous=Object.fromEntries(Object.keys(settings).map(name=>[name,process.env[name]]));
  Object.assign(process.env,settings);
  t.after(()=>{
    for(const [name,value] of Object.entries(previous)){
      if(value===undefined)delete process.env[name];else process.env[name]=value;
    }
  });
  const managerPoll=Promise.withResolvers(),release=Promise.withResolvers(),delivered=Promise.withResolvers();
  const control=new AbortController(),replies=[],tokens=[],menus=[];
  const menuReady=Promise.withResolvers();
  const untilStopped=signal=>new Promise((_,reject)=>{
    if(signal.aborted)reject(signal.reason);
    else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
  let firstManager=true,firstChild=true;
  const audio=await (await encodeVoice(Buffer.alloc(32000))).file.arrayBuffer();
  t.mock.method(globalThis,'fetch',async(url,{body,signal})=>{
    const {hostname,pathname}=new URL(url);
    if(hostname==='api.deepgram.com'){
      assert.equal(Buffer.from(body).toString('ascii',0,4),'RIFF');
      return Response.json({results:{channels:[{alternatives:[{transcript:'My bike is Silver Fox'}]}]}});
    }
    if(hostname==='openrouter.ai'){
      const {messages}=JSON.parse(body);
      const first=messages.at(-1).content==='My bike is Silver Fox';
      if(!first)assert.deepEqual(messages.slice(1).map(m=>m.content),['My bike is Silver Fox','Got it','What is my bike called?']);
      return Response.json({choices:[{message:{content:first?'Got it':'Silver Fox'}}]});
    }
    if(pathname==='/file/bot903:child-fixture/voice/file_1.oga')return new Response(audio);
    const params=JSON.parse(body);
    const reply=result=>Response.json({ok:true,result});
    if(pathname==='/bot80:manager-fixture/getMe')return reply({id:80,username:'manager_bot',can_manage_bots:true});
    if(pathname==='/bot80:manager-fixture/getUpdates' && firstManager){
      firstManager=false;managerPoll.resolve();await release.promise;return reply([]);
    }
    if(pathname==='/bot80:manager-fixture/getManagedBotToken'){tokens.push(params.user_id);return reply('903:child-fixture');}
    if(pathname==='/bot903:child-fixture/getMyCommands')return reply([]);
    if(pathname==='/bot903:child-fixture/setMyCommands'){
      menus.push(params);if(menus.length===3)menuReady.resolve();return reply(true);
    }
    if(pathname==='/bot903:child-fixture/getUpdates' && firstChild){
      firstChild=false;
      const inputs=[{text:'/start'},{text:'/ai_on'},{voice:{file_id:'example-voice'}},{text:'What is my bike called?'}];
      return reply(inputs.map((input,i)=>({update_id:i+1,message:{message_id:i+1,chat:{type:'private',id:13},from:{id:13},...input}})));
    }
    if(pathname==='/bot903:child-fixture/getFile'){assert.equal(params.file_id,'example-voice');return reply({file_path:'voice/file_1.oga'});}
    if(pathname==='/bot903:child-fixture/sendMessage'){
      replies.push(params);if(replies.length===5)delivered.resolve();return reply({message_id:44});
    }
    if(pathname.endsWith('/getUpdates'))return untilStopped(signal);
    throw Error('Неизвестная команда тестового Bot API');
  });
  const timeout=AbortSignal.timeout(4000);
  const manager=runManager(AbortSignal.any([timeout,control.signal]));
  try{
    await Promise.race([managerPoll.promise,untilStopped(timeout)]);
    const suggestion=store.prepare(13);store.claimCreation(13,suggestion);store.creationResult(13,suggestion,'unknown');
    assert.ok(store.accept({user:{id:13},bot:{id:903,is_bot:true,username:suggestion}},suggestion));
    const now=Date.now(),utc=offset=>new Date(now+offset*60_000).toISOString().slice(11,16);
    store.setQuietHours(903,13,{enabled:true,start:utc(-10),end:utc(10),zone:'UTC'});
    store.scheduleReminder(903,13,42,{due:now,text:'Взять ключи'});
    release.resolve();await Promise.race([Promise.all([delivered.promise,menuReady.promise]),untilStopped(timeout)]);
  }finally{control.abort();release.resolve();await manager;}
  assert.deepEqual(tokens,[903]);assert.deepEqual(replies.map(r=>r.chat_id),Array(5).fill(13));
  assert.deepEqual(menus.map(m=>m.language_code),['','ru','fr']);
  for(const menu of menus){
    assert.deepEqual(menu.scope,{type:'chat',chat_id:13});
    assert.deepEqual(menu.commands,assistantCommands(menu.language_code));
  }
  assert.equal(replies[0].text,'⏰ Взять ключи');assert.equal(replies[0].disable_notification,true);
  assert.match(replies[1].text,/personal assistant/);assert.equal(replies[1].disable_notification,false);
  assert.deepEqual(replies.slice(-2).map(r=>r.text),['Got it','Silver Fox']);
  assert.deepEqual(store.providers.settings(13).usage,{dictation:{limit:600,remaining:599},transcription:{limit:600,remaining:600},summaries:{limit:10,remaining:10},openrouter:{limit:10,remaining:8}});
  assert.equal(store.offset(903),5);
});
const message=(text,owner=8)=>({message:{chat:{id:owner,type:'private'},from:{id:owner},text}});
const voiceUpdate=(id,extra={})=>({message:{chat:{id:8,type:'private'},from:{id:8,language_code:'ru'},
  message_id:id,voice:{file_id:'test-recording',mime_type:'audio/ogg'},...extra}});

test('голос и текст продолжают общий разговор после перезапуска, память ограничена четырьмя парами',async t=>{
  const {store,dir}=fixture(t);store.prepare(8);store.accept(event(8,9));
  const output=[],questions=[];
  const services={owner:8,bot:9,send:async(_,reply)=>output.push(reply),loadVoice:async voice=>{
    assert.equal(voice.file_id,'test-recording');return {bytes:Buffer.from('opus'),type:'audio/ogg'};
  },recognize:async(data,mime,_signal,lang)=>{
    assert.equal(data.toString(),'opus');assert.equal(mime,'audio/ogg');assert.equal(lang,'auto');return {text:'Поедем в Канны'};
  },ask:async(q,h)=>{questions.push([q,h]);return 'Ответ '+q;}};
  const first=personalAssistant({store,...services});
  await first(message('/ai_on'));await first(voiceUpdate(21));
  const reopened=assistantStore(80,dir);t.after(()=>reopened.close());
  const next=personalAssistant({store:reopened,...services});
  const question=id=>({message:{...message('Вопрос '+id).message,message_id:id}});
  await next(question(22));
  assert.deepEqual(questions[1][1],[{role:'user',content:'Поедем в Канны'},{role:'assistant',content:'Ответ Поедем в Канны'}]);
  for(let id=23;id<=27;id++)await next(question(id));
  assert.deepEqual(questions.at(-1)[1].filter(v=>v.role==='user').map(v=>v.content),[23,24,25,26].map(id=>'Вопрос '+id));
  const conversation=store.byBot(9).conversation;
  assert.equal(store.history(conversation).length,8);assert.equal(store.turn(conversation,21),undefined);
  await next(message('/forget'));assert.deepEqual(store.history(conversation),[]);
  await first(voiceUpdate(28));assert.deepEqual(questions.at(-1)[1],[]);
  await next(message('/ai_off'));await next(voiceUpdate(29));assert.match(output.at(-1),/\/ai_on/);
});

test('бот проверяет владельца, согласие, пересылку и настройку речи до загрузки или передачи аудио',async t=>{
  const {store}=fixture(t);store.prepare(8);store.accept(event(8,9));
  let downloads=0;
  const messages=[];
  const handler=personalAssistant({store,bot:9,owner:8,send:async(_,answer)=>messages.push(answer),
    loadVoice:async()=>{downloads++;return {bytes:Buffer.from('voice'),type:'audio/ogg'};},
    recognize:async()=>assert.fail('распознавание'),ask:async()=>assert.fail('модель')});
  await handler(voiceUpdate(1));assert.match(messages.at(-1),/\/ai_on/);
  await handler(message('/ai_on'));const before=messages.length;
  await handler(voiceUpdate(2,{from:{id:10}}));await handler(voiceUpdate(2,{chat:{type:'group',id:8}}));assert.equal(messages.length,before);
  await handler(voiceUpdate(3,{forward_origin:{type:'user'}}));assert.match(messages.at(-1),/своими словами/);
  await handler(voiceUpdate(4,{has_protected_content:true}));assert.equal(downloads,0);
  store.providers.update(8,{owner:'8',action:'settings',service:'deepgram',mode:'off',source:'app',revision:0});
  await handler(voiceUpdate(5));assert.match(messages.at(-1),/распознавание.+выключено/i);assert.equal(downloads,0);
});

test('повтор доставки возвращает готовый ответ, а очистка во время распознавания останавливает старый запрос',async t=>{
  const {store}=fixture(t);store.prepare(8);store.accept(event(8,9));store.consent(8,9,true);
  const recognised=Promise.withResolvers(),downloading=Promise.withResolvers();
  let asks=0,recognitions=0,sends=0,downloads=0;
  const handler=personalAssistant({store,bot:9,owner:8,
    loadVoice:async()=>{if(++downloads===2){downloading.resolve();await recognised.promise;}return {bytes:Buffer.alloc(1),type:'audio/ogg'};},
    recognize:async()=>{recognitions++;return {text:'Как дела?'};},ask:async()=>{asks++;return 'Хорошо';},
    send:async()=>{if(++sends===1)throw Error('Telegram unavailable');}});
  await assert.rejects(handler(voiceUpdate(51)),/Telegram/);
  assert.deepEqual(store.history(store.byBot(9).conversation),[]);
  await handler(voiceUpdate(51));await handler(voiceUpdate(51));
  assert.deepEqual([asks,recognitions,downloads,sends],[1,1,1,2]);
  const pending=handler(voiceUpdate(52));await downloading.promise;await handler(message('/forget'));recognised.resolve();await pending;
  assert.deepEqual([asks,recognitions,sends],[1,1,3]);
  assert.deepEqual(store.history(store.byBot(9).conversation),[]);
});

test('голосовой файл скачивается ключом дочернего бота только с Telegram, с проверкой размера',async t=>{
  const urls=[],key='10:fixture',voice={file_id:'voice-id'};
  let path='voice/file_1.oga',oversize=false;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    urls.push(url);
    if(url.endsWith('/getFile')){assert.deepEqual(JSON.parse(options.body),{file_id:'voice-id'});return Response.json({ok:true,result:{file_path:path}});}
    assert.equal(options.redirect,'error');return new Response('OggS',{headers:{'content-length':oversize?'22000000':'4'}});
  });
  const file=await downloadBotVoice(key,voice);
  assert.deepEqual(urls,['https://api.telegram.org/bot10:fixture/getFile','https://api.telegram.org/file/bot10:fixture/voice/file_1.oga']);
  assert.equal(file.bytes.toString(),'OggS');assert.equal(file.type,'audio/ogg');
  await assert.rejects(downloadBotVoice(key,{...voice,file_size:22000000}),{code:'voice_size'});assert.equal(urls.length,2);
  path='../elsewhere';await assert.rejects(downloadBotVoice(key,voice));assert.equal(urls.length,3);
  path='voice/file_2.oga';oversize=true;await assert.rejects(downloadBotVoice(key,voice),{code:'voice_size'});
});

test('подключённый до обновления владелец может продолжить текстом и отдельно включить голос и постоянную память',async t=>{
  const {store,dir}=fixture(t);store.prepare(8);store.accept(event(8,9));
  const beforeUpgrade=new DatabaseSync(join(dir,'assistants','80','accounts.sqlite'));
  beforeUpgrade.exec('UPDATE assistants SET consent=1 WHERE bot=9');beforeUpgrade.close();
  const answers=[],contexts=[];
  const handle=personalAssistant({store,bot:9,owner:8,send:async(_,answer)=>answers.push(answer),
    loadVoice:async()=>assert.fail('Загрузка до включения нового режима'),
    ask:async(_,history)=>{contexts.push(history);return 'ответ';}});
  await handle(message('первый'));await handle(message('второй'));await handle(voiceUpdate(14));
  assert.equal(contexts[1][0].content,'первый');assert.match(answers.at(-1),/\/ai_on/);
  assert.equal(store.byBot(9).conversation,null);
  await handle(message('/ai_on'));await handle(message('третий'));await handle(message('/ai_on'));
  const previous=store.byBot(9).conversation;assert.deepEqual(contexts.at(-1),[]);
  assert.equal(store.history(previous)[0].content,'третий');
  store.prepare(10);store.accept(event(10,9));assert.deepEqual(store.history(previous),[]);
  assert.equal(store.byBot(9).consent,0);assert.equal(store.byBot(9).conversation,null);
});

test('повторный запуск менеджера не открывает второй опрос и освобождает блокировку при остановке',t=>{
  const {dir}=fixture(t);
  const first=lockAssistantManager(80,dir);
  assert.ok(first);try{assert.equal(lockAssistantManager(80,dir),null);}finally{first();}
  const second=lockAssistantManager(80,dir);assert.ok(second);second();
});
test('меню личного бота сохраняет действующий список и останавливает запись при смене владельца',async()=>{
  let active=true;
  const calls=[];
  await syncAssistantMenu({owner:8,active:()=>active,signal:new AbortController().signal,call:async(method,params)=>{
    calls.push([method,params.language_code]);
    if(params.language_code==='')return assistantCommands('');
    active=false;return [];
  }});
  assert.deepEqual(calls,[['getMyCommands',''],['getMyCommands','ru']]);
});
test('повтор меню ждёт retry_after и допускает остановку во время задержки',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const stop=new AbortController();
  t.after(()=>stop.abort());
  const calls=[];
  const job=syncAssistantMenu({owner:8,active:()=>true,signal:stop.signal,call:async method=>{
    calls.push(method);throw Object.assign(Error('Rate limit'),{status:429,retryAfter:90});
  }});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();t.mock.timers.tick(90000);await flush();
  assert.deepEqual(calls,['getMyCommands']);
  t.mock.timers.tick(1000);await flush();
  assert.deepEqual(calls,['getMyCommands','getMyCommands']);
  stop.abort();await job;
});
test('команды меню на трёх языках отвечают владельцу, естественная фраза записывает и отменяет напоминание без AI',async t=>{
  const {store}=fixture(t);store.prepare(8);store.accept(event(8,9));
  const answers=[];
  const handler=personalAssistant({store,bot:9,owner:8,send:async(id,text)=>{assert.equal(id,8);answers.push(text);},
    ask:()=>assert.fail('Локальная команда попала в AI')});
  for(const [code,phrase,added,empty,removed] of [
    ['ru','Напомни через 2 часа взять ключи','добавлено','Предстоящих напоминаний нет','Напоминание снято.'],
    ['en-US','Remind me in 2 hours to call Maya','added','No upcoming reminders','Reminder cancelled.'],
    ['fr-CA','Rappelle-moi dans 2 heures de téléphoner','ajouté','Aucun rappel à venir','Rappel annulé.']
  ]){
    const update=message('/help');
    update.message.from.language_code=code;
    update.message.message_id=100+answers.length;
    update.message.date=123456;
    const id=update.message.message_id;
    const command=async text=>{update.message.text=text;await handler(update);return answers.at(-1);};
    const help=await command('/help');
    assert.match(help,/Голос и ИИ|Voice & AI|Voix et IA/);
    assert.doesNotMatch(help,/OpenRouter|Deepgram/i);
    assert.ok((await command('/reminders')).includes(empty));
    assert.match(await command('/remind'),/\/remind 15m /);
    assert.ok((await command(phrase)).includes(added));
    assert.equal(store.reminders(9,8)[0].due,123456000+7200000);
    assert.match(await command('/reminders'),new RegExp('#'+id+' '));
    assert.equal(await command('/cancel '+id),removed);
    assert.equal(store.reminders(9,8).length,0);
  }
  await handler(message('/ai_on@OtherBot'));
  assert.equal(store.byBot(9).consent,0);
});
test('ограничение Telegram переживает перезапуск менеджера и не маскируется свежей отметкой времени',t=>{
 const {store,dir}=fixture(t);
 store.heartbeat('ManagerTestBot');assert.equal(store.online(),'ManagerTestBot');
 store.noteLimit({status:503,retryAfter:200});assert.equal(store.retryAt(),undefined);
 const start=Date.now();
 store.noteLimit({status:429,retryAfter:120});
 const retryAt=store.retryAt();assert.ok(retryAt>=start+121000);
 store.noteLimit({status:429,retryAfter:15});assert.equal(store.retryAt(),retryAt);
 const other=assistantStore(80,dir);
 try{
   assert.equal(other.retryAt(),retryAt);other.heartbeat('ManagerTestBot');assert.equal(other.online(),undefined);
 }finally{other.close();}
});
test('привязка требует заявки владельца, запрос повторяется с той же ссылкой, файл закрыт',t=>{
 const {store,dir}=fixture(t);
 assert.equal(store.accept(event(8,9)),false);
 assert.equal(store.prepare(8),store.prepare(8));
 assert.equal(store.accept(event(8,9)),true);
 assert.equal(statSync(join(dir,'assistants','80','accounts.sqlite')).mode&0o077,0);
});
test('передача личного бота стирает привязку и согласие прежнего владельца',t=>{
 const {store}=fixture(t);
 store.prepare(8);store.accept(event(8,9));store.consent(8,9,true);
 assert.equal(store.accept(event(10,9)),false);assert.equal(store.byOwner(8),undefined);
 store.prepare(10);assert.ok(store.accept(event(10,9)));assert.equal(store.byOwner(10).consent,0);
});
test('отзыв удаляет заявку, смещения опроса монотонны и раздельны',t=>{
 const {store}=fixture(t);store.prepare(8);store.revoke(8);
 assert.equal(store.accept(event(8,9)),false);
 store.advance(80,14);store.advance(80,7);assert.equal(store.offset(80),14);assert.equal(store.offset(9),0);
});
test('личный ассистент игнорирует посторонних и требует согласие перед передачей в модель',async t=>{
 const {store}=fixture(t);store.prepare(8);store.accept(event(8,9));
 const calls=[],sent=[];
 const handle=personalAssistant({store,owner:8,bot:9,send:async(_,text)=>sent.push(text),ask:async(text,h)=>{calls.push([text,h.length]);return 'ответ';}});
 await handle(message('личное',14));assert.deepEqual(sent,[]);
 await handle(message('без согласия'));assert.equal(calls.length,0);
 await handle(message('/ai_on'));await handle(message('один'));await handle(message('два'));
 await handle(message('/forget'));await handle(message('три'));await handle(message('/ai_off'));await handle(message('четыре'));
 assert.deepEqual(calls,[['один',0],['два',2],['три',0]]);
});
test('запрошенный до отзыва ответ не доставляется после отключения',async t=>{
 const {store}=fixture(t);store.prepare(8);store.accept(event(8,9));store.consent(8,9,true);
 const task=Promise.withResolvers(),out=[];
 const handle=personalAssistant({store,owner:8,bot:9,ask:()=>task.promise,send:async(_,text)=>out.push(text)});
 const pending=handle(message('вопрос'));store.revoke(8);task.resolve('ответ');await pending;
 assert.deepEqual(out,[]);
});
test('маршрутизация допускает только бесплатные модели и не передаёт посторонние роли',async()=>{
 assert.throws(()=>freeModels('vendor/paid'));
 let options;
 const answer=await askAssistant('вопрос',[{role:'developer',content:'чужая роль'}],{key:'unit-test',models:'sample/small:free,sample/small:free',fetch:async(url,opts)=>{
   assert.equal(new URL(url).hostname,'openrouter.ai');options=JSON.parse(opts.body);
   return Response.json({choices:[{message:{content:'да'}}]});
 }});
 assert.equal(answer,'да');assert.deepEqual(options.models,['sample/small:free','openrouter/free']);
 assert.equal(options.messages.length,2);assert.equal(options.provider.data_collection,'deny');
});
test('исчерпанная квота и пустой ответ оставляют пользователю понятную ошибку', async()=>{
 const query=(data,status=200)=>askAssistant('тест',[],{key:'unit-test',fetch:async()=>Response.json(data,{status})});
 await assert.rejects(query({error:{code:429}},429),/Лимит/);
 await assert.rejects(query({choices:[]}),/не вернула текст/);
});

test('пересылка команды не даёт согласие на AI и не ставит напоминание от имени владельца',async t=>{
  const {store}=fixture(t);store.prepare(8);store.accept(event(8,9));
  const handler = personalAssistant({store,bot:9,owner:8,send:async()=>{},ask:()=>assert.fail('Пересылка не уходит в AI')});
  for(const text of ['/ai_on','/remind 5m Текст']){
    const update=message(text);update.message.message_id=101;update.message.forward_origin={type:'user'};
    await handler(update);
  }
  assert.equal(store.byBot(9).consent,0);
  assert.deepEqual(store.reminders(9,8),[]);
});

test('напоминание живёт после перезапуска, повтор доставки команды и параллельная выдача дают одно уведомление',async t=>{
  const {store,dir}=fixture(t);store.prepare(8);store.accept(event(8,9));
  const {deliverReminder}=await import('./reminders.mjs');
  const now=Date.now(),sent=[];
  const handler=personalAssistant({store,bot:9,owner:8,send:async()=>{},ask:()=>assert.fail('Для напоминания не нужен AI')});
  const update=message('напомни через 2 минуты Принести ключи');update.message.message_id=101;update.message.date=Math.floor(now/1000);
  await handler(update);await handler(update);
  assert.equal(store.reminders(9,8).length,1);
  const second=assistantStore(80,dir);
  try{
    const args={bot:9,owner:8,send:async(id,text)=>sent.push([id,text])};
    assert.equal(await deliverReminder({...args,store:second,now}),false);
    const after=now+120001;
    await Promise.all([deliverReminder({...args,store,now:after}),deliverReminder({...args,store:second,now:after})]);
    assert.deepEqual(sent,[[8,'⏰ Принести ключи']]);
    await handler(update);assert.deepEqual(second.reminders(9,8),[]);
  }finally{second.close();}
});

test('звук напоминаний и сводок по местным часам учитывает полночь, повтор часа и время фактической повторной отправки',async t=>{
  const {store,dir}=fixture(t);store.prepare(8);store.accept(event(8,9));
  const settings={enabled:true,start:'22:00',end:'02:30',zone:'Europe/Paris'};
  assert.equal(store.quietHours(9,8).enabled,false);
  store.setQuietHours(9,8,settings);
  assert.throws(()=>store.setQuietHours(9,8,{...settings,end:'22:00'}));
  assert.throws(()=>store.setQuietHours(9,8,{...settings,zone:'Unknown/Place'}));
  assert.throws(()=>store.setQuietHours(9,18,settings));
  const restarted=assistantStore(80,dir);t.after(()=>restarted.close());
  assert.deepEqual(restarted.quietHours(9,8),{bot:9,...settings});
  const {deliverReminder}=await import('./reminders.mjs');
  let source=1;
  async function check(iso,expected,summary=false){
    const now=Date.parse(iso),id=source++*(summary?-1:1);
    store.scheduleReminder(9,8,id,{due:now,text:'Тест'});
    let delivery;
    assert.ok(await deliverReminder({store:restarted,bot:9,owner:8,now,send:async(owner,text,signal,silent)=>{delivery={owner,text,silent};}}));
    assert.deepEqual(delivery,{owner:8,text:summary?'Тест':'⏰ Тест',silent:expected});
  }
  await check('2026-10-24T19:59Z',false);
  await check('2026-10-24T20:00Z',true);
  await check('2026-10-25T00:15Z',true,true);
  await check('2026-10-25T01:15Z',true,true);
  await check('2026-10-25T01:30Z',false);
  store.setQuietHours(9,8,{...settings,start:'12:00',end:'13:00'});
  const now=Date.parse('2026-10-25T11:59:50Z'),attempts=[];
  store.scheduleReminder(9,8,200,{due:now,text:'На границе'});
  const send=async(_owner,_text,_signal,silent)=>{
    attempts.push(silent);
    if(attempts.length===1)throw Object.assign(Error(),{status:429,retryAfter:20});
  };
  await deliverReminder({store,bot:9,owner:8,now,send});
  await deliverReminder({store:restarted,bot:9,owner:8,now:now+22000,send});
  assert.deepEqual(attempts,[true,false]);
  store.setQuietHours(9,8,{...settings,enabled:false});
  await check('2026-10-25T01:15Z',false);
  store.revoke(8);store.prepare(18);store.accept(event(18,9));
  assert.equal(store.quietHours(9,18).zone,null);
});

test('ограничение Telegram откладывает уведомление до Retry-After; при неясном исходе его не отправляют повторно',async t=>{
  const {store}=fixture(t);store.prepare(8);store.accept(event(8,9));
  const {deliverReminder}=await import('./reminders.mjs');
  const now=Date.now(),args={store,bot:9,owner:8,now};
  store.scheduleReminder(9,8,11,{text:'Тест',due:now});
  const limited=()=>{throw Object.assign(Error(),{status:429,retryAfter:20});};
  await deliverReminder({...args,send:limited});
  assert.ok(store.nextReminder(9,8)>=now+20000);
  assert.equal(await deliverReminder({...args,now:now+19000,send:limited}),false);
  await deliverReminder({...args,now:now+22000,send:()=>{throw Error('таймаут');}});
  assert.equal(store.reminders(9,8)[0].status,'uncertain');
  assert.equal(await deliverReminder({...args,now:now+95000,send:()=>assert.fail()}),false);
  assert.equal(store.cancelReminder(9,8,11),true);
});
test('отзыв, передача, отмена и прерванная выдача сохраняют изоляцию адресатов',async t=>{
  const {store}=fixture(t);store.prepare(8);store.accept(event(8,9));
  const now=Date.now();
  store.scheduleReminder(9,8,3,{text:'а',due:now});
  assert.equal(store.cancelReminder(9,17,3),false);
  assert.equal(store.claimReminder(9,8,now).source,3);
  assert.equal(store.claimReminder(9,8,now+70000),undefined);
  assert.equal(store.reminders(9,8)[0].status,'uncertain');
  store.prepare(17);store.accept(event(17,9));
  assert.equal(store.reminders(9,8).length,0);
  store.scheduleReminder(9,8,4,{text:'чужая запись',due:now});
  assert.equal(store.reminders(9,8).length,0);
  store.scheduleReminder(9,17,3,{text:'б',due:now});
  store.revoke(17);assert.deepEqual(store.reminders(9,17),[]);
});
