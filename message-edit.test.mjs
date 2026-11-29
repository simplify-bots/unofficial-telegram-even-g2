import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {editKind} from './telegram.mjs';
import {openEdit,saveEdit,revisedEntities} from './message-edit.mjs';
import {rebaseEdit,editExcerpt} from './src/edit-conflict.js';

const entry=()=>({peer:new Api.InputPeerUser({userId:77n,accessHash:0n}),row:{id:'77',kind:'user'}});
const own=(text,options={})=>new Api.Message({peerId:new Api.PeerUser({userId:77n}),id:10,date:100,message:text,out:true,...options});

test('перенос отдельных правок сохраняет диапазоны ссылки Telegram и составные эмодзи',()=>{
  const base='😀 Зал А в 12',current='👩🏽‍💻 Зал Б в 12';
  const steps=[{start:base.length,end:base.length,insert:'!'},{start:base.length-1,end:base.length,insert:'5'}];
  const merged=rebaseEdit(base,current,steps);
  assert.equal(merged.text,'👩🏽‍💻 Зал Б в 15!');
  const url=new Api.MessageEntityTextUrl({offset:current.indexOf('Зал Б'),length:5,url:'https://example.org'});
  const [kept]=revisedEntities(own(current,{entities:[url]}),merged.steps,merged.text);
  assert.equal(kept.offset,url.offset);assert.equal(kept.length,url.length);assert.equal(kept.url,url.url);
});
test('повторяющиеся символы, одновременная вставка, превышение длины и наложения остаются на ручной выбор',()=>{
  const insert=(pos,text)=>({start:pos,end:pos,insert:text});
  assert.equal(rebaseEdit('аааб','ааб',[insert(1,'в')]),null);
  assert.equal(rebaseEdit('A','AB',[insert(1,'C')]),null);
  assert.equal(rebaseEdit('Утро','День',[{start:0,end:4,insert:'Ночь'}]),null);
  assert.equal(rebaseEdit('ч'.repeat(4095),'я'+'ч'.repeat(4095),[insert(4095,'!')]),null);
  const before='До. Хвост',after='До. Конец';
  const merged=rebaseEdit(before,after,[insert(0,'Ещё '),insert(4,'!')]);
  assert.equal(merged.text,'Ещё !До. Конец');
  assert.equal(rebaseEdit('Зал','Зал',[insert(3,'!')]).text,'Зал!');
});
test('для длинной подписи на очках виден изменённый фрагмент',()=>{
  const intro='Строка 👩🏽‍💻 '.repeat(20);
  assert.match(editExcerpt(intro+'Утро',intro+'Вечер'),/^….*Вечер$/u);
  assert.equal(editExcerpt('Подпись',''),'');
});
const transport=(msg)=>({getMessages:async()=>[msg],invoke:async rpc=>{
  if(rpc instanceof Api.messages.GetMessageEditData)return {caption:true};
  assert.ok(rpc instanceof Api.messages.EditMessage);
  msg.message=rpc.message;msg.entities=rpc.entities;msg.editDate=(msg.editDate || 0)+1;
}});
test('правки сохраняют UTF-16, вложенные стили и ссылку в другой части сообщения',()=>{
 const msg=own('😀 Кот и сайт',{entities:[new Api.MessageEntityBold({offset:3,length:3}),
   new Api.MessageEntityItalic({offset:4,length:2}),new Api.MessageEntityTextUrl({offset:9,length:4,url:'https://example.org'})]});
 const steps=[{start:0,end:0,insert:'!'},{start:5,end:6,insert:'аа'},{start:15,end:15,insert:'.'}];
 const out=revisedEntities(msg,steps,'!😀 Каат и сайт.');
 assert.deepEqual(out.map(e=>[e.offset,e.length]),[[4,4],[5,3],[11,4]]);
 assert.equal(out.at(-1).url,'https://example.org');assert.equal(msg.entities[2].offset,9);
 assert.throws(()=>revisedEntities(msg,[{start:1,end:1,insert:'x'}],'x'),{status:400});
});
test('изменённая подпись ссылки теряет старую цель, спойлер после исправления остаётся скрытым',()=>{
 const msg=own('Привет',{entities:[new Api.MessageEntityTextUrl({offset:0,length:6,url:'https://example.org'}),
   new Api.MessageEntitySpoiler({offset:0,length:6})]});
 const list=revisedEntities(msg,[{start:2,end:5,insert:'123'}],'Пр123т');
 assert.deepEqual(list.map(e=>e.className),['MessageEntitySpoiler']);
});
test('параллельные изменения учитывают исходную версию, дубликат не создаёт второе сообщение',async()=>{
 const msg=own('До'),client=transport(msg),chat=entry();
 const original=await openEdit(client,chat,10);
 const change=s=>({...original,text:s,steps:[{start:0,end:2,insert:s}]});
 const result=await Promise.allSettled([saveEdit(client,chat,change('После')),saveEdit(client,chat,change('Другое'))]);
 assert.equal(result[0].value.message.text,'После');assert.equal(result[1].reason.status,409);
 await saveEdit(client,chat,change('После'));assert.equal(msg.editDate,1);
 msg.out=false;await assert.rejects(saveEdit(client,chat,change('Чужое')),{status:403});
});
test('подпись фотографии можно стереть, у посторонних сообщений и стикеров нет действия',async()=>{
 const msg=own('Июнь',{media:new Api.MessageMediaPhoto({photo:new Api.PhotoEmpty({id:2n})})}),client=transport(msg),chat=entry();
 const original=await openEdit(client,chat,10);assert.equal(original.kind,'caption');
 await saveEdit(client,chat,{...original,text:'',steps:[{start:0,end:4,insert:''}]});
 assert.equal(msg.message,'');assert.ok(msg.media instanceof Api.MessageMediaPhoto);
 msg.media=undefined;msg.out=false;await assert.rejects(openEdit(client,chat,10),{status:403});
 msg.out=true;msg.fwdFrom={};assert.equal(editKind(msg),null);
 msg.fwdFrom=undefined;msg.media=new Api.MessageMediaDocument({document:new Api.Document({attributes:[new Api.DocumentAttributeSticker({alt:'😀'})]})});
 assert.equal(editKind(msg),null);
});
test('изменение между подтверждением Telegram и чтением результата возвращает обе версии в редактор',async()=>{
  const msg=own('Зал А'),chat=entry(),client=transport(msg);
  const original=await openEdit(client,chat,10);
  const edit=client.invoke;
  client.invoke=async rpc=>{
    await edit(rpc);
    msg.message='Зал В';msg.editDate++;
  };
  await assert.rejects(saveEdit(client,chat,{...original,text:'Зал Б',steps:[{start:4,end:5,insert:'Б'}]}),{status:409});
  assert.equal(msg.message,'Зал В');
});
