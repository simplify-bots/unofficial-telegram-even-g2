import {scopedMessage} from './message-tools.mjs';
import {Api,utils} from 'teleproto';
import {AppError} from './telegram.mjs';
import {downloadVisual,visualMedia} from './media.mjs';
import {sendLibraryDocument} from './library-document.mjs';

export async function savedGifs(client,cache){
  const result=await client.invoke(new Api.messages.GetSavedGifs({hash:0n}));
  if(!Array.isArray(result.gifs))throw new AppError(503,'Не удалось загрузить сохранённые GIF.');
  const documents=new Map(),gifs=[];
  for(const doc of result.gifs){
    if(!(doc instanceof Api.Document) || !['image/gif','video/mp4'].includes(doc.mimeType))continue;
    const id=String(doc.id);
    if(documents.has(id))continue;
    const visual=visualMedia({document:doc,gif:true});
    if(visual?.kind!=='gif')continue;
    documents.set(id,doc);
    gifs.push({...visual,id,path:'/api/gifs/'+id+'/content'});
  }
  cache.documents=documents;
  return gifs;
}

async function withGif(client,cache,id,apply){
  if(typeof id!=='string' || !/^\d{1,20}$/.test(id))throw new AppError(400,'Выбери сохранённую GIF.');
  const unavailable=()=>new AppError(404,'Этой GIF больше нет в сохранённых.');
  const doc=cache?.documents?.get(id);
  if(!doc)throw unavailable();
  try{return await apply(doc);}
  catch(error){
    if(!/^FILE_REFERENCE_(?:\d+_)?(?:EXPIRED|INVALID|EMPTY)$/.test(error.errorMessage || ''))throw error;
    await savedGifs(client,cache);
    const fresh=cache.documents.get(id);
    if(!fresh)throw unavailable();
    return apply(fresh);
  }
}

export function savedGifContent(client,cache,id,signal){
  return withGif(client,cache,id,doc=>downloadVisual(client,{document:doc},{kind:'gif'},signal));
}

export async function sendSavedGif(client,entry,owner,cache,body){
  if(entry.closed || !entry.row.canGif)throw new AppError(403,'В этот чат нельзя отправить GIF.');
  return sendLibraryDocument(client,entry,owner,'gif',body,apply=>withGif(client,cache,body.id,apply));
}

export async function saveMessageGif(client,entry,{messageId,id}){
  const message=await scopedMessage(client,entry,messageId);
  const visual=visualMedia(message);
  if(entry.row.protectedContent || message.noforwards || visual?.kind!=='gif' || visual.key!==id)
    throw new AppError(403,'Эту GIF нельзя сохранить.');
  const ok=await client.invoke(new Api.messages.SaveGif({id:utils.getInputDocument(message.document),unsave:false}));
  if(!ok)throw new AppError(502,'Не удалось сохранить GIF.');
}
