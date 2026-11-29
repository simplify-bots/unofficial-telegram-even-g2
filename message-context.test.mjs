import test from 'node:test';
import assert from 'node:assert/strict';
import {chatFocusStep,heldMessage,initialChatTarget,layoutChat,messageItems,scrollForTarget,selectableChatHit,visibleChatText,focusTargets} from './src/display.js';
import {Api} from 'teleproto';
import {serializeMessage} from './telegram.mjs';
import {hudModel} from './src/hud.js';
import {groupAlbums} from './src/album.js';
import {messageActionView} from './src/message-actions.js';
import {pageShortcuts} from './src/glasses.js';
import {nearestPinnedId,pinAboveViewport,pinnedListFocus} from './src/pin-navigation.js';
import {language,languages,setLanguage} from './src/i18n.js';
import {isMenuNameWithinLimit} from '@evenrealities/even_hub_sdk';

const bubble=(id,y,h,btn)=>({message:{id},y,bottom:y+h,x:14,width:448,controls:btn?[{key:id+':callback'}]:[]});
test('удержание выбирает конкретное сообщение под указателем, фокусом клавиатуры или в середине дисплея',()=>{
 const layout={height:700,bubbles:[bubble(1,0,200,true),bubble(2,215,75,true),bubble(3,300,300,true)]};
 assert.equal(heldMessage(layout,200,null),3);
 assert.equal(heldMessage(layout,200,'2:callback'),2);
 assert.equal(heldMessage(layout,200,'media:2'),2);
 assert.equal(heldMessage(layout,200,'compose'),null);
 assert.equal(heldMessage(layout,200,null,{x:30,y:70}),2);
 assert.equal(heldMessage(layout,200,null,{x:500,y:70}),null);
 assert.equal(heldMessage(layout,200,null,{x:30,y:15}),null);
 const short={height:66,bubbles:[bubble(7,8,42)]};
 assert.equal(heldMessage(short,0,null),7);
 assert.equal(heldMessage(short,0,null,{x:40,y:120}),null);
 assert.equal(heldMessage({height:0,bubbles:[]},0,null),null);
});
test('контекст реплики сохраняет ограничения копирования, редактирования и закрепления',()=>{
 const peer={kind:'group',canSend:true,canPin:false};
 const msg={id:3,text:'Тест',canReact:true,out:false};
 const actions=(m,p=peer)=>messageActionView({name:'messageActions',messages:[m]},p).actions.map(a=>a.action);
 assert.ok(actions(msg).includes('copyMessage'));assert.ok(actions(msg).includes('selectFromMessage'));
 assert.ok(!actions({...msg,protectedContent:true}).includes('copyMessage'));
 assert.ok(!actions(msg,{...peer,protectedContent:true}).includes('forwardPicker'));
 assert.ok(!actions(msg).includes('editSent'));assert.ok(!actions(msg).includes('pinDialog'));
 assert.ok(actions(msg,{...peer,canPin:true}).includes('pinDialog'));
 assert.ok(!actions(msg).includes('confirmDelete'));
});

const sourcePeer=new Api.PeerUser({userId:42n});
const replyMessage=(id,body,header)=>serializeMessage(new Api.Message({
  id,peerId:sourcePeer,date:1700000000,message:body,...(header && {replyTo:new Api.MessageReplyHeader(header)}),
}));
function scene(messages,extra={}) {
  return hudModel({view:{name:'feed'},peer:{name:'Собеседник',kind:'user'},stage:'ready',active:'42',chatEpoch:1,
    chatDirectory:true,hiddenKeyboards:new Map(),messages,...extra});
}
const context={measureText:value=>({width:value.length*8})};

