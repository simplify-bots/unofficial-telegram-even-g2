import test from 'node:test';
import assert from 'node:assert/strict';
import {Api,utils} from 'teleproto';
import {serializeMessage} from './telegram.mjs';
import {albumTiles,groupAlbums,messageBubble} from './src/album.js';
import {heldMessage,layoutChat,chatHeight,visibleChatText} from './src/display.js';
import {visibleInboxId} from './src/read-position.js';
import {hudModel} from './src/hud.js';
import {messageActionView} from './src/message-actions.js';
import {Readable} from 'node:stream';
import {readAlbum,sendAttachments} from './album-upload.mjs';
import {downloadVisual} from './media.mjs';
import {chatInfo} from './dialogs.mjs';

const ctx={measureText:s=>({width:s.length*8})};
const photo=(id,extra={})=>({id,albumId:'9182345678999999990',visual:{kind:'photo',key:String(id),width:320,height:200},
  rows:[],body:'',date:1700000000,...extra});

test('идентификатор альбома из Telegram сохраняет все 64 бита',()=>{
  assert.equal(serializeMessage(new Api.Message({id:3,date:1,message:'',groupedId:9182345678999999990n})).albumId,'9182345678999999990');
});

test('положение подписи из Telegram определяет порядок чтения, изображения и реакций',()=>{
  const wire=serializeMessage(new Api.Message({id:3,date:1,message:'Подпись',invertMedia:true}));
  assert.equal(wire.captionAbove,true);
  const media=photo(3,{albumId:null,hasCaption:true,body:wire.text,reactions:[{key:'👍',label:'👍',count:8}]});
  for(const kind of ['photo','video','gif']){
    const original={...media,visual:{...media.visual,kind,width:400,height:110,path:'/media'}};
    const normal=layoutChat(ctx,[original]),above=layoutChat(ctx,[{...original,captionAbove:true}]);
    const before=normal.bubbles[0],after=above.bubbles[0];
    assert.equal(before.textOffset,before.mediaHeight);assert.equal(before.mediaOffset,0);
    assert.equal(after.textOffset,0);assert.ok(after.mediaOffset>after.lineOffsets.at(-1)+23);
    assert.equal(after.height,before.height);
    const name={photo:'Фото',video:'Видео',gif:'GIF'}[kind];
    assert.ok(visibleChatText(normal,0).join(' ').includes(name+' Подпись'));
    assert.ok(visibleChatText(above,0).join(' ').includes('Подпись '+name));
    assert.ok(after.controls.find(c=>c.chip).y>=after.y+after.mediaOffset+6+after.mediaHeight);
    if(kind==='gif')assert.equal(after.controls.find(c=>c.gifPlayback).y-before.controls.find(c=>c.gifPlayback).y,after.mediaOffset);
  }
  const members=[photo(1,{captionAbove:true}),photo(2,{hasCaption:true,body:'Подпись'})];
  const album=layoutChat(ctx,members).bubbles[0];
  assert.equal(album.textOffset,0);assert.ok(album.mediaOffset>0);
  assert.ok(album.controls.filter(c=>c.albumTile).every(c=>c.y>=album.y+album.mediaOffset+6));
  assert.equal(layoutChat(ctx,[photo(1,{captionAbove:true,body:''})]).bubbles[0].mediaOffset,0);
});

