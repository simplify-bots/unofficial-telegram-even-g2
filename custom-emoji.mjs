import {Api,utils} from 'teleproto';
import {AppError} from './telegram.mjs';
import {fetchSticker,imageContentType,stickerThumbnail} from './media.mjs';

const catalogs=new WeakMap();
const validId=id=>typeof id==='string' && /^[1-9]\d{0,18}$/.test(id) && BigInt(id)<=9223372036854775807n;
const attribute=doc=>doc instanceof Api.Document && doc.attributes?.find(a=>a instanceof Api.DocumentAttributeCustomEmoji);
function catalog(client){
  if(!catalogs.has(client))catalogs.set(client,{documents:new Map(),packs:new Map(),assets:new Map(),queued:new Map(),
    firstEmoji:new WeakMap(),contents:new Map(),packTime:0});
  return catalogs.get(client);
}
function place(map,key,value,max){
  map.delete(key);map.set(key,value);
  if(map.size>max)map.delete(map.keys().next().value);
}

async function documents(client,ids){
  const cache=catalog(client).documents,missing=[...new Set(ids)].filter(id=>!cache.has(id));
  const found=new Map(ids.filter(id=>cache.has(id)).map(id=>[id,cache.get(id)]));
  for(let at=0;at<missing.length;at+=100){
    const result=await client.getCustomEmojiDocuments(missing.slice(at,at+100).map(BigInt));
    for(const doc of result)if(attribute(doc)){
      const id=String(doc.id);found.set(id,doc);place(cache,id,doc,800);
    }
  }
  return found;
}

export async function emojiAlternatives(client, ids) {
  const found = await documents(client, ids);
  return new Map([...found].map(([id, doc]) => [id, attribute(doc).alt]));
}
// A viewport may request eight assets at once. Resolve their document IDs in one Telegram round trip.
function viewportDocument(client,id){
  const index=catalog(client);
  if(index.documents.has(id))return Promise.resolve(index.documents.get(id));
  const existing=index.queued.get(id);
  if(existing)return existing.promise;
  const entry=Promise.withResolvers();
  index.queued.set(id,entry);
  if(!index.flush)index.flush=setTimeout(async()=>{
    const pending=index.queued;index.queued=new Map();index.flush=null;
    try{
      const found=await documents(client,[...pending.keys()]);
      for(const [key,item] of pending)item.resolve(found.get(key));
    }catch(error){for(const item of pending.values())item.reject(error);}
  },12);
  return entry.promise;
}
// Telegram embeds this outline in the document so it can be painted before the animation arrives.
async function emojiPreview(client,doc,signal){
  const outline=doc.thumbs?.find(size=>size instanceof Api.PhotoPathSize && size.type==='j')?.bytes;
  if(outline?.length && outline.length<=4096){
    const alphabet='AACAAAAHAAALMAAAQASTAVAAAZaacaaaahaaalmaaaqastava.az0123456789-,';
    let path='M';
    for(const byte of outline){
      if(byte>=192)path+=alphabet[byte-192];
      else path+=(byte>=128?',':byte>=64?'-':'')+(byte&63);
    }
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><path fill="white" d="'+path+'z"/></svg>';
    return {bytes:Buffer.from(svg),type:'image/svg+xml',textColor:true};
  }
  const thumb=stickerThumbnail(doc);
  if(!thumb)return null;
  const bytes=await client.downloadMedia(doc,{thumb,signal,requestTimeout:15000});
  const type=bytes?.length && imageContentType(Buffer.from(bytes));
  return type?{bytes,type,textColor:!!attribute(doc).textColor}:null;
}

export async function customEmojiAsset(client,id,signal,preview=false){
  if(!validId(id))throw new AppError(400,'Выбери эмодзи.');
  if(signal?.aborted)return null;
  const cache=catalog(client).assets;
  const key=preview?id+':preview':id;
  const cached=cache.get(key);
  if(cached){place(cache,key,cached,16);return cached;}
  const doc=await viewportDocument(client,id);
  if(!doc || signal?.aborted)return null;
  let file;
  try{file=preview?await emojiPreview(client,doc,signal):await fetchSticker(client,doc,signal);}
  catch(error){if(error.errorMessage?.startsWith('FILE_REFERENCE_'))catalog(client).documents.delete(id);throw error;}
  if(!file || signal?.aborted)return null;
  const result={textColor:!!attribute(doc).textColor,...file};
  if(file.bytes.length<=512*1024)place(cache,key,result,16);
  return result;
}

async function chatEmojiSet(client,entry){
  if(!(entry?.entity instanceof Api.Channel) || !entry.entity.megagroup)return null;
  if(entry.emojiSet?.until>Date.now())return entry.emojiSet.promise;
  const promise=client.invoke(new Api.channels.GetFullChannel({channel:utils.getInputChannel(entry.entity)})).then(p=>p.fullChat?.emojiset || null);
  entry.emojiSet={until:Date.now()+300000,promise};
  try{return await promise;}
  catch(error){if(entry.emojiSet?.promise===promise)delete entry.emojiSet;throw error;}
}

