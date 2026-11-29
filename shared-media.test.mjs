import assert from 'node:assert/strict';
import test from 'node:test';
import {Api,utils} from 'teleproto';
import {albumAround,findInChat} from './message-tools.mjs';
import {groupsInCommon} from './chat-tools.mjs';
import {fetchVisual} from './media.mjs';
import {hudModel} from './src/hud.js';
import {sharedAudioDetails} from './src/message-preview.js';
import {language,setLanguage} from './src/i18n.js';
import {appendGalleryPage,createGalleryList,focusGalleryTile,galleryModel,moveGallery} from './src/shared-media.js';

const peer=new Api.InputPeerChannel({channelId:77n,accessHash:12n});
const entry={peer,row:{id:String(utils.getPeerId(peer))},topic:7};
const photo=(id,topic=7)=>new Api.Message({id,peerId:new Api.PeerChannel({channelId:77n}),date:123,message:'',replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:topic}),
  media:new Api.MessageMediaPhoto({photo:new Api.Photo({id:22n,sizes:[80,200,900].map(w=>new Api.PhotoSize({type:'m',w,h:w,size:50}))})})});

test('альбом из десяти открывается с обоих концов и исключает чужую тему, соседнюю группу и исчезающее фото',async()=>{
  const group=9007199254763333n;
  const row=(id,topic=7,groupedId=group)=>Object.assign(photo(id,topic),{groupedId});
  const media=Array.from({length:10},(_,i)=>row(34+i));
  const other=row(44);other.media.ttlSeconds=5;
  media[4].media.spoiler=true;
  const examples=[row(33,999),row(32,7,66n),...media.toReversed(),other];
  for(const anchor of [34,43]){
    const client={getMessages:async(p,q)=>{
      assert.equal(p,peer);
      if(q.ids)return [media.find(m=>m.id===anchor)];
      assert.equal(q.topMsgId,7);assert.equal(q.offsetId,anchor);assert.ok(q.filter instanceof Api.InputMessagesFilterPhotoVideo);
      return examples;
    }};
    const {messages}=await albumAround(client,entry,anchor,String(group));
    assert.deepEqual(messages.map(m=>m.id),media.map(m=>m.id));
    assert.equal(messages[4].mediaSpoiler,true);
    await assert.rejects(albumAround(client,entry,anchor,String(group+1n)),{status:404});
  }
});

test('галерея задаёт фильтр Telegram и проверяет принадлежность сообщения выбранной теме',async()=>{
  for(const [mode,Type] of [['photos',Api.InputMessagesFilterPhotoVideo],['gifs',Api.InputMessagesFilterGif],
    ['files',Api.InputMessagesFilterDocument],['links',Api.InputMessagesFilterUrl],['music',Api.InputMessagesFilterMusic],
    ['voice',Api.InputMessagesFilterRoundVoice]]){
    const client={getMessages:async(p,opts)=>{
      assert.equal(p,peer);assert.equal(opts.topMsgId,7);assert.equal(opts.offsetId,40);
      assert.ok(opts.filter instanceof Type);return [photo(30),photo(26,8)];
    }};
    const {messages}=await findInChat(client,entry,{mode,before:40});
    assert.deepEqual(messages.map(m=>m.id),[30]);
  }
});

