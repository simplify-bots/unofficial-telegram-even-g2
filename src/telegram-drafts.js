import {Api} from 'teleproto';
import {AppError} from './app-error.js';
import {quoteFields} from './telegram-message-parts.js';
import {outgoingEntities} from './telegram-outgoing.js';
import {sameRanges} from './emoji-text.js';
import {sameQuote} from './quote.js';
import {spoilerPreview} from './rich-text.js';

export function plainDraft(raw, topic, version) {
  if(!raw || raw instanceof Api.DraftMessageEmpty)return {text:'',replyId:null,editable:true,version:'empty'};
  const reply=raw.replyTo;
  const plain=raw instanceof Api.DraftMessage && !raw.media && !raw.richMessage && !raw.suggestedPost && !raw.effect &&
    !raw.aiStyle && !raw.invertMedia && !raw.noWebpage && (raw.entities || []).every(e=>e instanceof Api.MessageEntityCustomEmoji || e instanceof Api.MessageEntityMention || e instanceof Api.MessageEntityMentionName) &&
    (!reply || (reply instanceof Api.InputReplyToMessage && !reply.replyToPeerId &&
      !reply.monoforumPeerId && !reply.todoItemId && !reply.pollOption));
  const customEmoji=plain && raw.entities?.filter(e=>e instanceof Api.MessageEntityCustomEmoji).map(({offset,length,documentId})=>({offset,length,documentId:String(documentId)}));
  const mentions=plain && raw.entities?.filter(e=>e instanceof Api.MessageEntityMention || e instanceof Api.MessageEntityMentionName)
    .map(e=>({offset:e.offset,length:e.length,...(e.userId!=null && {userId:String(e.userId)})}));
  const quote=plain && reply?.quoteText && {text:reply.quoteText,offset:reply.quoteOffset,
    preview:spoilerPreview(reply.quoteText,reply.quoteEntities)};
  return {text:plain?raw.message:'',...(customEmoji?.length && {customEmoji}),...(mentions?.length && {mentions}),...(quote && {quote}),
    replyId:plain && (quote || reply?.replyToMsgId!==topic) ? reply?.replyToMsgId || null:null,editable:plain,version};
}

async function readDraft(client,entry) {
  const raw=entry.topic
    ? (await client.invoke(new Api.messages.GetForumTopicsByID({peer:entry.peer,topics:[entry.topic]}))).topics.find(t=>t.id===entry.topic)
    : (await client.invoke(new Api.messages.GetPeerDialogs({peers:[new Api.InputDialogPeer({peer:entry.peer})]}))).dialogs[0];
  if(entry.topic && (!raw || raw.hidden))throw new AppError(404,'Тема больше недоступна.');
  return raw?.draft;
}

export function createDraftOperations(scopedMessage,describeDraft){
  async function getDraft(client,entry) {
    return describeDraft(await readDraft(client,entry),entry.topic);
  }

  async function saveDraft(client,entry,{text,replyId=null,version,customEmoji=[],quote,mentions=[]}) {
    if(!entry.row.canSend)throw new AppError(403,'В этом чате нельзя писать.');
    if(typeof text!=='string' || text.length>4096 || typeof version!=='string' || version.length>64 ||
       (quote && !replyId) || (replyId!==null && (!Number.isSafeInteger(replyId) || replyId<1)))throw new AppError(400,'Некорректный черновик.');
    const job=(entry.draftWrite || Promise.resolve()).then(async()=>{
      const raw=await readDraft(client,entry);
      const existing=await describeDraft(raw,entry.topic);
      if(!existing.editable)throw new AppError(409,'В Telegram уже есть черновик с вложением или оформлением. Он сохранён.');
      if(existing.text===text && existing.replyId===replyId && sameQuote(quote,existing.quote) && sameRanges(customEmoji,existing.customEmoji) && sameRanges(mentions,existing.mentions))return existing;
      if(existing.version!==version)throw new AppError(409,'Черновик изменился на другом устройстве. Можно открыть свежую версию в Telegram.');
      const original=replyId && await scopedMessage(client,entry,replyId);
      const anchor=replyId || entry.topic;
      // Retain Telegram's exact quote formatting when editing the reply body on another device.
      const quoted=quote && replyId===existing.replyId && sameQuote(quote,existing.quote)
        ? {quoteText:raw.replyTo.quoteText,quoteOffset:raw.replyTo.quoteOffset,quoteEntities:raw.replyTo.quoteEntities}
        : quoteFields(original,quote);
      const replyTo=anchor ? new Api.InputReplyToMessage({replyToMsgId:anchor,
        topMsgId:entry.topic && entry.topic!==1 && entry.topic!==anchor?entry.topic:undefined,...quoted}) : undefined;
      const entities=await outgoingEntities(client,entry,text,customEmoji,mentions);
      const saved=await client.invoke(new Api.messages.SaveDraft({peer:entry.peer,message:text,replyTo,...(entities.length && {entities})}));
      if(!saved)throw new AppError(502,'Telegram пока не сохранил черновик.');
      return getDraft(client,entry);
    });
    entry.draftWrite=job.catch(()=>{});
    return job;
  }
  return {getDraft,saveDraft};
}
