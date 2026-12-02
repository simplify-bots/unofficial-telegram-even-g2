import {Api,utils} from 'teleproto';
import {AppError} from './app-error.js';
import {maySendAttachments,supportsAttachment} from './attachment-formats.js';
import {deviceRandomId,deviceReplyTo} from './device-messages.js';
import {imageContentType} from './telegram-media.js';

const filename=file=>file.name.split(/[\\/]/u).at(-1).replace(/[\x00-\x1f\x7f]/gu,'').trim() || 'image.'+file.type.split('/')[1];
const invalid=()=>new AppError(400,'Файл не соответствует выбранному формату.');
const ascii=(bytes,start,end)=>String.fromCharCode(...bytes.slice(start,end));
function matches(bytes,type){
  if(type==='video/mp4')return ascii(bytes,4,8)==='ftyp';
  if(type==='image/gif')return /^GIF8[79]a$/.test(ascii(bytes,0,6));
  return imageContentType(bytes)===type;
}

async function mediaSize(file,signal){
  const video=file.type==='video/mp4';
  const url=URL.createObjectURL(file),element=document.createElement(video?'video':'img');
  const stop=signal?AbortSignal.any([signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000);
  try{
    await new Promise((resolve,reject)=>{
      if(stop.aborted){reject(stop.reason);return;}
      const event=video?'loadedmetadata':'load';
      const done=error=>{
        stop.removeEventListener('abort',cancel);
        element.removeEventListener(event,loaded);element.removeEventListener('error',failed);
        error?reject(error):resolve();
      };
      const cancel=()=>done(stop.reason),loaded=()=>done(),failed=()=>done(invalid());
      stop.addEventListener('abort',cancel,{once:true});
      element.addEventListener(event,loaded,{once:true});element.addEventListener('error',failed,{once:true});
      if(video)element.preload='metadata';
      element.src=url;
    });
    const w=video?element.videoWidth:element.naturalWidth,h=video?element.videoHeight:element.naturalHeight;
    if(!w || !h)throw invalid();
    return {w,h,duration:video?element.duration:0};
  }finally{element.removeAttribute('src');URL.revokeObjectURL(url);}
}

async function uploaded(client,file,spoiler,asFile,signal){
  signal?.throwIfAborted();
  const id=await client.uploadFile({file,workers:1});
  if(asFile)return new Api.InputMediaUploadedDocument({file:id,forceFile:true,mimeType:file.type,
    attributes:[new Api.DocumentAttributeFilename({fileName:filename(file)})]});
  if(file.type==='video/mp4' || file.type==='image/gif'){
    const gif=file.type==='image/gif';
    const size=await mediaSize(file,signal);
    const attributes=gif?[new Api.DocumentAttributeAnimated({}),new Api.DocumentAttributeImageSize({w:size.w,h:size.h})]:
      [new Api.DocumentAttributeVideo({...size,supportsStreaming:true})];
    return new Api.InputMediaUploadedDocument({file:id,mimeType:file.type,attributes,spoiler});
  }
  return new Api.InputMediaUploadedPhoto({file:id,spoiler});
}

export async function uploadDeviceAttachments(client,chat,form,owner,single,load,signal){
  if(!(form instanceof FormData))throw new AppError(415,'Не удалось прочитать вложения.');
  const files=form.getAll('photo'),caption=form.get('caption') || '',requestId=form.get('requestId');
  if((single?files.length!==1:files.length<2 || files.length>10) || typeof caption!=='string' || caption.length>1024 ||
    typeof requestId!=='string' || !/^[a-f0-9]{32}$/.test(requestId))throw new AppError(400,'Проверь количество вложений и подпись.');
  const asFile=form.get('asFile')==='1',spoiler=form.get('spoiler')==='1',captionAbove=form.get('captionAbove')==='1';
  if(asFile && spoiler || captionAbove && (asFile || !caption.trim()))throw new AppError(400,'Проверь способ отправки вложения.');
  if(chat.closed || !maySendAttachments(chat.row,files,asFile))throw new AppError(403,'В этот чат нельзя отправить такое вложение.');
  const replyId=form.get('replyId'),replyTo=await deviceReplyTo(chat,replyId===null?{}:{replyId:Number(replyId)},load);
  const hashes=[];
  let total=0;
  for(const file of files){
    if(!(file instanceof File) || !supportsAttachment(file,asFile,files.length))throw invalid();
    total+=file.size;
    if(file.size<1 || file.size>16*1024*1024 || total>48*1024*1024)
      throw new AppError(413,'Выбери файл до 16 МБ или альбом до 48 МБ.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(!matches(bytes,file.type))throw invalid();
    hashes.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join(','));
  }
  const common={peer:chat.input,replyTo,clearDraft:false,...(captionAbove && {invertMedia:true})};
  const identity=[owner,chat.id,chat.topic || 0,requestId,hashes,caption,spoiler,asFile,captionAbove,replyId,
    ...(asFile?files.map(filename):[])];
  const multiMedia=[];
  let command;
  for(const [index,file] of files.entries()){
    const media=await uploaded(client,file,spoiler,asFile,signal);
    const randomId=await deviceRandomId([...identity,index]);
    if(single){command=new Api.messages.SendMedia({...common,randomId,media,message:caption});break;}
    signal?.throwIfAborted();
    const result=await client.invoke(new Api.messages.UploadMedia({peer:chat.input,media}));
    const ref=result.photo || result.document;
    if(!(ref instanceof Api.Photo) && !(ref instanceof Api.Document))throw new AppError(502,'Telegram не обработал вложение.');
    multiMedia.push(new Api.InputSingleMedia({randomId,media:utils.getInputMedia(ref,{spoiler}),message:index===0?caption:''}));
  }
  signal?.throwIfAborted();
  try{await client.invoke(command || new Api.messages.SendMultiMedia({...common,multiMedia}));}
  catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
  return {};
}
