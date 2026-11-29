import assert from 'node:assert/strict';
import test from 'node:test';
import {Api, utils} from 'teleproto';
import {getTopics} from './chat-tools.mjs';
import {DialogDirectory, folderBadge, selectFolder} from './dialogs.mjs';
import {chatDate} from './src/display.js';
import {rowReceipt} from './src/message-preview.js';

const user = new Api.User({id:18n, accessHash:71n, firstName:'Марина'});
const group = new Api.Channel({id:23n, accessHash:71n, megagroup:true, forum:true, title:'Команда'});
function dialogSnapshot(entity = user, {out=true, post=false, id=80, topMessage=id, readOutboxMaxId=79, draft, replyTo} = {}) {
  return {
    entity, inputEntity:utils.getInputPeer(entity), date:1000,
    dialog:new Api.Dialog({topMessage, readOutboxMaxId, draft}),
    message:new Api.Message({id, date:1000, message:'Встречаемся завтра', out, post, replyTo}),
  };
}

test('статус исходящего обновляется по Telegram, запоздавший ответ каталога его не откатывает', () => {
  const directory = new DialogDirectory();
  const snapshot = dialogSnapshot();
  const id = directory.remember(snapshot);
  const row = () => directory.entries.get(id).row;
  assert.equal(rowReceipt(row()), 'sent');
  directory.invalidate(new Api.UpdateReadHistoryOutbox({peer:new Api.PeerUser({userId:user.id}), maxId:80}));
  assert.equal(rowReceipt(row()), 'read');
  directory.remember(snapshot);
  assert.equal(rowReceipt(row()), 'read');
  directory.remember(dialogSnapshot(user,{out:false,id:81}));
  assert.equal(rowReceipt(row()), null);
});

test('чтение на телефоне обновляет папку и не откатывается запоздавшим ответом каталога', async () => {
  const channel = new Api.Channel({id:36n, accessHash:1n, broadcast:true, title:'Канал'});
  const folder = {id:'new', pins:[], includes:new Set(), excludes:new Set(),
    nonContacts:true, broadcasts:true, excludeRead:true};
  for (const entity of [user,channel]) {
    const peer = utils.getPeer(entity);
    function snapshot(readInboxMaxId, unreadCount, topMessage = 80) {
      const dialog = dialogSnapshot(entity,{out:false, id:topMessage});
      Object.assign(dialog.dialog,{peer, readInboxMaxId, unreadCount});
      return {...dialog, unreadCount};
    }
    const previous = snapshot(70,5);
    let deliver;
    const directory = new DialogDirectory({invoke:() => new Promise(resolve => { deliver=resolve; })});
    const id = directory.remember(previous);
    const current = () => directory.entries.get(id).row;
    const externalRead = (maxId, stillUnreadCount) => directory.invalidate(entity === channel
      ? new Api.UpdateReadChannelInbox({channelId:entity.id, maxId, stillUnreadCount})
      : new Api.UpdateReadHistoryInbox({peer, maxId, stillUnreadCount}));
    externalRead(76,2);
    assert.equal(current().unread,2);
    assert.equal(folderBadge([current()],folder).unread,1);
    const request = directory.refreshDirty();
    externalRead(80,0);
    assert.deepEqual(selectFolder([current()],folder),[]);
    deliver({dialogs:[previous.dialog], messages:[], users:entity === user ? [user] : [],
      chats:entity === channel ? [channel] : []});
    await request;
    externalRead(76,2);
    assert.equal(current().readInbox,80);
    assert.equal(current().unread,0);
    assert.equal(folderBadge([current()],folder).unread,0);
    directory.remember(snapshot(80,1,83));
    assert.equal(current().unread,1);
    assert.deepEqual(selectFolder([current()],folder).map(row=>row.id),[id]);
    externalRead(80,0);
    assert.equal(current().unread,1);
    directory.remember(snapshot(70,5));
    assert.equal(current().unread,1);
    assert.equal(current().readInbox,80);
  }
});

