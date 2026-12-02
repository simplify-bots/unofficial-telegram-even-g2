import {Api} from 'teleproto';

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