test('выбор реплик пропускает их кнопки, фиксированная панель учитывает права, а отдельная карточка сохраняет свою кнопку',()=>{
 const layout={height:710,viewport:168,bubbles:[bubble(7,20,260),bubble(8,300,100)]};
 layout.bubbles[0].controls=[{key:'photo-link',y:110,h:30,action:{action:'openLink'}}];
 layout.bubbles[1].controls=[{key:'8:addReaction',addReaction:true,action:{action:'reactionPicker'}}];
 const model={chat:{pinBanner:{},composer:{action:'editor',disabled:true},commands:{action:'view'}}};
 assert.equal(chatFocusStep(layout,model,150,'message:7',1).key,'message:8');
 assert.equal(chatFocusStep(layout,model,150,'message:8',-1).key,'message:7');
 assert.equal(chatFocusStep(layout,model,150,'commands',1).key,'pin:open');
 assert.equal(chatFocusStep(layout,model,150,'pin:open',1).key,'pin:list');
 assert.equal(chatFocusStep(layout,model,150,'pin:list',1).key,'commands');
 assert.equal(chatFocusStep(layout,model,150,'commands',-1).key,'pin:list');
 assert.equal(chatFocusStep(layout,model,150,'pin:list',-1).key,'pin:open');
 assert.equal(scrollForTarget(chatFocusStep(layout,model,150,'commands',-1),150,168,710),150);
 const embedded={chat:{itemsOnly:true,composer:{action:'back'}}};
 assert.ok(focusTargets(layout,embedded,150).every(c=>!c.wholeMessage));
 assert.equal(chatFocusStep(layout,embedded,150,'compose',1).key,'photo-link');
});

test('вверх из поля ввода возвращает фокус на нижнюю видимую реплику и сохраняет место чтения',()=>{
  const model={chat:{composer:{action:'editor'},commands:{action:'view'},pinBanner:{}}};
  const layout={height:480,viewport:150,bubbles:[bubble(1,8,72),bubble(2,120,170),bubble(3,310,168)]};
  layout.bubbles[1].controls=[{key:'schedule',action:{action:'press'}}];
  for(const [top,id] of [[0,2],[30,2],[160,2],[330,3]]){
    const target=chatFocusStep(layout,model,top,'compose',-1);
    assert.equal(target.key,'message:'+id);
    assert.equal(scrollForTarget(target,top,layout.viewport,layout.height),top);
  }
  assert.equal(chatFocusStep(layout,model,330,'compose',1).key,'commands');
  assert.equal(chatFocusStep({...layout,bubbles:[]},model,0,'compose',-1).key,'pin:list');
  const recording={chat:{...model.chat,voiceDraft:{cancel:{},primary:{}}}};
  assert.equal(chatFocusStep(layout,recording,330,'voiceDraftPrimary',-1).key,'voiceDraftCancel');
});

test('короткое нажатие отдаёт приоритет кнопкам записи, свайпы остаются внутри неё и пропускают занятые кнопки',()=>{
  const note=bubble(62,60,145), model={chat:{composer:{action:'editor'}}};
  note.message.visual={kind:'round'};note.mediaHeight=94;
  const control=(key,action,extra={})=>({key,action:{action},...extra});
  note.controls=[control('quote','openHistoryMessage',{quote:true}),control('seek','audioSeek'),
    control('read','readAudio'),control('play','listenAudio'),control('heart','toggleReaction')];
  const layout={height:480,bubbles:[bubble(61,4,42),note,bubble(63,220,42)]};
  const step=(key,direction)=>chatFocusStep(layout,model,0,key,direction)?.key;
  assert.deepEqual(messageItems(note).map(c=>c.key),['read','play','media:62','seek','quote']);
  assert.equal(step('read',1),'play');assert.equal(step('play',-1),'read');
  assert.equal(step('quote',1),'heart');assert.equal(step('heart',1),'message:62');assert.equal(step('read',-1),'message:62');
  assert.equal(step('message:62',1),'message:63');
  note.controls.find(c=>c.key==='read').action.disabled=true;
  assert.equal(messageItems(note)[0].key,'play');assert.equal(step('read',1),'play');
  assert.equal(step('play',-1),'message:62');assert.equal(heldMessage(layout,0,'play'),62);
});

test('кнопка бота и вариант опроса доступны до цитаты, реакции не перехватывают короткое нажатие на текст',()=>{
  const b=bubble(9,0,130);
  const quote={key:'quote',quote:true,action:{action:'openHistoryMessage'}};
  const reaction={key:'add',addReaction:true,action:{action:'reactionPicker'}};
  const chip={key:'chip',action:{action:'toggleReaction'}};
  for(const action of ['press','pollOption','mentionProfile','openLink']){
    b.controls=[quote,reaction,{key:'item',action:{action}},chip];
    assert.deepEqual(messageItems(b).map(c=>c.key),['item','quote']);
  }
  b.controls=[reaction,chip];
  assert.deepEqual(messageItems(b),[]);
});

