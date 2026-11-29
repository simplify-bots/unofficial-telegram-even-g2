import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {chatInfo} from './dialogs.mjs';
import {stickerThumbnail} from './media.mjs';
import {getStickers,sendSticker,setFavoriteSticker} from './stickers.mjs';
import {stickerPicker} from './src/sticker-picker.js';
import {messageActionView} from './src/message-actions.js';
import {setLanguage} from './src/i18n.js';

const pack=new Api.InputStickerSetID({id:42n,accessHash:9n});
const doc=(id,reference=1)=>new Api.Document({id:BigInt(id),accessHash:33n,fileReference:Buffer.from([reference]),mimeType:'image/webp',size:100n,dcId:2,date:1,
  attributes:[new Api.DocumentAttributeSticker({alt:'👋',stickerset:pack})]});
const cache=()=>({documents:new Map()});
const entry={peer:new Api.InputPeerChat({chatId:7n}),row:{id:'-7',canSticker:true,canSend:false},topic:8};
const request={id:'17',requestId:'ab'.repeat(16)};

test('стикер отвечает на выбранную реплику в её чате и теме, включая повтор отправки',async()=>{
  const found=cache(),sent=[];
  found.documents.set('17',doc(17));
  const original=new Api.Message({id:26,peerId:new Api.PeerChat({chatId:7n}),message:'План',
    replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:8})});
  const client={getMessages:async(peer,{ids})=>{
    assert.equal(peer,entry.peer);return ids.includes(original.id)?[original]:[];
  },invoke:async rpc=>{assert.ok(rpc.getBytes().length);sent.push(rpc);}};
  const send=(replyId,scope=entry)=>sendSticker(client,scope,99,found,{...request,replyId});
  await send(26);await send(26);
  assert.deepEqual([sent[0].replyTo.replyToMsgId,sent[0].replyTo.topMsgId,sent[0].clearDraft],[26,8,false]);
  assert.equal(String(sent[0].randomId),String(sent[1].randomId));
  original.id=27;await send(27);assert.notEqual(String(sent[1].randomId),String(sent[2].randomId));
  await assert.rejects(send(26),{status:409});
  await assert.rejects(send(27,{...entry,topic:13}),{status:409});
  original.peerId=new Api.PeerChat({chatId:9n});await assert.rejects(send(27),{status:409});
  await assert.rejects(send(null),{status:400});assert.equal(sent.length,3);
  original.peerId=new Api.PeerChat({chatId:7n});original.replyTo=undefined;
  for(const topic of [1,undefined]){
    await send(27,{...entry,topic});assert.equal(sent.at(-1).replyTo.replyToMsgId,27);
    assert.equal(sent.at(-1).replyTo.topMsgId,undefined);
  }
});

test('ответ стикером учитывает отдельное право на стикеры, тип реплики и состояние темы',()=>{
  const source={id:26,text:'План'};
  const action=(messages,peer,closed=false)=>messageActionView({name:'messageActions',messages,closed},peer).actions.find(a=>a.action==='stickers');
  assert.equal(action([source],entry.row).value,source.id);
  assert.equal(action([source],{canSend:true,canSticker:false}),undefined);
  assert.equal(action([source],entry.row,true),undefined);
  assert.equal(action([source,source],entry.row),undefined);
  assert.equal(action([{...source,service:'created'}],entry.row),undefined);
});

test('галерея использует растровый эскиз, а для контура запрашивает сам стикер',()=>{
  const path=new Api.PhotoPathSize({type:'j',bytes:Buffer.from([1])});
  const small=new Api.PhotoStrippedSize({type:'i',bytes:Buffer.from([1,2,3])});
  const medium=new Api.PhotoSizeProgressive({type:'m',w:128,h:96,sizes:[120,200]});
  assert.equal(stickerThumbnail({thumbs:[path]}),undefined);
  assert.equal(stickerThumbnail({thumbs:[small,path]}),small);
  assert.equal(stickerThumbnail({thumbs:[small,medium,path]}),'m');
});