test('в профиле Избранного каждая запись сохраняет свою длительность, подпись и исходное сообщение',async t=>{
  const previous=language();t.after(()=>setLanguage(previous));setLanguage('en');
  const recording=(id,attribute,mimeType,caption='')=>{
    const message=photo(id);
    message.message=caption;
    message.media=new Api.MessageMediaDocument({document:new Api.Document({
      id:BigInt(1000+id),mimeType,size:8000n,attributes:[attribute]})});
    return message;
  };
  const voice=recording(32,new Api.DocumentAttributeAudio({voice:true,duration:8}),'audio/ogg','Morning note');
  const round=recording(31,new Api.DocumentAttributeVideo({roundMessage:true,duration:56.8,w:120,h:120}),'video/mp4');
  const later=recording(30,new Api.DocumentAttributeAudio({voice:true,duration:65}),'audio/ogg');
  const music=recording(29,new Api.DocumentAttributeAudio({duration:3723,title:'Studio session',performer:'Piano trio'}),'audio/mpeg');
  for(const [mode,raw,expected] of [
    ['voice',[voice,round,later],[[32,'Voice message · Morning note','0:08'],[31,'Video note','0:57'],[30,'Voice message','1:05']]],
    ['music',[music],[[29,'Studio session · Piano trio','1:02:03']]]
  ]){
    const {messages}=await findInChat({getMessages:async()=>raw},entry,{mode});
    for(const selected of [undefined,new Map([[raw[0].id,messages[0]]])]){
      const model=hudModel({stage:'ready',chatDirectory:true,peer:{kind:'saved',id:'9'},view:{name:'messageResults',mode,messages,selected}});
      const items=model.actions.filter(a=>a.detail);
      assert.deepEqual(items.map(({detail:d})=>[d.id,d.preview,d.durationLabel]),expected);
      assert.ok(items.every(a=>a.label.endsWith(a.detail.durationLabel) && a.detail.date===123));
      assert.ok(items.every(a=>a.action===(selected?'toggleMessage':'openHistoryMessage')));
    }
  }
});

test('неизвестная длительность остаётся пустой, старые записи читаются и скрытые вложения не раскрываются',()=>{
  assert.equal(sharedAudioDetails({voiceDuration:65}).duration,'1:05');
  assert.equal(sharedAudioDetails({visual:{kind:'round',duration:51.7}}).duration,'0:52');
  assert.equal(sharedAudioDetails({attachment:{kind:'file',name:'note.m4a',playback:{kind:'audio'}}}).preview,'note.m4a');
  for(const duration of [undefined,0,-1,NaN,Infinity])
    assert.equal(sharedAudioDetails({audio:{kind:'voice',duration}}).duration,'');
  for(const hidden of [{expiring:true},{mediaSpoiler:true}])
    assert.equal(sharedAudioDetails({...hidden,audio:{kind:'round',duration:35}}),null);
  assert.equal(sharedAudioDetails({text:'Just text'}),null);
});

test('общие группы запрашиваются для участника профиля, сохраняют доступ к найденным чатам и позицию Telegram',async()=>{
  const user={peer:new Api.InputPeerUser({userId:73n,accessHash:28n}),row:{kind:'user'}};
  const entries=new Map(),calls=[];
  const chats=Array.from({length:32},(_,i)=>new Api.Chat({id:BigInt(201+i),title:'Group '+i}));
  chats[1].left=true;
  chats[31]=new Api.Channel({id:9007199254740993n,title:'Private',min:true});
  const existing={row:{id:'-201',name:'Updated title'}};
  entries.set('-201',existing);
  const session={directory:()=>({entries}),authorized:()=>({invoke:async request=>{
    assert.ok(request instanceof Api.messages.GetCommonChats);
    assert.equal(request.userId.userId,73n);
    calls.push(request.maxId);
    return {chats:request.maxId===0n?chats:[]};
  }})};
  const first=await groupsInCommon(session,user);
  assert.equal(first.chats.length,30);assert.equal(first.chats[0],existing.row);
  assert.equal(entries.get('-203').peer.chatId,203n);assert.equal(entries.has('-202'),false);
  assert.equal(first.next,'9007199254740993');
  assert.deepEqual(await groupsInCommon(session,user,first.next),{chats:[],next:null});
  await assert.rejects(groupsInCommon(session,user,'-1'),{status:400});
  await assert.rejects(groupsInCommon(session,{...user,row:{kind:'channel'}}),{status:400});
  assert.deepEqual(calls,[0n,9007199254740993n]);
});

test('плитка запрашивает небольшой вариант и не получает скрытое или исчезающее фото',async()=>{
  const message=photo(30),downloads=[];
  const client={getMessages:async()=>[message],downloadMedia:async(_message,options)=>{downloads.push(options.thumb.w);return Buffer.from('thumbnail');}};
  const load=()=>fetchVisual(client,entry,30,'22',undefined,{preview:'grid'});
  message.media.spoiler=true;assert.equal(await load(),null);
  message.media.spoiler=false;message.media.ttlSeconds=10;assert.equal(await load(),null);
  message.media.ttlSeconds=undefined;assert.ok(await load());assert.deepEqual(downloads,[200]);
});

