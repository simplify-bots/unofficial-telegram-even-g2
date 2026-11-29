import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {describeService,serviceText} from './service-messages.mjs';
import {formatService} from './src/service-format.js';
import {messagePreview,rowPreview} from './src/message-preview.js';
import {setLanguage} from './src/i18n.js';
import {serializeMessage} from './telegram.mjs';

const user=(name,id=8n)=>new Api.User({id,firstName:name});
const display=(action,extra={})=>({action,sender:user('Подарок'),fromId:new Api.PeerUser({userId:8n}),...extra});

test('название темы, актор и пользовательские поля сохраняются при переключении языка',()=>{
  const event=describeService(display(new Api.MessageActionTopicEdit({title:'Подарок',hidden:false,closed:true,iconEmojiId:0n})));
  assert.equal(formatService(event,'ru'),'Подарок · Тема закрыта · Тема снова видна · Название темы «Подарок» · Изменена иконка темы');
  assert.equal(formatService(event,'en'),'Подарок · Topic closed · Topic unhidden · Topic title “Подарок” · Topic icon changed');
  assert.equal(formatService(event,'fr'),'Подарок · Sujet fermé · Sujet de nouveau visible · Nom du sujet «\u202fПодарок\u202f» · Icône du sujet modifiée');
  const justTitle=describeService(display(new Api.MessageActionTopicEdit({title:'Новая'})));
  assert.equal(justTitle.parts.length,1);
  const literal=describeService(display(new Api.MessageActionCustomAction({message:'  Тема закрыта  '})));
  assert.equal(formatService(literal,'en'),'  Тема закрыта  ');
});

test('продолжительность, участники и неизвестное событие не раскрывают внутренние данные',()=>{
  for(const [seconds,expected] of [[86400,'1 d'],[7200,'2 h'],[180,'3 min'],[37,'37 s']]){
    const event=describeService(display(new Api.MessageActionSetMessagesTTL({period:seconds})));
    assert.equal(formatService(event,'en'),'Подарок · Auto-delete after '+expected);
  }
  const added=describeService(display(new Api.MessageActionChatAddUser({users:[9n]}),{actionEntities:[user('Тема открыта $&',9n)]}));
  assert.equal(formatService(added,'en'),'Подарок · Added to the chat: Тема открыта $&');
  assert.match(serviceText(display(new Api.MessageActionChatAddUser({users:[8n]}))),/Вступление в группу/);
  for(const kind of ['PaymentSentMe','WebViewDataSentMe','UnknownFutureEvent']){
    const event=describeService(display({className:'MessageAction'+kind,payload:'private-token',info:{email:'private-email'}}));
    assert.doesNotMatch(JSON.stringify(event),/private-|UnknownFutureEvent/);
    assert.notEqual(formatService(event,'fr'),formatService(event,'ru'));
  }
});

test('новые события, старые клиенты и реальные подписи в предпросмотре',()=>{
  const notice=new Api.MessageService({id:4,peerId:new Api.PeerUser({userId:9n}),date:123,action:new Api.MessageActionPinMessage({})});
  const data=serializeMessage(notice);
  try {
    setLanguage('en');
    assert.equal(data.service,'Закреплено сообщение');
    assert.equal(messagePreview(data),'Message pinned');
    assert.equal(messagePreview({service:'Старое уведомление'}),'Старое уведомление');
    assert.equal(rowPreview({previewService:data.serviceMeta}),'Message pinned');
    assert.equal(rowPreview({previewInfo:{draft:true,body:'Подарок'}}),'Draft · Подарок');
    assert.equal(rowPreview({previewInfo:{sender:'Вы',body:'Фото'}}),'Вы: Фото');
    assert.equal(rowPreview({previewInfo:{out:true,body:'Фото',media:true}}),'You: Photo');
    assert.equal(messagePreview({text:'Фото'}),'Фото');
  }finally{setLanguage('ru');}
});