test('удержание снимка предлагает альбом, а явное выделение оставляет выбранные кадры',()=>{
  const peer={kind:'group'},messages=[photo(101)],view={name:'messageActions',messages};
  const forward=v=>messageActionView(v,peer).actions.find(a=>['forwardAlbum','forwardPicker'].includes(a.action));
  assert.equal(forward(view).value,101);
  assert.equal(forward({...view,explicitSelection:true}).action,'forwardPicker');
  assert.equal(forward({...view,messages:[...messages,photo(102)]}).action,'forwardPicker');
  assert.equal(forward({...view,messages:[photo(101,{expiring:true})]}),undefined);
  const state={stage:'ready',chatDirectory:true,active:'67',peer,messages,view:{
    name:'albumSelection',albumId:messages[0].albumId,id:101,members:[],selected:new Set()
  }};
  const model=hudModel(state);
  assert.ok(model.empty);assert.deepEqual(model.actions.map(a=>a.action),['back']);
});
test('три снимка разделяют одну подпись и одну рамку, каждое удержание выбирает правильное сообщение',()=>{
  const messages=[photo(1),photo(2,{hasCaption:true,body:'Три остановки'}),photo(3)];
  const layout=layoutChat(ctx,messages),[bubble]=layout.bubbles;
  assert.equal(layout.bubbles.length,1);assert.deepEqual(bubble.lines,['Три остановки']);assert.equal(bubble.message.id,2);
  assert.equal(messageBubble(layout,1),bubble);const controls=bubble.controls.filter(c=>c.albumTile);
  const top=bubble.y;for(const c of controls){
    assert.equal(heldMessage(layout,top,c.key),c.ownerId);
    assert.equal(heldMessage(layout,top,null,{x:c.x+4,y:41+c.y-top+4}),c.ownerId);
  }
  assert.equal(visibleInboxId([bubble],0,bubble.bottom-1),0);
  assert.equal(visibleInboxId([bubble],bubble.y,bubble.height),3);
  assert.equal(visibleChatText(layout,Math.max(0,layout.height-chatHeight)).join(' ').split('Три остановки').length,2);
});
test('сетка сохраняет порядок и размер всех ячеек для 2–10 вложений без перекрытий',()=>{
  for(let n=2;n<=10;n++){
    const items=Array.from({length:n},(_,i)=>({id:i+1,image:photo(i+1).visual})),tiles=albumTiles(items,431);
    assert.deepEqual(tiles.map(t=>t.id),items.map(i=>i.id));
    for(const t of tiles){
      assert.ok(t.x>=0 && t.w>=100 && t.h>60 && t.x+t.w<=431);
      assert.ok(tiles.every(other=>other===t || t.x+t.w<=other.x || other.x+other.w<=t.x || t.y+t.h<=other.y || other.y+other.h<=t.y));
    }
  }
});
test('граница непрочитанных, разные подписи и персональные реакции сохраняются',()=>{
  const one=photo(1,{hasCaption:true,body:'Первая'}),two=photo(2,{hasCaption:true,body:'Вторая'});
  const [album]=groupAlbums([one,two]);
  assert.equal(album.body,'');assert.deepEqual(album.album.map(tile=>tile.id),[1,2]);
  const portrait=albumTiles([one,two,photo(3)].map(m=>({id:m.id,image:{width:200,height:300}})),431);
  assert.ok(portrait[0].h>portrait[1].h && portrait[1].x===portrait[2].x);
  assert.equal(groupAlbums([one,photo(2,{unreadStart:true})]).length,2);
  const reacted = photo(2,{reactionPicker:true,reactions:[{key:'👍',label:'👍',count:1,chosen:true}]});
  const layout=layoutChat(ctx,[one,reacted]),plain=layoutChat(ctx,[one,photo(2)]);
  assert.equal(layout.bubbles.length,1,'Реакция на соседнее фото разбила альбом');
  assert.equal(layout.height,plain.height);
  const bubble=layout.bubbles[0],second=bubble.controls.find(c=>c.key==='media:2');
  const chip=bubble.controls.find(c=>c.key==='2:reaction:👍');
  assert.deepEqual(chip.action.value,{id:2,key:'👍',selected:false});
  assert.ok(chip.y>=second.y+second.h && chip.x>=bubble.x && chip.x+chip.w<=bubble.x+bubble.width-70);
  assert.equal(heldMessage(layout,0,chip.key),2);
  const rightCaption=layoutChat(ctx,[{...reacted,id:1},two]);
  const shared=rightCaption.bubbles[0].controls.find(c=>c.chip);
  assert.equal(rightCaption.bubbles.length,1);assert.equal(rightCaption.bubbles[0].message.id,2);
  assert.equal(shared.action.value.id,1);assert.equal(shared.key,'1:reaction:👍');
  assert.equal(heldMessage(rightCaption,0,'media:2'),2);
  assert.equal(groupAlbums([one,photo(2,{out:true})]).length,2);
});
test('закрытая фотография альбома не даёт пути к файлу, переход к следующей сохраняет тему',()=>{
  const messages=[photo(1,{mediaSpoiler:true}),photo(2)];
  const state={stage:'ready',chatDirectory:true,active:'987',topic:{id:7},messages,view:{name:'albumMedia',id:1,albumId:messages[0].albumId}};
  const first=hudModel(state);assert.equal(first.image.path,undefined);assert.equal(first.image.hidden,true);
  assert.ok(first.actions.some(a=>a.action==='spoiler' && a.value===1));
  assert.ok(first.actions.some(a=>a.step===1 && a.value===2));
  const second=hudModel({...state,view:{...state.view,id:2}});
  assert.match(second.image.path,/topic=7/);assert.ok(second.actions.some(a=>a.step===-1 && a.value===1));
});

