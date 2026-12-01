import { speechLanguages } from './speech-language.js';

export const deepgramOrigin = 'https://api.deepgram.com';
const samplesPerSecond = 16000;
const bytesPerSecond = samplesPerSecond * 2;

export function wavHeader(length) {
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  const write = (offset, text) => header.set(new TextEncoder().encode(text), offset);
  write(0, 'RIFF');
  view.setUint32(4, length + 36, true);
  write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, samplesPerSecond, true);
  view.setUint32(28, bytesPerSecond, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, length, true);
  return header;
}

// Match the formatted transcript before offering an editable UTF-16 range.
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

export async function listenDeepgram(bytes, type, {key, personal, signal, language='ru', fragment=false, review=false, request=fetch}) {
  const endpoint = new URL('/v1/listen', deepgramOrigin);
  const languageOptions = language === 'auto' ? {detect_language:'true'}
    : {language: language === 'multi' || Object.hasOwn(speechLanguages, language) ? language : 'ru'};
  endpoint.search = new URLSearchParams({model:'nova-3',smart_format:String(!fragment),mip_opt_out:'true',...languageOptions});
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(signal ? 65000 : 45000);
  let result;
  try {
    result = await request(endpoint, {
      method:'POST', headers:{Authorization:'Token '+key,'Content-Type':type}, body:bytes,
      signal: signal ? AbortSignal.any([signal,timeout]) : timeout, redirect:'error', credentials:'omit',
    });
  } catch (error) {
    signal?.throwIfAborted();
    throw Error(error.name==='TimeoutError'?'Сервис распознавания не успел ответить.':'Сервис распознавания временно недоступен.');
  }
  if (!result.ok) {
    if (result.status===429) throw Error('Слишком много запросов на распознавание. Попробуй позже.');
    if (result.status===401 || result.status===403) throw Error(personal
      ? 'Сервис распознавания речи отклонил личный ключ. Проверь его в настройках телефона.'
      : 'Ключ приложения для распознавания речи недоступен. Можно добавить свой ключ на телефоне.');
    if (result.status===402) throw Error('На счёте сервиса распознавания закончились средства.');
    if (result.status>=500) throw Error('Сервис распознавания временно недоступен.');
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

export async function dictateOnDevice(pcm, {key, signal, language, fragment, request}) {
  if (pcm.size < bytesPerSecond/2 || pcm.size > bytesPerSecond*120 || pcm.size%2) {
    throw Error('Для диктовки нужно от половины секунды до двух минут звука.');
  }
  if (!key) throw Error('Вставь API-ключ');
  const wav = new Blob([wavHeader(pcm.size),pcm],{type:'audio/wav'});
  return listenDeepgram(wav,wav.type,{key,personal:true,signal,language,fragment,review:true,request});
}
