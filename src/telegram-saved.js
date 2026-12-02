import {Api,utils} from 'teleproto';
import {AppError} from './app-error.js';
import {belongsToChat} from './telegram-message-parts.js';
import {spoilerPreview} from './rich-text.js';
import {chatInfo} from './telegram-chat-info.js';

const limit=25;
const selfPeer=new Api.InputPeerSelf();
const idOf=peer=>String(utils.getPeerId(peer));

export function requireSaved(entry){
  if(entry?.row?.kind!=='saved' || !entry.entity?.self || entry.topic)throw new AppError(403,'Открой своё Избранное.');
}

function sourceId(message,owner){
  const source=message.savedPeerId || message.fwdFrom?.savedFromPeer;
  if(source)return idOf(source);
  if(message.fwdFrom?.fromName && !message.fwdFrom.fromId)return '2666000';
  return owner;
}

export function inputSource(client,id,owner){
  if(typeof id!=='string' || !/^-?[1-9]\d{0,18}$/.test(id))throw new AppError(400,'Выбери источник из Избранного.');
  return id===owner ? selfPeer : client.getInputEntity(BigInt(id));
}

function entitiesOf(page){
  return new Map([...(page.users || []),...(page.chats || [])].map(entity=>[idOf(entity),entity]));
}

export function createSavedOperations(serializeMessage){
  async function savedDialogs(client,entry,cursor){
    requireSaved(entry);
    let offsetPeer=new Api.InputPeerEmpty(), offsetDate=0, offsetId=0;
    if(cursor && !cursor.unpinned){
      if(!Number.isSafeInteger(cursor.date) || cursor.date<1 || !Number.isSafeInteger(cursor.id) || cursor.id<1)
        throw new AppError(400,'Некорректная позиция в истории.');
      offsetPeer=await inputSource(client,cursor.peer,entry.row.id);
      offsetDate=cursor.date;offsetId=cursor.id;
    }
    let page=await client.invoke(new Api.messages.GetSavedDialogs({offsetPeer,offsetDate,offsetId,excludePinned:!!cursor,limit,hash:0n}));
    const more=page instanceof Api.messages.SavedDialogsSlice && page.dialogs.length>0 && (cursor || page.count>page.dialogs.length);
    const pinnedOnly=!cursor && more && page.dialogs.every(row=>row.pinned);
    if(pinnedOnly)page=await client.invoke(new Api.messages.GetPinnedSavedDialogs());
    const entities=entitiesOf(page),messages=new Map((page.messages || []).filter(m=>belongsToChat(m,entry)).map(m=>[m.id,m]));
    let next=null;
    const sources=(page.dialogs || []).map(dialog=>{
      const id=idOf(dialog.peer),entity=entities.get(id),message=messages.get(dialog.topMessage);
      if(!dialog.pinned && message)next={date:message.date,id:message.id,peer:id};
      message?._finishInit?.(client,entities,selfPeer);
      const info=entity ? chatInfo(entity) : {};
      let latest=null;
      if(message){
        const {text,entities,mediaTitle,audio,service,serviceMeta,poll,attachment}=serializeMessage(message);
        latest={text:spoilerPreview(text,entities).slice(0,320),mediaTitle,audio:audio && {kind:audio.kind},service,serviceMeta,
          poll:poll && {question:poll.question},attachment};
      }
      return {id,name:info.name || '',kind:info.kind,photo:info.photo,own:id===entry.row.id,hidden:id==='2666000',
        pinned:!!dialog.pinned,date:message?.date || 0,latest};
    });
    if(cursor?.peer===next?.peer && cursor?.id===next?.id)next=null;
    return {sources,next:more ? next || (pinnedOnly?{unpinned:true}:null) : null};
  }

  async function savedHistory(client,entry,{source,before=0,reactions=[],text=''}){
    requireSaved(entry);
    if(!Number.isSafeInteger(before) || before<0)throw new AppError(400,'Некорректная позиция в истории.');
    if(typeof text!=='string' || text.length>160 || reactions.length>64)throw new AppError(400,'Укажи запрос длиной до 160 символов.');
    const search=!!(reactions.length || text.trim());
    const peer=source ? await inputSource(client,source,entry.row.id) : undefined;
    if(!peer && !search)throw new AppError(400,'Выбери источник из Избранного.');
    const offsets={offsetId:before,addOffset:0,limit,maxId:0,minId:0,hash:0n};
    const request=search ? new Api.messages.Search({...offsets,peer:selfPeer,savedPeerId:peer,savedReaction:reactions.length?reactions:undefined,
      q:text.trim(),minDate:0,maxDate:0,filter:new Api.InputMessagesFilterEmpty()}) : new Api.messages.GetSavedHistory({...offsets,peer,offsetDate:0});
    const page=await client.invoke(request);
    const entities=entitiesOf(page),raw=page.messages || [];
    const messages=raw.filter(m=>belongsToChat(m,entry) && (!source || sourceId(m,entry.row.id)===source)).map(m=>{
      m._finishInit?.(client,entities,selfPeer);
      return serializeMessage(m);
    });
    const last=raw.at(-1)?.id;
    return {messages,next:raw.length===limit && last>0 && last!==before ? last : null};
  }
  return {savedDialogs,savedHistory};
}