test('Telegram хранит порядок недавних и избранных отдельно, общий документ может находиться в обеих вкладках',async()=>{
  const found=cache(),ids=['10','11','12'];
  const client={getRecentStickers:async()=>({stickers:[doc(11),doc(10),doc(11)]}),getFavedStickers:async()=>({stickers:[doc(10),doc(12)]}),
    getAllStickers:async()=>({sets:[{id:42n,accessHash:9n,title:'North'}]}),getStickerSet:async input=>{assert.equal(input.id,42n);return {documents:[doc(17)]};}};
  const library=await getStickers(client,found);
  assert.deepEqual(library.favoriteIds,['10','12']);assert.deepEqual(library.recentIds,['11','10']);
  assert.deepEqual(library.stickers.map(s=>s.id).sort(),ids);assert.deepEqual(library.packs,[{id:'42',name:'North'}]);
  const view={library,section:'recent',page:0};
  const visible=()=>stickerPicker(view,false).actions.filter(a=>a.sticker).map(a=>a.value);
  assert.deepEqual(visible(),['11','10']);view.section='favorites';assert.deepEqual(visible(),['10','12']);
  view.section='42';view.packStickers=(await getStickers(client,found,'42')).stickers;assert.deepEqual(visible(),['17']);
  await assert.rejects(getStickers(client,found,'64'),{status:404});
  const empty={library:{...library,favoriteIds:[]},section:'favorites',page:0};
  setLanguage('en');try{assert.equal(stickerPicker(empty,false).stickerCollection.empty,'No favorite stickers yet');}finally{setLanguage('ru');}
});

test('добавление и удаление из избранных передают явное состояние и обновляют истёкшую ссылку ровно один раз',async()=>{
  const found=cache();found.documents.set('17',doc(17));
  let faved=false;const calls=[];
  const client={getRecentStickers:async()=>({stickers:[]}),getAllStickers:async()=>({sets:[]}),getFavedStickers:async()=>({stickers:faved?[doc(17,2)]:[]}),
    getStickerSet:async p=>{assert.equal(p.id,42n);return {documents:[doc(19),doc(17,2)]};},
    faveSticker:async(d,{unfave})=>{calls.push([d.fileReference[0],unfave]);if(d.fileReference[0]===1)throw {errorMessage:'FILE_REFERENCE_EXPIRED'};faved=!unfave;return true;}};
  assert.deepEqual((await setFavoriteSticker(client,found,'17',true)).favoriteIds,['17']);
  assert.deepEqual((await setFavoriteSticker(client,found,'17',false)).favoriteIds,[]);
  assert.deepEqual(calls,[[1,false],[2,false],[2,true]]);
  await assert.rejects(setFavoriteSticker(client,found,'17',null),{status:400});
});

test('отправка стикера использует отдельное право, адрес темы и прежний random_id после потери ответа',async()=>{
  const found=cache(),calls=[];
  found.documents.set('17',doc(17));
  const client={invoke:async rpc=>{assert.ok(rpc instanceof Api.messages.SendMedia);assert.ok(rpc.getBytes().length);
    assert.equal(String(rpc.media.id.id),'17');assert.equal(rpc.clearDraft,false);calls.push(rpc);
    if(calls.length===1)throw Error('timeout');if(calls.length===2)throw {errorMessage:'RANDOM_ID_DUPLICATE'};}};
  const send=(target=entry,body=request)=>sendSticker(client,target,99,found,body);
  await assert.rejects(send(),/timeout/);await send();assert.equal(calls.length,2);
  assert.equal(String(calls[0].randomId),String(calls[1].randomId));assert.equal(calls[0].replyTo.replyToMsgId,8);
  await send({...entry,topic:1});assert.equal(calls[2].replyTo,undefined);assert.notEqual(String(calls[0].randomId),String(calls[2].randomId));
  await send(entry,{id:'17'});assert.notEqual(String(calls[3].randomId),String(calls[0].randomId));
  await assert.rejects(send({...entry,closed:true}),{status:403});await assert.rejects(send({...entry,row:{canSend:true,canSticker:false}}),{status:403});
  await assert.rejects(send(entry,{id:'17',requestId:42}),{status:400});await assert.rejects(send(entry,{...request,id:'18'}),{status:404});
  assert.equal(calls.length,4);
  const group=restrictions=>chatInfo(new Api.Chat({id:7n,title:'North',defaultBannedRights:new Api.ChatBannedRights({untilDate:0,...restrictions})}));
  assert.equal(group({sendPlain:true}).canSticker,true);assert.equal(group({sendStickers:true}).canSend,true);
  for(const rule of ['sendStickers','sendMedia','sendMessages'])assert.equal(group({[rule]:true}).canSticker,false);
});
