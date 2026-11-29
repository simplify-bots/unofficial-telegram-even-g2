import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
const run = promisify(execFile);
import { Api, utils } from 'teleproto';
import {stickerAnimation} from './sticker-animation.mjs';
import {documentKind, documentLimits, documentSizeError, textCharset} from './src/document-format.js';
import { Raw } from 'teleproto/events';

const playbackTypes=new Map(Object.entries({
  m4a:'audio/mp4',mp3:'audio/mpeg',aac:'audio/aac',wav:'audio/wav',ogg:'audio/ogg',oga:'audio/ogg',
  opus:'audio/ogg',flac:'audio/flac',weba:'audio/webm',mp4:'video/mp4',m4v:'video/mp4',
  webm:'video/webm',mov:'video/quicktime',ogv:'video/ogg',
}));
const playbackMimes=new Set(playbackTypes.values());
const playbackAliases=new Map(Object.entries({
  'audio/x-m4a':'audio/mp4','audio/m4a':'audio/mp4','audio/mp3':'audio/mpeg','audio/x-wav':'audio/wav',
  'audio/vnd.wave':'audio/wav','audio/x-flac':'audio/flac','audio/x-aac':'audio/aac','video/x-m4v':'video/mp4',
}));

// Only passive media containers are handed to the companion's audio/video element.
function phoneDocumentType(doc){
  if(!(doc instanceof Api.Document) || doc.attributes.some(a=>a instanceof Api.DocumentAttributeAnimated ||
    a instanceof Api.DocumentAttributeSticker || a instanceof Api.DocumentAttributeCustomEmoji ||
    a instanceof Api.DocumentAttributeAudio && a.voice))return null;
  const mime=(doc.mimeType || '').toLowerCase().split(';')[0].trim();
  if(!mime || mime==='application/octet-stream'){
    const name=doc.attributes.find(a=>a instanceof Api.DocumentAttributeFilename)?.fileName;
    const extension=name?.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
    return playbackTypes.get(extension) || null;
  }
  return playbackMimes.has(mime)?mime:playbackAliases.get(mime) || null;
}

export function attachmentDetails(message) {
  const media = message.media;
  if (!media || media.ttlSeconds || media.spoiler) return null;
  if (media instanceof Api.MessageMediaContact) {
    return {kind:'contact', name:[media.firstName,media.lastName].filter(Boolean).join(' '), phone:media.phoneNumber || ''};
  }
  if (media instanceof Api.MessageMediaVenue || media instanceof Api.MessageMediaGeo || media instanceof Api.MessageMediaGeoLive) {
    const {lat,long} = media.geo || {};
    const point = Number.isFinite(lat) && Number.isFinite(long) && Math.abs(lat)<=90 && Math.abs(long)<=180
      ? [lat,long].map(value=>Number(value.toFixed(6))).join(', ') : '';
    const live = media instanceof Api.MessageMediaGeoLive;
    return {kind:live?'live':'place', name:media.title || '', address:media.address || '', point,
      expires:live && media.period>0 && media.period<2147483647 ? message.date+media.period : null};
  }
  const doc=media.document;
  if (!(doc instanceof Api.Document) || doc.mimeType==='image/gif' && !message.groupedId || doc.attributes.some(a=>
    a instanceof Api.DocumentAttributeVideo && (a.roundMessage || ['video/mp4','video/webm'].includes(doc.mimeType)) || a instanceof Api.DocumentAttributeAnimated ||
    a instanceof Api.DocumentAttributeSticker || a instanceof Api.DocumentAttributeCustomEmoji)) return null;
  const audio=doc.attributes.find(a=>a instanceof Api.DocumentAttributeAudio);
  if(audio?.voice || media.voice || media.round)return null;
  const filename=doc.attributes.find(a=>a instanceof Api.DocumentAttributeFilename)?.fileName || '';
  const details={name:filename,size:Number(doc.size)};
  const type=phoneDocumentType(doc);
  if(type)details.playback={kind:type.split('/')[0],key:String(doc.id)};
  const kind=!audio && !type && documentKind(doc.mimeType,filename);
  if(kind)details.reader={kind,key:String(doc.id)};
  if(!imageDocumentType(doc) && documentThumbnail(doc))details.thumbKey=String(doc.id);
  if(audio)return {...details,kind:'music',name:audio.title || filename,performer:audio.performer || '',
    duration:Math.max(0,Math.round(audio.duration || 0))};
  return {kind:'file',...details};
}

