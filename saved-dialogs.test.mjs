import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {savedDialogs,savedHistory} from './saved-dialogs.mjs';
import {savedSourcesModel} from './src/saved-dialogs.js';

const owner=new Api.User({id:101n,self:true,firstName:'Test'});
const entry={row:{kind:'saved',id:'101'},entity:owner,peer:new Api.InputPeerSelf()};
const user=id=>new Api.PeerUser({userId:BigInt(id)});
const message=(id,source=101,peer=101)=>new Api.Message({id,peerId:user(peer),savedPeerId:source && user(source),date:1000+id,message:'Пример '+id,entities:[]});
const source=(id,index)=>new Api.SavedDialog({pinned:index===0,peer:user(id),topMessage:50-index});

test('Избранное показывает собственный порядок Telegram и продолжает со смещения незакреплённого диалога',async()=>{
  const ids=[101,2666000,...Array.from({length:23},(_,i)=>1000+i)];
  const dialogs=ids.map(source),messages=dialogs.map((row,i)=>message(row.topMessage,ids[i]));
  const requests=[];
  const client={getInputEntity:async id=>new Api.InputPeerUser({userId:id,accessHash:0n}),invoke:async request=>{
    requests.push(request);return requests.length===1 ? new Api.messages.SavedDialogsSlice({count:28,dialogs,messages,users:[owner],chats:[]})
      :new Api.messages.SavedDialogs({dialogs:[],users:[],messages:[],chats:[]});
  }};
  const first=await savedDialogs(client,entry,null);
  assert.deepEqual(first.sources.map(s=>s.id),ids.map(String));assert.ok(first.sources[0].own);assert.ok(first.sources[1].hidden);
  assert.ok(requests[0].offsetPeer instanceof Api.InputPeerEmpty);assert.equal(requests[0].excludePinned,false);
  assert.equal(first.next.id,26);assert.equal((await savedDialogs(client,entry,first.next)).next,null);
  assert.equal(requests[1].excludePinned,true);assert.equal(requests[1].offsetPeer.userId,1022n);
  const model=savedSourcesModel({sources:first.sources,next:first.next},entry.row);
  assert.equal(model.actions[2].label,'Мои заметки');assert.equal(model.actions[3].label,'Скрытый автор');
});
test('сохранённая история проверяет владельца и источник, учитывает старые поля приватных пересылок',async()=>{
  const old=message(11,0);old.fwdFrom=new Api.MessageFwdHeader({date:100,fromName:'Скрыто'});
  const data=[message(15,2666000),message(14,2666000,404),message(13,202),old];
  const client={getInputEntity:async id=>new Api.InputPeerUser({userId:id,accessHash:0n}),invoke:async r=>{
    assert.ok(r instanceof Api.messages.GetSavedHistory);assert.equal(r.peer.userId,2666000n);assert.equal(r.offsetId,19);assert.equal(r.parentPeer,undefined);
    return {messages:data};
  }};
  const result=await savedHistory(client,entry,{source:'2666000',before:19});
  assert.deepEqual(result.messages.map(m=>m.id),[15,11]);assert.equal(result.next,null);
  await assert.rejects(savedDialogs(client,{...entry,entity:{self:false}},null),{status:403});
  await assert.rejects(savedHistory(client,{...entry,topic:1},{source:'2666000'}),{status:403});
  await assert.rejects(savedHistory(client,entry,{source:'everywhere'}),{status:400});
});
test('после страницы из одних закреплений запрашивает первый незакреплённый источник',async()=>{
  const dialogs=Array.from({length:25},(_,i)=>new Api.SavedDialog({pinned:true,peer:user(1000+i),topMessage:i+1}));
  const client={invoke:async r=>r instanceof Api.messages.GetPinnedSavedDialogs ? {dialogs:[...dialogs,new Api.SavedDialog({pinned:true,peer:user(1333),topMessage:90})]}
    :r.excludePinned?{dialogs:[]}:new Api.messages.SavedDialogsSlice({count:33,dialogs,messages:[],users:[],chats:[]})};
  const first=await savedDialogs(client,entry,null);assert.deepEqual(first.next,{unpinned:true});assert.equal(first.sources.length,26);
  assert.deepEqual(await savedDialogs(client,entry,first.next),{sources:[],next:null});
});
