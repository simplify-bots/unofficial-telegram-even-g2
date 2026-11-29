import {strict as assert} from 'node:assert';
import test from 'node:test';
import {Api} from 'teleproto';
import {getDraft,plainDraft,saveDraft} from './drafts.mjs';

const peer=new Api.InputPeerUser({userId:3n,accessHash:4n});
const entry=()=>({peer,row:{id:'3',canSend:true}});
const draft=text=>new Api.DraftMessage({message:text,date:1700000000});
function database(initial) {
  let current=initial;
  const writes=[];
  return {writes,client:{invoke:async rpc=>{
    if(rpc instanceof Api.messages.GetPeerDialogs)return {dialogs:[{draft:current}]};
    if(rpc instanceof Api.messages.GetForumTopicsByID)return {topics:[{id:12,draft:current}]};
    assert.ok(rpc instanceof Api.messages.SaveDraft);writes.push(rpc);
    current=rpc.message?draft(rpc.message):undefined;
    if(current)current.replyTo=rpc.replyTo;
    return true;
  }}};
}
test('параллельные изменения черновика со старой версией сохраняют только первую запись',async()=>{
  const {client,writes}=database(),target=entry();
  const [first,second]=await Promise.allSettled([
    saveDraft(client,target,{text:'Первая запись',version:'empty'}),
    saveDraft(client,target,{text:'Другая запись',version:'empty'}),
  ]);
  assert.equal(first.status,'fulfilled');assert.equal(second.reason.status,409);assert.equal(writes.length,1);
  assert.equal((await getDraft(client,target)).text,'Первая запись');
});
test('повтор сохранения и очистки идемпотентен, чужая новая версия остаётся в Telegram',async()=>{
  const {client,writes}=database(),target=entry();
  const response=await saveDraft(client,target,{text:'Текст',version:'empty'});
  assert.equal((await saveDraft(client,target,{text:'Текст',version:'empty'})).version,response.version);
  await assert.rejects(saveDraft(client,target,{text:'',version:'empty'}),{status:409});
  assert.equal(writes.length,1);
  assert.equal((await saveDraft(client,target,{text:'',version:response.version})).version,'empty');
});
test('черновик с оформлением сохраняется без изменений после попытки записи с очков',async()=>{
  const original=draft('Важный текст');original.entities=[new Api.MessageEntityBold({offset:0,length:6})];
  const {client,writes}=database(original),target=entry();
  const existing=await getDraft(client,target);assert.equal(existing.editable,false);
  await assert.rejects(saveDraft(client,target,{text:'Другой',version:existing.version}),{status:409});
  assert.deepEqual(writes,[]);
});

test('цитата и её спойлер сохраняются в облачном черновике, другой фрагмент требует актуальной версии',async()=>{
  const target=entry(), {client,writes}=database();
  const message=new Api.Message({id:20,peerId:new Api.PeerUser({userId:3n}),message:'📆 Ответ завтра или завтра вечером'});
  const offset=message.message.lastIndexOf('завтра');
  message.entities=[new Api.MessageEntitySpoiler({offset,length:6})];
  client.getMessages=async()=>[message];
  const quote={text:'завтра вечером',offset};
  const value={text:'Подходит',replyId:20,quote,version:'empty'};
  const cloud=await saveDraft(client,target,value);
  assert.equal(cloud.quote.text,quote.text);
  assert.equal(cloud.quote.offset,quote.offset);
  assert.equal(cloud.quote.preview,'••• вечером');
  assert.equal(cloud.replyId,20);
  await saveDraft(client,target,value);
  assert.equal(writes.length,1);
  const shorter={text:'завтра',offset};
  await assert.rejects(saveDraft(client,target,{...value,quote:shorter}),{status:409});
  await saveDraft(client,target,{...value,quote:shorter,version:cloud.version});
  assert.equal(writes[1].replyTo.quoteText,shorter.text);
  assert.equal(writes[1].replyTo.quoteEntities[0].length,shorter.text.length);
  const cleared=await saveDraft(client,target,{text:'',version:(await getDraft(client,target)).version});
  assert.equal(cleared.replyId,null);
  assert.equal(cleared.quote,undefined);
});
test('для темы Telegram сохраняет текст в её контексте, якорь темы не показывается как адресный ответ',async()=>{
  const {client,writes}=database(),target={...entry(),topic:12};
  await saveDraft(client,target,{text:'Для форума',version:'empty'});
  assert.equal(writes[0].replyTo.replyToMsgId,12);assert.equal((await getDraft(client,target)).replyId,null);
  assert.equal(plainDraft(new Api.DraftMessageEmpty({})).version,'empty');
});