test('раздел закрепов показывает только результаты своего чата или темы без верхней полосы и поля ввода',()=>{
  const pin={...replyMessage(5,'Planning'),pinned:true},other=replyMessage(6,'Just chatting');
  const view={name:'messageResults',mode:'pins',messages:[pin]};
  const initial=language();
  try{
    setLanguage('en');
    for(const [peer,topic,subtitle] of [
      [{kind:'user',name:'Maria'},null,'Maria'],
      [{kind:'saved',name:'My name'},null,'Saved Messages'],
      [{kind:'group',name:'Studio North'},{id:7,name:'Workshop'},'Studio North › Workshop'],
    ]){
      const state={peer,topic,pinHead:{message:other,count:22},view};
      const m=scene([other],state);
      assert.equal(m.title,'1 pinned message');assert.equal(m.subtitle,subtitle);
      assert.ok(m.pinnedList);assert.equal(m.chat,undefined);
      assert.deepEqual(m.actions.filter(a=>a.detail).map(a=>a.value.id),[5]);
      assert.ok(!pageShortcuts(m).some(a=>['editor','pins','saved','record'].includes(a.action)));
      assert.equal(scene([other],{...state,view:{...view,messages:[]}}).emptyLabel,'No pinned messages yet');
    }
    setLanguage('ru');
    const count=overrides=>scene([],{view:{...view,next:5,pinRevision:3},pinHead:{message:pin,count:84,revision:3,...overrides}}).title;
    assert.equal(count({}),'84 закреплённых сообщения');assert.equal(count({count:11}),'11 закреплённых сообщений');
    assert.equal(count({approximate:true}),'≈ 84 закреплённых сообщения');
    assert.equal(count({revision:2}),'Закреплённые сообщения');assert.equal(count({message:other}),'Закреплённые сообщения');
    setLanguage('fr');assert.equal(scene([],{view}).title,'1 message épinglé');
  }finally{setLanguage(initial);}
});

test('меню из середины переписки открывает доступные действия текущего чата и закреп с полосы',()=>{
  const pin=replyMessage(31,'Встреча');
  const peer={name:'Собеседник',kind:'user',canSend:true,canVoice:true};
  const chat=scene([pin],{peer,pinHead:{message:pin,count:3}}).chat;
  const direct=chat=>pageShortcuts({chat}).filter(item=>item.chatKey!=null && item.action!=='view');
  const initial=language();
  try{
    for(const lang of languages){
      setLanguage(lang);
      const menu=pageShortcuts({chat});
      assert.ok(menu.every(item=>isMenuNameWithinLimit(item.itemName)));
      assert.deepEqual(menu.slice(0,4).map(a=>[a.action,a.value]),[
        [chat.commands.action,chat.commands.value],['editor','message'],['record',undefined],['openHistoryMessage',{id:31,fromPin:true}]]);
      assert.equal(menu[0].chatKey,chat.key);assert.ok(menu.length<=10);
      assert.ok(menu.some(item=>item.action==='pins'));
      assert.equal(new Set(menu.map(item=>item.itemID)).size,menu.length);
    }
  }finally{setLanguage(initial);}
  const prompt={...chat,composer:{action:'botReply',value:14},voice:{action:'record',value:14}};
  assert.deepEqual(direct(prompt).slice(0,2).map(a=>[a.action,a.value]),[['botReply',14],['record',14]]);
  assert.deepEqual(direct(scene([pin],{peer:{...peer,canSend:false,canVoice:false}}).chat),[]);
  assert.deepEqual(direct(scene([pin],{peer,topic:{id:3,name:'Архив',closed:true}}).chat),[]);
  assert.deepEqual(direct(scene([pin],{peer,busy:true}).chat),[]);
  assert.deepEqual(direct({...chat,voiceDraft:{}}),[]);
  assert.deepEqual(direct({...chat,composer:{action:'back'},voice:{action:'pinDialog'},pinBanner:null}),[]);
});

