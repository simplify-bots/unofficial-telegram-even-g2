import assert from 'node:assert/strict';
import test from 'node:test';
import {publicDeviceTelegramCredentials} from './device-telegram-config.mjs';
import {createLocalPreviewApi,fetchDeviceTelegramCredentials,requestDeviceTelegramCredentials} from './src/local-preview-api.js';

const app = {apiId:12345,apiHash:'ab'.repeat(16)};
const own = {apiId:23456,apiHash:'cd'.repeat(16)};
const appEnv = {BOT_DIALOG_DEVICE_TELEGRAM_API_ID:String(app.apiId),BOT_DIALOG_DEVICE_TELEGRAM_API_HASH:app.apiHash};

test('publishes the dedicated client pair only and rejects reuse of a standard sign-in credential',()=>{
  const serverEnv={TELEGRAM_API_ID:String(own.apiId),TELEGRAM_API_HASH:own.apiHash};
  const readServer=()=>own;
  assert.equal(publicDeviceTelegramCredentials(serverEnv,readServer),null);
  assert.equal(publicDeviceTelegramCredentials({...appEnv,BOT_DIALOG_DEVICE_TELEGRAM_API_HASH:''},readServer),null);
  assert.deepEqual(publicDeviceTelegramCredentials({...serverEnv,...appEnv},readServer),app);
  assert.equal(publicDeviceTelegramCredentials({...appEnv,BOT_DIALOG_DEVICE_TELEGRAM_API_ID:String(own.apiId)},readServer),null);
  assert.equal(publicDeviceTelegramCredentials({...appEnv,BOT_DIALOG_DEVICE_TELEGRAM_API_HASH:own.apiHash.toUpperCase()},readServer),null);
});

test('loads the designated pair without cookies and falls back to personal entry when configuration is unavailable',async ()=>{
  const origin='https://example.test';
  assert.deepEqual(await fetchDeviceTelegramCredentials(origin,async (url,options)=>{
    assert.equal(url,origin+'/api/device/telegram-config');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.equal(options.body,undefined);
    return Response.json({credentials:app});
  }),app);
  assert.equal(await fetchDeviceTelegramCredentials(origin,async ()=>Response.json({credentials:{...app,apiHash:'bad'}})),null);
  assert.equal(await fetchDeviceTelegramCredentials(origin,async ()=>{throw Error('offline');}),null);
});

test('packaged login waits for explicit action, retries a failed request and reuses the successful pair',async ()=>{
  let requests=0,phoneInput,qrInput;
  const session={stage:'phone',async bootstrap(){},async requestCode(input){phoneInput=input;},async signInWithQr(input){qrInput=input;}};
  const client=createLocalPreviewApi({session,loadCredentials:signal=>requestDeviceTelegramCredentials('https://example.test',
    async ()=>++requests===1 ? new Response('',{status:503}) : Response.json({credentials:app}),signal)});
  assert.equal((await (await client.request('/api/session')).json()).needsCredentials,false);
  assert.equal(requests,0);
  await assert.rejects(client.signInWithQr(own,{}),{status:503});
  assert.equal(qrInput,undefined);
  assert.equal(client.visibleState().needsCredentials,false);
  const phone='+33612345678';
  const result=await client.request('/api/auth/start',{method:'POST',body:JSON.stringify({phone,...own})});
  assert.equal(result.status,200);
  assert.deepEqual(phoneInput,{phone,...app});
  await client.signInWithQr(own,{});
  assert.deepEqual(qrInput,app);
  assert.equal(requests,2);
});

test('cancelled QR never starts Telegram and a self-hosted empty configuration allows manual setup',async ()=>{
  let calls=0;
  const session={stage:'phone',async signInWithQr(){calls++;}};
  const controller=new AbortController();
  const client=createLocalPreviewApi({session,loadCredentials:async signal=>{
    if(signal){controller.abort();return app;}
    return null;
  }});
  await assert.rejects(client.signInWithQr(own,{signal:controller.signal}),{name:'AbortError'});
  assert.equal(calls,0);
  await assert.rejects(client.signInWithQr(own,{}),{status:400});
  assert.equal(client.visibleState().needsCredentials,true);
  await client.signInWithQr(own,{});
  assert.equal(calls,1);
});

for (const appCredentials of [null,app]) {
  test(appCredentials?'configured QR and phone login use the app pair':'fresh checkouts ask for a personal app pair',async ()=>{
    let phoneInput, qrInput;
    const session={stage:'phone',async bootstrap(){},async requestCode(input){phoneInput=input;},async signInWithQr(input){qrInput=input;}};
    const client=createLocalPreviewApi({session,appCredentials});
    const state=await (await client.request('/api/session')).json();
    assert.equal(state.needsCredentials,!appCredentials);
    assert.equal(state.credentials,undefined);
    const phone='+33612345678';
    const result=await client.request('/api/auth/start',{method:'POST',body:JSON.stringify({phone,...own})});
    assert.equal(result.status,200);
    assert.deepEqual(phoneInput,{phone,...(appCredentials || own)});
    await client.signInWithQr(own,{});
    assert.deepEqual(qrInput,appCredentials || own);
  });
}
