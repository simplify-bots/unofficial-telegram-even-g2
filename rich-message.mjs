import {downloadVisual,belongsToChat} from './media.mjs';
import {readRichMessage} from './src/telegram-rich-message.js';
export {readRichMessage} from './src/telegram-rich-message.js';

export async function fetchArticleAsset(client,entry,id,index,key,signal,{preview,reveal,onUnavailable}={}) {
  const [message]=await client.getMessages(entry.peer,{ids:[id]});
  const owns=msg=>msg?.id===id && belongsToChat(msg,entry) && msg.richMessage && !msg.media?.ttlSeconds;
  const assetFor=msg=>owns(msg) && readRichMessage(msg.richMessage,Infinity)?.assets[index];
  let asset=assetFor(message);
  if((!asset || asset.visual.key!==key) && owns(message) && message.richMessage.part){
    const full=await client.getRichMessage(entry.peer,id);
    asset=assetFor(full);
  }
  if(!asset || asset.visual.key!==key || (asset.spoiler && !reveal)){
    onUnavailable?.(asset?.spoiler && !reveal?'concealed':'unavailable');
    return null;
  }
  return downloadVisual(client,asset.source,asset.visual,signal,preview);
}