test('меню очков ведёт в ту же панель темы и учитывает права публикации и просмотр отдельной реплики',()=>{
  const peer={id:'42',kind:'group',name:'Studio North',canSend:true,canVoice:true,canGif:true,canSticker:true};
  const topic={id:2,name:'Lobby',closed:true};
  const message=replyMessage(31,'Sample');
  const chat=scene([message],{peer,topic}).chat;
  const state={stage:'ready',view:chat.commands.value,stack:[{name:'feed'}],peer,topic,messages:[message],
    active:'42',chatDirectory:true,hiddenKeyboards:new Map(),chatEpoch:1,pinHead:{message,count:1}};
  const sheet=hudModel(state);
  assert.equal(pageShortcuts({chat})[0].value.name,'commands');
  assert.equal(sheet.sheet.chatActions.parent,peer.name);
  assert.equal(sheet.sheet.background.pinBanner.open.value.id,message.id);
  assert.equal(sheet.sheet.background.key,chat.key);
  assert.deepEqual(sheet.actions.slice(0,5).map(a=>a.action),['profile','historySearch','pins','catchUp','notifications']);
  assert.ok(!sheet.actions.some(a=>['pickAttachment','scheduled','stickers','savedGifs'].includes(a.action)));
  const saved=hudModel({...state,topic:null,peer:{...peer,kind:'saved'}});
  assert.deepEqual(saved.actions.slice(0,5).map(a=>a.action),['profile','savedFilter','pins','catchUp','savedSources']);
  for(const view of [{...chat,commands:{action:'singleActions',value:message}},{...chat,voiceDraft:{}}]){
    assert.ok(!pageShortcuts({chat:view}).some(item=>item.value?.name==='commands'));
  }
});

test('реакцию на своё и входящее сообщение можно выбрать по значку даже при пустых счётчиках',()=>{
  const one={...replyMessage(3,'Встречаемся завтра'),out:true},two=replyMessage(4,'Договорились');
  const model=scene([one,two]),layout=layoutChat(context,model.chat.messages);
  for(const b of layout.bubbles){
    const c=b.controls.find(hit=>hit.addReaction);
    assert.equal(c.action.action,'reactionPicker');assert.equal(c.action.value,b.message.id);
    assert.ok(b.message.out ? c.x+c.w<=b.x : c.x>=b.x+b.width);
    assert.ok(focusTargets(layout,model).includes(c));
    const screenY=layout.contentTop+Math.max(0,layout.viewport-layout.height)+c.y+5;
    assert.equal(heldMessage(layout,0,null,{x:c.x+5,y:screenY}),b.message.id);
  }
  const saved=scene([one],{peer:{kind:'saved',name:'Избранное'}});
  assert.ok(!layoutChat(context,saved.chat.messages).bubbles[0].controls.some(c=>c.addReaction));
});

test('соседние файлы без подписи выбираются для реакции по собственному ID под закрепом',()=>{
  function file(id,name,out=false){
    const doc=new Api.Document({id:BigInt(id),size:1258291n,mimeType:'image/heic',
      attributes:[new Api.DocumentAttributeFilename({fileName:name})]});
    return serializeMessage(new Api.Message({id,peerId:sourcePeer,out,date:1700000000,message:'',
      media:new Api.MessageMediaDocument({document:doc})}));
  }
  const first=file(51,'IMG_8516.HEIC'),second=file(52,'IMG_8517.HEIC',true);
  const model=scene([first,second],{pinHead:{message:replyMessage(1,'Закреплено'),count:2}});
  const layout=layoutChat(context,model.chat.messages,model.chat.pinBanner);
  const targets=focusTargets(layout,model).filter(c=>c.addReaction);
  assert.deepEqual(targets.map(c=>c.action.value),[51,52]);
  for(const [i,target] of targets.entries()){
    const source=[first,second][i];
    assert.ok(target.action.description.includes(source.attachment.name));
    assert.equal(heldMessage(layout,0,target.key),source.id);
    const top=scrollForTarget(target,i?0:layout.height,layout.viewport,layout.height);
    assert.ok(target.fileBounds.y>=top && target.fileBounds.y+target.fileBounds.h<=top+layout.viewport);
  }
  const disabled=scene([{...second,canReact:false}]),saved=scene([first],{peer:{kind:'saved',name:'Избранное'}});
  for(const other of [disabled,saved])assert.ok(!focusTargets(layoutChat(context,other.chat.messages),other).some(c=>c.addReaction));
});

