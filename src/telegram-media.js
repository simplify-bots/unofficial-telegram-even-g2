import {Api} from 'teleproto';
import {documentKind} from './document-format.js';

export const frameSize = (sizes,minWidth=560) => (sizes || []).filter(s => s.w && s.h).sort((a,b) => a.w - b.w).find(s=>s.w >= minWidth)
  ?? (sizes || []).filter(s=>s.w && s.h).sort((a,b)=>b.w-a.w)[0];

// Teleproto resolves progressive JPEGs by the Telegram size label, not by the size object.
export const downloadSize=size=>size instanceof Api.PhotoSizeProgressive ? size.type : size;

export function videoMedia(message) {
  const doc=message.document;
  const video=doc?.attributes?.find(a=>a instanceof Api.DocumentAttributeVideo);
  if(!video || !['video/mp4','video/webm'].includes(doc.mimeType))return null;
  return {kind:video.roundMessage?'round':'video',key:String(doc.id),width:video.w || 320,height:video.h || 320,
    duration:Math.max(0,Math.round(video.duration || 0)),sound:!video.nosound && !message.media?.nosoundVideo,thumb:!!frameSize(doc.thumbs)};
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
  const attr=doc.attributes?.find(a=>a instanceof Api.DocumentAttributeAudio && a.voice ||
    a instanceof Api.DocumentAttributeVideo && a.roundMessage);
  if (!attr) return null;
  const waveform=attr.voice && voiceWaveform(attr.waveform);
  return {kind:attr.voice?'voice':'round',key:String(doc.id),duration:Math.max(0,Math.round(attr.duration || 0)),
    ...(attr.roundMessage && (attr.nosound || message.media?.nosoundVideo) && {noSound:true}),
    ...(message.mediaUnread?{unread:true}:{}),...(waveform?{waveform}:{})};
}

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
export function phoneDocumentType(doc){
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

export function documentThumbnail(doc) {
  const size=frameSize(doc?.thumbs,96) ?? doc?.thumbs?.find(s=>s instanceof Api.PhotoStrippedSize && s.bytes?.length);
  return downloadSize(size);
}

export function imageDocumentType(doc) {
  const mime=doc.mimeType?.toLowerCase();
  if(['image/jpeg','image/png','image/webp'].includes(mime))return mime;
  if(mime && mime!=='application/octet-stream')return null;
  const name=doc.attributes?.find(a=>a instanceof Api.DocumentAttributeFilename)?.fileName;
  const ext=name?.match(/\.(jpe?g|png|webp)$/i)?.[1].toLowerCase();
  return ext ? (ext==='jpg' || ext==='jpeg' ? 'image/jpeg' : 'image/'+ext) : null;
}

export function imageContentType(bytes) {
  const startsWith=(offset,signature)=>signature.every((value,index)=>bytes[offset+index]===value);
  if(startsWith(0,[0xff,0xd8,0xff]))return 'image/jpeg';
  if(startsWith(0,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))return 'image/png';
  if(startsWith(0,[0x52,0x49,0x46,0x46]) && startsWith(8,[0x57,0x45,0x42,0x50]))return 'image/webp';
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
  const video=videoMedia(message);
  if(video)return video;
  if(message.media instanceof Api.MessageMediaDocument && imageDocumentType(doc) &&
      !doc.attributes.some(a=>a instanceof Api.DocumentAttributeCustomEmoji || a instanceof Api.DocumentAttributeAudio || a instanceof Api.DocumentAttributeVideo || a instanceof Api.DocumentAttributeAnimated)){
    const thumb=frameSize(doc.thumbs,180),size=doc.attributes.find(a=>a instanceof Api.DocumentAttributeImageSize && a.w>0 && a.h>0) || thumb;
    const previewOnly=Number(doc.size)>32*1024*1024;
    if(!previewOnly || thumb)return {kind:'filePhoto',key:String(doc.id),thumb:!!thumb,
      ...(previewOnly && {previewOnly:true}),width:size?.w || 1,height:size?.h || 1};
  }
  return null;
}
