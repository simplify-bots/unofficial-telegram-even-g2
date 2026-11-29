import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {organizeDialog} from './dialog-actions.mjs';
import {chatInfo} from './dialogs.mjs';
import {hudModel} from './src/hud.js';

function fixture(fields={}){
  const entry={row:{id:'81',kind:'bot'},peer:new Api.InputPeerUser({userId:81n,accessHash:11n})};
  const dialog=new Api.Dialog({peer:new Api.PeerUser({userId:81n}),topMessage:120,readInboxMaxId:109,unreadCount:5,...fields});
  const changes=[];
  const client={
    invoke:async request=>{
      if(request instanceof Api.messages.GetPeerDialogs){
        assert.equal(request.peers[0].peer,entry.peer);return {dialogs:[dialog]};
      }
      assert.ok(request instanceof Api.messages.MarkDialogUnread);assert.equal(request.peer.peer,entry.peer);
      dialog.unreadMark=!!request.unread;changes.push(['mark',dialog.unreadMark]);return true;
    },
    markAsRead:async(peer,maxId)=>{assert.equal(peer,entry.peer);dialog.readInboxMaxId=maxId;changes.push(['read',maxId]);},
    editPeerFolders:async(peer,folder)=>{assert.equal(peer,entry.peer);dialog.folderId=folder;changes.push(['folder',folder]);},
  };
  return {entry,client,changes,dialog};
}

test('кнопку запуска получает только объявленное основное приложение, сохраняются две цели в одной строке',()=>{
  const user = fields=>new Api.User({id:81n,firstName:'Студия',...fields});
  const row=chatInfo(user({bot:true,botHasMainApp:true}));
  assert.equal(row.mainApp,true);
  for(const fields of [{},{bot:true},{bot:true,deleted:true,botHasMainApp:true},{botHasMainApp:true}])
    assert.equal(chatInfo(user(fields)).mainApp,undefined);
  const state={stage:'ready',chatDirectory:true,chats:[row],folders:[],view:{name:'chats'}};
  assert.deepEqual(hudModel(state).actions.slice(3).map(a=>[a.action,a.value]),[['open','81'],['directoryApp','81']]);
  for(const key of ['unread','unreadMark','mentions','unreadReactions','unreadPollVotes']){
    const unread={...row,[key]:1};
    assert.deepEqual(hudModel({...state,chats:[unread]}).actions.slice(3).map(a=>a.action),['open']);
    assert.ok(hudModel({...state,view:{name:'dialogActions',row:unread}}).actions.some(a=>a.action==='directoryApp' && a.value===row.id));
  }
  const recipients=hudModel({...state,view:{name:'forwardPicker',chats:[row],folders:[],messages:[]}});
  assert.deepEqual(recipients.actions.slice(3).map(a=>a.action),['chooseForwardChat']);
});

test('отметка прочитанного ограничена показанным сообщением, повтор не трогает более новые',async()=>{
  const {client,entry,changes}=fixture({unreadMark:true});
  for(let i=0;i<2;i++)await organizeDialog(client,entry,{action:'read',maxId:115});
  assert.deepEqual(changes,[['read',115],['mark',false]]);
});
test('ручная отметка и архивирование используют желаемое состояние Telegram при повторе',async()=>{
  const {client,entry,changes}=fixture({unreadCount:0,readInboxMaxId:120});
  for(const action of ['unread','unread','archive','archive','unarchive','unarchive','read','read'])
    await organizeDialog(client,entry,{action,maxId:120});
  assert.deepEqual(changes,[['mark',true],['folder',1],['folder',0],['mark',false]]);
});
test('открытие снимает только ручную отметку и сохраняет непрочитанные реплики и темы',async()=>{
  const {client,entry,changes,dialog}=fixture({unreadMark:true});
  entry.row.forum=true;entry.row.unreadMark=true;
  await organizeDialog(client,entry,{action:'clearMark'});
  await organizeDialog(client,entry,{action:'clearMark'});
  assert.deepEqual(changes,[['mark',false]]);
  assert.equal(entry.row.unreadMark,false);
  assert.equal(dialog.readInboxMaxId,109);
  assert.equal(dialog.unreadCount,5);
});
test('действие проверяет диалог, тему и верхнюю границу до изменения в Telegram',async()=>{
  const {client,entry,changes,dialog}=fixture();
  for(const maxId of [0,-1,121,1.2])await assert.rejects(organizeDialog(client,entry,{action:'read',maxId}),{status:409});
  await assert.rejects(organizeDialog(client,{...entry,topic:3},{action:'archive'}),{status:400});
  dialog.peer=new Api.PeerUser({userId:82n});
  await assert.rejects(organizeDialog(client,entry,{action:'archive'}),{status:404});assert.deepEqual(changes,[]);
});
test('контекст из папки сохраняет список, имя и состояние для действий поверх той же строки',()=>{
  const row={id:'81',kind:'bot',name:'Демо',unread:0,topMessage:120};
  const state={stage:'ready',chatDirectory:true,chats:[row],lastChat:row.id,folders:[],view:{name:'dialogActions',row}};
  const model=hudModel(state);
  assert.equal(model.sheet.directory.actions[3].chat.id,row.id);
  assert.equal(model.sheet.focusId,row.id);
  assert.deepEqual(model.actions.map(a=>a.action),['dialogUnread','dialogArchive','digestChoose','back']);
  assert.deepEqual(hudModel({...state,view:{name:'dialogActions',row:{...row,archived:true,unreadMark:true}}}).actions.map(a=>a.action),['dialogRead','dialogUnarchive','digestChoose','back']);
});

test('прочтение форума обходит страницы, пропускает скрытые темы и оставляет новые сообщения непрочитанными',async()=>{
  const {entry,client,changes}=fixture();entry.row.forum=true;
  const topic=(id,topMessage,readInboxMaxId,hidden=false)=>new Api.ForumTopic({id,topMessage,readInboxMaxId,hidden,unreadCount:2,date:15});
  const pages=[[topic(3,30,20),topic(4,42,40,true)],[topic(5,119,106),topic(117,119,0)]];
  client.getForumTopics=async(_peer,args)=>{
    if(pages.length===1)assert.equal(args.offsetTopic,4);
    return {count:4,topics:pages.shift(),messages:[]};
  };
  const original=client.invoke;
  client.invoke=async request=>{
    if(!(request instanceof Api.messages.ReadDiscussion))return original(request);
    assert.equal(request.peer,entry.peer);changes.push([request.msgId,request.readMaxId]);return true;
  };
  await organizeDialog(client,entry,{action:'read',maxId:115});
  assert.deepEqual(changes,[[3,30],[5,115]]);assert.equal(pages.length,0);
});
