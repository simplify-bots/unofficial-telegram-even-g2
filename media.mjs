import {belongsToChat} from './src/telegram-message-parts.js';
export {belongsToChat};
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
const run = promisify(execFile);
import { Api, utils } from 'teleproto';
import {stickerAnimation} from './sticker-animation.mjs';
import {documentLimits, documentSizeError, textCharset} from './src/document-format.js';
import {attachmentDetails,audioNote,documentThumbnail,downloadSize,frameSize,imageContentType,phoneDocumentType,stickerVisual,visualMedia} from './src/telegram-media.js';
export {attachmentDetails,audioNote,documentThumbnail as stickerThumbnail,imageContentType,stickerVisual,visualMedia,voiceWaveform} from './src/telegram-media.js';
export {telegramTranscript} from './src/telegram-transcript.js';

export async function getAudioMessage(client,entry,id,key) {
  const [message]=await client.getMessages(entry.peer,{ids:[id]});
  if(!belongsToChat(message,entry) || message.id!==id) return null;
  const note=audioNote(message);
  return note && key === note.key ? message : null;
}

export async function markAudioPlayed(client,entry,message) {
  if(message.out || !message.mediaUnread)return false;
  const id=[message.id];
  if(message.peerId instanceof Api.PeerChannel){
    const changed=await client.invoke(new Api.channels.ReadMessageContents({channel:utils.getInputChannel(entry.peer),id}));
    if(!changed)throw Error('Telegram не подтвердил прослушивание.');
  }else await client.invoke(new Api.messages.ReadMessageContents({id}));
  return true;
}

export function ownAudio(message) {
  return Boolean(message.out && !message.fwdFrom && !message.viaBotId && !message.post);
}

export async function fetchAudioNote(client,message,signal) {
  const note=audioNote(message);
  if(note.duration>1200 || Number(message.document.size)>32*1024*1024) throw RangeError('Поддерживаются записи до 20 минут и 32 МБ.');
  const bytes=await client.downloadMedia(message,{signal,requestTimeout:20000});
  if(!bytes?.length) return null;
  const directory=await mkdtemp(join(tmpdir(),'even-audio-'));
  try {
    const input=join(directory,'source'),output=join(directory,'voice.m4a');
    await writeFile(input,bytes,{mode:0o600,signal});
    if(note.kind==='round'){
      const {stdout}=await run('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-show_entries','stream=codec_type','-of','json',input],{signal,timeout:10000});
      const {streams}=JSON.parse(stdout);
      if(streams.some(s=>s.codec_type==='video') && !streams.some(s=>s.codec_type==='audio'))return {noSpeech:true};
    }
    await run('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-protocol_whitelist','file,pipe',
      '-i',input,'-map','0:a:0','-vn','-map_metadata','-1','-t','1200','-c:a','aac','-ac','1','-ar','24000','-b:a','48k','-movflags','+faststart',output],{signal,timeout:45000});
    return {bytes:await readFile(output),type:'audio/mp4'};
  } finally {await rm(directory,{recursive:true,force:true});}
}

export async function animatedVideo(bytes, signal) {
  const directory = await mkdtemp(join(tmpdir(), 'even-gif-'));
  const input = join(directory, 'input.gif'), output = join(directory, 'clip.mp4');
  try {
    await writeFile(input, bytes, { mode: 0o600, signal });
    await run('ffmpeg', ['-hide_banner','-loglevel','error','-ignore_loop','1','-max_pixels','16777216','-i',input,
      '-vf',"fps=8,scale='min(576,iw)':'min(576,ih)':force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2",
      '-an','-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-movflags','+faststart','-fs','33554432',output],
    { timeout: 60000, signal });
    if ((await stat(output)).size >= 32*1024*1024 - 65536) throw RangeError('Анимация превышает 32 МБ.');
    const probe = await run('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height,duration','-of','json',output],{timeout:10000,signal});
    const [stream] = JSON.parse(probe.stdout).streams;
    if (!stream?.width || !stream.height || !(Number(stream.duration) > 0)) throw Error('Не удалось прочитать анимацию.');
    return { bytes:await readFile(output), width:stream.width, height:stream.height, duration:Number(stream.duration) };
  } finally { await rm(directory,{recursive:true,force:true}); }
}

export async function fetchSticker(client,doc,signal) {
  if(!stickerVisual(doc) || Number(doc.size)>1024*1024)throw RangeError('Стикер превышает поддерживаемый размер.');
  const bytes=await client.downloadMedia(doc,{signal,requestTimeout:15000});
  if(bytes?.length && doc.mimeType==='application/x-tgsticker'){
    try{return {bytes:await stickerAnimation(bytes),type:'application/vnd.even.tgs+json'};}
    catch(error){
      const thumb=documentThumbnail(doc);
      if(!thumb || signal?.aborted)throw error;
      const fallback=await client.downloadMedia(doc,{thumb,signal,requestTimeout:15000});
      return fallback?.length?{bytes:fallback,type:'application/octet-stream'}:null;
    }
  }
  return bytes?.length?{bytes,type:doc.mimeType}:null;
}

