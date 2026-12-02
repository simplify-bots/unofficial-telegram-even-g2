import {Api} from 'teleproto';
import {AppError} from './app-error.js';

export function createSelectionOperations(scopedBatch,forwardId){
  async function selectedMessages(client, entry, ids) {
    const result = await scopedBatch(client, entry, ids);
    if (result.length !== new Set(ids).size) throw new AppError(409,'Часть сообщений больше недоступна. Обнови выделение.');
    return result;
  }

  async function forwardSelected(client, source, target, input) {
    const {ids, requestId, hideAuthor=false, hideCaption=false, silent=false}=input;
    if(!target.row.canSend) throw new AppError(403,'Отправка в этот диалог или тему недоступна.');
    if(!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestId) ||
        [hideAuthor,hideCaption,silent].some(flag=>typeof flag!=='boolean') || (hideCaption && !hideAuthor)) {
      throw new AppError(400,'Некорректные настройки пересылки.');
    }
    const messages=await selectedMessages(client,source,ids);
    if(source.entity?.noforwards || messages.some(m=>!(m instanceof Api.Message) || m.noforwards || m.media?.ttlSeconds)) {
      throw new AppError(403,'Telegram ограничивает пересылку выбранных сообщений.');
    }
    const ordered=messages.map(m=>m.id);
    // Telegram deduplicates random_id. Retrying a confirmed selection keeps the original IDs.
    const operation=JSON.stringify([requestId,source.row.id,source.topic || 0,target.row.id,target.topic || 0,ordered,hideAuthor,hideCaption,silent]);
    // Existing clients can retry a request that was sent before an upgrade.
    const randomId=await Promise.all(ordered.map(id=>{
      const key=input.version===2?operation+':'+id:[requestId,source.row.id,target.row.id,target.topic || 0,id].join(':');
      return forwardId(key);
    }));
    try {
      const result=await client.invoke(new Api.messages.ForwardMessages({fromPeer:source.peer,toPeer:target.peer,
        id:ordered,randomId,silent,dropAuthor:hideAuthor,dropMediaCaptions:hideCaption,topMsgId:target.topic || undefined}));
      const assigned=result?.updates?.find(update=>update instanceof Api.UpdateMessageID && String(update.randomId)===String(randomId[0]));
      if(Number.isSafeInteger(assigned?.id) && assigned.id>0)return {count:ordered.length,firstMessageId:assigned.id};
    } catch(error) {
      if(input.version!==2 || error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;
    }
    return {count:ordered.length};
  }

  async function deleteSelected(client, entry, {ids, forEveryone}) {
    if(typeof forEveryone!=='boolean')throw new AppError(400,'Выбери, у кого удалить сообщения.');
    const messages=await selectedMessages(client,entry,ids);
    const localChoice=['user','bot','saved'].includes(entry.row.kind);
    if((!localChoice && !forEveryone) || messages.some(m=>!(m instanceof Api.Message) ||
      !(localChoice || m.out || entry.row.canDeleteOthers))) {
      throw new AppError(403,'У тебя нет права удалить выбранные сообщения в этом чате.');
    }
    try{
      await client.deleteMessages(entry.peer,messages.map(m=>m.id),{revoke:forEveryone});
    }catch(error){
      if(['MESSAGE_DELETE_FORBIDDEN','CHAT_ADMIN_REQUIRED'].includes(error.errorMessage))
        throw new AppError(403,'Telegram не разрешил удалить выбранные сообщения.');
      if(['MESSAGE_ID_INVALID','MSG_ID_INVALID'].includes(error.errorMessage))
        throw new AppError(409,'Часть сообщений больше недоступна. Обнови выделение.');
      throw error;
    }
    return {};
  }
  return {forwardSelected,deleteSelected};
}
