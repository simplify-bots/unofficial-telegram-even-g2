import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {telegramTranscript} from './media.mjs';
import {readTranscriptStream} from './src/transcript-stream.js';

test('пустой окончательный ответ Telegram означает отсутствие речи, в том числе после промежуточных слов',async()=>{
  const peer=new Api.PeerUser({userId:11n}),entry={peer,row:{id:'11'}},signal=new AbortController().signal;
  const final={text:'  ',transcriptionId:17n};
  let receive;
  const client={addEventHandler(handler){receive=handler;},removeEventHandler(){receive=null;},invoke:async()=>final};
  assert.deepEqual(await telegramTranscript(client,entry,12,signal),{noSpeech:true});
  const partial=Promise.withResolvers();
  client.invoke=async()=>({text:'Начало',pending:true,transcriptionId:17n});
  const job=telegramTranscript(client,entry,12,signal,{reportPending:true,onPartial:partial.resolve});
  assert.equal(await partial.promise,'Начало');
  receive({peer,msgId:12,...final});
  assert.deepEqual(await job,{noSpeech:true});
  assert.equal(receive,null);
  client.invoke=async()=>({transcriptionId:17n});
  await assert.rejects(telegramTranscript(client,entry,12,signal),/Некорректный ответ/);
});

test('пустой промежуточный ответ по истечении ожидания остаётся в обработке',async t=>{
  const timer=new AbortController(),signal=new AbortController().signal;
  t.mock.method(AbortSignal,'timeout',()=>timer.signal);
  const peer=new Api.PeerUser({userId:11n}),started=Promise.withResolvers();
  const client={addEventHandler(){},removeEventHandler(){},invoke:async()=>({text:'',pending:true,transcriptionId:17n})};
  const job=telegramTranscript(client,{peer,row:{id:'11'}},12,signal,{reportPending:true,onPartial:started.resolve});
  assert.equal(await started.promise,'');
  timer.abort(new DOMException('Timeout','TimeoutError'));
  assert.deepEqual(await job,{pending:true});
});

test('первые слова приходят до завершения, обновления соседней записи и другого задания изолированы', async () => {
  const peer=new Api.PeerUser({userId:11n}), first=Promise.withResolvers();
  const entry={peer,row:{id:'11'}};
  const progress=[];
  let receive, removed=0, requests=0;
  const client={addEventHandler(handler){receive=handler;}, removeEventHandler(handler){assert.equal(handler,receive);removed++;},
    invoke(){requests++;return first.promise;}};
  const send=(text, extras={})=>receive({peer,msgId:12,transcriptionId:17n,text,pending:true,...extras});
  const started=Promise.withResolvers();
  const job=telegramTranscript(client,entry,12,new AbortController().signal,{
    onPartial(text){progress.push(text);started.resolve();},
  });
  send('Другая запись',{msgId:13});
  send('Чужой чат',{peer:new Api.PeerUser({userId:10n})});
  send('Старое задание',{transcriptionId:19n});
  send('Уже работаем');
  first.resolve({pending:true,text:'Уже',transcriptionId:17n});
  await started.promise;
  send('Уже работаем');
  send('Уже работаем вместе');
  send('Готово.',{pending:false});
  send('Устаревший фрагмент');
  assert.deepEqual(await job,{text:'Готово.'});
  assert.deepEqual(progress,['Уже','Уже работаем','Уже работаем вместе']);
  assert.equal(requests,1);assert.equal(removed,1);
});

test('оборванный поток не принимает промежуточные слова за готовую расшифровку', async () => {
  const data = new TextEncoder().encode('{"partial":"Завтра"}\n{"partial":"Завтра днём"}\n{"done":true,"text":"Завтра днём."}\n');
  function stream(bytes) {
    return new Response(new ReadableStream({start(controller){
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    }}));
  }
  const partial=[];
  const result=await readTranscriptStream(stream(data),t=>partial.push(t));
  assert.deepEqual(partial,['Завтра','Завтра днём']);assert.equal(result.text,'Завтра днём.');
  await assert.rejects(readTranscriptStream(stream(data.slice(0,-3)),()=>{}),/подключиться/);
  await assert.rejects(readTranscriptStream(new Response('{"done":true,"error":"Нет текста"}\n'),()=>{}),/Нет текста/);
});

test('закрытая запись освобождает обработчик, даже если первый ответ Telegram ещё не пришёл', async () => {
  const rpc=Promise.withResolvers(), controller=new AbortController();
  const peer=new Api.PeerUser({userId:11n});
  let detached=false;
  const client={invoke:()=>rpc.promise,addEventHandler(){},removeEventHandler(){detached=true;}};
  const job=telegramTranscript(client,{peer,row:{id:'11'}},12,controller.signal);
  controller.abort();
  await assert.rejects(job,{name:'AbortError'});
  assert.equal(detached,true);
  rpc.resolve({pending:false,text:'Поздний ответ',transcriptionId:1n});
});
