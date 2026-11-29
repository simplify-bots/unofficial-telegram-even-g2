import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {customEmojiAsset,emojiEntity,emojiPackCover,emojiPacks,sendEmojiEntities} from './custom-emoji.mjs';
import {emojiPackModel,focusPackEmoji} from './src/emoji-pack.js';
import {plainDraft,saveDraft} from './drafts.mjs';
import {editedEmoji,sameEmoji,trimmedEmoji} from './src/emoji-text.js';
import {paintRichLine,richLines} from './src/rich-text.js';

const alt='👩‍💻', peer={entity:{}}, id='6000000000000011123';
const span=(offset=0,doc=id)=>({offset,length:alt.length,documentId:doc});
const set={id:42n,accessHash:823n,title:'Demo',count:2,emojis:true};
function document(key,free=false){
  return new Api.Document({id:BigInt(key),mimeType:'image/webp',size:32n,
    attributes:[new Api.DocumentAttributeCustomEmoji({alt,free,textColor:true,stickerset:new Api.InputStickerSetID(set)})]});
}
function telegram({premium=false,docs=[document(id)],group,limit=100}={}){
  const calls=[];
  return {calls,async getMe(){calls.push('me');return {premium};},
    async getCustomEmojiDocuments(ids){calls.push(ids.map(String));return docs.filter(d=>ids.includes(d.id));},
    async getStickerSet(){calls.push('set');return {documents:docs};},
    async downloadMedia(doc){calls.push('asset');return Buffer.from(String(doc.id));},
    async invoke(rpc){
      if(rpc instanceof Api.help.GetAppConfig)return {config:{value:[{key:'message_animated_emoji_max',value:{value:limit}}]}};
      if(rpc instanceof Api.channels.GetFullChannel){calls.push('group');return {fullChat:{emojiset:group}};}
      if(rpc instanceof Api.messages.GetEmojiStickers)return {sets:[set,{...set,id:43n,archived:true}]};
      assert.fail('Unexpected Telegram request');
    }};
}
test('обычный текст обходится без сети, пользовательские эмодзи проверяют документ, границы UTF-16 и лимит Telegram',async()=>{
  const c=telegram({premium:true,limit:2});
  assert.deepEqual(await sendEmojiEntities(c,peer,'привет'),[]);assert.deepEqual(c.calls,[]);
  const text='🙂'+alt+alt;
  const result=await sendEmojiEntities(c,peer,text,[span(2+alt.length),span(2)]);
  assert.deepEqual(result.map(e=>emojiEntity(e).documentId),[id,id]);
  assert.deepEqual(result.map(e=>e.offset),[2,2+alt.length]);
  for(const invalid of [[span(0)], [span(2),span(3)], [{...span(2),length:1}], [span(2,'9999999999999999999')], [null],[span(2,'56')],{},null]){
    await assert.rejects(sendEmojiEntities(c,peer,text,invalid),{status:400});
  }
  await assert.rejects(sendEmojiEntities(c,peer,alt.repeat(3),[span(),span(alt.length),span(alt.length*2)]),{status:400});
});
test('без Premium можно использовать бесплатный эмодзи, любой в Избранном и набор конкретной группы',async()=>{
  const groupPeer={entity:new Api.Channel({id:145n,accessHash:12n,megagroup:true})};
  assert.equal((await sendEmojiEntities(telegram({docs:[document(id,true)]}),peer,alt,[span()])).length,1);
  assert.equal((await sendEmojiEntities(telegram(),{entity:{self:true}},alt,[span()])).length,1);
  const c=telegram({group:set});await sendEmojiEntities(c,groupPeer,alt,[span()]);await sendEmojiEntities(c,groupPeer,alt,[span()]);
  assert.equal(c.calls.filter(x=>x==='group').length,1);
  await assert.rejects(sendEmojiEntities(telegram(),peer,alt,[span()]),{status:403});
  await assert.rejects(sendEmojiEntities(telegram({group:{id:43n}}),{entity:groupPeer.entity},alt,[span()]),{status:403});
});
test('наборы архивного аккаунта исключены, содержимое и права относятся к текущему чату',async()=>{
  const c=telegram({group:{...set,id:144n}});
  const e={entity:new Api.Channel({id:145n,accessHash:12n,megagroup:true})};
  assert.deepEqual((await emojiPacks(c,null,e)).packs.map(s=>s.id),['144','42']);
  assert.equal((await emojiPacks(c,'144',e)).unrestricted,true);
  assert.equal((await emojiPacks(c,'42',peer)).unrestricted,false);
  assert.deepEqual((await emojiPacks(c,'42',{entity:{self:true}})).items,[{id,emoji:alt,free:false,textColor:true}]);
  await assert.rejects(emojiPacks(c,'144',peer),{status:404});
});
test('видимые эмодзи объединяют запрос документов, изолированы по аккаунту и прекращают загрузку при уходе',async()=>{
  const second='502',c=telegram({docs:[document(id),document(second)]});
  const assets=await Promise.all([customEmojiAsset(c,id),customEmojiAsset(c,second)]);
  assert.equal(assets[0].type,'image/webp');assert.ok(assets[0].textColor);
  assert.deepEqual(c.calls.filter(Array.isArray),[[id,second]]);
  const calls=c.calls.length;assert.equal(await customEmojiAsset(c,id),assets[0]);assert.equal(c.calls.length,calls);
  const other=telegram({docs:[]});assert.equal(await customEmojiAsset(other,id),null);
  assert.equal(await customEmojiAsset(other,second,AbortSignal.abort()),null);
  const invalid=document(id);invalid.mimeType='text/html';
  await assert.rejects(customEmojiAsset(telegram({docs:[invalid]}),id),RangeError);
  await assert.rejects(customEmojiAsset(c,'0'),{status:400});
});

