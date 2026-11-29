import {createHash,randomUUID} from 'node:crypto';
import {Api,utils} from 'teleproto';
import {AppError,messageReplyTarget} from './telegram.mjs';

export async function sendLibraryDocument(client,entry,owner,kind,{id,requestId,replyId},withDocument){
  if(requestId!==undefined && (typeof requestId!=='string' || !/^[0-9a-f]{32}$/.test(requestId)))throw new AppError(400,'Некорректный идентификатор отправки.');
  const identity=[kind,owner,entry.row.id,entry.topic || 0,id,requestId ?? randomUUID()];
  const target=replyId!==undefined ? await messageReplyTarget(client,entry,replyId) :
    entry.topic && entry.topic!==1 ? {replyTo:entry.topic} : null;
  if(replyId!==undefined)identity.push('reply',replyId);
  const randomId=createHash('sha256').update(JSON.stringify(identity)).digest().readBigInt64LE() || 1n;
  const replyTo=target ? new Api.InputReplyToMessage({replyToMsgId:target.replyTo,topMsgId:target.topMsgId}) : undefined;
  try{
    await withDocument(doc=>client.invoke(new Api.messages.SendMedia({peer:entry.peer,
      media:utils.getInputMedia(doc),replyTo,randomId,message:'',clearDraft:false})));
  }catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
}
