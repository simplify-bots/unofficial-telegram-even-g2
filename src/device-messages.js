import {Api,utils} from 'teleproto';
import {Buffer} from 'teleproto/platform/buffer/index';
import {AppError} from './app-error.js';
import {belongsToChat,describeButton,quoteFields} from './telegram-message-parts.js';
import {readRichMessage} from './telegram-rich-message.js';
import {deliveryOptions} from './telegram-scheduled.js';
import {outgoingEntities} from './telegram-outgoing.js';

export function deviceMarkup(message){
  const markup=message.replyMarkup;
  const addressed=!markup?.selective || !!message.mentioned;
  const keyboard=markup instanceof Api.ReplyInlineMarkup?'inline':
    !addressed?null:
    markup instanceof Api.ReplyKeyboardForceReply && !message.out && !message.post && !message.viaBusinessBotId?'force':
    markup instanceof Api.ReplyKeyboardMarkup?'reply':markup instanceof Api.ReplyKeyboardHide?'hide':null;
  const buttons=['inline','reply'].includes(keyboard)?markup.rows.map((row,i)=>
    row.buttons.map((button,j)=>describeButton(button,i,j)).filter(Boolean)).filter(row=>row.length):[];
  return {keyboard,buttons,singleUse:!!markup?.singleUse,persistent:!!markup?.persistent,
    inputPlaceholder:['reply','force'].includes(keyboard)?markup.placeholder:undefined};
}

export async function deviceRandomId(parts){
  const bytes=new TextEncoder().encode(JSON.stringify(parts));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return new DataView(digest).getBigInt64(0,true) || 1n;
}

export async function deviceVersion(bytes){
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return Buffer.from(new Uint8Array(digest)).toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

export async function deviceReplyTo(chat,input,load){
  if(input.replyId===undefined || input.replyId===null){
    if(input.quote)throw new AppError(400,'Выбери текст исходного сообщения.');
    return chat.topic?new Api.InputReplyToMessage({replyToMsgId:chat.topic}):undefined;
  }
  const original=await load(input.replyId);
  return new Api.InputReplyToMessage({replyToMsgId:input.replyId,...(chat.topic && chat.topic!==1 && chat.topic!==input.replyId && {topMsgId:chat.topic}),
    ...quoteFields(original,input.quote)});
}

export async function deviceSendText(client,chat,input,owner,load){
  const message=typeof input.text==='string'?input.text.trim():'';
  if(chat.closed || !chat.row.canSend)throw new AppError(403,'В этом чате нельзя отправлять текст.');
  if(!message || message.length>4096)throw new AppError(400,'Напиши сообщение длиной до 4096 символов.');
  if(input.requestId!==undefined && !/^[0-9a-f]{32}$/i.test(input.requestId))throw new AppError(400,'Некорректный идентификатор отправки.');
  const delivery=deliveryOptions(input.silent,input.scheduleDate);
  const replyTo=await deviceReplyTo(chat,input,load);
  const entities=await outgoingEntities(client,chat,message,input.customEmoji,input.mentions);
  const randomId=await deviceRandomId([owner,chat.id,chat.topic || 0,input.replyId || 0,input.requestId ?? crypto.randomUUID(),
    message,input.quote || null,delivery,input.customEmoji ?? [],input.mentions ?? []]);
  try {
    await client.invoke(new Api.messages.SendMessage({peer:chat.input,message,randomId,replyTo,
      ...(entities.length && {entities}),...delivery}));
  }catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
  return delivery.scheduleDate?{scheduled:delivery.scheduleDate}:{sent:true};
}

export async function devicePress(client,chat,input,owner,load,openLink){
  const {messageId,row,column,id}=input;
  if(!Number.isInteger(row) || row<0 || !Number.isInteger(column) || column<0 || typeof id!=='string')
    throw new AppError(400,'Выбери кнопку в сообщении бота.');
  let message=await load(messageId);
  if(input.article===true && message.richMessage?.part){
    message=await client.getRichMessage(chat.peer,messageId);
    if(message?.id!==messageId || !belongsToChat(message,chat))throw new AppError(409,'Кнопка относится к другой переписке.');
  }
  const raw=input.article===true?readRichMessage(message.richMessage,Infinity)?.buttons[row]?.items[column]:
    (!message.replyMarkup?.selective || message.mentioned) && message.replyMarkup?.rows?.[row]?.buttons?.[column];
  const button=raw && describeButton(raw,row,column);
  if(message.out || !button || button.id!==id || raw.hidden)throw new AppError(409,'Бот изменил или удалил кнопку. История обновляется.');
  if(button.kind==='copy')return {copiedText:raw.type.copyText};
  if(button.kind==='callback'){
    const result=await client.invoke(new Api.messages.GetBotCallbackAnswer({peer:chat.input,msgId:messageId,data:raw.type.data}));
    return {notice:result.message || '',alert:!!result.alert,url:result.url};
  }
  if(button.kind==='reply'){
    if(chat.keyboard?.keyboard?.id!==messageId)throw new AppError(409,'Бот изменил или удалил кнопку. История обновляется.');
    return deviceSendText(client,chat,{text:button.text,requestId:input.requestId,...(chat.row.kind==='group' && {replyId:messageId})},owner,load);
  }
  if(button.kind==='url')return openLink(button.url,'url');
  if(button.kind==='mini'){
    const botUser=message.viaBotId?await client.getEntity(new Api.PeerUser({userId:message.viaBotId})):message.sender;
    return openLink(raw.type.url,raw.type instanceof Api.ButtonTypeSimpleWebView?'simple':'inline',botUser);
  }
  throw new AppError(400,'Этот тип кнопки недоступен для нажатия на очках.');
}

export async function deviceSendLibraryDocument(client,chat,owner,kind,input,load,withDocument){
  if(chat.closed || !chat.row[kind==='gif'?'canGif':'canSticker'])
    throw new AppError(403,kind==='gif'?'В этот чат нельзя отправить GIF.':'В этот чат нельзя отправить стикер.');
  if(input.requestId!==undefined && !/^[0-9a-f]{32}$/i.test(input.requestId))throw new AppError(400,'Некорректный идентификатор отправки.');
  const replyTo=await deviceReplyTo(chat,input,load);
  const randomId=await deviceRandomId([kind,owner,chat.id,chat.topic || 0,input.id,input.requestId ?? crypto.randomUUID(),input.replyId || 0]);
  try{
    await withDocument(doc=>client.invoke(new Api.messages.SendMedia({peer:chat.input,
      media:utils.getInputMedia(doc),replyTo,randomId,message:'',clearDraft:false})));
  }catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
  return {};
}