test('альбом сохраняет автора, а фотографии с разными источниками сохраняют отдельные переходы',()=>{
  const forwardHeader={author:'Новости',peer:'-1000000000019',disabled:false};
  const first=photo(1,{forwardHeader}),second=photo(2,{forwardHeader:{...forwardHeader,value:{id:2}}});
  assert.equal(groupAlbums([first,second]).length,1);
  assert.equal(groupAlbums([first,photo(2)]).length,2);
  assert.equal(groupAlbums([first,photo(2,{forwardHeader:{...forwardHeader,peer:'-1000000000023'}})]).length,2);
  assert.equal(groupAlbums([first,photo(2,{forwardHeader:{author:'Новости',disabled:true}})]).length,2);
});

async function uploadParts(files,caption='Тест',{single=false,asFile,spoiler=true,replyId,captionAbove}={}){
  const form=new FormData();
  form.set('requestId','1234567890abcdef'.repeat(2));form.set('caption',caption);form.set('spoiler',spoiler?'1':'0');
  if(asFile!==undefined)form.set('asFile',asFile);
  if(captionAbove!==undefined)form.set('captionAbove',captionAbove);
  if(replyId!==undefined)form.set('replyId',replyId);
  for(const file of files)form.append('photo',file);
  const body=new Response(form);
  const request=Readable.fromWeb(body.body);request.headers={'content-type':body.headers.get('content-type')};
  return readAlbum(request,single);
}
const jpeg=id=>new File([Uint8Array.of(255,216,255,id)],'photo.jpg',{type:'image/jpeg'});
test('перенос подписи вверх отправляется для одного снимка и альбома, повторы сохраняют выбор',async()=>{
  const entry={row:{id:'me',canPhoto:true},peer:new Api.InputPeerSelf({})},sent=[];
  const client={uploadFile:async()=>new Api.InputFile({id:1n,parts:1,name:'a.jpg',md5Checksum:''}),invoke:async rpc=>{
    if(rpc instanceof Api.messages.UploadMedia)return {photo:new Api.Photo({id:1n,accessHash:2n,fileReference:Buffer.alloc(0)})};
    assert.ok(rpc.getBytes().length);sent.push(rpc);
  }};
  for(const files of [[jpeg(1)],[jpeg(1),jpeg(2)]]){
    const opts={single:files.length===1};
    const top=await uploadParts(files,'Подпись',{...opts,captionAbove:'1'});
    for(const data of [top,top,await uploadParts(files,'Подпись',opts)])await sendAttachments(client,entry,'me',data);
    const [first,retry,bottom]=sent.splice(0);
    const ids=rpc=>rpc.multiMedia?.map(m=>m.randomId) || [rpc.randomId];
    assert.ok(first.invertMedia && retry.invertMedia && !bottom.invertMedia);
    assert.deepEqual(ids(first),ids(retry));assert.notDeepEqual(ids(first),ids(bottom));
    assert.equal(first.multiMedia?.[0].message ?? first.message,'Подпись');
  }
  for(const [caption,opts] of [[' ',{}],['Текст',{asFile:'1'}],['Текст',{captionAbove:'foo'}]])
    await assert.rejects(uploadParts([jpeg(1)],caption,{single:true,spoiler:false,captionAbove:'1',...opts}),{status:400});
});
test('альбом передаётся в тему одним запросом, повтор сохраняет случайные ID, очерёдность и черновик',async()=>{
  const album=await uploadParts([jpeg(1),jpeg(2)]),sent=[];
  const entry={row:{id:'333',canPhoto:true},peer:new Api.InputPeerUser({userId:333n,accessHash:777n}),topic:19};
  const client={uploadFile:async()=>new Api.InputFile({id:10n}),invoke:async rpc=>{
    if(rpc instanceof Api.messages.UploadMedia)return {photo:new Api.Photo({id:44n,accessHash:14n,fileReference:Buffer.alloc(3)})};
    assert.ok(rpc instanceof Api.messages.SendMultiMedia);assert.equal(rpc.clearDraft,false);
    assert.equal(rpc.replyTo.replyToMsgId,19);assert.equal(rpc.replyTo.topMsgId,19);
    assert.deepEqual(rpc.multiMedia.map(v=>v.message),['Тест','']);assert.ok(rpc.multiMedia.every(v=>v.media.spoiler));
    sent.push(rpc.multiMedia.map(v=>v.randomId.toString()));return {};
  }};
  await sendAttachments(client,entry,'owner',album);await sendAttachments(client,entry,'owner',album);
  assert.deepEqual(sent[0],sent[1]);assert.equal(new Set(sent[1]).size,2);
  await sendAttachments(client,entry,'owner',{...album,files:[...album.files].reverse(),hashes:[...album.hashes].reverse()});
  assert.notDeepEqual(sent[1],sent[2]);
  await assert.rejects(sendAttachments(client,{...entry,closed:true},'owner',album),{status:403});
});
test('невалидный последний файл или лишнее изображение отклоняются до начала загрузки в Telegram',async()=>{
  await assert.rejects(uploadParts([jpeg(1)]),{status:400});
  await assert.rejects(uploadParts(Array.from({length:11},(_,i)=>jpeg(i))),{status:400});
  await assert.rejects(uploadParts([jpeg(1),new File(['abc'],'image.png',{type:'image/png'})]),{status:400});
  await assert.rejects(uploadParts([jpeg(1),new File(['abc'],'image.gif',{type:'image/gif'})]),{status:415});
  await assert.rejects(uploadParts([jpeg(1),jpeg(2)],'x'.repeat(1025)),{status:400});
});

