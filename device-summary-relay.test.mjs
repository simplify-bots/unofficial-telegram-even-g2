import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {createLocalPreviewApi} from './src/local-preview-api.js';
import {deviceSummaryPath,hostedDeviceSummary,openRouterMode,validateSummaryPayload} from './src/device-summary-relay.js';
import {catchUpAttestation,digestAttestation} from './src/catch-up-ranges.js';

test('direct catch-up and multichat digest require confirmation and honor the selected OpenRouter route',async t=>{
  const now=1700000000;
  const owner='70001',account={id:owner};
  const values=new Map();
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)}});
  t.after(()=>previous?Object.defineProperty(globalThis,'localStorage',previous):delete globalThis.localStorage);
  const groups=[8n,9n].map(id=>new Api.Chat({id,title:'Project '+id}));
  const calls=[];
  const client={
    async getInputEntity(){return new Api.InputPeerSelf();},
    async getDialogFilters(){return {filters:[]};},
    async *iterDialogs({folder}){
      if(folder===0)for(const chat of groups)yield {id:-chat.id,inputEntity:new Api.InputPeerChat({chatId:chat.id}),entity:chat,date:now};
    },
    getEntity:async input=>groups.find(group=>group.id===input.chatId),
    async getMessages(input){
      return [new Api.Message({id:900017,date:now-120,peerId:new Api.PeerChat({chatId:input.chatId}),
        fromId:new Api.PeerUser({userId:BigInt(owner)}),out:true,message:'Decision '+input.chatId})];
    }
  };
  const session={account,authorized:()=>client};
  const api=createLocalPreviewApi({session,clock:()=>now,readKey:()=> 'synthetic-personal-key',
    summary:async args=>{
      assert.equal(await args.authorize(),true);
      assert.equal(args.credentials().key,'synthetic-personal-key');
      calls.push(['direct',args.window.rows.map(row=>row.text)]);
      return {status:'ready',summary:'Local-key route'};
    },
    hostedSummary:args=>hostedDeviceSummary(async(path,options)=>{
      assert.equal(path,deviceSummaryPath);
      assert.ok(!options.body.includes(owner));
      assert.ok(!options.body.includes('900017'));
      assert.ok(!options.body.includes('synthetic-personal-key'));
      const {window,viewer,discussions}=validateSummaryPayload(JSON.parse(options.body));
      assert.ok(window.rows.every(row=>row.author===viewer));
      calls.push(['app',window.rows.map(row=>row.text),discussions?.map(row=>row.title)]);
      return Response.json({status:'ready',summary:'App-key route'});
    },args),
  });
  const post=async(path,body)=>{
    const response=await api.request(path,{method:'POST',body:JSON.stringify(body)});
    return [response.status,await response.json()];
  };
  assert.equal((await api.request('/api/chats')).status,200);
  const input={minutes:60,language:'en',zone:'UTC'};
  const path='/api/chats/-8/catch-up';
  const [ok,one]=await post(path,input);
  assert.equal(ok,200);
  assert.equal(one.status,'confirm');
  const approved={...input,confirmation:one.confirmation,attestation:catchUpAttestation};
  assert.deepEqual(calls,[]);
  assert.equal((await post(path,approved))[1].summary,'Local-key route');
  const [,review]=await post(path,input);
  values.set(openRouterMode(owner),'app');
  assert.equal((await post(path,{...approved,confirmation:review.confirmation}))[0],409);
  const [,relayReview]=await post(path,input);
  assert.equal(relayReview.provider,'app');
  assert.equal((await post(path,{...approved,confirmation:relayReview.confirmation}))[1].summary,'App-key route');
  const list='/api/digest';
  for(const id of ['-8','-9'])assert.equal((await post(list,{action:'select',id,selected:true}))[0],200);
  const report={...input,action:'report'};
  const [,digest]=await post(list,report);
  assert.equal(digest.status,'confirm');
  assert.equal(digest.rows.length,2);
  const [status,result]=await post(list,{...report,confirmation:digest.confirmation,attestation:digestAttestation});
  assert.equal(status,200);
  assert.equal(result.summary,'App-key route');
  assert.deepEqual(calls,[['direct',['Decision 8']],['app',['Decision 8'],undefined],['app',['Decision 8','Decision 9'],['Project 8','Project 9']]]);
});
