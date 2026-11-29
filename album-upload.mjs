import {createHash} from 'node:crypto';
import {Api,utils} from 'teleproto';
import {AppError,messageReplyTarget} from './telegram.mjs';
import {animatedVideo,imageContentType} from './media.mjs';
import {maySendAttachments,supportsAttachment} from './src/attachment-formats.js';
import {prepareVideo} from './video-upload.mjs';

function matchesType(content,type){
  if(type==='video/mp4')return content.length>=12 && content.toString('ascii',4,8)==='ftyp';
  if(type==='image/gif')return /^GIF8[79]a$/.test(content.toString('ascii',0,6));
  return imageContentType(content)===type;
}
export async function readAlbum(request,single=false,limit=48*1024*1024){
  const tooLarge=limit===48*1024*1024?'Альбом должен быть меньше 48 МБ.':'Для гостевой загрузки выбери файлы общим размером до 12 МБ.';
  const type=request.headers['content-type'] || '';
  if(!/^multipart\/form-data\s*;/i.test(type))throw new AppError(415,'Не удалось прочитать вложения.');
  const chunks=[];
  let bytes=0;
  for await(const chunk of request){
    bytes+=chunk.length;
    if(bytes>limit+65536)throw new AppError(413,tooLarge);
    chunks.push(chunk);
  }
  let form;
  try{form=await new Response(Buffer.concat(chunks),{headers:{'Content-Type':type}}).formData();}
  catch{throw new AppError(400,'Не удалось прочитать вложения.');}
  const files=form.getAll('photo'),caption=form.get('caption') || '',requestId=form.get('requestId');
  if((single ? files.length!==1 : files.length<2 || files.length>10) || typeof caption!=='string' || caption.length>1024 ||
    typeof requestId!=='string' || !/^[a-f0-9]{32}$/.test(requestId))throw new AppError(400,'Проверь количество вложений и подпись.');
  const mode=form.get('asFile');
  const reply=form.get('replyId');
  if(reply!==null && (typeof reply!=='string' || !/^[1-9]\d{0,9}$/.test(reply) || Number(reply)>2147483647))
    throw new AppError(400,'Выбери сообщение для ответа.');
  const asFile=mode==='1',spoiler=form.get('spoiler')==='1';
  const position=form.get('captionAbove'),captionAbove=position==='1';
  if((position!==null && position!=='0' && position!=='1') || (captionAbove && (asFile || !caption.trim())))
    throw new AppError(400,'Проверь положение подписи.');
  if((mode!==null && mode!=='0' && mode!=='1') || (asFile && spoiler))throw new AppError(400,'Проверь способ отправки вложения.');
  const hashes=[];
  let total=0;
  for(const file of files){
    if(!(file instanceof File) || !supportsAttachment(file,asFile,files.length))
      throw new AppError(415,asFile?'Для отправки оригинала выбери JPEG, PNG или WebP.':'Для альбома выбери фото JPEG, PNG или видео MP4.');
    if(!file.size || file.size>16*1024*1024)throw new AppError(413,'Выбери файл до 16 МБ.');
    total+=file.size;
    if(total>limit)throw new AppError(413,tooLarge);
    const content=Buffer.from(await file.arrayBuffer());
    if(!matchesType(content,file.type))throw new AppError(400,'Файл не соответствует выбранному формату.');
    hashes.push(createHash('sha256').update(content).digest('hex'));
  }
  return {files,hashes,caption,requestId,spoiler,asFile,...(captionAbove && {captionAbove}),...(reply!==null && {replyId:Number(reply)})};
}

function documentName(file){
  const name=file.name.split(/[\\/]/u).at(-1).replace(/[\x00-\x1f\x7f]/gu,'').trim();
  return name || 'image.'+file.type.split('/')[1];
}

async function uploadedMedia(client,file,spoiler,asFile){
  if(asFile){
    return new Api.InputMediaUploadedDocument({file:await client.uploadFile({file,workers:1}),forceFile:true,
      mimeType:file.type,attributes:[new Api.DocumentAttributeFilename({fileName:documentName(file)})]});
  }
  if(file.type==='video/mp4' || file.type==='image/gif'){
    const gif=file.type==='image/gif';
    const video=gif?await animatedVideo(Buffer.from(await file.arrayBuffer())):await prepareVideo(file);
    const source=gif?new File([video.bytes],'animation.mp4',{type:'video/mp4'}):video.file;
    const uploaded=await client.uploadFile({file:source,workers:1});
    const thumb=video.thumb && await client.uploadFile({file:video.thumb,workers:1});
    const attributes=[new Api.DocumentAttributeVideo({w:video.width,h:video.height,duration:video.duration,
      nosound:gif || video.silent,supportsStreaming:true})];
    if(gif)attributes.push(new Api.DocumentAttributeAnimated({}));
    return new Api.InputMediaUploadedDocument({file:uploaded,thumb,attributes,spoiler,mimeType:'video/mp4',nosoundVideo:!gif && video.silent});
  }
  return new Api.InputMediaUploadedPhoto({file:await client.uploadFile({file,workers:1}),spoiler});
}

export async function sendAttachments(client,entry,owner,album){
  const {files,hashes,caption,spoiler,requestId,asFile=false,captionAbove=false,replyId}=album;
  if(entry.closed || !maySendAttachments(entry.row,files,asFile))throw new AppError(403,'В этот чат нельзя отправить такое вложение.');
  const parts=[owner,entry.row.id,entry.topic || 0,requestId,hashes,caption,spoiler];
  if(asFile)parts.push('document',files.map(documentName));
  if(captionAbove)parts.push('captionAbove');
  const target=replyId!==undefined ? await messageReplyTarget(client,entry,replyId) :
    entry.topic && entry.topic!==1 ? {replyTo:entry.topic,topMsgId:entry.topic} : null;
  if(replyId!==undefined)parts.push('reply',replyId);
  const identity=JSON.stringify(parts);
  const replyTo=target?new Api.InputReplyToMessage({replyToMsgId:target.replyTo,topMsgId:target.topMsgId}):undefined;
  const common={peer:entry.peer,replyTo,clearDraft:false,...(captionAbove && {invertMedia:true})};
  const multiMedia=[];
  let send;
  for(const [index,file] of files.entries()){
    const media=await uploadedMedia(client,file,spoiler,asFile);
    const randomId=createHash('sha256').update(identity).update(':'+index).digest().readBigInt64LE() || 1n;
    if(files.length===1){send=new Api.messages.SendMedia({...common,randomId,media,message:caption});break;}
    const result=await client.invoke(new Api.messages.UploadMedia({peer:entry.peer,media}));
    const reference=result.photo || result.document;
    if(!(reference instanceof Api.Photo) && !(reference instanceof Api.Document))throw new AppError(502,'Telegram не обработал вложение.');
    multiMedia.push(new Api.InputSingleMedia({randomId,media:utils.getInputMedia(reference,{spoiler}),message:index===0?caption:''}));
  }
  try{await client.invoke(send || new Api.messages.SendMultiMedia({...common,multiMedia}));}
  catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
}
