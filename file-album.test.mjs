import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {TelegramSession,serializeMessage} from './telegram.mjs';
import {albumAround} from './message-tools.mjs';
import {reactionPicker,setReaction} from './reactions.mjs';
import {fetchVisual} from './media.mjs';
import {hudModel} from './src/hud.js';
import {messageBubble} from './src/album.js';
import {layoutChat,heldMessage,visibleChatText} from './src/display.js';
import {messageActionView} from './src/message-actions.js';
import {visibleInboxId,visibleMessageIds} from './src/read-position.js';

const group=9100000000000000001n,peer=new Api.PeerUser({userId:42n});
const entry={row:{id:'42',name:'Studio',kind:'user'},peer,entity:new Api.User({id:42n})};
const thumb=new Api.PhotoSize({type:'s',w:90,h:90,size:700});
function file(id,name,options={}){
  return new Api.Message({id,peerId:peer,date:1700000000,message:'',groupedId:group,...options.message,
    media:new Api.MessageMediaDocument({document:new Api.Document({id:BigInt(id+1000),size:1200000n,mimeType:options.mime || 'image/heic',
      thumbs:options.thumbs || [],attributes:[new Api.DocumentAttributeFilename({fileName:name}),...(options.attributes || [])]})})});
}
const song=(id,title)=>file(id,title+'.mp3',{mime:'audio/mpeg',attributes:[
  new Api.DocumentAttributeAudio({title,performer:'Studio North',duration:83})]});
const countHeart=(chosen=false)=>new Api.MessageReactions({results:[new Api.ReactionCount({
  reaction:new Api.ReactionEmoji({emoticon:'❤️'}),count:1,...(chosen && {chosenOrder:0})})]});
const ctx={measureText:s=>({width:s.length*8})};
function feed(raw,extra={}){
  const model=hudModel({stage:'ready',active:'42',peer:entry.row,view:{name:'feed'},chatDirectory:true,
    hiddenKeyboards:new Map(),messages:raw.map(serializeMessage),...extra});
  return layoutChat(ctx,model.chat.messages,{message:{id:7}});
}

test('две HEIC в одном пузыре имеют отдельные строки и одну общую реакцию под обеими',()=>{
  const first=file(51,'IMG_8518.HEIC',{thumbs:[thumb],message:{reactions:countHeart(true)}});
  const second=file(52,'IMG_8517.HEIC',{thumbs:[thumb]});
  const single=file(53,'IMG_8517.HEIC',{message:{groupedId:undefined}});
  const layout=feed([first,second,single],{unreadId:52});
  assert.equal(layout.bubbles.length,2);
  const [album,neighbor]=layout.bubbles;
  assert.ok(album.message.unreadStart);assert.equal(messageBubble(layout,52),album);
  assert.deepEqual(visibleMessageIds([album],album.y,album.height),[51,52]);
  const rows=album.controls.filter(c=>c.fileRow);
  assert.deepEqual(rows.map(c=>[c.ownerId,c.fileRow.card.title]),[[51,'IMG_8518.HEIC'],[52,'IMG_8517.HEIC']]);
  assert.match(rows[1].fileRow.thumbnail,/42\/media\/52\/1052\?preview=grid/);
  assert.equal(heldMessage(layout,0,rows[1].key),52);
  assert.deepEqual(rows.map(c=>c.action.action),['messageContext','messageContext']);
  assert.equal(rows[1].action.value,52,'удержание и возврат ведут к нажатой строке');
  const chips=album.controls.filter(c=>c.chip);
  assert.equal(chips.length,1);assert.equal(chips[0].action.value.id,51);
  assert.ok(chips[0].y>=rows.at(-1).y+rows.at(-1).h);
  assert.equal(album.controls.filter(c=>c.addReaction).length,1);
  assert.equal(album.controls.find(c=>c.addReaction).action.value,51);
  assert.equal(neighbor.controls.find(c=>c.addReaction).action.value,53);
  assert.equal(messageActionView({name:'messageActions',messages:[serializeMessage(second)]},entry.row).actions
    .find(a=>a.action==='reactionPicker').label,'Реакции на альбом');
});

