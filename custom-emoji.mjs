import {Api} from 'teleproto';
import {AppError} from './src/app-error.js';
import {fetchSticker,imageContentType,stickerThumbnail} from './media.mjs';
import {validId,attribute,catalog,place,documents,packList,packContents,coverId} from './src/telegram-emoji.js';
export {emojiAlternatives,emojiPacks,emojiEntity,sendEmojiEntities} from './src/telegram-emoji.js';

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
