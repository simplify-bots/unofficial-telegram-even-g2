import {Api} from 'teleproto';
import {AppError} from './app-error.js';
import {spoilerPreview} from './rich-text.js';

const positive=n=>Number.isInteger(n) && n>0 && n<=2147483647;
const catalogs=new WeakMap();
export function invalidateBusiness(client){catalogs.delete(client);}

function cached(client,key,read,force=false){
  let cache=catalogs.get(client);
  if(!cache){cache=new Map();catalogs.set(client,cache);}
  const current=cache.get(key);
  if(current && !force && current.until>Date.now())return current.promise;
  const entry={until:Date.now()+45000,promise:undefined};
  entry.promise=read().catch(error=>{if(cache.get(key)===entry)cache.delete(key);throw error;});
  cache.set(key,entry);
  if(cache.size>128)cache.delete(cache.keys().next().value);
  return entry.promise;
}
const conflict=()=>new AppError(409,'Шаблон изменился в Telegram. Открой его ещё раз.');

function eligible(entry){
  if(entry.row?.kind!=='user' || !entry.row.canSend || entry.topic || entry.closed)
    throw new AppError(403,'Шаблоны Telegram Business доступны в личной переписке.');
}

function summary(message){
  const media=message?.media;
  const file=media?.document,attr=file?.attributes || [];
  let kind=media?.className && media.className!=='MessageMediaEmpty'?'Вложение':null;
  if(media instanceof Api.MessageMediaPhoto)kind='Фото';
  if(media instanceof Api.MessageMediaWebPage)kind=null;
  if(file)kind=attr.some(a=>a instanceof Api.DocumentAttributeSticker)?'Стикер':
    attr.some(a=>a instanceof Api.DocumentAttributeAnimated)?'GIF':
    attr.some(a=>a instanceof Api.DocumentAttributeVideo)?'Видео':
    attr.some(a=>a instanceof Api.DocumentAttributeAudio)?'Аудио':'Файл';
  return {id:message.id,text:spoilerPreview(message.message || '',message.entities),kind};
}

async function shortcuts(client){
  const result=await client.invoke(new Api.messages.GetQuickReplies({hash:0n}));
  if(!result.quickReplies?.length)return [];
  const {fullUser}=await client.invoke(new Api.users.GetFullUser({id:new Api.InputUserSelf({})}));
  const automatic=[fullUser.businessAwayMessage?.shortcutId,fullUser.businessGreetingMessage?.shortcutId];
  const tops=new Map((result.messages || []).map(m=>[m.id,m]));
  return (result.quickReplies || []).filter(s=>positive(s.shortcutId) && s.count>0 && !automatic.includes(s.shortcutId))
    .map(s=>({id:s.shortcutId,name:s.shortcut,count:s.count,latest:tops.has(s.topMessage)?summary(tops.get(s.topMessage)):null}));
}

export function createBusinessOperations(digest,uniqueId){
  async function businessReplies(client,entry,id=null,verify=false){
    eligible(entry);
    if(id!==null && !positive(id))throw new AppError(400,'Выбери шаблон.');
    const list=await cached(client,0,()=>shortcuts(client),verify);
    if(id===null)return {shortcuts:list};
    const info=list.find(s=>s.id===id);
    if(!info)throw conflict();
    return cached(client,id,()=>readShortcut(client,info),verify);
  }

  async function readShortcut(client,info){
    const id=info.id;
    const result=await client.invoke(new Api.messages.GetQuickReplyMessages({shortcutId:id,hash:0n}));
    const raw=(result.messages || []).filter(m=>m instanceof Api.Message && positive(m.id) && m.quickReplyShortcutId===id).sort((a,b)=>a.id-b.id);
    if(!raw.length || raw.length!==info.count)throw conflict();
    const version=await digest([id,info.name,...raw.map(m=>[
      m.id,m.editDate || 0,m.message,String(m.media?.document?.id || m.media?.photo?.id || ''),
      String(m.groupedId || ''),m.media?.className || '',!!m.media?.spoiler,
      !m.media?.document && !m.media?.photo ? m.media?.getBytes().toString('hex'):null,
      m.richMessage?.getBytes().toString('hex'),...(m.entities || []).map(e=>e.getBytes().toString('hex'))
    ])]);
    const one=raw.length===1 && raw[0];
    const insert=one && !one.entities?.length && !one.media && !one.richMessage ? one.message : undefined;
    return {id,name:info.name,version,messages:raw.map(summary),...(insert && {insert})};
  }

  async function sendBusinessReply(client,entry,{id,version,requestId}){
    eligible(entry);
    if(!positive(id) || typeof version!=='string' || !/^[\w-]{43}$/.test(version) || typeof requestId!=='string' || !/^[a-f\d]{32}$/.test(requestId))
      throw new AppError(400,'Проверь шаблон и адресата.');
    const fresh=await businessReplies(client,entry,id,true);
    if(fresh.version!==version)throw conflict();
    const ids=fresh.messages.map(m=>m.id);
    const randomId=await Promise.all(ids.map(mid=>uniqueId(['business',entry.row.id,id,mid,version,requestId])));
    try{await client.invoke(new Api.messages.SendQuickReplyMessages({peer:entry.peer,shortcutId:id,id:ids,randomId}));}
    catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
    return {count:ids.length};
  }
  return {businessReplies,sendBusinessReply};
}