test('первое нажатие оставляет частично видимое фото в фокусе перед реакцией соседней реплики',()=>{
  const layout={height:900,contentTop:78,viewport:168,bubbles:[bubble(7,0,220),bubble(8,230,75)]};
  const photo={key:'media:7',messageId:7,mediaTarget:true,y:78,h:83,fullyVisible:false,action:{}};
  const chip={key:'8:reaction:🔥',messageId:8,y:217,h:21,fullyVisible:true,action:{}};
  const compose={key:'compose',toolbar:true,y:252,h:30,fullyVisible:true,action:{}};
  assert.equal(initialChatTarget(layout,116,[photo,chip,compose]),photo);
  assert.ok(selectableChatHit(photo));assert.ok(!selectableChatHit({...photo,h:2}));
  assert.ok(!selectableChatHit({...photo,mediaTarget:false}));
  assert.equal(initialChatTarget(layout,236,[chip,compose]),chip);
  assert.equal(initialChatTarget(layout,116,[compose]),compose);
  assert.equal(scrollForTarget({key:'media:7',y:30,h:230},116,168,900),116);
});

test('с полосы закрепов выбирается нужный снимок в альбоме, включая файл и скрытое фото',()=>{
  for(const kind of ['photo','filePhoto']){
    const messages=[21,22].map(id=>({...replyMessage(id,''),albumId:'101',pinned:true,
      visual:{kind,key:String(id),width:400,height:600},mediaSpoiler:id===22,
      ...(kind==='filePhoto' && {attachment:{kind:'file',name:id+'.png'}})}));
    const previous=replyMessage(17,'Другой закреп');
    const model=scene([],{view:{name:'historyWindow',fromPin:true,target:22,messages,pinHead:{message:previous,count:5}}});
    const layout=layoutChat(context,model.chat.messages,model.chat.pinBanner);
    assert.equal(layout.bubbles.length,1);
    const target=chatFocusStep(layout,model,0,'pin:open',1);
    assert.equal(target.key,'media:22');assert.equal(target.action.action,'spoiler');assert.equal(target.action.value,22);
    assert.equal(chatFocusStep(layout,model,0,target.key,-1).key,'pin:open');
    assert.equal(chatFocusStep(layout,model,0,target.key,1).key,'pin:list');
    assert.equal(chatFocusStep(layout,model,layout.height,'pin:open',1).key,'pin:list');
  }
});

