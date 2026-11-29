import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {audioNote,getAudioMessage,markAudioPlayed} from './media.mjs';
import {hudModel} from './src/hud.js';

test('Точка исходящей записи в личном чате следует за отметкой собеседника',()=>{
  const audio={kind:'voice',key:'18',duration:4,unread:true};
  const state={view:{name:'feed'},stage:'ready',active:'42',chatDirectory:true,hiddenKeyboards:new Map(),
    messages:[{id:3,out:true,text:'',buttons:[],audio}],playedNotes:new Set(['3:18'])};
  const pending=kind=>hudModel({...state,peer:{name:'Тест',kind}}).chat.messages[0].audio.unread;
  for(const type of ['voice','round']){
    audio.kind=type;audio.unread=true;
    assert.equal(pending('user'),true);
    for(const kind of ['saved','bot','channel','group'])assert.equal(pending(kind),false);
    delete audio.unread;assert.equal(pending('user'),false);
  }
});

test('Прослушивание подтверждается в нужном типе диалога только для входящих непрослушанных записей',async()=>{
  const received=[];
  const client={invoke:async request=>{received.push(request);return true;}};
  const message={id:38,out:false,mediaUnread:true,peerId:new Api.PeerUser({userId:19n})};
  assert.equal(await markAudioPlayed(client,{},message),true);
  assert.ok(received[0] instanceof Api.messages.ReadMessageContents);assert.deepEqual(received[0].id,[38]);
  const channel=new Api.InputPeerChannel({channelId:104n,accessHash:90n});
  message.peerId=new Api.PeerChannel({channelId:104n});
  assert.equal(await markAudioPlayed(client,{peer:channel},message),true);
  assert.ok(received[1] instanceof Api.channels.ReadMessageContents);
  assert.equal(received[1].channel.channelId,104n);assert.deepEqual(received[1].id,[38]);
  assert.equal(await markAudioPlayed(client,{}, {...message,out:true}),false);
  assert.equal(await markAudioPlayed(client,{}, {...message,mediaUnread:false}),false);
  assert.equal(received.length,2);
});

test('При подтверждении сверяются номер сообщения, документ, тема и доступность записи',async()=>{
  const peer=new Api.PeerChannel({channelId:32n}),entry={peer,row:{id:'-10032'},topic:63};
  const m=new Api.Message({id:70,peerId:peer,message:'',mediaUnread:true,replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:63}),
    media:new Api.MessageMediaDocument({document:new Api.Document({id:89n,attributes:[new Api.DocumentAttributeAudio({voice:true,duration:9})]})})});
  const client={getMessages:async()=>[m]};
  assert.ok(audioNote(m).unread);assert.equal(await getAudioMessage(client,entry,70,'89'),m);
  assert.equal(await getAudioMessage(client,entry,71,'89'),null);
  assert.equal(await getAudioMessage(client,entry,70,'90'),null);
  assert.equal(await getAudioMessage(client,{...entry,topic:64},70,'89'),null);
  m.media.ttlSeconds=5;assert.equal(await getAudioMessage(client,entry,70,'89'),null);
});