export async function fetchVisual(client,entry,id,key,signal,{preview=false,reveal=false,playback=false,document=false,onUnavailable}={}) {
  const missing=reason=>{onUnavailable?.(reason);return null;};
  const [message] = await client.getMessages(entry.peer,{ids:[id]});
  if (!belongsToChat(message,entry) || message.id!==id) return missing('missing');
  if(document){
    const file=attachmentDetails(message);
    if(!(message.media instanceof Api.MessageMediaDocument) || !file?.reader || file.reader.key!==key)return missing('unavailable');
    const kind=file.reader.kind,limit=documentLimits[kind];
    if(!Number.isSafeInteger(file.size) || file.size<0 || file.size>limit)throw RangeError(documentSizeError(kind));
    signal?.throwIfAborted();
    const bytes=await client.downloadMedia(message,{signal,requestTimeout:20000});
    signal?.throwIfAborted();
    if(!bytes || (!bytes.length && file.size!==0))return missing('empty');
    if(bytes.length>limit)throw RangeError(documentSizeError(kind));
    if(bytes.length!==file.size)return missing('incomplete');
    const charset=kind==='text' && textCharset(message.media.document.mimeType);
    return {bytes,type:kind==='pdf'?'application/pdf':charset?'text/plain; charset='+charset:'text/plain'};
  }
  if(playback){
    const media=message.media;
    if(!(media instanceof Api.MessageMediaDocument) || media.ttlSeconds || media.voice || message.gif ||
      media.spoiler && !reveal || String(media.document?.id)!==key)return missing('unavailable');
    const type=phoneDocumentType(media.document);
    if(!type)return missing('unavailable');
    if(Number(media.document.size)>32*1024*1024)throw RangeError('Файл больше 32 МБ.');
    const bytes=await client.downloadMedia(message,{signal,requestTimeout:15000});
    return bytes?.length?{bytes,type}:missing('empty');
  }
  const visual=visualMedia(message,{reveal});
  if(!visual && preview==='grid' && attachmentDetails(message)?.thumbKey===key){
    const thumb=documentThumbnail(message.document);
    if(!thumb)return missing('thumbnail');
    const bytes=await client.downloadMedia(message,{thumb,signal,requestTimeout:15000});
    const type=bytes?.length && imageContentType(Buffer.from(bytes));
    return type?{bytes,type}:missing('thumbnail');
  }
  if (!visual || visual.key !== key) {
    const concealed=message.media?.spoiler && !reveal && visualMedia(message,{reveal:true})?.key===key;
    return missing(concealed?'concealed':'unavailable');
  }
  return downloadVisual(client,message,visual,signal,preview,missing);
}

export async function downloadVisual(client,message,visual,signal,preview=false,missing=()=>null) {
  const doc=message.document;
  const source=message instanceof Api.Message ? message : message.photo || doc;
  if(visual.kind==='filePhoto'){
    const small=preview==='grid', useThumb=small || visual.previewOnly;
    const thumb=useThumb && frameSize(doc.thumbs,small?180:Infinity);
    if(useThumb && !thumb)return missing('thumbnail');
    const bytes=await client.downloadMedia(source,{...(thumb && {thumb:downloadSize(thumb)}),signal,requestTimeout:15000});
    if(!bytes?.length)return null;
    const type=imageContentType(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength));
    return type?{bytes,type}:missing('unavailable');
  }
  if (preview==='grid') {
    const thumb=frameSize(visual.kind==='photo' ? message.photo?.sizes : doc?.thumbs,180);
    if (!thumb) return missing('thumbnail');
    const bytes=await client.downloadMedia(source,{thumb:downloadSize(thumb),signal,requestTimeout:15000});
    return bytes?.length ? {bytes,type:'application/octet-stream'} : null;
  }
  if(preview && ['round','video'].includes(visual.kind)){
    const thumb=frameSize(doc.thumbs,visual.kind==='round'?150:400);
    if(!thumb)return missing('thumbnail');
    const bytes=await client.downloadMedia(source,{thumb:downloadSize(thumb),signal,requestTimeout:15000});
    return bytes?.length?{bytes,type:'application/octet-stream'}:null;
  }
  if(visual.kind==='sticker')return fetchSticker(client,doc,signal);
  if (doc && Number(doc.size)>32*1024*1024) throw RangeError('Файл больше 32 МБ.');
  const options = visual.kind === 'photo' ? {thumb:downloadSize(frameSize(message.photo.sizes,preview==='detail'?Infinity:560))} : {};
  const bytes=await client.downloadMedia(source,{...options,signal,requestTimeout:15000});
  if(bytes?.length && doc?.mimeType==='image/gif') return {bytes:(await animatedVideo(bytes,signal)).bytes,type:'video/mp4'};
  return bytes?.length ? {bytes,type:visual.kind==='photo'?'image/jpeg':doc.mimeType} : null;
}