const frameSize = (sizes,minWidth=560) => (sizes || []).filter(s => s.w && s.h).sort((a,b) => a.w - b.w).find(s=>s.w >= minWidth)
  ?? (sizes || []).filter(s=>s.w && s.h).sort((a,b)=>b.w-a.w)[0];
// Teleproto resolves progressive JPEGs by the Telegram size label, not by the size object.
const downloadSize=size=>size instanceof Api.PhotoSizeProgressive ? size.type : size;

function documentThumbnail(doc) {
  const size=frameSize(doc?.thumbs,96) ?? doc?.thumbs?.find(s=>s instanceof Api.PhotoStrippedSize && s.bytes?.length);
  return downloadSize(size);
}
export {documentThumbnail as stickerThumbnail};

function imageDocumentType(doc) {
  const mime=doc.mimeType?.toLowerCase();
  if(['image/jpeg','image/png','image/webp'].includes(mime))return mime;
  if(mime && mime!=='application/octet-stream')return null;
  const name=doc.attributes?.find(a=>a instanceof Api.DocumentAttributeFilename)?.fileName;
  const ext=name?.match(/\.(jpe?g|png|webp)$/i)?.[1].toLowerCase();
  return ext ? (ext==='jpg' || ext==='jpeg' ? 'image/jpeg' : 'image/'+ext) : null;
}

export function imageContentType(bytes) {
  if(bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff)return 'image/jpeg';
  if(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'image/png';
  if(bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';
  return null;
}

export function stickerVisual(doc){
  const type=doc?.mimeType;
  if(!['video/webm','application/x-tgsticker','image/webp','image/png'].includes(type))return null;
  const size=doc.attributes?.find(a=>a.w && a.h) || frameSize(doc.thumbs);
  return {kind:'sticker',animated:type==='video/webm' || type==='application/x-tgsticker',key:String(doc.id),
    width:size?.w || 512,height:size?.h || 512};
}

export function visualMedia(message,{reveal=false}={}) {
  if (message.media?.ttlSeconds || message.media?.spoiler && !reveal) return null;
  if (message.media instanceof Api.MessageMediaPhoto && message.photo) {
    const size = frameSize(message.photo.sizes);
    if (size) return { kind:'photo', key:String(message.photo.id), width:size.w, height:size.h };
  }
  const doc=message.document;
  if(!doc)return null;
  if(message.sticker || doc.attributes?.some(attr=>attr instanceof Api.DocumentAttributeSticker))return stickerVisual(doc);
  if(message.gif || doc.mimeType==='image/gif' && !message.groupedId){
    const size=doc.attributes?.find(a=>a.w && a.h) || frameSize(doc.thumbs);
    return {kind:'gif',animated:true,key:String(doc.id),width:size?.w || 320,height:size?.h || 240,thumb:!!frameSize(doc.thumbs)};
  }
  const video=doc.attributes?.find(a=>a instanceof Api.DocumentAttributeVideo);
  if(video && ['video/mp4','video/webm'].includes(doc.mimeType)){
    return {kind:video.roundMessage?'round':'video',key:String(doc.id),width:video.w || 320,height:video.h || 320,
      duration:Math.max(0,Math.round(video.duration || 0)),sound:!video.nosound && !message.media?.nosoundVideo,thumb:!!frameSize(doc.thumbs)};
  }
  if(message.media instanceof Api.MessageMediaDocument && imageDocumentType(doc) &&
      !doc.attributes.some(a=>a instanceof Api.DocumentAttributeCustomEmoji || a instanceof Api.DocumentAttributeAudio || a instanceof Api.DocumentAttributeVideo || a instanceof Api.DocumentAttributeAnimated)){
    const thumb=frameSize(doc.thumbs,180),size=doc.attributes.find(a=>a instanceof Api.DocumentAttributeImageSize && a.w>0 && a.h>0) || thumb;
    const previewOnly=Number(doc.size)>32*1024*1024;
    if(!previewOnly || thumb)return {kind:'filePhoto',key:String(doc.id),thumb:!!thumb,
      ...(previewOnly && {previewOnly:true}),width:size?.w || 1,height:size?.h || 1};
  }
  return null;
}

// Telegram packs voice waveform amplitudes in five-bit little-endian samples.
export function voiceWaveform(bytes,columns=42) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) return undefined;
  const count=Math.min(100,Math.floor(bytes.length*8/5));
  const size=Math.min(count,columns);
  return Array.from({length:size},(_,i)=>{
    let peak=0;
    for(let j=Math.floor(i*count/size);j<Math.floor((i+1)*count/size);j++){
      const bit=j*5,offset=bit>>3;
      const sample=((bytes[offset] | (bytes[offset+1] || 0)<<8) >> (bit%8)) & 31;
      peak=Math.max(peak,sample);
    }
    return peak;
  });
}