test('галочки принадлежат последней исходящей реплике в диалогах, где Telegram подтверждает чтение', () => {
  const directory = new DialogDirectory();
  const receipt = snapshot => rowReceipt(directory.entries.get(directory.remember(snapshot)).row);
  const draft = date => new Api.DraftMessage({message:'Черновик', date});
  assert.equal(receipt(dialogSnapshot(user,{draft:draft(1001)})), null);
  assert.equal(receipt(dialogSnapshot(user,{draft:draft(999)})), 'sent');
  assert.equal(receipt(dialogSnapshot(user,{topMessage:81})), null);
  assert.equal(receipt(dialogSnapshot(user,{post:true})), null);
  const service=dialogSnapshot();
  service.message=new Api.MessageService({id:80,out:true,date:1000,action:new Api.MessageActionPinMessage({})});
  assert.equal(receipt(service),null);
  assert.equal(receipt(dialogSnapshot(new Api.User({id:15n,accessHash:1n,bot:true,firstName:'Бот'}))), 'sent');
  assert.equal(receipt(dialogSnapshot(new Api.User({id:16n,accessHash:1n,self:true,firstName:'Я'}))), null);
  assert.equal(receipt(dialogSnapshot(new Api.Channel({id:42n,accessHash:1n,broadcast:true,title:'Канал'}))), null);
  const legacy={kind:'user',previewInfo:{out:true},topMessage:6,readOutbox:0};
  assert.equal(rowReceipt(legacy),'sent');
  assert.equal(rowReceipt({...legacy,readOutbox:undefined}), null);
  assert.equal(rowReceipt({...legacy,receiptId:null}), null);
  assert.equal(rowReceipt({...legacy,previewInfo:{out:true,draft:true}}), null);
});

test('каталог, список тем и переписка используют отметку конкретной темы при конкурирующих ответах', async () => {
  const directory = new DialogDirectory();
  const replyTo = id => new Api.MessageReplyHeader({forumTopic:true,replyToTopId:id,replyToMsgId:id+1});
  const forum = dialogSnapshot(group,{readOutboxMaxId:999,replyTo:replyTo(12)});
  const entry=directory.entries.get(directory.remember(forum));
  assert.equal(rowReceipt(entry.row),null);
  const update=(id,max)=>directory.invalidate(new Api.UpdateReadChannelDiscussionOutbox({channelId:group.id,topMsgId:id,readMaxId:max}));
  update(14,78);assert.equal(rowReceipt(entry.row),null);
  update(12,79);assert.equal(rowReceipt(entry.row),'sent');
  update(12,80);assert.equal(rowReceipt(entry.row),'read');
  const client={getForumTopics:async()=>({count:2,users:[],chats:[],topics:[
    new Api.ForumTopic({id:12,title:'Вопросы',topMessage:80,readOutboxMaxId:70}),
    new Api.ForumTopic({id:14,title:'Работа',topMessage:81,readOutboxMaxId:74})],
    messages:[forum.message,dialogSnapshot(group,{id:81,replyTo:replyTo(14)}).message]})};
  const {topics}=await getTopics(client,entry,{});
  assert.deepEqual(topics.map(rowReceipt),['read','sent']);
  assert.equal(topics[1].readOutbox,78);
  assert.equal(entry.topics.get(12).row.readOutbox,80);
  directory.remember(dialogSnapshot(group,{id:81,replyTo:replyTo(14)}));
  assert.equal(rowReceipt(entry.row),'sent');
  update(12,200);assert.equal(rowReceipt(entry.row),'sent');
  update(14,81);assert.equal(rowReceipt(entry.row),'read');
  assert.deepEqual((await getTopics(client,entry,{})).topics.map(rowReceipt),['read','read']);
  directory.remember(dialogSnapshot(group,{id:82}));
  assert.equal(entry.row.previewTopic,1);assert.equal(rowReceipt(entry.row),null);
});

test('компактная дата учитывает календарные дни, часовой пояс и переход года', () => {
  const now = new Date(2026,2,31,0,1);
  const check=(value,options)=>assert.equal(chatDate(value.getTime()/1000,now),new Intl.DateTimeFormat('ru',options).format(value));
  check(new Date(2026,2,31,0,0),{hour:'2-digit',minute:'2-digit'});
  check(new Date(2026,2,30,23,59),{weekday:'short'});
  check(new Date(2026,2,24,1,55),{weekday:'short'});
  check(new Date(2026,2,23,23,59),{day:'numeric',month:'short'});
  check(new Date(2025,11,24),{day:'numeric',month:'short',year:'numeric'});
  assert.equal(chatDate(0,now),'');
});
