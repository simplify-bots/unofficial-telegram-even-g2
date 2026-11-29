import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {fetchVisual,visualMedia} from './media.mjs';
import {phonePlaybackMedia} from './src/message-preview.js';
import {mediaTitle} from './dialogs.mjs';
import {serializeMessage} from './telegram.mjs';

const entry={peer:new Api.InputPeerUser({userId:3n,accessHash:77n}),row:{id:'3'}};
function clip({round=false,spoiler=false,ttlSeconds,size=100,thumbs=[]}={}){
  const attribute=new Api.DocumentAttributeVideo({w:240,h:240,duration:3.1,roundMessage:round});
  const doc=new Api.Document({id:11n,size:BigInt(size),mimeType:'video/mp4',attributes:[attribute],thumbs});
  const media=new Api.MessageMediaDocument({document:doc,spoiler,ttlSeconds});
  return new Api.Message({id:7,date:100,peerId:new Api.PeerUser({userId:3n}),media,message:''});
}
function source(message){
  const downloads=[];
  const client={getMessages:async()=>[message],downloadMedia:async(_m,options)=>{
    downloads.push(options);return Buffer.from('test bytes');
  }};
  return {downloads,client};
}
test('Telegram сохраняет различие между кружком и обычным видео',()=>{
  for(const round of [true,false]){
    const message=clip({round});
    assert.equal(visualMedia(message).kind,round?'round':'video');assert.equal(visualMedia(message).duration,3);
    if (round) assert.equal(serializeMessage(message).audio.duration,visualMedia(message).duration);
    assert.equal(mediaTitle(message),round?'Видеокружок':'Видео');assert.equal(visualMedia(message).thumb,false);
  }
});
test('спойлер скрывает байты видео и миниатюры до нажатия, временное видео недоступно',async()=>{
  const raw=clip({spoiler:true}),{client,downloads}=source(raw);
  assert.equal(serializeMessage(raw).mediaSpoiler,true);
  assert.equal(serializeMessage(raw).visual.kind,'video');assert.equal(visualMedia(raw),null);
  for(const opts of [{},{preview:true}])assert.equal(await fetchVisual(client,entry,7,'11',undefined,opts),null);
  assert.equal(downloads.length,0);
  assert.ok(await fetchVisual(client,entry,7,'11',undefined,{reveal:true}));assert.equal(downloads.length,1);
  raw.media.ttlSeconds=2;
  assert.equal(await fetchVisual(client,entry,7,'11',undefined,{reveal:true}),null);
  assert.equal(serializeMessage(raw).visual,null);assert.equal(downloads.length,1);
});
test('телефон получает оригинальную дорожку или видео выбранного документа, включая M4A как файл',async()=>{
  const signal=new AbortController().signal;
  for(const [mime,name,attributes,kind,contentType] of [
    ['audio/x-m4a','Track.m4a',[new Api.DocumentAttributeAudio({duration:5})],'audio','audio/mp4'],
    ['application/octet-stream','TRACK.M4A',[],'audio','audio/mp4'],
    ['audio/mpeg','Track.mp3',[],'audio','audio/mpeg'],
    ['video/quicktime','Clip.mov',[],'video','video/quicktime'],
    ['video/mp4','Clip.mp4',[new Api.DocumentAttributeVideo({duration:5,w:160,h:90})],'video','video/mp4'],
    ['video/mp4','Note.mp4',[new Api.DocumentAttributeVideo({roundMessage:true,duration:5,w:120,h:120})],'round','video/mp4'],
  ]){
    const raw=clip(),doc=raw.media.document;
    doc.mimeType=mime;doc.attributes=[new Api.DocumentAttributeFilename({fileName:name}),...attributes];
    const serialized=serializeMessage(raw),playable=phonePlaybackMedia(serialized);
    assert.equal(playable.kind,kind);assert.equal(playable.key,'11');
    if(kind!=='round')assert.equal(serialized.audio,null,'Music and ordinary video are not voice notes');
    const {client,downloads}=source(raw);
    const result=await fetchVisual(client,entry,7,'11',signal,{playback:true});
    assert.equal(result.type,contentType);assert.deepEqual(result.bytes,Buffer.from('test bytes'));
    assert.equal(downloads.length,1);assert.equal(downloads[0].signal,signal);assert.ok(!downloads[0].thumb);
  }
});
test('воспроизведение проверяет чат, тему, сообщение, документ, спойлер, тип и лимит до скачивания',async()=>{
  const raw=clip({spoiler:true}),{client,downloads}=source(raw);
  const load=(scope=entry,id=7,key='11',reveal=false)=>fetchVisual(client,scope,id,key,undefined,{playback:true,reveal});
  assert.equal(phonePlaybackMedia(serializeMessage(raw)),null);
  assert.equal(phonePlaybackMedia(serializeMessage(raw),true).kind,'video');
  assert.equal(await load(),null);
  for(const [scope,id,key] of [[{...entry,topic:88},7,'11'],[{...entry,row:{id:'99'}},7,'11'],[entry,6,'11'],[entry,7,'12']])
    assert.equal(await load(scope,id,key,true),null);
  assert.equal(downloads.length,0);assert.ok(await load(entry,7,'11',true));
  raw.media.spoiler=false;raw.media.ttlSeconds=6;assert.equal(await load(),null);
  raw.media.ttlSeconds=undefined;const doc=raw.media.document;doc.size=32n*1024n*1024n+1n;
  await assert.rejects(load(),/32/);doc.size=12n;
  for(const [mime,attribute] of [['image/png'],['text/html'],['application/pdf'],['application/vnd.apple.mpegurl'],
    ['audio/ogg',new Api.DocumentAttributeAudio({voice:true})],['video/mp4',new Api.DocumentAttributeAnimated({})],
    ['video/webm',new Api.DocumentAttributeSticker({})],['video/webm',new Api.DocumentAttributeCustomEmoji({})]]){
    doc.mimeType=mime;doc.attributes=[new Api.DocumentAttributeFilename({fileName:'deceptive.mp4'}),...(attribute?[attribute]:[])];
    assert.equal(await load(),null);
  }
  assert.equal(downloads.length,1);
});
test('лента запрашивает только миниатюру, проверяя чат, тему, сообщение и документ',async()=>{
  const thumbs=[90,160,800].map(w=>new Api.PhotoSize({type:String(w),w,h:w,size:48}));
  const {client,downloads}=source(clip({round:true,size:40*1024*1024,thumbs}));
  for(const [scope,id,key] of [[{...entry,topic:12},7,'11'],[{...entry,row:{id:'4'}},7,'11'],[entry,5,'11'],[entry,7,'22']]){
    assert.equal(await fetchVisual(client,scope,id,key,undefined,{preview:true}),null);
  }
  assert.equal(downloads.length,0);
  const thumb=await fetchVisual(client,entry,7,'11',undefined,{preview:true});
  assert.ok(thumb.bytes);assert.equal(downloads[0].thumb.w,160);
  await assert.rejects(fetchVisual(client,entry,7,'11'),RangeError);
  const empty=source(clip());assert.equal(await fetchVisual(empty.client,entry,7,'11',undefined,{preview:true}),null);
  assert.equal(empty.downloads.length,0);
});
