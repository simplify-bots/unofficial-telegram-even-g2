import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {historyAtReply,visibleInboxId,visibleMessageIds,reconcileMessages,latestUnreadBadge} from './src/read-position.js';
import {TelegramSession} from './telegram.mjs';

test('длинное сообщение становится прочитанным только когда пользователь долистал до его конца',()=>{
 const bubbles=[{y:8,bottom:70,message:{id:3}},{y:82,bottom:620,message:{id:4}},{y:632,bottom:680,message:{id:5,out:true}}];
 assert.equal(visibleInboxId(bubbles,0,204),3);
 assert.equal(visibleInboxId(bubbles,250,204),0);
 assert.equal(visibleInboxId(bubbles,416,204),4);
 assert.equal(visibleInboxId(bubbles,620,204),0);
});
const peer=new Api.InputPeerUser({userId:99n,accessHash:42n});
const raw=(id,out=false)=>new Api.Message({id,out,peerId:new Api.PeerUser({userId:99n}),message:'Пример',date:1700000000});
test('переход к старому ответу открывает непрерывный участок с двумя направлениями прокрутки',()=>{
  const rows=(...ids)=>ids.map(id=>({id}));
  const head={messages:rows(500,512,600),more:true};
  const state={messages:head.messages,more:true,latestHistory:head};
  const distant=historyAtReply(state,{messages:rows(25,30,65)});
  assert.deepEqual(distant.messages,rows(25,30,65));
  assert.equal(distant.before,25);assert.equal(distant.catchup.next,65);
  assert.equal(distant.more,true);assert.deepEqual(distant.older,[]);
  const between=historyAtReply({...state,...distant},{messages:rows(60,65,80)});
  assert.deepEqual(between.messages,rows(25,30,60,65,80));
  assert.equal(between.catchup.next,80);
  const bridge=historyAtReply({...state,...between},{messages:rows(80,110,200,350,500)});
  assert.deepEqual(bridge.messages,rows(25,30,60,65,80,110,200,350,500,512,600));
  assert.deepEqual(bridge.older,bridge.messages.slice(0,-3));
  assert.equal(bridge.catchup,null);
  assert.deepEqual(historyAtReply({...state,...distant},head).messages,head.messages);
});
test('перекрывающиеся страницы учитывают удаления, правки и подтверждённое начало истории',()=>{
  const messages=[{id:5},{id:18},{id:24},{id:100}],state={messages,more:false,latestHistory:{messages:[{id:100}],more:true}};
  const updated={id:24,text:'Исправлено'};
  const page=historyAtReply(state,{messages:[{id:5},updated]});
  assert.deepEqual(page.messages,[messages[0],updated,messages[3]]);
  assert.deepEqual(page.older,[messages[0],updated]);
  assert.equal(page.more,false);assert.equal(page.catchup,null);
});
function setup(topic) {
 const s=new TelegramSession();s.stage='ready';const ack=[],rpc=[];
 const entry={peer,row:{id:'99',kind:'user',readInbox:2,readOutbox:0,unread:2},topic, name:'Чат'};
 const messages=[raw(4,true),raw(3),raw(2)];
 if(topic)for(const m of messages)m.replyTo=new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:topic});
 s.getBot=()=>entry;
 s.client={getMessages:async(_,o)=>o.ids?messages.filter(m=>o.ids.includes(m.id)):messages,markAsRead:async(_,id)=>{ack.push(id);},invoke:async req=>{rpc.push(req);return true;}};
 return {s,ack,rpc};
}
test('фоновое получение истории сохраняет непрочитанные, отдельная квитанция идемпотентна',async()=>{
 const {s,ack}=setup();
 const result=await s.history('99',{limit:40});
 assert.equal(result.readInbox,2);assert.deepEqual(ack,[]);
 await Promise.all([s.readVisible('99',3),s.readVisible('99',3)]);
 await s.readVisible('99',2);assert.deepEqual(ack,[3]);
 await assert.rejects(s.readVisible('99',4),{status:400});
 await assert.rejects(s.readVisible('99',999),{status:404});
});
test('квитанция темы входит в ReadDiscussion с правильным корневым сообщением', async()=>{
 const {s,ack,rpc}=setup(62);
 await s.history('99',{limit:40,topic:62});
 await s.readVisible('99',3,62);
 assert.deepEqual(ack,[]);assert.equal(rpc.length,1);assert.ok(rpc[0] instanceof Api.messages.ReadDiscussion);assert.equal(rpc[0].msgId,62);assert.equal(rpc[0].readMaxId,3);
});

test('после подтверждения чтения последней реплики локальный счётчик обновляется в своём диалоге', async()=>{
  for (const topic of [undefined,62]) {
    const {s}=setup(topic);
    const {row}=s.getBot('99',topic);
    row.topMessage=3;
    await s.readVisible('99',3,topic);
    assert.equal(row.unread,0);
    assert.equal(row.readInbox,3);
  }
  const {s}=setup();
  const {row}=s.getBot('99');
  row.topMessage=3;
  s.client.markAsRead=async()=>{ row.topMessage=5; row.unread=1; row.readInbox=3; };
  await s.readVisible('99',3);
  assert.equal(row.unread,1);
});