test('цитата показывает именно выбранный фрагмент со скрытым спойлером и ведёт к сообщению в своём диалоге',()=>{
  const original=replyMessage(3,'Весь текст');
  const header={replyToMsgId:3,replyToPeerId:sourcePeer,quoteText:'Ответ: секрет',quoteEntities:[new Api.MessageEntitySpoiler({offset:7,length:6})]};
  const reply=replyMessage(5,'Согласен',header),model=scene([original,reply]);
  const layout=layoutChat(context,model.chat.messages),last=layout.bubbles[1],link=last.controls[0];
  assert.equal(link.quote.author,'Собеседник');assert.equal(link.quote.text,'Ответ: •••');
  assert.deepEqual(link.action.value,{id:3,fromReply:5});assert.equal(last.lines.join(' '),'Согласен');
  assert.ok(focusTargets(layout,model).some(c=>c.key==='5:original'));
  assert.ok(visibleChatText(layout,0).join(' ').includes('Ответ: •••'));
  assert.ok(!visibleChatText(layout,0).join(' ').includes('секрет'));
  const foreign=replyMessage(6,'Согласен',{...header,replyToPeerId:new Api.PeerChannel({channelId:42n})});
  const different=layoutChat(context,scene([original,foreign]).chat.messages).bubbles.at(-1).controls[0];
  assert.equal(different.quote.text,link.quote.text);assert.ok(different.action.disabled);
});
test('цитата старой реплики отличает загружаемый оригинал, удалённое сообщение и обычную отметку темы',()=>{
  const reply=replyMessage(8,'Да',{replyToMsgId:3}),load=extra=>scene([reply],extra).chat.messages[0].quote;
  assert.equal(load({}).text,'Открыть сообщение');
  assert.equal(load({replySources:new Map([[3,{source:null}]])}).missing,true);
  assert.equal(load({replySources:new Map([[3,{source:{out:true,preview:'Видеокружок'}}]])}).text,'Видеокружок');
  assert.ok(!load({topic:{id:3}}));
});
test('альбом сохраняет единственную цитату и оставляет разные цитаты доступными по отдельности',()=>{
  const make=(id,quote,hasCaption=false)=>({id,date:1,albumId:'22',visual:{kind:'photo'},rows:[],quote,hasCaption});
  const q={id:2,text:'Пример',author:'Кира'};
  assert.deepEqual(groupAlbums([make(3,q),make(4,null,true)])[0].quote,q);
  assert.equal(groupAlbums([make(3,q),make(4,{...q,id:1})]).length,2);
});
test('при переходе по ответу закреп, статус, ввод, голос и меню остаются в обычной ленте',()=>{
  const target=replyMessage(3,'Снова здесь, снова здесь.'),reply=replyMessage(205,'Согласен',{replyToMsgId:3});
  const model=scene([target,reply],{view:{name:'feed',replyHighlight:{id:3,passage:{text:'здесь',offset:19}},replyTrail:[205]},
    peer:{name:'Собеседник',kind:'user',canSend:true,canVoice:true,presence:{kind:'online',until:Date.now()/1000+200}},
    more:true,catchup:{next:205},pinHead:{count:3,message:target}});
  assert.equal(model.chat.key,'42:0:1');assert.ok(model.subtitle);
  assert.equal(model.chat.composer.action,'editor');assert.equal(model.chat.voice.action,'record');
  assert.equal(model.chat.commands.value.name,'commands');assert.equal(model.chat.pinBanner.count,3);
  assert.ok(model.chat.more && model.chat.newer);
  assert.equal(model.chat.latest.action,'backToReply');assert.ok(model.chat.messages[0].highlight);
  assert.deepEqual(model.chat.messages[0].passage,{offset:19,length:5});
  assert.ok(focusTargets(layoutChat(context,model.chat.messages,model.chat.pinBanner),model).some(c=>c.key==='latest'));
});

test('закрепление использует фиксированную полосу, фокус и область чтения ограничены видимой перепиской',()=>{
  const original=replyMessage(3,'Маршрут'),latest=replyMessage(8,'Да');
  const model=scene([latest],{pinHead:{message:original,count:12}}),banner=model.chat.pinBanner;
  assert.equal(banner.summary,'Маршрут');assert.equal(banner.count,12);
  assert.deepEqual(banner.open.value,{id:3,fromPin:true});assert.equal(banner.list.action,'pins');
  const normal=layoutChat(context,model.chat.messages),pinned=layoutChat(context,model.chat.messages,banner);
  assert.equal(pinned.viewport+pinned.contentTop,normal.viewport+normal.contentTop);
  assert.ok(pinned.contentTop>normal.contentTop);
  assert.deepEqual(focusTargets(pinned,model).slice(0,2).map(c=>c.key),['pin:open','pin:list']);
  assert.equal(heldMessage(pinned,0,null,{x:35,y:pinned.contentTop-1}),null);
  assert.equal(scene([latest],{view:{name:'historyWindow',messages:[original],target:3,fromPin:true}}).chat.composer.label,'К переписке');
  assert.ok(!scene([latest]).chat.pinBanner);
});

test('полоса выбирает закреп строго выше верхней реплики и обходит границы неполных страниц',()=>{
  const messages=[90,60,30,10].map(id=>replyMessage(id,String(id)));
  const head={message:messages[0],count:4,position:4};
  const pages=[{before:0,messages:messages.slice(0,2),next:60}];
  assert.equal(pinAboveViewport(head,99,pages),head);
  assert.equal(pinAboveViewport(head,90,pages).position,3);
  assert.equal(pinAboveViewport(head,60,pages),undefined);
  pages.unshift({before:60,messages:messages.slice(2),next:null});
  assert.equal(pinAboveViewport(head,60,pages).message.id,30);
  assert.equal(pinAboveViewport(head,30,pages).position,1);
  assert.equal(pinAboveViewport(head,10,pages),head);
  assert.equal(pinAboveViewport({...head,count:1},1,[]).message.id,90);
});

