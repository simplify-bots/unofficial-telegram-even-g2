import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {businessReplies,invalidateBusiness,sendBusinessReply} from './business-replies.mjs';
import {businessModel} from './src/business-replies.js';
const entry={row:{kind:'user',id:'55',canSend:true},peer:new Api.InputPeerUser({userId:55n,accessHash:37n})};
const requestId='a'.repeat(32);
const message=(id,text,options={})=>new Api.Message({id,message:text,quickReplyShortcutId:4,date:1700000000,...options});
function account(initial){
  const messages=initial.map(m=>m);const calls=[];
  return {messages,calls,async invoke(q){
    if(q instanceof Api.messages.GetQuickReplies)return {quickReplies:[
      {shortcutId:4,shortcut:'delivery',count:messages.length,topMessage:messages.at(-1).id},
      {shortcutId:7,shortcut:'greeting',count:1,topMessage:8}],messages:[messages.at(-1)]};
    if(q instanceof Api.users.GetFullUser)return {fullUser:{businessGreetingMessage:{shortcutId:7}}};
    if(q instanceof Api.messages.GetQuickReplyMessages)return {messages:[...messages].reverse()};
    if(q instanceof Api.messages.SendQuickReplyMessages){calls.push(q);return {};}
    assert.fail('Unexpected RPC');
  }};
}
test('быстрые ответы Telegram сохраняют порядок реплик и тип вложения, исключают автоматическое приветствие',async()=>{
 const c=account([message(3,'секрет',{entities:[new Api.MessageEntitySpoiler({offset:0,length:6})]}),
   message(4,'Схема',{media:new Api.MessageMediaPhoto({photo:new Api.PhotoEmpty({id:8n})})})]);
 const {shortcuts}=await businessReplies(c,entry);assert.equal(shortcuts.length,1);assert.equal(shortcuts[0].latest.kind,'Фото');
 const review=await businessReplies(c,entry,4);assert.deepEqual(review.messages.map(m=>m.id),[3,4]);assert.equal(review.messages[0].text,'•••');assert.equal(review.insert,undefined);
 assert.equal((await sendBusinessReply(c,entry,{id:4,version:review.version,requestId})).count,2);
 await sendBusinessReply(c,entry,{id:4,version:review.version,requestId});
 assert.deepEqual(c.calls[0].id,[3,4]);assert.deepEqual(c.calls[0].randomId,c.calls[1].randomId);
 assert.ok(c.calls[0].randomId.every(r=>typeof r==='bigint' && r!==0n));assert.equal(new Set(c.calls[0].randomId).size,2);
 await assert.rejects(businessReplies(c,entry,7),{status:409});
});
test('повторная проверка обнаруживает правку внутри серии, смену типа и чужой идентификатор до отправки',async()=>{
 const c=account([message(1,'первое'),message(2,'второе')]);const v=await businessReplies(c,entry,4);
 c.messages[0].message='новое';await assert.rejects(sendBusinessReply(c,entry,{id:4,version:v.version,requestId}),{status:409});
 const v2=await businessReplies(c,entry,4);c.messages[0].entities=[new Api.MessageEntityBold({offset:0,length:5})];
 await assert.rejects(sendBusinessReply(c,entry,{id:4,version:v2.version,requestId}),{status:409});
 c.messages[0].quickReplyShortcutId=99;invalidateBusiness(c);await assert.rejects(businessReplies(c,entry,4),{status:409});assert.deepEqual(c.calls,[]);
});
test('короткий текст можно вставить в черновик, форматирование остаётся у оригинального шаблона',async()=>{
 const c=account([message(1,'Привет')]);assert.equal((await businessReplies(c,entry,4)).insert,'Привет');
 c.messages[0].entities=[new Api.MessageEntityBold({offset:0,length:6})];invalidateBusiness(c);assert.equal((await businessReplies(c,entry,4)).insert,undefined);
 for(const role of ['bot','group','channel','saved'])await assert.rejects(businessReplies(c,{...entry,row:{...entry.row,kind:role}}),{status:403});
 await assert.rejects(businessReplies(c,{...entry,topic:5}),{status:403});
 await assert.rejects(sendBusinessReply(c,entry,{id:0,requestId}),{status:400});
});
test('предпросмотр показывает адресата и количество; чтение отдельной реплики и вставка отделены от отправки',()=>{
 const model=businessModel({name:'businessReview',nameOfReply:'time',messages:[{id:1,text:'Скоро буду'}],insert:'Скоро буду'},{name:'Демо'},false);
 assert.match(model.subtitle,/Демо/);assert.match(model.headerAction,/1/);assert.deepEqual(model.actions.map(a=>a.action),['back','businessSend','businessInsert','businessRead']);
});

test('две вкладки делят чтение каталога и реплик; обновление Telegram пересчитывает снимок',async()=>{
 const c=account([message(1,'Первоначально')]);let calls=0;const original=c.invoke.bind(c);c.invoke=q=>{calls++;return original(q);};
 const [first,second]=await Promise.all([businessReplies(c,entry,4),businessReplies(c,entry,4)]);
 assert.equal(first.version,second.version);assert.equal(calls,3);
 await businessReplies(c,entry,4);assert.equal(calls,3);
 c.messages[0].message='Исправлено';invalidateBusiness(c);
 const changed=await businessReplies(c,entry,4);assert.notEqual(changed.version,first.version);assert.equal(calls,6);
});
