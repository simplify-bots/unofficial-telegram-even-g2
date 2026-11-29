import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {notificationState,changeNotifications,indefinitely} from './chat-notifications.mjs';

function fixture({local=null,parent=null,defaults=null,topic,kind='group'}={}){
  const entry={row:{kind},peer:new Api.InputPeerChannel({channelId:8n,accessHash:1n}),topic};
  const writes=[],reads=[];
  const client={invoke:async rpc=>{
    const type=rpc.peer.className;
    if(rpc instanceof Api.account.GetNotifySettings){
      reads.push(type);
      return {muteUntil:type==='InputNotifyForumTopic' || !topic && type==='InputNotifyPeer'?local:
        type==='InputNotifyPeer'?parent:defaults};
    }
    assert.ok(rpc instanceof Api.account.UpdateNotifySettings);
    assert.equal(rpc.peer.peer,entry.peer);
    assert.equal(rpc.peer.topMsgId,topic);
    assert.equal(rpc.settings.showPreviews,undefined);
    assert.equal(rpc.settings.sound,undefined);
    writes.push(rpc.settings.muteUntil);
    local=rpc.settings.muteUntil;
    return true;
  }};
  return {entry,client,writes,reads};
}

test('тема наследует настройки чата и категории, явное включение звука имеет приоритет',async()=>{
  const {client,entry,reads}=fixture({topic:34,defaults:indefinitely});
  assert.deepEqual(await notificationState(client,entry),{local:null,until:indefinitely,muted:true,topic:true});
  assert.deepEqual(reads,['InputNotifyForumTopic','InputNotifyPeer','InputNotifyChats']);
  const {entry:e,client:c,reads:r}=fixture({topic:34,local:0,parent:indefinitely});
  assert.deepEqual(await notificationState(c,e),{local:0,until:0,muted:false,topic:true});
  assert.deepEqual(r,['InputNotifyForumTopic']);
});
test('настройки личных чатов, ботов и каналов наследуют соответствующую категорию',async()=>{
  for(const [kind,notify] of [['user','InputNotifyUsers'],['bot','InputNotifyUsers'],['channel','InputNotifyBroadcasts']]){
    const f=fixture({kind,defaults:3});
    assert.equal((await notificationState(f.client,f.entry)).muted,false);
    assert.deepEqual(f.reads,['InputNotifyPeer',notify]);
  }
});
test('две одновременные правки темы сохраняют первую, повтор исходного запроса идемпотентен',async()=>{
  const f=fixture({topic:12});
  const change=until=>changeNotifications(f.client,f.entry,{until,expected:null});
  const [one,two]=await Promise.allSettled([change(indefinitely),change(0)]);
  assert.equal(one.value.muted,true);assert.equal(two.reason.status,409);
  await change(indefinitely);
  assert.deepEqual(f.writes,[indefinitely]);
  assert.equal((await changeNotifications(f.client,f.entry,{expected:indefinitely,until:0})).muted,false);
});
test('не отправляет в Telegram ошибочные сроки и изменения для Избранного',async()=>{
  const f=fixture({local:0});
  for(const until of [-1,2,Infinity,1.5,indefinitely+1]){
    await assert.rejects(changeNotifications(f.client,f.entry,{expected:0,until}),{status:400});
  }
  f.entry.row.kind='saved';
  await assert.rejects(notificationState(f.client,f.entry),{status:400});
  assert.deepEqual(f.writes,[]);
});