export function audioNote(message) {
  const doc=message.document;
  if(!doc || message.media?.ttlSeconds || message.media?.spoiler) return null;
  const attr=doc.attributes.find(a=>a instanceof Api.DocumentAttributeAudio && a.voice ||
    a instanceof Api.DocumentAttributeVideo && a.roundMessage);
  if (!attr) return null;
  const waveform=attr.voice && voiceWaveform(attr.waveform);
  return {kind:attr.voice?'voice':'round',key:String(doc.id),duration:Math.max(0,Math.round(attr.duration || 0)),
    ...(attr.roundMessage && (attr.nosound || message.media?.nosoundVideo) && {noSound:true}),
    ...(message.mediaUnread?{unread:true}:{}),...(waveform?{waveform}:{})};
}

export function belongsToChat(message,entry) {
  if (!(message instanceof Api.Message || message instanceof Api.MessageService) || utils.getPeerId(message.peerId).toString()!==entry.row.id) return false;
  if(!entry.topic) return true;
  const reply=message.replyTo;
  const topic=reply?.forumTopic ? reply.replyToTopId || reply.replyToMsgId : 1;
  return topic===entry.topic || message.id===entry.topic;
}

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

export async function telegramTranscript(client, entry, msgId, signal, { reportPending = false, onPartial, onTrial } = {}) {
  const events = new Raw({types: [Api.UpdateTranscribedAudio]});
  const complete = Promise.withResolvers();
  const early = new Map();
  const stop = AbortSignal.any([signal, AbortSignal.timeout(onPartial ? 120000 : 45000)]);
  let expected, partial, finished = false;
  const accept = update => {
    if (finished || stop.aborted) return;
    if (!update.pending) {
      finished = true;
      complete.resolve(update.text);
      return;
    }
    const text = update.text?.trim() || '';
    if (text !== partial && (text || partial === undefined)) {
      partial = text;
      onPartial?.(text);
    }
  };
  const receive = update => {
    if (update.msgId !== msgId || utils.getPeerId(update.peer).toString() !== entry.row.id) return;
    const key = String(update.transcriptionId);
    if (key === expected) accept(update);
    else if (expected === undefined && early.get(key)?.pending !== false) early.set(key, {pending:!!update.pending, text:update.text});
  };
  const cancel = () => complete.resolve(null);
  client.addEventHandler(receive, events);
  stop.addEventListener('abort', cancel, {once:true});
  try {
    stop.throwIfAborted();
    const first = await Promise.race([
      client.invoke(new Api.messages.TranscribeAudio({peer: entry.peer, msgId})),
      complete.promise,
    ]);
    if (first === null) stop.throwIfAborted();
    onTrial?.(first.trialRemainsNum,first.trialRemainsUntilDate);
    expected = String(first.transcriptionId);
    let text = first.text;
    if (first.pending) {
      const update = early.get(expected);
      if (!update || update.pending) accept(first);
      if (update) accept(update);
      text = stop.aborted ? null : await complete.promise;
    }
    if (reportPending && first.pending && stop.aborted && !signal.aborted) return {pending:true, ...(partial && {partial})};
    stop.throwIfAborted();
    if (typeof text !== 'string') throw Error('Некорректный ответ Telegram при расшифровке.');
    const transcript = text.trim();
    return transcript ? {text:transcript} : {noSpeech:true};
  } finally {
    stop.removeEventListener('abort', cancel);
    client.removeEventHandler(receive, events);
  }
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