test('список закрепов открывает точное попадание либо ближайшего по времени соседа в обе стороны',()=>{
  const rows=[{id:980,date:60},{id:10,date:50}];
  assert.equal(nearestPinnedId(rows,{id:10,date:50}),10);
  assert.equal(nearestPinnedId(rows,{id:12,date:59}),980);
  assert.equal(nearestPinnedId(rows,{id:979,date:51}),10);
  assert.equal(nearestPinnedId(rows,{id:500,date:55}),10);
  assert.equal(nearestPinnedId(rows,{id:2}),10);
  assert.equal(nearestPinnedId(rows,{id:1000}),980);
  assert.equal(nearestPinnedId(rows,null),980);
  assert.equal(nearestPinnedId([],null),undefined);
});

test('фокус списка закрепов следует за местом чтения, загрузкой и обновлением карточек',()=>{
  const back={action:'back'}, retry={action:'retryPins'}, select={action:'startSelecting'}, more={action:'moreResults'};
  const card=id=>({action:'openHistoryMessage',detail:{id}});
  const page=[back,select,more,card(60),card(80),card(100)];
  assert.equal(page[pinnedListFocus(page,[back,retry],1,80)].detail.id,80);
  assert.equal(page[pinnedListFocus(page,null,0,undefined)].detail.id,100);
  const older=[back,select,card(20),card(40),...page.slice(3)];
  assert.equal(older[pinnedListFocus(older,page,2,60)].detail.id,40);
  assert.equal(pinnedListFocus(page,page,2,60),2);
  assert.equal(older[pinnedListFocus(older,page,4,100)].detail.id,80);
  assert.equal(pinnedListFocus(older,page,1,80),1);
  const selected=page.map(a=>a.detail?{...a,action:'toggleMessage'}:a);
  assert.equal(selected[pinnedListFocus(selected,page,3,100)].detail.id,60);
  assert.equal(pinnedListFocus([back,{...select,disabled:true}],page,5,100),0);
});

test('событие закрепления ведёт к своей реплике, даже когда закреп снят или реплика открывает тему',()=>{
  const event=(header,action=new Api.MessageActionPinMessage({}))=>serializeMessage(new Api.MessageService({
    id:88,peerId:sourcePeer,date:1700000001,action,replyTo:new Api.MessageReplyHeader(header),
  }));
  const pin=event({replyToMsgId:33}),source={...replyMessage(33,'Цена секрет'),entities:[{className:'MessageEntitySpoiler',offset:5,length:6}]};
  const topic={id:33,name:'Студия'};
  const ui=(rows,extra={})=>scene(rows,{topic,...extra});
  const model=ui([source,pin]),layout=layoutChat(context,model.chat.messages);
  const cell=layout.bubbles.at(-1),key='88:pin-event';
  assert.deepEqual(cell.lines,['Закреплено сообщение','Цена •••']);
  assert.deepEqual(cell.controls[0].action.value,{id:33,fromPinEvent:88});
  assert.ok(focusTargets(layout,model).some(control=>control.key===key));
  assert.match(visibleChatText(layout,0).join(' '),/Цена •••/);
  const current=ui([pin],{view:{name:'historyWindow',messages:[source],target:33,fromPinEvent:88}});
  assert.equal(current.chat.composer.label,'К событию');
  assert.ok(current.chat.messages[0].highlight);
  const cached=ui([pin],{replySources:new Map([[33,{source:{preview:'Из архива'}}]])});
  assert.equal(cached.chat.messages[0].pinnedEvent.text,'Из архива');
  const missing=ui([source,pin],{replySources:new Map([[33,{source:null,at:Date.now()}]])});
  const unavailable=layoutChat(context,missing.chat.messages).bubbles.at(-1);
  assert.deepEqual(unavailable.lines,['Закреплено сообщение','Сообщение недоступно']);assert.deepEqual(unavailable.controls,[]);
  assert.equal(ui([{...source,expiring:true},pin]).chat.messages.at(-1).pinnedEvent.text,'Вложение');
  for(const other of [event({replyToMsgId:33,replyToPeerId:new Api.PeerChannel({channelId:42n})}),
    event({replyToMsgId:88}),event({}),event({replyToMsgId:33},new Api.MessageActionCustomAction({message:'Закреплено сообщение'}))]){
    const card=layoutChat(context,ui([other]).chat.messages).bubbles[0];
    assert.deepEqual(card.controls,[]);assert.equal(card.lines.length,1);
  }
});
