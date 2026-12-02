import {AppError} from './telegram.mjs';
import {downloadVisual} from './media.mjs';
import {sendLibraryDocument} from './library-document.mjs';
import {withGif} from './src/telegram-gif-library.js';
export {savedGifs,saveMessageGif} from './src/telegram-gif-library.js';

export function savedGifContent(client,cache,id,signal){
  return withGif(client,cache,id,doc=>downloadVisual(client,{document:doc},{kind:'gif'},signal));
}

export async function sendSavedGif(client,entry,owner,cache,body){
  if(entry.closed || !entry.row.canGif)throw new AppError(403,'В этот чат нельзя отправить GIF.');
  return sendLibraryDocument(client,entry,owner,'gif',body,apply=>withGif(client,cache,body.id,apply));
}