test('прогрессивный JPEG выбирается по метке Telegram в ленте и галерее, как требует закреплённый SDK',async()=>{
  const size=new Api.PhotoSizeProgressive({type:'x',w:800,h:620,sizes:[100,1600,4400]});
  const message={photo:{sizes:[size]}},visual={kind:'photo'};
  const client={downloadMedia:async(_,{thumb})=>thumb==='x'?Buffer.from('fixture'):Buffer.alloc(0)};
  for(const preview of [false,'grid']){
    const result=await downloadVisual(client,message,visual,undefined,preview);
    assert.equal(result.bytes.length,7);
  }
});

test('светлый объект, небо и тени сохраняют исходный порядок яркостей на измеренном дисплее',async()=>{
  const {tonePhotoPixels,simulatorGreen}=await import('./src/photo-tones.js');
  const result=[];
  for(const light of [0,30,81,125,168,207,223,245,255]){
    const data=new Uint8ClampedArray(16*4).fill(light);
    for(let i=3;i<data.length;i+=4)data[i]=123;
    tonePhotoPixels({data,width:4});
    let total=0;
    for(let i=0;i<data.length;i+=4){
      assert.equal(data[i+3],123);
      assert.equal(data[i],data[i+1]);
      total+=simulatorGreen[data[i]/17];
    }
    assert.ok(Math.abs(total/16-light)<=3);result.push(total/16);
  }
  assert.ok(result.every((value,i)=>i===0 || value>result[i-1]));
});

test('личное вложение получает собственную подпись, не стирает черновик и повтор использует прежний ID',async()=>{
  const file=jpeg(1),album={files:[file],hashes:['image-1'],caption:'Подпись к фото',spoiler:true,requestId:'1'.repeat(32)};
  const requests=[];
  const client={uploadFile:async()=>new Api.InputFile({id:91n}),invoke:async rpc=>requests.push(rpc)};
  const entry={peer:new Api.InputPeerSelf({}),row:{id:'saved',canPhoto:true}};
  await sendAttachments(client,entry,'a',album);await sendAttachments(client,entry,'a',album);
  assert.equal(requests.length,2);const [first,repeat]=requests;
  assert.ok(first instanceof Api.messages.SendMedia);assert.equal(first.media.spoiler,true);
  assert.equal(first.message,album.caption);assert.equal(first.clearDraft,false);assert.equal(first.randomId,repeat.randomId);
});

