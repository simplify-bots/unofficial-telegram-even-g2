import {sendLibraryDocument} from './library-document.mjs';
import {AppError} from './telegram.mjs';
import {withSticker} from './src/telegram-sticker-library.js';
export {getStickers,setFavoriteSticker} from './src/telegram-sticker-library.js';

export async function sendSticker(client,entry,owner,cache,{id,requestId,replyId}){
  if(entry.closed || !entry.row.canSticker)throw new AppError(403,'В этот чат нельзя отправить стикер.');
  return sendLibraryDocument(client,entry,owner,'sticker',{id,requestId,replyId},apply=>withSticker(client,cache,id,apply));
}
