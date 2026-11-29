import assert from 'node:assert/strict';
import test from 'node:test';
import {Api,utils} from 'teleproto';
import {TelegramSession} from './telegram.mjs';
import {messageActionView} from './src/message-actions.js';

const peer=new Api.InputPeerChannel({channelId:12n,accessHash:30n});
const chatId=utils.getPeerId(peer).toString();
const original=id=>new Api.Message({id,peerId:new Api.PeerChannel({channelId:12n}),message:'Question',
  replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:5})});
const pcm=Buffer.alloc(32000),requestId='ab'.repeat(16);
function fixture(){
  const session=new TelegramSession(),uploads=[],sent=[];
  const entry={peer,row:{id:chatId,canVoice:true}};
  const topic={...entry,topic:5};
  entry.topics=new Map([[5,topic],[1,{...entry,topic:1}]]);
  const messages=[original(28),original(29)];
  session.stage='ready';session.ownerId=45;
  session.dialogs={entries:new Map([[chatId,entry]]),invalidate(){}};
  session.client={
    getMessages:async(_,opts)=>opts.ids.map(id=>messages.find(m=>m.id===id)),
    uploadFile:async({file})=>{
      const bytes=Buffer.from(await file.arrayBuffer());
      assert.equal(bytes.toString('ascii',0,4),'OggS');uploads.push(bytes);
      return new Api.InputFile({id:29n,name:file.name,parts:1,md5Checksum:''});
    },
    invoke:async rpc=>{
      assert.ok(rpc instanceof Api.messages.SendMedia && rpc.getBytes().length);
      sent.push(rpc);
      if(sent.filter(m=>String(m.randomId)===String(rpc.randomId)).length>1)throw {errorMessage:'RANDOM_ID_DUPLICATE'};
    },
  };
  return {session,topic,entry,uploads,sent,messages};
}
test('голосовой ответ сохраняет реплику, тему, черновик и идентичность при повторе',async()=>{
  const {session,sent}=fixture();
  const send=(id,key,data=pcm)=>session.sendVoice(chatId,data,5,id,key);
  await send(28,requestId);await send(28,requestId);
  const first=sent[0];
  assert.deepEqual([first.replyTo.replyToMsgId,first.replyTo.topMsgId],[28,5]);
  assert.equal(String(first.randomId),String(sent[1].randomId));assert.equal(first.clearDraft,false);
  assert.equal(first.media.mimeType,'audio/ogg');assert.equal(first.media.attributes[0].voice,true);
  assert.equal(first.media.attributes[0].waveform.length,63);
  await send(28,'cd'.repeat(16));await send(29,requestId);await send(28,requestId,Buffer.alloc(32000,30));
  await send(undefined,requestId);
  assert.equal(sent[5].replyTo.replyToMsgId,5);
  await session.sendVoice(chatId,pcm,1);
  assert.equal(sent[6].replyTo,undefined);
  assert.equal(new Set(sent.map(m=>String(m.randomId))).size,6);
});
test('источник проверяется в чате и теме до кодирования или загрузки голосового',async()=>{
  const {session,topic,messages,uploads,sent}=fixture();
  const send=(id,key=requestId)=>session.sendVoice(chatId,pcm,5,id,key);
  await assert.rejects(send(28,'invalid'),{status:400});
  for(const id of [0,-1,3.5])await assert.rejects(send(id),{status:400});
  await assert.rejects(send(30),{status:409});
  messages[0].replyTo.replyToMsgId=17;await assert.rejects(send(28),{status:409});
  messages[1].peerId=new Api.PeerChannel({channelId:14n});await assert.rejects(send(29),{status:409});
  topic.closed=true;await assert.rejects(send(undefined),{status:403});
  topic.closed=false;topic.row.canVoice=false;await assert.rejects(send(undefined),{status:403});
  assert.equal(uploads.length+sent.length,0);
});
test('действие голосового ответа учитывает права, тему и число выбранных сообщений',()=>{
  const message={id:81,text:'Question'},peer={kind:'group',canVoice:true};
  const action=(messages,closed=false)=>messageActionView({name:'messageActions',messages,closed},peer).actions.find(a=>a.action==='voiceReply');
  const order=canVoice=>messageActionView({name:'messageActions',messages:[{...message,canReact:true}],hasItems:true},
    {...peer,canVoice,canSend:true}).actions.map(a=>a.action);
  assert.deepEqual(order(true).slice(0,3),['voiceReply','replyMessage','reactionPicker']);
  assert.equal(order(false)[0],'replyMessage');
  assert.equal(action([message]).value,81);
  assert.equal(action([message],true),undefined);assert.equal(action([message,message]),undefined);
  assert.equal(action([{...message,service:true}]),undefined);
  peer.canVoice=false;assert.equal(action([message]),undefined);
});