const galleryPhotos=(first,count)=>Array.from({length:count},(_,i)=>({
  id:first-i,date:134,text:'Caption '+(first-i),visual:{kind:'photo',key:String(first-i+1000)}
}));
const modelFor=list=>galleryModel({mode:'photos',lists:{photos:list}},{active:'-77',topic:{id:7}});
const visibleIds=list=>modelFor(list).actions.filter(a=>a.tile).map(a=>a.value);
const selection=list=>{const m=modelFor(list);return m.actions[m.gallery.focus];};

test('сетка сдвигается по одному ряду в обе стороны и сохраняет номер выбранного фото',()=>{
  const list=createGalleryList('photos'),messages=galleryPhotos(12,9);
  messages[0].mediaSpoiler=true;
  appendGalleryPage(list,{messages,next:null});
  const first=modelFor(list),tiles=first.actions.filter(a=>a.tile);
  assert.deepEqual(first.actions.slice(0,3).map(a=>a.action),['back','galleryTab','galleryTab']);
  assert.equal(first.actions.length,9);
  assert.deepEqual(visibleIds(list),[12,11,10,9,8,7]);assert.equal(tiles[0].tile.path,null);
  assert.doesNotMatch(tiles[0].label,/Caption/);assert.match(tiles[1].tile.path,/preview=grid&topic=7$/);
  assert.equal(selection(list).value,12);
  for(let i=0;i<6;i++)moveGallery(list,1);
  assert.deepEqual(visibleIds(list),[9,8,7,6,5,4]);assert.equal(selection(list).value,6);
  assert.ok(first.gallery.neighbors.length<=12);
  assert.equal(modelFor(list).gallery.neighbors.some(p=>p.includes('/12/')),false);
  assert.equal(focusGalleryTile(list,12),false); // A stale tap must not open a replacement tile.
  for(let i=0;i<4;i++)moveGallery(list,-1);
  assert.deepEqual(visibleIds(list),[12,11,10,9,8,7]);assert.equal(selection(list).value,10);
  assert.equal(focusGalleryTile(list,7),true);assert.equal(selection(list).value,7);
  moveGallery(list,100);assert.equal(selection(list).value,4);
  moveGallery(list,1);assert.equal(selection(list).value,4);
  moveGallery(list,-100);assert.equal(selection(list).action,'back');
});

test('подгрузка на границе не пропускает фото, движение назад отменяет отложенный шаг',()=>{
  for(const reverse of [true,false]){
    const list=createGalleryList('photos');
    appendGalleryPage(list,{messages:galleryPhotos(100,25),next:76});
    for(let i=0;i<20;i++)assert.equal(moveGallery(list,1),false);
    assert.equal(moveGallery(list,1),true); // One row of lookahead.
    for(let i=0;i<7;i++)moveGallery(list,1);
    assert.equal(selection(list).value,76);
    assert.equal(appendGalleryPage(list,{messages:[...galleryPhotos(76,1),{...galleryPhotos(75,1)[0],expiring:true}],next:74}),0);
    if(reverse)moveGallery(list,-1);
    assert.equal(appendGalleryPage(list,{messages:galleryPhotos(73,6),next:null}),6);
    assert.equal(selection(list).value,reverse?77:73);
    assert.equal(list.positions.size,31);
    moveGallery(list,100);assert.equal(selection(list).value,68);
    assert.equal(moveGallery(list,1),false);
  }
});

test('пустые и повторные страницы не зацикливают загрузку и не перехватывают выбранную вкладку',()=>{
  const list=createGalleryList('photos');
  appendGalleryPage(list,{messages:[],next:10});
  moveGallery(list,1);assert.equal(selection(list).value,'gifs');
  appendGalleryPage(list,{messages:galleryPhotos(9,1),next:10});
  assert.equal(list.next,null);assert.equal(selection(list).value,'gifs');
  moveGallery(list,1);assert.equal(selection(list).value,9);
});
