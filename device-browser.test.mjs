import assert from 'node:assert/strict';
import test from 'node:test';
import {generateKeyPairSync,sign} from 'node:crypto';
import {Api} from 'teleproto';
import {deviceBrowserSessions,verifyMiniAppLaunch} from './device-browser.mjs';
import {createDeviceBrowser} from './src/device-browser.js';

test('Telegram initials must be recent and signed by the specified bot launch',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const fields={auth_date:'1700000000',query_id:'test',user:'{"id":11}'};
  const canonical='9:WebAppData\n'+Object.entries(fields).map(([key,value])=>key+'='+value).join('\n');
  const signature=sign(null,Buffer.from(canonical),privateKey).toString('base64url');
  const data=new URLSearchParams({...fields,signature,hash:'test'});
  const launch=new URL('https://example.test/workshop');
  launch.hash=new URLSearchParams({tgWebAppData:'\n'+data.toString()}).toString();
  assert.equal(verifyMiniAppLaunch(launch,'9',1700000005,publicKey),false);
  launch.hash=new URLSearchParams({tgWebAppData:data.toString()}).toString();
  assert.equal(verifyMiniAppLaunch(launch,'9',1700000005,publicKey),true);
  assert.equal(verifyMiniAppLaunch(launch,'8',1700000005,publicKey),false);
  assert.equal(verifyMiniAppLaunch(launch,'9',1700000300,publicKey),false);
});

test('device browser relay uses a separate window ID and bounds the number of readers',async ()=>{
  let serial=0;
  const serve=deviceBrowserSessions(()=>{
    const id=String(++serial);
    return {
      page:{isClosed:()=>false},
      async open(url,options){return {id,url,mini:options.mini};},
      async act(action){return action==='close'?{closed:true}:{id,action};},
    };
  },1);
  await assert.rejects(serve({action:'open',url:'file:///tmp/test',mini:false}),{status:400});
  await assert.rejects(serve({action:'open',url:'https://example.test/#tgWebAppData=fake',mini:true,botId:'9'}),{status:403});
  const frame=await serve({action:'open',url:'https://example.test/',mini:false});
  await assert.rejects(serve({action:'open',url:'https://example.test/',mini:false}),{status:429});
  await assert.rejects(serve({action:'next',id:'other'}),{status:409});
  assert.equal((await serve({action:'next',id:frame.id})).action,'next');
  assert.equal((await serve({action:'close',id:frame.id})).closed,true);
  assert.equal((await serve({action:'open',url:'https://example.test/',mini:false})).id,'2');
});

test('device requests the Mini App from Telegram and sends only the short-lived launch link',async ()=>{
  const url='https://example.test/mini',events=[];
  const chat={input:new Api.InputPeerUser({userId:8n,accessHash:90n}),
    entity:new Api.User({id:8n,accessHash:90n,bot:true}),row:{kind:'bot'}};
  const client={async invoke(rpc){events.push(rpc.className);return {url};}};
  const browser=createDeviceBrowser('https://g2.test',async (path,options)=>{
    assert.equal(path,'https://g2.test/api/device/browser');
    assert.equal(options.credentials,'omit');
    assert.deepEqual(options.headers,{'Content-Type':'application/json'});
    const data=JSON.parse(options.body);events.push(data);
    return Response.json(data.action==='close'?{closed:true}:{id:'mini',mini:true});
  });
  assert.ok((await browser.open(client,chat,undefined,'main')).web.mini);
  await browser.act({id:'mini',action:'close'});
  assert.deepEqual(events,['messages.RequestMainWebView',{action:'open',url,mini:true,botId:'8'},{id:'mini',action:'close'}]);
});
