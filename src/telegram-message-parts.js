import {Api,utils} from 'teleproto';
import {AppError} from './app-error.js';

export function describeButton(button,row,column,identify=JSON.stringify) {
  if (typeof button.text !== 'string') return null;
  const type = button.type;
  const kind = type instanceof Api.InlineButtonTypeCallback && !type.requiresPassword ? 'callback'
    : type instanceof Api.InlineButtonTypeCopy ? 'copy'
    : type instanceof Api.InlineButtonTypeDisabled ? 'disabled'
    : type instanceof Api.ButtonTypeDefault ? 'reply'
    : type instanceof Api.InlineButtonTypeUrl ? 'url'
    : type instanceof Api.InlineButtonTypeWebView || type instanceof Api.ButtonTypeSimpleWebView ? 'mini' : 'unsupported';
  const id = identify([
    type?.className, button.text, type?.data?.toString('base64'), type?.url, type?.requiresPassword, ...(kind === 'copy' ? [type.copyText] : []),
  ]);
  const style = button.style;
  const tone = style?.bgDanger ? 'danger' : style?.bgSuccess ? 'success' : style?.bgPrimary ? 'primary' : null;
  return { id, row, column, text: button.text, kind, tone, ...(kind === 'url' ? { url: type.url } : {}) };
}

const quoteEntityTypes = new Set(['MessageEntityBold','MessageEntityItalic','MessageEntityUnderline',
  'MessageEntityStrike','MessageEntitySpoiler','MessageEntityCustomEmoji']);

export function quoteFields(original,quote) {
  if(quote===undefined || quote===null)return {};
  if(typeof quote.text!=='string' || !quote.text.trim() || !quote.text.isWellFormed() || !original?.message || original.richMessage)
    throw new AppError(400,'Выбери текст исходного сообщения.');
  const offset=quote.offset ?? original.message.indexOf(quote.text);
  const end=offset+quote.text.length;
  if(!Number.isSafeInteger(offset) || offset<0 || original.message.slice(offset,end)!==quote.text)
    throw new AppError(409,'Текст сообщения изменился. Выбери цитату заново.');
  const entities=[];
  for(const entity of original.entities || []) {
    if(!quoteEntityTypes.has(entity.className))continue;
    const from=Math.max(offset,entity.offset),to=Math.min(end,entity.offset+entity.length);
    if(to<=from)continue;
    if(entity instanceof Api.MessageEntityCustomEmoji && (from!==entity.offset || to!==entity.offset+entity.length))continue;
    entities.push(new entity.constructor({offset:from-offset,length:to-from,documentId:entity.documentId}));
  }
  return {quoteText:quote.text,quoteOffset:offset,...(entities.length && {quoteEntities:entities})};
}

export function belongsToChat(message,entry) {
  if (!(message instanceof Api.Message || message instanceof Api.MessageService) || !message.peerId || utils.getPeerId(message.peerId).toString()!==entry.row.id) return false;
  if(!entry.topic) return true;
  const reply=message.replyTo;
  const topic=reply?.forumTopic ? reply.replyToTopId || reply.replyToMsgId : 1;
  return topic===entry.topic || message.id===entry.topic;
}

export const reactionKey = reaction => reaction instanceof Api.ReactionEmoji ? reaction.emoticon
  : reaction instanceof Api.ReactionCustomEmoji ? 'custom:'+String(reaction.documentId) : null;

export function reactionSummary(message) {
  return (message.reactions?.results || []).flatMap(({reaction,count,chosenOrder})=>{
    const key = reactionKey(reaction);
    if (!key && !(reaction instanceof Api.ReactionPaid)) return [];
    return [{key:key || 'paid',label:reaction.emoticon || (key ? '✧' : '★'),count,chosen:Number.isInteger(chosenOrder)}];
  });
}

export function editKind(message){
  if(!(message instanceof Api.Message) || message.fwdFrom || message.viaBotId || message.viaBusinessBotId ||
     message.replyMarkup || message.richMessage || message.factcheck || message.paidMessageStars)return null;
  const media=message.media;
  if(!media || media instanceof Api.MessageMediaEmpty || media instanceof Api.MessageMediaWebPage)return 'text';
  if(media instanceof Api.MessageMediaPhoto)return 'caption';
  if(media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document &&
      !media.document.attributes?.some(a=>a instanceof Api.DocumentAttributeSticker || a instanceof Api.DocumentAttributeCustomEmoji ||
        a instanceof Api.DocumentAttributeVideo && a.roundMessage))return 'caption';
  return null;
}

export function forwardDestination(header,mode) {
  if(!header || header.imported)return null;
  if(mode==='saved')return header.savedFromPeer && header.savedFromMsgId>0
    ? {peer:header.savedFromPeer,post:header.savedFromMsgId} : null;
  if(mode!=='author' || !header.fromId)return null;
  return {peer:header.fromId,post:header.fromId instanceof Api.PeerChannel && header.channelPost>0 ? header.channelPost : null};
}
