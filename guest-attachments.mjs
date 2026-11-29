import {statSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {AppError} from './telegram.mjs';
import {readAlbum} from './album-upload.mjs';
import {imageContentType} from './media.mjs';
import {maySendAttachments} from './src/attachment-formats.js';
import {guestSticker} from './guest-stickers.mjs';

const perGuest=12*1024*1024;
const note=Buffer.from('Studio North\n\nWorkshop handoff\nMeet at the east entrance at 14:00. Bring the revised lobby drawing.\n');
export const sampleDocument={kind:'file',name:'workshop-notes.txt',size:note.length,reader:{kind:'text',key:'202'}};
export const samplePlan={kind:'file',name:'Studio North - lobby.pdf',size:statSync(new URL('./guest-media/studio-plan.pdf',import.meta.url)).size,reader:{kind:'pdf',key:'205'}};
const bundled=(file,type)=>readFile(new URL(file,import.meta.url)).then(bytes=>({type,bytes}));
export const guestGifFiles=new Map([['101','lobby.mp4'],['102','orbit.mp4'],['103','wave.mp4']]);
export function guestGifVisual(key){
  return {kind:'gif',key,animated:true,...(guestGifFiles.has(key) && {width:256,height:144})};
}
export function guestGifAsset(w,key){
  const file=guestGifFiles.get(key);
  if(file)return bundled('./guest-media/'+file,'video/mp4');
  const asset=w.assets.get(key);
  if(!asset)throw new AppError(404,'Вложение недоступно.');
  return asset;
}
export async function guestMediaAsset(w,row,key){
  if(row.visual?.key!==key && row.attachment?.reader?.key!==key && row.attachment?.playback?.key!==key)throw new AppError(404,'Вложение недоступно.');
  if(row.visual?.kind==='sticker')return {type:'application/vnd.even.tgs+json',bytes:guestSticker(key).body};
  if(row.visual?.kind==='gif')return guestGifAsset(w,key);
  if(key==='201')return bundled('./src/brand/studio-through-lens.png','image/png');
  if(key==='206')return bundled('./src/brand/pilot-icon.png','image/png');
  if(key==='202')return {type:'text/plain; charset=utf-8',bytes:note};
  if(key==='203')return bundled('./guest-media/handoff.mp3','audio/mpeg');
  if(key==='205')return bundled('./guest-media/studio-plan.pdf','application/pdf');
  if(key==='204')return bundled('./guest-media/workshop-round.mp4','video/mp4');
  const asset=w.assets.get(key);
  if(!asset)throw new AppError(404,'Вложение недоступно.');
  return asset;
}
export async function guestUpload(w,chat,req,op,params){
  if(!chat.canSend)throw new AppError(403,'В этот чат нельзя отправить вложение.');
  if(w.uploading)throw new AppError(409,'Дождись загрузки предыдущего вложения.');
  w.uploading=true;
  try{
    let input;
    if(op==='album' || /^multipart\/form-data\s*;/i.test(req.headers['content-type'] || '')){
      input=await readAlbum(req,op==='attachment',perGuest);
    }else{
      const type=req.headers['content-type'],chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>perGuest)throw new AppError(413,'Для гостевой загрузки выбери файл до 12 МБ.');chunks.push(chunk);}
      const bytes=Buffer.concat(chunks);
      if(!(type==='image/gif'?/^GIF8[79]a/.test(bytes.toString('ascii',0,6)):['image/png','image/jpeg'].includes(type) && imageContentType(bytes)===type))
        throw new AppError(400,'Выбери изображение JPEG, PNG или GIF.');
      input={files:[new File([bytes],'photo',{type})],spoiler:params.get('spoiler')==='1'};
    }
    if(!maySendAttachments(chat,input.files,input.asFile))throw new AppError(403,'В этот чат нельзя отправить такое вложение.');
    const delivery=input.requestId && chat.id+'/upload/'+input.requestId;
    if(delivery && w.sent.has(delivery))return {};
    const files=await Promise.all(input.files.map(async file=>({file,bytes:Buffer.from(await file.arrayBuffer())})));
    const rows=w.messages.get(chat.id);
    if(rows.length+files.length>100 || [...w.assets.values(),...files].reduce((s,a)=>s+a.bytes.length,0)>perGuest)
      throw new AppError(409,'Для новых вложений сбрось учебные чаты.');
    const topicId=Number(params.get('topic')),original=input.replyId && rows.find(row=>row.id===input.replyId && (!topicId || topicId===row.topicId));
    if(input.replyId && !original)throw new AppError(404,'Сообщение больше недоступно.');
    const date=Math.floor(Date.now()/1000);
    for(const [i,{file,bytes}] of files.entries()){
      const key=String(10000+(w.assetSerial=(w.assetSerial || 0)+1)),id=w.nextId(chat.id);
      w.assets.set(key,{type:file.type,bytes});
      const kind=file.type==='video/mp4'?'video':file.type==='image/gif'?'gif':'photo';
      rows.push({id,...(topicId && {topicId}),out:true,sender:w.account.name,date,text:i?'':input.caption || '',buttons:[],entities:[],editKind:'caption',canReact:true,
        visual:{kind:input.asFile?'filePhoto':kind,key,animated:kind==='gif'},...(input.asFile && {attachment:{kind:'file',name:file.name,size:file.size}}),
        ...(files.length>1 && {albumId:input.requestId}),...(input.captionAbove && {captionAbove:true}),...(input.spoiler && {mediaSpoiler:true}),
        ...(original && {replyId:original.id,quoteText:original.text,quoteAuthor:original.sender})});
    }
    if(delivery)w.sent.set(delivery,rows.at(-1).id);
    w.revision++;return {};
  }finally{w.uploading=false;}
}

