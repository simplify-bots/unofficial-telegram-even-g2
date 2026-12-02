import {Api} from 'teleproto';
import {Buffer} from 'teleproto/platform/buffer/index';
import {AppError} from './app-error.js';
import {deviceRandomId,deviceReplyTo} from './device-messages.js';

const sampleRate=16000;
const frameSamples=320;
const format={codec:'opus',sampleRate,numberOfChannels:1,bitrate:24000,
  opus:{signal:'voice',application:'voip',frameDuration:20000}};
const encoderError=()=>new AppError(422,'Не удалось подготовить голосовое сообщение.');
const text=value=>new TextEncoder().encode(value);

function checksum(bytes){
  let value=0;
  for(const byte of bytes){
    value^=byte<<24;
    for(let i=0;i<8;i++)value=value&0x80000000?(value<<1)^0x04c11db7:value<<1;
  }
  return value>>>0;
}

function oggPage(packet,serial,index,flag,granule=0){
  const segments=Math.floor(packet.length/255)+1;
  const bytes=new Uint8Array(27+segments+packet.length),view=new DataView(bytes.buffer);
  bytes.set(text('OggS'));
  bytes[5]=flag;
  view.setBigUint64(6,BigInt(granule),true);
  view.setUint32(14,serial,true);
  view.setUint32(18,index,true);
  bytes[26]=segments;
  bytes.fill(255,27,27+segments-1);
  bytes[26+segments]=packet.length%255;
  bytes.set(packet,27+segments);
  view.setUint32(22,checksum(bytes),true);
  return bytes;
}

function opusHeader(){
  const bytes=new Uint8Array(19),view=new DataView(bytes.buffer);
  bytes.set(text('OpusHead'));bytes[8]=1;bytes[9]=1;view.setUint16(10,312,true);view.setUint32(12,sampleRate,true);
  return bytes;
}

export async function encodeDeviceVoice(pcm,signal){
  if(!(pcm instanceof Blob) || pcm.size<sampleRate || pcm.size>240*sampleRate || pcm.size%2)
    throw new AppError(400,'Запиши от половины секунды до двух минут.');
  const support=typeof AudioEncoder!=='undefined' && await AudioEncoder.isConfigSupported(format).catch(()=>null);
  if(!support?.supported)throw encoderError();
  const buffer=await pcm.arrayBuffer(),original=new Int16Array(buffer);
  const samples=new Int16Array(Math.ceil((original.length+104)/frameSamples)*frameSamples);
  samples.set(original);
  let failure,header;
  const packets=[];
  const encoder=new AudioEncoder({
    error(error){failure=error;},
    output(chunk,metadata){
      if(!header && metadata?.decoderConfig?.description)header=new Uint8Array(metadata.decoderConfig.description);
      const bytes=new Uint8Array(chunk.byteLength);chunk.copyTo(bytes);packets.push(bytes);
    },
  });
  try{
    encoder.configure(format);
    for(let start=0;start<samples.length;start+=frameSamples){
      signal?.throwIfAborted();
      const frame=new AudioData({timestamp:start*1e6/sampleRate,format:'s16',sampleRate,numberOfChannels:1,
        numberOfFrames:frameSamples,data:samples.subarray(start,start+frameSamples)});
      try{encoder.encode(frame);}finally{frame.close();}
    }
    await encoder.flush();
    if(failure)throw encoderError();
  }finally{if(encoder.state!=='closed')encoder.close();}
  signal?.throwIfAborted();
  if(!header || header.length<19 || new TextDecoder().decode(header.subarray(0,8))!=='OpusHead')header=opusHeader();
  const preSkip=new DataView(header.buffer,header.byteOffset).getUint16(10,true);
  const serial=crypto.getRandomValues(new Uint32Array(1))[0],tags=new Uint8Array(16);
  tags.set(text('OpusTags'));
  const end=preSkip+original.length*3;
  const packetCount=Math.ceil(end/960);
  if(packets.length<packetCount)throw encoderError();
  const pages=packets.slice(0,packetCount).map((packet,i)=>oggPage(packet,serial,i+2,i===packetCount-1?4:0,Math.min(end,(i+1)*960)));
  return new File([oggPage(header,serial,0,2),oggPage(tags,serial,1,0),...pages],'voice.ogg',{type:'audio/ogg'});
}

function waveform(samples){
  const peaks=Array.from({length:100},(_,i)=>{
    let peak=0;
    for(let index=Math.floor(i*samples.length/100);index<Math.floor((i+1)*samples.length/100);index++)
      peak=Math.max(peak,Math.abs(samples[index]));
    return peak;
  });
  const max=Math.max(1,...peaks),bytes=Buffer.alloc(63);
  peaks.forEach((peak,i)=>{
    const level=Math.round(peak/max*31),bit=i*5,index=bit>>3,shift=bit%8;
    bytes[index]|=level<<shift;
    if(shift>3)bytes[index+1]|=level>>(8-shift);
  });
  return bytes;
}

export async function sendDeviceVoice(client,chat,pcm,input,owner,load,signal){
  if(!chat.row.canVoice || chat.closed)throw new AppError(403,'В этом чате нельзя отправлять голосовые.');
  if(input.requestId!==undefined && !/^[0-9a-f]{32}$/i.test(input.requestId))throw new AppError(400,'Некорректный идентификатор отправки.');
  const replyTo=await deviceReplyTo(chat,input,load);
  const voice=await encodeDeviceVoice(pcm,signal);
  const samples=new Int16Array(await pcm.arrayBuffer());
  const attributes=[new Api.DocumentAttributeAudio({voice:true,duration:Math.max(1,Math.round(samples.length/sampleRate)),waveform:waveform(samples)})];
  const file=await client.uploadFile({file:voice,workers:1});
  signal?.throwIfAborted();
  const sha=new Uint8Array(await crypto.subtle.digest('SHA-256',samples));
  const randomId=await deviceRandomId(['voice',owner,chat.id,chat.topic || 0,input.replyId || 0,input.requestId ?? crypto.randomUUID(),...sha]);
  const media=new Api.InputMediaUploadedDocument({file,mimeType:'audio/ogg',attributes});
  signal?.throwIfAborted();
  try {await client.invoke(new Api.messages.SendMedia({peer:chat.input,media,replyTo,randomId,message:'',clearDraft:false}));}
  catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
  return {};
}
