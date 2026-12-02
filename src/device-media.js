import {Api} from 'teleproto';
import {AppError} from './app-error.js';
import {attachmentDetails,documentThumbnail,downloadSize,frameSize,imageContentType,phoneDocumentType,stickerVisual,visualMedia} from './telegram-media.js';
import {documentLimits,documentSizeError,textCharset} from './document-format.js';
import {stickerComposition} from './sticker-composition.js';

const mediaLimit=32*1024*1024;
const unavailable=()=>new AppError(404,'Медиафайл больше недоступен.');

async function download(client,source,{thumb,size,max=mediaLimit,signal}={}){
  if(size!==undefined && (!Number.isSafeInteger(size) || size<0 || size>max))throw new AppError(413,'Файл больше 32 МБ.');
  signal?.throwIfAborted();
  const data=await client.downloadMedia(source,{...(thumb && {thumb}),signal,requestTimeout:15000});
  signal?.throwIfAborted();
  if(!(data instanceof Uint8Array) || data.length>max || (size===undefined ? !data.length : data.length!==size))throw unavailable();
  return data;
}

function binary(body,type,textColor=false){
  return new Response(body,{headers:{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    ...(textColor && {'X-Even-Text-Color':'1'})}});
}

export async function deviceProfilePhoto(client,source,_visual,signal,detail){
  const thumb=downloadSize(frameSize(source.photo.sizes,detail?Infinity:560));
  if(!thumb)return null;
  const bytes=await download(client,source.photo,{thumb,signal});
  const type=imageContentType(bytes);
  return type?{bytes,type}:null;
}

async function decodeSticker(bytes){
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder=new TextDecoder();
  let length=0,text='';
  try{
    for(let chunk=await reader.read();!chunk.done;chunk=await reader.read()){
      length+=chunk.value.byteLength;
      if(length>3*1024*1024)throw unavailable();
      text+=decoder.decode(chunk.value,{stream:true});
    }
    return stickerComposition(JSON.parse(text+decoder.decode()));
  }finally{await reader.cancel().catch(()=>{});}
}

export async function deviceSticker(client,source,doc,signal,preview=false){
  const visual=stickerVisual(doc);
  if(!visual)throw unavailable();
  const thumbnail=documentThumbnail(doc);
  const textColor=doc.attributes.some(a=>a instanceof Api.DocumentAttributeCustomEmoji && a.textColor);
  const image=async()=>{
    if(!thumbnail)throw unavailable();
    const bytes=await download(client,source,{thumb:thumbnail,signal});
    const type=imageContentType(bytes);
    if(!type)throw unavailable();
    return binary(bytes,type,textColor);
  };
  if(preview)return image();
  const max=doc.mimeType==='application/x-tgsticker'?65536:1024*1024;
  const bytes=await download(client,source,{size:Number(doc.size),max,signal});
  if(doc.mimeType==='application/x-tgsticker'){
    try {return binary(await decodeSticker(bytes),'application/vnd.even.tgs+json',textColor);}
    catch(error){if(!thumbnail || signal?.aborted)throw error;return image();}
  }
  const type=imageContentType(bytes) || (doc.mimeType==='video/webm'?'video/webm':null);
  if(!type)throw unavailable();
  return binary(bytes,type,textColor);
}

export async function deviceGif(client,doc,signal){
  if(!['image/gif','video/mp4'].includes(doc.mimeType))throw unavailable();
  return binary(await download(client,doc,{size:Number(doc.size),signal}),doc.mimeType);
}

export async function deviceMedia(client,message,key,params,signal){
  if(message.media?.ttlSeconds || message.media?.spoiler && params.get('reveal')!=='1')throw unavailable();
  const doc=message.document;
  const preview=params.get('preview');
  const thumbResponse=async size=>{
    if(!size)throw unavailable();
    const bytes=await download(client,message,{thumb:downloadSize(size),signal});
    const type=imageContentType(bytes);
    if(!type)throw unavailable();
    return binary(bytes,type);
  };
  if(params.get('document')==='1'){
    const file=attachmentDetails(message);
    if(!file?.reader || file.reader.key!==key)throw unavailable();
    const {kind}=file.reader,max=documentLimits[kind];
    if(file.size>max)throw new AppError(413,documentSizeError(kind));
    const bytes=await download(client,message,{size:file.size,max,signal});
    const charset=kind==='text' && textCharset(doc.mimeType);
    return binary(bytes,kind==='pdf'?'application/pdf':charset?'text/plain; charset='+charset:'text/plain');
  }
  if(params.get('play')==='1'){
    const type=phoneDocumentType(doc);
    if(!type || String(doc.id)!==key || message.gif)throw unavailable();
    return binary(await download(client,message,{size:Number(doc.size),signal}),type);
  }
  const visual=visualMedia(message,{reveal:params.get('reveal')==='1'});
  if(!visual && preview==='grid' && attachmentDetails(message)?.thumbKey===key)
    return thumbResponse(frameSize(doc.thumbs,180) || documentThumbnail(doc));
  if(visual?.key!==key)throw unavailable();
  if(visual.kind==='photo')
    return thumbResponse(frameSize(message.photo.sizes,params.get('detail')==='1'?Infinity:preview==='grid'?180:560));
  if(visual.kind==='sticker')return deviceSticker(client,message,doc,signal,preview==='1' || preview==='grid');
  if(preview==='grid' || preview==='1' && ['round','video'].includes(visual.kind) || visual.previewOnly)
    return thumbResponse(frameSize(doc.thumbs,preview==='grid'?180:visual.kind==='round'?150:400));
  const bytes=await download(client,message,{size:Number(doc.size),signal});
  const type=visual.kind==='filePhoto'?imageContentType(bytes):doc.mimeType;
  if(!type)throw unavailable();
  return binary(bytes,type);
}
