import {sendLibraryDocument} from './library-document.mjs';
import {Api} from 'teleproto';
import {AppError} from './telegram.mjs';
import {stickerThumbnail,stickerVisual} from './media.mjs';

const attribute=doc=>doc.attributes?.find(a=>a instanceof Api.DocumentAttributeSticker);

export async function getStickers(client,cache,pack) {
  let documents,library={};
  if(pack){
    const input=cache.packs?.get(pack);
    if(!input)throw new AppError(404,'Набор стикеров больше недоступен.');
    documents=(await client.getStickerSet(input)).documents;
  }else{
    const [recent,favorites,installed]=await Promise.all([client.getRecentStickers(),client.getFavedStickers(),client.getAllStickers()]);
    const sets=installed.sets || [];
    cache.packs=new Map(sets.map(s=>[String(s.id),new Api.InputStickerSetID({id:s.id,accessHash:s.accessHash})]));
    const ids=docs=>[...new Set(docs.filter(attribute).map(d=>String(d.id)))];
    const last=recent.stickers || [],saved=favorites.stickers || [];
    library={packs:sets.map(s=>({id:String(s.id),name:s.title})),recentIds:ids(last),favoriteIds:ids(saved)};
    documents=[...saved,...last];
  }
  const stickers=new Map();
  for(const doc of documents || []){
    const attr=attribute(doc),id=String(doc.id);
    if(!attr || stickers.has(id))continue;
    cache.documents.set(id,doc);
    stickers.set(id,{id,emoji:attr.alt || '◇',thumb:!!stickerThumbnail(doc),visual:stickerVisual(doc)});
  }
  return {...library,stickers:[...stickers.values()]};
}

async function withSticker(client,cache,id,apply){
  const doc=cache?.documents.get(id);
  if(!doc)throw new AppError(404,'Выбери стикер заново.');
  try{return await apply(doc);}
  catch(error){
    const pack=attribute(doc)?.stickerset;
    if(!/^FILE_REFERENCE_(?:\d+_)?(?:EXPIRED|INVALID|EMPTY)$/.test(error.errorMessage || '') || !pack || pack instanceof Api.InputStickerSetEmpty)throw error;
    const set=await client.getStickerSet(pack);
    const fresh=set.documents?.find(d=>String(d.id)===id && attribute(d));
    if(!fresh)throw new AppError(404,'Выбери стикер заново.');
    cache.documents.set(id,fresh);
    return apply(fresh);
  }
}

export async function setFavoriteSticker(client,cache,id,favorite){
  if(typeof favorite!=='boolean')throw new AppError(400,'Выбери действие со стикером.');
  await withSticker(client,cache,id,doc=>client.faveSticker(doc,{unfave:!favorite}));
  return getStickers(client,cache);
}

export async function sendSticker(client,entry,owner,cache,{id,requestId,replyId}){
  if(entry.closed || !entry.row.canSticker)throw new AppError(403,'В этот чат нельзя отправить стикер.');
  return sendLibraryDocument(client,entry,owner,'sticker',{id,requestId,replyId},apply=>withSticker(client,cache,id,apply));
}