test('документы разных форматов сохраняют свои подписи, миниатюры и исходные переходы',()=>{
  const pdf=file(10,'Drawing.pdf',{mime:'application/pdf',message:{message:'First note'}});
  const unrelated=file(11,'Separate.pdf',{mime:'application/pdf',message:{groupedId:71n}});
  const jpg=file(12,'Photo.jpg',{mime:'image/jpeg',thumbs:[thumb],message:{message:'Second secret',
    entities:[new Api.MessageEntitySpoiler({offset:7,length:6})]}});
  const zip=file(13,'Sources.zip',{mime:'application/zip'});
  const layout=feed([pdf,unrelated,jpg,zip]),[album]=layout.bubbles;
  assert.equal(layout.bubbles.length,2);assert.deepEqual(album.message.album.map(m=>m.id),[10,12,13]);
  const rows=album.controls.filter(c=>c.fileRow);
  assert.equal(rows[1].action.value.mediaPost,12);assert.equal(rows[1].action.value.name,'media');
  assert.match(rows[1].fileRow.thumbnail,/\/12\/1012/);assert.equal(rows[2].fileRow.thumbnail,undefined);
  const visible=visibleChatText(layout,rows[0].y+24).join(' ');
  assert.match(visible,/First note/);assert.match(visible,/Second •••/);assert.doesNotMatch(visible,/secret/);
  assert.ok(rows[0].y+rows[0].h<=rows[1].y);
  assert.equal(album.controls.find(c=>c.action.action==='spoiler').action.value,12);
  assert.equal(messageBubble(layout,11).message.id,11);
  assert.equal(visibleInboxId(layout.bubbles,album.y,album.bottom-album.y),10);
  const after=layout.bubbles[1];
  assert.equal(visibleInboxId(layout.bubbles,after.y,after.height),13);
});

test('треки образуют плейлист, голосовые и кружочки сохраняют отдельные сообщения',()=>{
  const voice=file(23,'Voice.ogg',{mime:'audio/ogg',attributes:[new Api.DocumentAttributeAudio({duration:4,voice:true})]});
  const round=file(24,'Clip.mp4',{mime:'video/mp4',attributes:[new Api.DocumentAttributeVideo({roundMessage:true,duration:4,w:240,h:240})]});
  const layout=feed([song(20,'Overture'),song(21,'Interlude'),file(22,'Original.pdf',{mime:'application/pdf'}),voice,round]);
  assert.equal(layout.bubbles.length,4);
  const rows=layout.bubbles[0].controls.filter(c=>c.fileRow);
  assert.deepEqual(rows.map(c=>c.fileRow.card.title),['Overture','Interlude']);
  assert.equal(rows[1].fileRow.card.detail,'Studio North · 1:23');
  assert.deepEqual(rows.map(c=>[c.action.action,c.action.value,c.action.token]),[
    ['listenAudio',20,'1020'],['listenAudio',21,'1021']]);
  assert.equal(heldMessage(layout,0,rows[1].key),21);
  assert.equal(layout.bubbles[0].controls.filter(c=>c.action.action==='listenAudio').length,2);
  assert.deepEqual(layout.bubbles.slice(-2).map(b=>b.message.audio.kind),['voice','round']);
});

test('фото, обложка Live Photo и видео образуют мозаику, изображение, отправленное файлом, остаётся строкой',()=>{
  const photo=(id,livePhoto)=>new Api.Message({id,peerId:peer,date:1700000000,groupedId:group,message:'',
    media:new Api.MessageMediaPhoto({livePhoto,photo:new Api.Photo({id:BigInt(id),sizes:[thumb]})})});
  const video=file(3,'Fragment.mp4',{mime:'video/mp4',attributes:[new Api.DocumentAttributeVideo({w:320,h:200,duration:4})]});
  const imageFile=file(4,'Preview.png',{mime:'image/png',message:{groupedId:group+1n}});
  const pdf=file(5,'Notes.pdf',{mime:'application/pdf',message:{groupedId:group+1n}});
  const [mosaic,stack]=feed([photo(1,false),photo(2,true),video,imageFile,pdf]).bubbles;
  assert.deepEqual(mosaic.controls.filter(c=>c.albumTile).map(c=>c.image.kind),['photo','photo','video']);
  const play=mosaic.controls.find(c=>c.action.action==='listenAudio');
  assert.match(play.action.description,/3\/3/);assert.equal(play.ownerId,3);assert.equal(play.action.token,'1003');
  assert.deepEqual(stack.controls.filter(c=>c.fileRow).map(c=>c.fileRow.card.title),['Preview.png','Notes.pdf']);
});

