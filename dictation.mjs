import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv, promisify } from 'node:util';
import { maxVoiceBytes, pcmBytesPerSecond } from './voice.mjs';
import {dictationReviewRanges,listenDeepgram,wavHeader} from './src/deepgram.js';
export {dictationReviewRanges};
import {dailyDemoLimits} from './src/demo-allowance.js';

const run=promisify(execFile);

// Meter and send the same mono samples, including when a file's stated duration is inaccurate.
async function decodeDemoAudio(bytes,signal){
  const maxSeconds=dailyDemoLimits.transcription+1;
  const dir=await mkdtemp(join(tmpdir(),'even-demo-audio-'));
  try{
    const input=join(dir,'voice');
    await writeFile(input,bytes,{mode:0o600,signal});
    const {stdout}=await run('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file,pipe',
      '-format_whitelist','mov,ogg,mp3,aac,wav,flac,matroska,webm','-i',input,'-map','0:a:0','-vn',
      '-t',String(maxSeconds),'-ac','1','-ar','16000','-f','s16le','pipe:1'],
      {encoding:'buffer',signal,timeout:30000,maxBuffer:pcmBytesPerSecond*maxSeconds+8192});
    if(!stdout.length)throw Error();
    return stdout;
  }catch{
    signal?.throwIfAborted();
    throw Error('Не удалось прочитать аудиозапись.');
  }finally{await rm(dir,{recursive:true,force:true});}
}

export function wav(pcm) {
  return Buffer.concat([wavHeader(pcm.length),pcm]);
}

export async function transcribe(pcm, language='ru', signal, fragment=false, credentials={}) {
  if (pcm.length < 16000 || pcm.length > maxVoiceBytes || pcm.length % 2) throw Error('Для диктовки нужно от половины секунды до двух минут звука.');
  return transcribeAudio(wav(pcm),'audio/wav',signal,language,fragment,true,credentials,pcm.length);
}

export async function transcribeAudio(bytes,type,signal,language='ru',fragment=false,review=false,credentials={},pcmLength) {
  const key = credentials.key ?? (process.env.DEEPGRAM_API_KEY || parseEnv(await readFile(new URL('./.env.deepgram.local', import.meta.url), 'utf8').catch(() => '')).DEEPGRAM_API_KEY);
  if (!key) throw Error('Ключ приложения для распознавания речи недоступен. Можно добавить свой ключ на телефоне.');
  signal?.throwIfAborted();
  if(credentials.reserveDemo && pcmLength===undefined){
    const pcm=await decodeDemoAudio(bytes,signal);
    pcmLength=pcm.length;
    bytes=wav(pcm);
    type='audio/wav';
  }
  signal?.throwIfAborted();
  credentials.beforeSend?.();
  if(credentials.reserveDemo)credentials.reserveDemo(Math.ceil(pcmLength/pcmBytesPerSecond));
  return listenDeepgram(bytes,type,{key,personal:Boolean(credentials.key),signal,language,fragment,review});
}
