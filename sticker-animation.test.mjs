import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {Api} from 'teleproto';
import {stickerAnimation} from './sticker-animation.mjs';
import {visualMedia,stickerVisual,fetchSticker} from './media.mjs';

const vector={w:512,h:512,ip:0,op:120,fr:60,v:'5.6.0',layers:[{ty:0,ind:1,refId:'face'}],
  assets:[{id:'face',layers:[{ty:4,ind:1,shapes:[]}]},{id:'unused',layers:[]}]};
const file=v=>gzipSync(JSON.stringify(v));
const document=mime=>new Api.Document({id:7n,size:128n,mimeType:mime,
  attributes:[new Api.DocumentAttributeSticker({alt:'🦊'}),new Api.DocumentAttributeImageSize({w:512,h:512})]});

test('векторный стикер сохраняет используемые композиции и параметры времени',async()=>{
 const compact=JSON.parse(await stickerAnimation(file(vector)));
 assert.equal(compact.op,120);assert.deepEqual(compact.assets,[vector.assets[0]]);assert.deepEqual(compact.layers,vector.layers);
});
test('проигрыватель получает только самодостаточные векторные композиции ограниченного размера',async()=>{
 for(const variation of [{segments:[{}]},{assets:[{id:'face',p:'picture.png',layers:[]}]},{fr:240},
    {layers:[{ty:5}]},{layers:[{ty:4,ind:1,parent:1}]},{assets:[{id:'face',layers:[{ty:0,refId:'face'}]}]}]){
   await assert.rejects(stickerAnimation(file({...vector,...variation})));
 }
 await assert.rejects(stickerAnimation(gzipSync(Buffer.alloc(4*1024*1024,32))));
});
test('стикеры TGS и VP9 анимируются, WebP остаётся статическим, скрытые вложения не запрашиваются',()=>{
 for(const [mime,animated] of [['application/x-tgsticker',true],['video/webm',true],['image/webp',false]]){
   const msg={document:document(mime),media:{}};const visual=visualMedia(msg);
   assert.equal(visual.kind,'sticker');assert.equal(visual.width,512);assert.equal(visual.animated,animated);
   assert.equal(visualMedia({...msg,media:{spoiler:true}}),null);assert.equal(visualMedia({...msg,media:{ttlSeconds:2}}),null);
 }
 assert.equal(stickerVisual(document('application/pdf')),null);
});
test('старый формат TGS с неподдерживаемой графикой открывает миниатюру Telegram',async()=>{
 const doc=document('application/x-tgsticker');doc.thumbs=[{w:128,h:128}];
 const image=Buffer.from('thumbnail');
 const result=await fetchSticker({downloadMedia:async(_doc,opt)=>opt.thumb?image:file({...vector,segments:[{}]})},doc);
 assert.equal(result.bytes,image);assert.equal(result.type,'application/octet-stream');
});
