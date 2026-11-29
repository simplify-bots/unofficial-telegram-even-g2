import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {serializeMessage} from './telegram.mjs';
import {pendingBotReply} from './src/bot-reply.js';
import {activeReplyKeyboard,replyKeyboardSnapshot} from './src/bot-reply.js';

const force=new Api.ReplyKeyboardForceReply({selective:true,placeholder:'Название проекта'});
const source={id:12,date:123456,peerId:new Api.PeerUser({userId:10n}),message:'Как называется проект?',replyMarkup:force};
const fmt=(props={})=>serializeMessage(new Api.Message({...source,...props}));
const question=fmt({mentioned:true});
const state={view:{name:'feed'},active:'-10020',peer:{kind:'group',canSend:true},topic:{id:2},
  chatDirectory:true,botReplyAfter:8,messages:[question],dismissedBotReplies:new Map()};

test('селективный запрос, клавиатура и её скрытие учитывают персональный признак Telegram',()=>{
  assert.equal(question.keyboard,'force');assert.equal(question.inputPlaceholder,'Название проекта');
  assert.equal(fmt().keyboard,null);
  assert.equal(fmt({mentioned:true,out:true}).keyboard,null);
  assert.equal(fmt({mentioned:true,post:true}).keyboard,null);
  assert.equal(fmt({mentioned:true,viaBusinessBotId:4n}).keyboard,null);
  assert.equal(fmt({replyMarkup:new Api.ReplyKeyboardForceReply({})}).keyboard,'force');
  for(const replyMarkup of [new Api.ReplyKeyboardMarkup({rows:[],selective:true}),new Api.ReplyKeyboardHide({selective:true})]){
    assert.equal(fmt({replyMarkup}).keyboard,null);
    assert.notEqual(fmt({replyMarkup,mentioned:true}).keyboard,null);
  }
  assert.equal(replyKeyboardSnapshot({messages:[{id:10,keyboard:'reply'},question]}).keyboard,null);
});
test('запрос относится к открытому чату и теме, ответу владельца и свежей истории',()=>{
  const active=overrides=>pendingBotReply({...state,...overrides})?.id;
  assert.equal(active({}),12);
  for(const overrides of [{view:{name:'historyWindow'}},{catchup:{next:6}},{topic:{id:2,closed:true}},
    {botReplyAfter:12},{peer:{kind:'channel',canSend:true}},{peer:{kind:'group',canSend:false}},
    {dismissedBotReplies:new Map([[JSON.stringify(['-10020',2]),12]])}]) assert.equal(active(overrides),undefined);
  assert.equal(active({dismissedBotReplies:new Map([[JSON.stringify(['-10020',3]),12]])}),12);
  assert.equal(active({messages:[question,{id:13,out:true,replyId:12}]}),undefined);
  assert.equal(active({messages:[question,{id:13,out:true,replyId:9}]}),12);
  assert.equal(active({peer:{kind:'bot',canSend:true},messages:[question,{id:13,out:true}]}),undefined);
  assert.equal(active({messages:[question,{id:13,keyboard:'hide'}]}),undefined);
  assert.equal(active({latestHistory:{messages:[{...question,id:14}]}}),14);
});

test('одноразовая клавиатура переживает ответ и прокрутку свежей истории только в своей теме',()=>{
  const message={id:30,keyboard:'reply',singleUse:true,buttons:[[{id:'one',text:'Ещё'}]]};
  const post=id=>({id,out:true});
  const first=replyKeyboardSnapshot({messages:[message,post(31),post(32)],more:true});
  assert.equal(first.keyboard.id,30);
  const later=replyKeyboardSnapshot({messages:[post(32),post(33)],more:true},first);
  assert.deepEqual(later.keyboard,first.keyboard);
  const replyKeyboards=new Map([[JSON.stringify(['peer',22]),later]]);
  const scoped={replyKeyboards,active:'peer',topic:{id:22}};
  assert.deepEqual(activeReplyKeyboard(scoped),first.keyboard);
  for(const change of [{active:'other'},{topic:{id:21}},{topic:{id:22,closed:true}},{peer:{canSend:false}}]){
    assert.equal(activeReplyKeyboard({...scoped,...change}),null);
  }
  for(const page of [
    {messages:[post(31),{id:34,keyboard:'hide'}],more:true},
    {messages:[post(45)],more:true},
    {messages:[],more:false},
    {messages:[{...message,buttons:[]},post(32)],more:true},
    {messages:[post(29),post(32)],more:true},
  ])assert.equal(replyKeyboardSnapshot(page,later).keyboard,null);
  const markup=new Api.ReplyKeyboardMarkup({persistent:true,placeholder:'Размер',rows:[]});
  assert.equal(fmt({replyMarkup:markup}).persistent,true);
  assert.equal(fmt({replyMarkup:markup}).inputPlaceholder,'Размер');
});