test('запрет на видео проверяется для всех частей альбома до загрузки первой фотографии',async()=>{
  const album={files:[jpeg(1),new File(['mp4'],'clip.mp4',{type:'video/mp4'})]};
  const entry={row:{id:'group',canPhoto:true,canVideo:false}};
  let uploads=0;
  await assert.rejects(sendAttachments({uploadFile:async()=>{uploads++;}},entry,'a',album),{status:403});
  assert.equal(uploads,0);
});

test('MP4 без видеопотока отклоняется при подготовке и не отправляется получателю',async()=>{
  const {prepareVideo}=await import('./video-upload.mjs');
  const file=new File([Buffer.from('000000186674797069736f6d0000020069736f6d','hex')],'empty.mp4',{type:'video/mp4'});
  await assert.rejects(prepareVideo(file),{status:400});
});

test('право отправить файл независимо от фото, закрытой темы и общих запретов группы',async()=>{
  const group=rights=>new Api.Channel({id:24n,title:'Тема',megagroup:true,defaultBannedRights:new Api.ChatBannedRights(rights)});
  const docsOnly=chatInfo(group({sendPhotos:true})),photosOnly=chatInfo(group({sendDocs:true}));
  assert.ok(docsOnly.canFile && !docsOnly.canPhoto);
  assert.ok(!photosOnly.canFile && photosOnly.canPhoto);
  for(const rights of [{sendMedia:true},{sendMessages:true}])assert.equal(chatInfo(group(rights)).canFile,false);
  const original=await uploadParts([jpeg(5)],'План',{single:true,asFile:'1',spoiler:false});
  const client={uploadFile:()=>assert.fail('Отправка началась до проверки прав')};
  for(const entry of [{row:photosOnly},{row:docsOnly,closed:true}])
    await assert.rejects(sendAttachments(client,entry,1,original),{status:403});
});

test('повтор отправки оригинала сохраняет ID, имя, байты, подпись и тему',async()=>{
  const name='План этажа — café.jpg';
  const file=new File([await jpeg(7).arrayBuffer()],name,{type:'image/jpeg'});
  const upload=await uploadParts([file],'План',{single:true,asFile:'1',spoiler:false});
  const entry={row:{id:'group',canFile:true,canPhoto:true},topic:47,peer:new Api.InputPeerSelf({})};
  const sent=[];
  const client={uploadFile:async({file:part})=>{
    assert.deepEqual(await part.arrayBuffer(),await file.arrayBuffer());
    return new Api.InputFile({id:4n,parts:1,name:'upload.jpg',md5Checksum:''});
  },invoke:async rpc=>{assert.ok(rpc.getBytes().length);sent.push(rpc);}};
  await sendAttachments(client,entry,71,upload);
  await sendAttachments(client,entry,71,upload);
  await sendAttachments(client,entry,71,{...upload,asFile:false});
  await sendAttachments(client,entry,71,{...upload,files:[new File([file],'план.jpg',{type:file.type})]});
  const [doc,retry,photo,renamed]=sent;
  assert.ok(doc.media instanceof Api.InputMediaUploadedDocument && doc.media.forceFile);
  assert.equal(doc.media.attributes[0].fileName,name);
  assert.equal(doc.message,'План');assert.equal(doc.media.mimeType,'image/jpeg');assert.equal(doc.clearDraft,false);
  assert.equal(doc.replyTo.topMsgId,47);assert.equal(String(retry.randomId),String(doc.randomId));
  assert.ok(photo.media instanceof Api.InputMediaUploadedPhoto);
  assert.notEqual(String(doc.randomId),String(photo.randomId));assert.notEqual(String(doc.randomId),String(renamed.randomId));
});

