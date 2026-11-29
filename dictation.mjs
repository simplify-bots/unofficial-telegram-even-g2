import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv, promisify } from 'node:util';
import { maxVoiceBytes, pcmBytesPerSecond } from './voice.mjs';
import {speechLanguages} from './src/speech-language.js';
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
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24); header.writeUInt32LE(pcmBytesPerSecond, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function transcribe(pcm, language='ru', signal, fragment=false, credentials={}) {
  if (pcm.length < 16000 || pcm.length > maxVoiceBytes || pcm.length % 2) throw Error('Для диктовки нужно от половины секунды до двух минут звука.');
  return transcribeAudio(wav(pcm),'audio/wav',signal,language,fragment,true,credentials,pcm.length);
}

// Align against the formatted transcript before offering an editable UTF-16 range.
// Multiple occurrences of the same word must stay attached to their own score.
export function dictationReviewRanges(text, words) {
  if (!Array.isArray(words)) return [];
  const tokens = [...text.matchAll(/\S+/gu)];
  if (tokens.length !== words.length) return [];
  const lexical = /[\p{L}\p{N}](?:.*[\p{L}\p{N}\p{M}])?/u;
  const candidates = [];
  for (const [i, token] of tokens.entries()) {
    const word = words[i];
    const span = token[0].match(lexical);
    const reported = word?.punctuated_word || word?.word;
    if (typeof reported !== 'string') return [];
    const spoken = reported.match(lexical);
    if (span?.[0].normalize('NFC').toLowerCase() !== spoken?.[0].normalize('NFC').toLowerCase()) return [];
    if (span && Number.isFinite(word?.confidence) && word.confidence >= 0 && word.confidence < 0.65) {
      candidates.push({offset:token.index+span.index,length:span[0].length,confidence:word.confidence});
    }
  }
  return candidates.sort((a,b)=>a.confidence-b.confidence).slice(0,3)
    .sort((a,b)=>a.offset-b.offset).map(({offset,length})=>({offset,length}));
}

export async function transcribeAudio(bytes,type,signal,language='ru',fragment=false,review=false,credentials={},pcmLength) {
  const key = credentials.key ?? (process.env.DEEPGRAM_API_KEY || parseEnv(await readFile(new URL('./.env.deepgram.local', import.meta.url), 'utf8').catch(() => '')).DEEPGRAM_API_KEY);
  if (!key) throw Error('Ключ приложения для распознавания речи недоступен. Можно добавить свой ключ на телефоне.');
  const endpoint=new URL('https://api.deepgram.com/v1/listen');
  const options=language==='auto'?{detect_language:'true'}:{language:language==='multi' || Object.hasOwn(speechLanguages,language)?language:'ru'};
  endpoint.search=new URLSearchParams({model:'nova-3',smart_format:String(!fragment),mip_opt_out:'true',...options}).toString();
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
  const result = await fetch(endpoint, {
    method: 'POST', headers: { Authorization: 'Token ' + key, 'Content-Type': type },
    body: bytes, signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(65000)]) : AbortSignal.timeout(45000),
  }).catch(error=>{
    if(signal?.aborted)throw error;
    throw Error(error.name==='TimeoutError'?'Сервис распознавания не успел ответить.':'Сервис распознавания временно недоступен.');
  });
  if (!result.ok) {
    if(result.status===429)throw Error('Слишком много запросов на распознавание. Попробуй позже.');
    if(result.status===401 || result.status===403)throw Error(credentials.key?'Сервис распознавания речи отклонил личный ключ. Проверь его в настройках телефона.':'Ключ приложения для распознавания речи недоступен. Можно добавить свой ключ на телефоне.');
    if(result.status===402)throw Error('На счёте сервиса распознавания закончились средства.');
    if(result.status>=500)throw Error('Сервис распознавания временно недоступен.');
    throw Error('Сервис распознавания речи отклонил запись.');
  }
  const data = await result.json().catch(()=>null);
  signal?.throwIfAborted();
  const best = data?.results?.channels?.[0]?.alternatives?.[0];
  if (typeof best?.transcript !== 'string') throw Error('Сервис распознавания временно недоступен.');
  const text = best.transcript.trim();
  if (!text) {
    if (best.words?.length) throw Error('Сервис распознавания временно недоступен.');
    return {noSpeech:true};
  }
  return review ? {text,reviewWords:dictationReviewRanges(text,best.words)} : {text};
}