test('миниатюра HEIC читается только для указанного вложения и никогда не требует оригинал',async()=>{
  const m=file(21,'Original.heic',{thumbs:[thumb]});
  const bytes=Buffer.from([255,216,255,224]),calls=[];
  const client={getMessages:async()=>[m],downloadMedia:async(msg,options)=>{assert.equal(msg,m);calls.push(options.thumb);return bytes;}};
  const get=(key='1021',scope=entry,preview='grid')=>fetchVisual(client,scope,21,key,undefined,{preview});
  assert.deepEqual(await get(),{bytes,type:'image/jpeg'});
  assert.equal(await get('1000'),null);assert.equal(await get('1021',{...entry,topic:3}),null);
  assert.equal(await get('1021',entry,'detail'),null);
  m.media.spoiler=true;assert.equal(await get(),null);
  m.media.spoiler=false;m.media.ttlSeconds=4;assert.equal(await get(),null);
  assert.deepEqual(calls,[thumb]);
});

test('выбор с любой строки добавляет и снимает реакцию первого доступного файла или трека только в нужной теме',async()=>{
  for(const create of [file,song]){
    const a=create(51,'One'),b=create(52,'Two'),c=create(53,'Three'),foreign=create(19,'Elsewhere'),other=create(49,'Other album');
    const room={...entry,topic:7};
    for(const m of [a,b,c,foreign,other])m.replyTo=new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:m===foreign?9:7});
    other.groupedId=group-1n;
    let members=[c,foreign,b,other,a];const writes=[];
    const client={getMe:async()=>({}),getMessages:async(_peer,q)=>{
      if(q.ids)return members.filter(m=>q.ids.includes(m.id));
      assert.equal(q.replyTo,7);assert.equal(q.filter,undefined);return members;
    },invoke:async rpc=>{
      if(rpc instanceof Api.messages.GetAvailableReactions)return {reactions:[{reaction:'❤️'}]};
      if(rpc instanceof Api.help.GetAppConfig)return {};
      assert.ok(rpc instanceof Api.messages.SendReaction);
      writes.push(rpc.msgId);members.find(m=>m.id===rpc.msgId).reactions=rpc.reaction.length?countHeart(true):undefined;
    }};
    assert.deepEqual((await albumAround(client,room,53,String(group))).messages.map(m=>m.id),[51,52,53]);
    assert.equal((await reactionPicker(client,room,52)).id,51);
    const change=(id,selected,previous)=>setReaction(client,room,{id,key:'❤️',selected,previous});
    assert.equal((await change(52,true,[])).summary[0].count,1);
    assert.deepEqual((await change(53,false,['❤️'])).summary,[]);
    members=members.filter(m=>m!==a);
    assert.equal((await change(53,true,[])).id,52);
    assert.deepEqual(writes,[51,51,52]);assert.equal(other.reactions,undefined);assert.equal(foreign.reactions,undefined);
  }
});

test('граница свежей и предыдущей страницы догружает начало альбома с его реакцией',async()=>{
  const raw=[file(55,'unrelated',{message:{groupedId:undefined}}),file(54,'new',{message:{groupedId:undefined}}),
    file(53,'last'),file(52,'middle'),file(51,'first',{message:{reactions:countHeart(true)}}),file(47,'older',{message:{groupedId:undefined}})];
  const session=new TelegramSession();session.stage='ready';session.getBot=()=>entry;session.botPeer=async()=>peer;
  session.historyReadState=async()=>false;
  session.client={getMessages:async(_peer,{offsetId,limit})=>raw.filter(m=>!offsetId || m.id<offsetId).slice(0,limit)};
  const fresh=await session.history('42',{limit:3}),older=await session.older('42',55,2);
  for(const page of [fresh,older]){
    assert.equal(page.before,51);assert.ok(page.more);
    assert.deepEqual(page.messages.slice(0,3).map(m=>m.id),[51,52,53]);assert.equal(page.messages[0].reactions[0].count,1);
  }
  assert.deepEqual((await session.older('42',older.before,2)).messages.map(m=>m.id),[47]);
});