test('оригиналы альбомом сохраняют порядок файлов, WebP не уходит как обычное фото',async()=>{
  const webp=new File([Buffer.from('524946460400000057454250','hex')],'Шапка.webp',{type:'image/webp'});
  const jpg=jpeg(3),files=[webp,jpg],names=[],entry={peer:new Api.InputPeerSelf({}),row:{id:'me',canFile:true}};
  const batch=await uploadParts(files,'Обложки',{asFile:'1',spoiler:false});
  const client={uploadFile:async()=>new Api.InputFile({id:3n}),invoke:async rpc=>{
    if(rpc instanceof Api.messages.UploadMedia){
      assert.equal(rpc.media.forceFile,true);names.push(rpc.media.attributes[0].fileName);
      return {document:new Api.Document({id:BigInt(names.length),accessHash:4n,fileReference:Buffer.alloc(3)})};
    }
    assert.ok(rpc instanceof Api.messages.SendMultiMedia);
    assert.deepEqual(rpc.multiMedia.map(m=>m.message),['Обложки','']);
    assert.deepEqual(rpc.multiMedia.map(m=>m.media.id.id),[1n,2n]);
  }};
  await sendAttachments(client,entry,1,batch);assert.deepEqual(names,files.map(f=>f.name));
  await assert.rejects(uploadParts([webp],'',{single:true}),{status:415});
  await assert.rejects(uploadParts([webp],'',{single:true,asFile:'1'}),{status:400});
  await assert.rejects(uploadParts([jpg],'',{single:true,asFile:'?'}),{status:400});
  await assert.rejects(uploadParts([new File(['not an image'],'a.webp',{type:'image/webp'})],'',{asFile:'1',spoiler:false,single:true}),{status:400});
  await assert.rejects(uploadParts([jpg,new File(['mp4'],'m.mp4',{type:'video/mp4'})],'',{asFile:'1',spoiler:false}),{status:415});
});

test('ответ вложением привязан к реплике и теме при отправке и повторе',async()=>{
  const peer=new Api.InputPeerChannel({channelId:73n,accessHash:2n});
  const entry={peer,row:{id:utils.getPeerId(peer).toString(),canFile:true,canPhoto:true},topic:8};
  const message=new Api.Message({id:43,peerId:new Api.PeerChannel({channelId:73n}),message:'Покажешь план?',
    replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:8})});
  const sent=[],uploads=[];
  const client={getMessages:async()=>[message],uploadFile:async({file})=>{
    uploads.push(file);return new Api.InputFile({id:91n});
  },invoke:async rpc=>{
    if(rpc instanceof Api.messages.UploadMedia)return {photo:new Api.Photo({id:44n,accessHash:14n,fileReference:Buffer.alloc(2)})};
    sent.push(rpc);
  }};
  const doc=await uploadParts([jpeg(1)],'План',{asFile:'1',single:true,spoiler:false,replyId:'43'});
  const album=await uploadParts([jpeg(1),jpeg(2)],'Два вида',{replyId:'43'});
  for(const batch of [doc,doc,album])await sendAttachments(client,entry,1,batch);
  for(const rpc of sent){
    assert.equal(rpc.replyTo.replyToMsgId,43);assert.equal(rpc.replyTo.topMsgId,8);assert.equal(rpc.clearDraft,false);
  }
  assert.equal(sent[0].randomId,sent[1].randomId);
  assert.ok(sent[2] instanceof Api.messages.SendMultiMedia);
  message.id=44;
  await sendAttachments(client,entry,1,{...doc,replyId:44});
  assert.notEqual(sent[0].randomId,sent[3].randomId);
  const before=uploads.length;
  await assert.rejects(sendAttachments(client,entry,1,doc),{status:409});
  message.id=43;message.replyTo.replyToMsgId=7;
  await assert.rejects(sendAttachments(client,entry,1,doc),{status:409});
  message.replyTo.replyToMsgId=8;message.peerId=new Api.PeerChannel({channelId:21n});
  await assert.rejects(sendAttachments(client,entry,1,doc),{status:409});
  assert.equal(uploads.length,before);assert.equal(sent.length,4);
  for(const replyId of ['0','1.3','-9','','2147483648']){
    await assert.rejects(uploadParts([jpeg(1)],'',{single:true,replyId}),{status:400});
  }
});

test('ответ с файлом доступен в открытом чате с правом на вложение',()=>{
  const peer={kind:'group',canSend:false,canFile:true},message={id:7,text:'План'};
  const action=(messages,closed=false)=>messageActionView({name:'messageActions',messages,closed},peer).actions.find(a=>a.action==='attachmentReply');
  assert.equal(action([message]).value,7);assert.equal(action([message],true),undefined);
  assert.equal(action([message,message]),undefined);assert.equal(action([{...message,service:true}]),undefined);
  peer.canFile=false;assert.equal(action([message]),undefined);
});
