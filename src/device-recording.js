import {AppError} from './app-error.js';
import {listenDeepgram,wavHeader} from './deepgram.js';

export async function deviceRecordingTranscript(bytes,type,{key,signal,request}){
  if(type==='video/mp4'){
    const sampleRate=16000;
    const context=new OfflineAudioContext(1,1,sampleRate);
    let decoded;
    try {decoded=await context.decodeAudioData(bytes.slice().buffer);}
    catch{throw new AppError(422,'Не удалось прочитать аудиозапись.');}
    signal?.throwIfAborted();
    if(decoded.duration>1200)throw new AppError(413,'Поддерживаются записи до 20 минут и 32 МБ.');
    const pcm=new Int16Array(decoded.length);
    const channels=Array.from({length:decoded.numberOfChannels},(_,index)=>decoded.getChannelData(index));
    for(let i=0;i<pcm.length;i++){
      let sum=0;
      for(const channel of channels)sum+=channel[i];
      pcm[i]=Math.round(Math.max(-1,Math.min(1,sum/channels.length))*32767);
    }
    bytes=new Blob([wavHeader(pcm.byteLength),pcm],{type:'audio/wav'});
    type=bytes.type;
  }
  return listenDeepgram(bytes,type,{key,personal:true,signal,language:'multi',request});
}
