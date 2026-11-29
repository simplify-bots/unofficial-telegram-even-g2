import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {savedGifs,savedGifContent,saveMessageGif,sendSavedGif} from './saved-gifs.mjs';
import {hudModel} from './src/hud.js';
import {messageActionView} from './src/message-actions.js';

const doc=(id,ref=1)=>new Api.Document({id:BigInt(id),accessHash:99n,fileReference:Buffer.from([ref]),date:1,
  size:20n,dcId:2,mimeType:'video/mp4',attributes:[new Api.DocumentAttributeAnimated({}),new Api.DocumentAttributeVideo({w:96,h:64,duration:2})]});
const entry={peer:new Api.InputPeerChat({chatId:73n}),row:{id:'-73',name:'Studio North',canGif:true,canSend:false},topic:8};
const body={id:'21',requestId:'ac'.repeat(16)};
test('персональная коллекция сохраняет порядок, убирает дубли и обновляет ссылку для просмотра и отправки',async()=>{
  const cache={},calls=[];
  let gifs=[doc(31),doc(21),doc(31)],expired=false;
  const client={invoke:async req=>{
    assert.ok(req.getBytes().length);
    if(req instanceof Api.messages.GetSavedGifs)return {gifs};
    assert.ok(req instanceof Api.messages.SendMedia);calls.push(req);
    if(expired && req.media.id.fileReference[0]===1)throw {errorMessage:'FILE_REFERENCE_0_EXPIRED'};
  },downloadMedia:async media=>Buffer.from(media.fileReference)};
  assert.deepEqual((await savedGifs(client,cache)).map(g=>g.id),['31','21']);
  assert.deepEqual((await savedGifContent(client,cache,'21')).bytes,Buffer.from([1]));
  gifs=[doc(21,2)];expired=true;
  await sendSavedGif(client,entry,99,cache,body);await sendSavedGif(client,entry,99,cache,body);
  assert.equal(calls.length,3);assert.equal(new Set(calls.map(r=>String(r.randomId))).size,1);
  assert.equal(calls[1].media.id.fileReference[0],2);assert.equal(calls[1].replyTo.replyToMsgId,8);assert.equal(calls[1].clearDraft,false);
  const fresh=await savedGifContent(client,cache,'21');assert.equal(fresh.type,'video/mp4');assert.deepEqual(fresh.bytes,Buffer.from([2]));
  await assert.rejects(savedGifContent(client,cache,'31'),{status:404});
  await assert.rejects(sendSavedGif(client,entry,99,{},body),{status:404});
  for(const scope of [{...entry,closed:true},{...entry,row:{canSend:true,canGif:false}}])
    await assert.rejects(sendSavedGif(client,scope,99,cache,body),{status:403});
  await sendSavedGif(client,{...entry,topic:1},99,cache,body);
  assert.equal(calls.at(-1).replyTo,undefined);assert.notEqual(String(calls.at(-1).randomId),String(calls[0].randomId));
});
test('сохранение входящей GIF проверяет документ, тему, скрытие и защиту содержимого',async()=>{
  const media=new Api.MessageMediaDocument({document:doc(21)});
  const message=new Api.Message({id:12,peerId:new Api.PeerChat({chatId:73n}),message:'',media,
    replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:8})});
  let saves=0;
  const client={getMessages:async()=>[message],invoke:async req=>{
    assert.ok(req instanceof Api.messages.SaveGif);assert.ok(req.getBytes().length);assert.equal(String(req.id.id),'21');assert.equal(req.unsave,false);saves++;return true;
  }};
  const save=(target=entry,id='21')=>saveMessageGif(client,target,{messageId:12,id});
  await save();await assert.rejects(save({...entry,topic:13}),{status:404});
  await assert.rejects(save(entry,'22'),{status:403});
  await assert.rejects(save({...entry,row:{...entry.row,protectedContent:true}}),{status:403});
  message.noforwards=true;await assert.rejects(save(),{status:403});message.noforwards=false;
  media.spoiler=true;await assert.rejects(save(),{status:403});media.spoiler=false;
  media.ttlSeconds=10;await assert.rejects(save(),{status:403});assert.equal(saves,1);
});
test('экран GIF показывает адресата и права темы, пустую коллекцию и выбранный документ',()=>{
  const state={stage:'ready',chatDirectory:true,peer:entry.row,topic:{id:8,name:'Планы'},view:{name:'savedGifs',index:0,gifs:[]}};
  assert.equal(hudModel(state).actions.length,1);
  state.view.gifs=[{id:'21',kind:'gif'},{id:'22',kind:'gif'}];state.view.index=1;
  const model=hudModel(state);assert.equal(model.body,'Studio North · Планы');assert.equal(model.image.id,'22');
  const send=()=>hudModel(state).actions.find(a=>a.action==='sendGif');
  assert.equal(send().value,'22');assert.ok(!send().disabled);state.topic.closed=true;assert.ok(send().disabled);
  const message={id:12,visual:{kind:'gif',key:'21'}};
  const action=()=>messageActionView({name:'messageActions',messages:[message]},entry.row).actions.some(a=>a.action==='saveMessageGif');
  assert.ok(action());message.mediaSpoiler=true;assert.ok(!action());message.mediaSpoiler=false;
  message.protectedContent=true;assert.ok(!action());
});
