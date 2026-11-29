import assert from 'node:assert/strict';
import test from 'node:test';
import {glassesMicrophone} from './src/microphone.js';

test('отмена до открытия микрофона не запускает захват позже',async()=>{
  const calls=[];
  const mic=glassesMicrophone(()=>({audioControl:async open=>{calls.push(open);return true;}}),()=>{},()=>{});
  try {
    const starting=mic.start();
    const stopping=mic.stop();
    await assert.rejects(starting,/остановлена/);
    await stopping;
    assert.deepEqual(calls,[]);
  } finally {await mic.stop();}
});

test('запоздалый звук предыдущей записи не попадает в следующую',async()=>{
  const closing=Promise.withResolvers();
  const mic=glassesMicrophone(()=>({audioControl:async open=>open || closing.promise}),()=>{},()=>{});
  await mic.start();
  mic.receive({audioPcm:Uint8Array.of(1,2)});
  const first=mic.stop(),second=mic.start();
  mic.receive({audioPcm:Uint8Array.of(3,4)});
  closing.resolve(true);await second;
  mic.receive({audioPcm:Uint8Array.of(5,6)});
  const next=await mic.stop();
  assert.deepEqual(new Uint8Array(await (await first).arrayBuffer()),Uint8Array.of(1,2));
  assert.deepEqual(new Uint8Array(await next.arrayBuffer()),Uint8Array.of(5,6));
});

test('новая запись ждёт закрытия предыдущей и может быть отменена в очереди',async()=>{
  const closing=Promise.withResolvers(),calls=[];
  const mic=glassesMicrophone(()=>({audioControl:async open=>{
    calls.push(open);return open || closing.promise;
  }}),()=>{},()=>{});
  await mic.start();
  const stopped=mic.stop(),queued=mic.start(),cancelled=mic.stop();
  try {
    closing.resolve(true);await stopped;
    await assert.rejects(queued,/остановлена/);await cancelled;
    assert.deepEqual(calls,[true,false]);
    await mic.start();await mic.stop();
    assert.deepEqual(calls,[true,false,true,false]);
  } finally {await mic.stop();}
});