test('первая загрузка истории сохраняет полученную во время запроса квитанцию о прочтении', async()=>{
 const {s}=setup();
 const entry=s.getBot('99');
 delete entry.row.readInbox;
 s.client.invoke=async req=>{
   assert.ok(req instanceof Api.messages.GetPeerDialogs);
   entry.row.readOutbox=4;
   return {dialogs:[new Api.Dialog({readOutboxMaxId:2,readInboxMaxId:1})]};
 };
 assert.equal((await s.history('99',{limit:40})).readOutbox,4);
 assert.equal(entry.row.readOutbox,4);
});
test('большая очередь возвращает ближайшие 40 реплик после границы и следующий курсор',async()=>{
 const {s}=setup();let call;
 s.client.getMessages=async(p,o)=>{call=o;return Array.from({length:41},(_,i)=>raw(i+21));};
 const page=await s.unreadPage('99',20);
 assert.deepEqual(call,{reverse:true,minId:20,limit:41});
 assert.equal(page.messages.length,40);assert.equal(page.messages[0].id,21);assert.equal(page.next,60);
});

test('проверка старой переписки включает все части видимого альбома, сохраняет порядок и новые локальные изменения',()=>{
 const bubbles=[{y:0,bottom:10,message:{id:1}},{y:10,bottom:120,message:{id:2,album:[{id:2},{id:3}]}},
   {y:120,bottom:230,message:{id:4}},{y:230,bottom:330,message:{id:5}}];
 assert.deepEqual(visibleMessageIds(bubbles,10,220),[2,3,4]);
 const rows=[{id:1},{id:2,text:'Исходный'},{id:3},{id:4}], originals=new Map(rows.slice(1).map(m=>[m.id,m]));
 const changed=[rows[0],rows[1],rows[2],{id:4,text:'Новая правка'}];
 const updates=new Map([[2,{id:2,text:'С другого устройства'}],[4,{id:4,text:'Старый ответ сервера'}]]);
 assert.deepEqual(reconcileMessages(changed,originals,updates),[rows[0],updates.get(2),changed[3]]);
 assert.equal(reconcileMessages(rows,originals,originals),rows);
});

test('счётчик у стрелки исключает исходящие и использует точный итог только для той же границы',()=>{
 const rows=[{id:90},{id:91,out:true},{id:93}];
 const h={messages:rows,more:true,readInbox:12,unread:30,unreadVerified:true};
 assert.equal(latestUnreadBadge(h,12),'30');
 assert.equal(latestUnreadBadge({...h,unreadVerified:false},12),'2+');
 assert.equal(latestUnreadBadge(h,13),'2+');
 assert.equal(latestUnreadBadge(h,89),'2');
 assert.equal(latestUnreadBadge(h,91),'1');
 assert.equal(latestUnreadBadge(h,93),'');
 assert.equal(latestUnreadBadge({...h,unread:257},12),'99+');
 assert.equal(latestUnreadBadge({...h,more:false},12),'2');
 assert.equal(latestUnreadBadge({...h,readInbox:undefined},0),'');
});

test('большая очередь получает общий счётчик отдельно для чата и темы, повтор использует то же окно',async()=>{
 for(const topic of [undefined,17]){
   const {s}=setup(topic),entry=s.getBot('99',topic),calls=[];
   const counter={topMessage:93,readInboxMaxId:40,readOutboxMaxId:0,unreadCount:52};
   const rows=[raw(92),raw(93)];
   s.client.invoke=async rpc=>{
     calls.push(rpc);
     if(topic){
       assert.ok(rpc instanceof Api.messages.GetForumTopicsByID);assert.deepEqual(rpc.topics,[topic]);
       return {topics:[new Api.ForumTopic({...counter,id:3,unreadCount:9}),new Api.ForumTopic({...counter,id:topic})]};
     }
     assert.ok(rpc instanceof Api.messages.GetPeerDialogs);
     return {dialogs:[new Api.Dialog(counter)]};
   };
   assert.ok(await s.historyReadState(entry,peer,rows,true));assert.equal(entry.row.unread,52);
   assert.ok(await s.historyReadState(entry,peer,rows,true));assert.equal(calls.length,1);
   entry.row.readInbox=50;
   assert.equal(await s.historyReadState(entry,peer,rows,true),false);assert.equal(entry.row.readInbox,50);
   assert.equal(calls.length,2);
 }
});

test('при недоступном общем счётчике сохраняются сообщения, повтор учитывает ожидание Telegram',async()=>{
 const {s}=setup(),entry=s.getBot('99'),rows=[raw(91),raw(93)];
 let calls=0;s.client.invoke=async()=>{calls++;throw Object.assign(Error('FLOOD_WAIT_30'),{seconds:30});};
 assert.equal(await s.historyReadState(entry,peer,rows,true),false);
 assert.equal(await s.historyReadState(entry,peer,rows,true),false);assert.equal(calls,1);
 assert.ok(entry.counterRetryAt>=Date.now()+29000);
});