test('рекомендованные наборы доступны без установки, даже если библиотека пуста',async()=>{
  const c=telegram(),invoke=c.invoke,featured={...set,id:998n,title:'Featured foxes'};let reads=0;
  c.invoke=async rpc=>{
    if(rpc instanceof Api.messages.GetEmojiStickers)return {sets:[]};
    if(rpc instanceof Api.messages.GetFeaturedEmojiStickers){reads++;return {sets:[{set:featured},{set:featured},{set:{...set,emojis:false}}]};}
    return invoke(rpc);
  };
  assert.deepEqual((await emojiPacks(c,null,peer)).packs,[]);assert.equal(reads,0);
  assert.deepEqual((await emojiPacks(c,null,peer,'featured')).packs,[{id:'998',name:featured.title,count:featured.count}]);
  const detail=await emojiPacks(c,'998',peer,'featured');
  assert.equal(detail.unrestricted,false);assert.equal(detail.items[0].id,id);assert.equal(reads,1);
  await assert.rejects(emojiPacks(c,'998',peer,'installed'),{status:404});
  await assert.rejects(emojiPacks(c,null,peer,'invalid'),{status:400});
});

test('превью реакции берёт контур или миниатюру того же документа и уступает место оригиналу',async()=>{
  const doc=document(id);
  doc.thumbs=[new Api.PhotoPathSize({type:'j',bytes:Buffer.from([0,128,203,10,138,203,0,138])})];
  const c=telegram({docs:[doc]});
  const [preview,original]=await Promise.all([customEmojiAsset(c,id,undefined,true),customEmojiAsset(c,id)]);
  assert.equal(preview.type,'image/svg+xml');assert.match(preview.bytes.toString(),/d="M0,0L10,10L0,10z"/);
  assert.equal(preview.textColor,true);assert.equal(original.type,'image/webp');
  assert.deepEqual(c.calls.filter(Array.isArray),[[id]]);assert.equal(c.calls.filter(v=>v==='asset').length,1);
  assert.equal(await customEmojiAsset(c,id,undefined,true),preview);
  const thumb=new Api.PhotoSize({type:'s',w:32,h:32,size:4});
  const second=document('502');second.thumbs=[thumb];
  const raster=telegram({docs:[second]});raster.downloadMedia=async(doc,{thumb:selected})=>{
    assert.equal(doc,second);assert.equal(selected,thumb);return Buffer.from([0xff,0xd8,0xff,0]);
  };
  assert.equal((await customEmojiAsset(raster,'502',undefined,true)).type,'image/jpeg');
  assert.equal(await customEmojiAsset(telegram(),id,undefined,true),null);
});
test('обложка Telegram имеет приоритет; все варианты рекомендованных превью доступны без открытия набора',async()=>{
  const docs=[document('71'),document('72')],c=telegram({docs});
  const sets=[{set:{...set,id:1n,thumbDocumentId:72n},cover:docs[0]},
    {set:{...set,id:2n},covers:docs},{set:{...set,id:3n,thumbDocumentId:0n},documents:docs},
    {set:{...set,id:4n,count:0}}];
  c.invoke=async rpc=>{assert.ok(rpc instanceof Api.messages.GetFeaturedEmojiStickers);return {sets};};
  assert.deepEqual((await emojiPacks(c,null,peer,'featured')).packs.map(p=>p.coverId),['72','71','71',undefined]);
  assert.equal((await emojiPackCover(c,'1',peer,'featured')).bytes.toString(),'72');
  assert.equal((await emojiPackCover(c,'2',peer,'featured')).bytes.toString(),'71');
  assert.equal(await emojiPackCover(c,'4',peer,'featured'),null);
  assert.ok(!c.calls.includes('set'));
});
test('набор без обложки загружает первый эмодзи по требованию, открытие делит тот же запрос и учитывает раздел',async()=>{
  const c=telegram({docs:[document('71'),document('72')]}),gated=Promise.withResolvers();
  const get=c.getStickerSet;c.getStickerSet=async()=>{await gated.promise;return get();};
  const packs=await emojiPacks(c,null,peer);
  assert.equal(packs.packs[0].coverId,undefined);assert.deepEqual(c.calls,[]);
  const cover=emojiPackCover(c,'42',peer,'installed'),detail=emojiPacks(c,'42',peer);
  gated.resolve();assert.equal((await cover).bytes.toString(),'71');
  assert.equal((await detail).items[1].id,'72');assert.equal(c.calls.filter(v=>v==='set').length,1);
  assert.equal((await emojiPacks(c,null,peer)).packs[0].coverId,'71');
  await assert.rejects(emojiPackCover(c,'43',peer,'installed'),{status:404});
  await assert.rejects(emojiPackCover(c,'42',peer,'other'),{status:400});
  const retry=telegram(),saved=retry.getStickerSet;
  retry.getStickerSet=async()=>{throw Error('offline');};
  await assert.rejects(emojiPackCover(retry,'42',peer,'installed'),/offline/);
  retry.getStickerSet=saved;assert.ok((await emojiPackCover(retry,'42',peer,'installed')).bytes.length);
});
test('весь набор прокручивается построчно в обе стороны, с точным ID, пустым состоянием и неполным последним рядом',()=>{
  const items=Array.from({length:27},(_,i)=>({id:String(71+i),emoji:'🦊',free:i%2===0}));
  const pack={id:'42',title:'Foxes',items,target:'message'},back={label:'Back',action:'back'};
  const check=(index,start)=>{
    focusPackEmoji(pack,index);
    const {emojiGrid,actions}=emojiPackModel(pack,back);
    assert.equal(emojiGrid.start,start);
    assert.deepEqual(actions.slice(1).map(a=>a.emoji.id),items.slice(start,start+12).map(a=>a.id));
    assert.equal(actions[emojiGrid.focus].value?.id,items[pack.index-1]?.id);
    assert.ok(actions.every(a=>['back','pickCustomEmoji','lockedEmoji'].includes(a.action)));
  };
  check(1,0);check(12,0);check(13,4);check(10,4);check(5,4);check(4,0);check(19,8);check(27,16);check(80,16);check(-1,0);
  const {actions}=emojiPackModel({...pack,index:0,start:0,items:[]},back);assert.deepEqual(actions,[back]);
});
test('вставка, замена на тот же символ из другого набора и обрезка пробелов сохраняют исходные идентификаторы',()=>{
  const old=[span(3)],text=' 🙂'+alt+'  ';
  assert.deepEqual(trimmedEmoji(text,old),[span(2)]);
  assert.deepEqual(editedEmoji(old,0,0,2),[span(5)]);
  assert.deepEqual(editedEmoji(old,3,3+alt.length,alt.length,'88'),[span(3,'88')]);
  assert.deepEqual(editedEmoji(old,5,6,0),[]);
  assert.equal(sameEmoji(old,[span(3,'88')]),false);
  assert.ok(sameEmoji(undefined,[]));
});
test('спойлер скрывает эмодзи и не загружает файл; соседние эмодзи переносятся отдельно и имеют локальную замену',()=>{
  const text='🙂'+alt+alt,entities=[span(2),span(2+alt.length,'55')].map(r=>({...r,className:'MessageEntityCustomEmoji'}));
  const ctx={measureText:t=>({width:[...t].length*10}),fillRect(){},fillText(t){ink.push(t);}},ink=[],assets=[];
  const spoiler={className:'MessageEntitySpoiler',offset:2,length:alt.length};
  const lines=richLines(ctx,text,[...entities,spoiler],32);
  for(const line of lines)paintRichLine(ctx,line,0,10,id=>{assets.push(id);return false;});
  assert.deepEqual(assets,['55']);assert.equal(ink.filter(t=>t===alt).length,1);
  assert.deepEqual(richLines(ctx,text,[...entities,spoiler],32,true).flatMap(l=>l.runs).filter(r=>r.emoji).map(r=>r.emoji),[id,'55']);
  assert.ok(!richLines(ctx,alt,[{...entities[0],offset:0,length:2}],80)[0].runs.some(r=>r.emoji));
});
test('версия облачного черновика зависит от эмодзи даже когда текст визуально одинаков',async()=>{
  const raw=new Api.DraftMessage({message:alt,date:1700000000,entities:[new Api.MessageEntityCustomEmoji({offset:0,length:alt.length,documentId:BigInt(id)})]});
  const v=plainDraft(raw);assert.ok(v.editable);assert.deepEqual(v.customEmoji,[span()]);
  const c=telegram({premium:true,docs:[document(id),document('502')]}),original=c.invoke;
  c.invoke=async rpc=>{
    if(rpc instanceof Api.messages.GetPeerDialogs)return {dialogs:[{draft:raw}]};
    if(rpc instanceof Api.messages.SaveDraft){raw.entities=rpc.entities;return true;}
    return original(rpc);
  };
  const e={...peer,peer:new Api.InputPeerSelf({}),row:{canSend:true}};
  const newer=await saveDraft(c,e,{text:alt,customEmoji:[span(0,'502')],version:v.version});
  assert.notEqual(newer.version,v.version);assert.equal(newer.customEmoji[0].documentId,'502');
  await assert.rejects(saveDraft(c,e,{text:alt,customEmoji:[span()],version:v.version}),{status:409});
  assert.equal((await saveDraft(c,e,{text:alt,customEmoji:newer.customEmoji,version:v.version})).version,newer.version);
});