function rememberFirst(index,pack,docs){
  const first=docs.find(attribute);
  if(!first)return;
  index.firstEmoji.set(pack,String(first.id));
  place(index.documents,String(first.id),first,800);
}
function coverId(index,pack){
  const assigned=String(pack.thumbDocumentId ?? '');
  return validId(assigned)?assigned:index.firstEmoji.get(pack);
}
function packContents(client,pack){
  const index=catalog(client),existing=index.contents.get(pack);
  if(existing)return existing;
  const pending=client.getStickerSet(new Api.InputStickerSetID({id:pack.id,accessHash:pack.accessHash}))
    .then(result=>{
      const docs=result.documents || [];
      rememberFirst(index,pack,docs);
      return docs;
    }).catch(error=>{
      if(index.contents.get(pack)===pending)index.contents.delete(pack);
      throw error;
    });
  place(index.contents,pack,pending,8);
  return pending;
}
async function packList(client,entry,section){
  if(!['installed','featured'].includes(section))throw new AppError(400,'Выбери набор эмодзи.');
  const index=catalog(client);
  let sets,group;
  if(section==='featured'){
    if(!index.featured || index.featured.until<=Date.now()){
      const result=await client.invoke(new Api.messages.GetFeaturedEmojiStickers({hash:0n}));
      const packs=new Map();
      for(const covered of result.sets || []){
        const pack=covered.set;
        if(!pack?.emojis)continue;
        packs.set(String(pack.id),pack);
        const docs=covered.documents || covered.covers || (covered.cover?[covered.cover]:[]);
        if(docs.length)rememberFirst(index,pack,docs);
      }
      index.featured={packs,until:Date.now()+300000};
    }
    sets=index.featured.packs;
  }else{
    if(Date.now()-index.packTime>=300000){
      const result=await client.invoke(new Api.messages.GetEmojiStickers({hash:0n}));
      index.packs=new Map((result.sets || []).filter(s=>s.emojis && !s.archived).map(s=>[String(s.id),s]));index.packTime=Date.now();
    }
    group=await chatEmojiSet(client,entry);
    sets=new Map();
    if(group)sets.set(String(group.id),group);
    for(const [key,set] of index.packs)sets.set(key,set);
  }
  return {sets,group};
}

// Installed packs can omit the cover ID. Telegram then uses the first emoji.
// Resolve it only for a visible row and share the same request with opening the pack.
export async function emojiPackCover(client,id,entry,section,signal){
  if(!id)throw new AppError(400,'Выбери набор эмодзи.');
  if(signal?.aborted)return null;
  const {sets}=await packList(client,entry,section),pack=sets.get(id);
  if(!pack)throw new AppError(404,'Набор эмодзи больше недоступен.');
  if(!pack.count || signal?.aborted)return null;
  const index=catalog(client);
  if(!coverId(index,pack))await packContents(client,pack);
  const emoji=coverId(index,pack);
  return emoji && !signal?.aborted?customEmojiAsset(client,emoji,signal):null;
}

export async function emojiPacks(client,id,entry,section='installed'){
  let {sets,group}=await packList(client,entry,section);
  const index=catalog(client);
  if(!id)return {section,packs:[...sets.values()].map(s=>{
    const cover=coverId(index,s);
    return {id:String(s.id),name:s.title,count:s.count,...(cover && {coverId:cover})};
  })};
  const pack=sets.get(id);
  if(!pack)throw new AppError(404,'Набор эмодзи больше недоступен.');
  const items=[];
  for(const doc of await packContents(client,pack)){
    const attr=attribute(doc);
    if(!attr?.alt)continue;
    place(index.documents,String(doc.id),doc,800);
    items.push({id:String(doc.id),emoji:attr.alt,free:!!attr.free,textColor:!!attr.textColor});
  }
  const owner=await client.getMe();
  if(section==='featured' && !owner.premium && !entry?.entity?.self)group=await chatEmojiSet(client,entry);
  return {id,name:pack.title,items,unrestricted:!!(owner.premium || entry?.entity?.self || group && String(group.id)===id)};
}

export function emojiEntity(entity){
  const {className,offset,length,url}=entity;
  return {className,offset,length,url,
    ...(className==='MessageEntityMentionName' && entity.userId!=null && {userId:String(entity.userId)}),
    ...(className==='MessageEntityCustomEmoji' && entity.documentId && {documentId:String(entity.documentId)})};
}

export async function sendEmojiEntities(client,entry,text,ranges=[]){
  if(!Array.isArray(ranges) || ranges.length>text.length)throw new AppError(400,'Проверь выбранные эмодзи.');
  if(!ranges.length)return [];
  const sorted=[...ranges].sort((a,b)=>a?.offset-b?.offset);
  let end=0;
  for(const r of sorted){
    if(!r || !validId(r.documentId) || !Number.isInteger(r.offset) || r.offset<end || !Number.isInteger(r.length) || r.length<1 || r.offset+r.length>text.length)
      throw new AppError(400,'Проверь выбранные эмодзи.');
    end=r.offset+r.length;
  }
  const index=catalog(client);
  if(!index.allowance || index.allowance.until<=Date.now()){
    const [owner,settings]=await Promise.all([client.getMe(),client.invoke(new Api.help.GetAppConfig({hash:0}))]);
    const limit=settings.config?.value?.find(p=>p.key==='message_animated_emoji_max')?.value?.value;
    index.allowance={premium:!!owner.premium,limit:Number.isInteger(limit)?limit:null,until:Date.now()+300000};
  }
  if(index.allowance.limit!=null && sorted.length>index.allowance.limit)throw new AppError(400,'В сообщении слишком много эмодзи.');
  const available=await documents(client,sorted.map(r=>r.documentId));
  let groupSet;
  return Promise.all(sorted.map(async r=>{
    const attr=attribute(available.get(r.documentId));
    if(!attr || text.slice(r.offset,r.offset+r.length)!==attr.alt)throw new AppError(400,'Проверь выбранные эмодзи.');
    if(!attr.free && !index.allowance.premium && !entry.entity?.self){
      groupSet??=chatEmojiSet(client,entry);
      const set=(await groupSet)?.id;
      if(!set || String(set)!==String(attr.stickerset?.id))throw new AppError(403,'Для этого эмодзи нужен Telegram Premium.');
    }
    return new Api.MessageEntityCustomEmoji({offset:r.offset,length:r.length,documentId:BigInt(r.documentId)});
  }));
}
