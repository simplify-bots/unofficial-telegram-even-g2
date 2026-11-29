import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {changeScheduled,deliveryOptions,scheduledList,scheduledTime} from './scheduled.mjs';
import {adjustTime,timePreset,scheduledView} from './src/scheduled.js';

function fixture(){
  const entry={row:{id:'-19',kind:'group',name:'Группа',canSend:true},peer:new Api.InputPeerChat({chatId:19n}),topic:12};
  const now=Math.floor(Date.now()/1000);
  const msg=(id,topic,offset,out=true)=>new Api.Message({id,date:now+offset,peerId:new Api.PeerChat({chatId:19n}),
    out,message:'Секрет и обычный текст',entities:[new Api.MessageEntitySpoiler({offset:0,length:6})],
    replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:44,replyToTopId:topic})});
  const items=[msg(12,9,900),msg(7,12,800),msg(5,12,600),msg(13,12,700,false)];
  const writes=[];
  const client={invoke:async request=>{
    if(request instanceof Api.messages.GetScheduledHistory)return {messages:items};
    if(request instanceof Api.messages.GetScheduledMessages)return {messages:items.filter(m=>request.id.includes(m.id))};
    writes.push(request);
    if(request instanceof Api.messages.EditMessage)items.find(m=>m.id===request.id).date=request.scheduleDate;
    else items.splice(items.findIndex(m=>m.id===request.id[0]),1);
    return {};
  }};
  return {entry,client,items,writes,now};
}

test('отложенные сообщения отсортированы, спойлер скрыт, совпадение ID темы не даёт доступ к чужой очереди',async()=>{
  const {entry,client,writes}=fixture();
  const list=await scheduledList(client,entry);
  assert.deepEqual(list.map(m=>m.id),[5,13,7]);assert.equal(list[0].text,'••• и обычный текст');
  assert.equal(list[1].canChange,false);
  await assert.rejects(changeScheduled(client,entry,{id:12,action:'now',version:list[0].version}),{status:409});
  await assert.rejects(changeScheduled(client,entry,{id:13,action:'cancel',version:list[1].version}),{status:403});
  assert.deepEqual(writes,[]);
});

test('изменение другим клиентом запрещает устаревшее действие, отправка и отмена обращаются только к очереди',async()=>{
  const {entry,client,items,writes,now}=fixture();
  const [first,,last]=await scheduledList(client,entry);
  items.find(m=>m.id===last.id).message='Изменено в другом клиенте';
  await assert.rejects(changeScheduled(client,entry,{...last,action:'cancel'}),{status:409});
  const moved=now+3700;
  await changeScheduled(client,entry,{...first,action:'move',date:moved});
  const updated=(await scheduledList(client,entry)).find(m=>m.id===first.id);
  assert.equal(moved,updated.date);
  await changeScheduled(client,entry,{...updated,action:'now'});
  await assert.rejects(changeScheduled(client,entry,{...updated,action:'now'}),{status:409});
  const remaining=(await scheduledList(client,entry)).find(m=>m.id===last.id);
  await changeScheduled(client,entry,{...remaining,action:'cancel'});
  assert.deepEqual(writes.map(r=>r.className),['messages.EditMessage','messages.SendScheduledMessages','messages.DeleteScheduledMessages']);
  assert.equal(writes[0].message,undefined);
});

test('быстрый выбор использует локальный календарь, отправка в прошлом и выше предела отклоняется',()=>{
  const now=new Date(2026,11,31,23,45,11);
  const next=new Date(timePreset('tomorrow',now)*1000);
  assert.deepEqual([next.getFullYear(),next.getMonth(),next.getDate(),next.getHours(),next.getMinutes()],[2027,0,1,9,0]);
  const hour=timePreset('hour',now);assert.equal(new Date(hour*1000).getMinutes(),45);
  assert.equal(adjustTime(hour,'minute',1)-hour,60);
  assert.equal(new Date(adjustTime(hour,'day',1)*1000).getDate(),2);
  for(const date of [-1,1029,1000+366*86400,1.2])assert.throws(()=>scheduledTime(date,1000),{status:400});
  assert.equal(scheduledTime(1030,1000),1030);assert.throws(()=>deliveryOptions('yes'),{status:400});
  assert.deepEqual(deliveryOptions(undefined,undefined),{});assert.deepEqual(deliveryOptions(true),{silent:true});
  const model=scheduledView({name:'editor',section:'deliveryTime',deliveryDate:1},{name:'Чат'},null,false);
  assert.equal(model.actions.at(-1).disabled,true);
});
