import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {stickerComposition} from './src/sticker-composition.js';

const unpack=promisify(gunzip);
const invalid=()=>new Error('Формат анимированного стикера не поддерживается.');
// Telegram TGS is a self-contained vector composition. The player receives no images, URLs, fonts or segments.
export async function stickerAnimation(bytes){
  if(bytes.length>65536)throw invalid();
  const raw=await unpack(bytes,{maxOutputLength:3*1024*1024});
  return Buffer.from(stickerComposition(JSON.parse(raw)));
}
