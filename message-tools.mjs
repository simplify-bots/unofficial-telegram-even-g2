import {Api,utils} from 'teleproto';
import {createHash} from 'node:crypto';
import {AppError, serializeMessage} from './telegram.mjs';
import {attachmentDetails,belongsToChat,visualMedia} from './media.mjs';
import {albumKind} from './src/album.js';
import {spoilerPreview} from './src/rich-text.js';

const searchFilters=new Map(Object.entries({
  photos:Api.InputMessagesFilterPhotoVideo,gifs:Api.InputMessagesFilterGif,polls:Api.InputMessagesFilterPoll,pins:Api.InputMessagesFilterPinned,
  files:Api.InputMessagesFilterDocument,links:Api.InputMessagesFilterUrl,music:Api.InputMessagesFilterMusic,voice:Api.InputMessagesFilterRoundVoice,
}));

export async function findInChat(client, entry, {mode, text, before = 0}, project = serializeMessage, pageSize = 25) {
  if ((!searchFilters.has(mode) && !['search','recent','mentions','reactions','pollVotes'].includes(mode)) || (mode === 'search' && (!text?.trim() || text.length>160))) {
    throw new AppError(400,'Укажи запрос длиной до 160 символов.');
  }
  if (!Number.isSafeInteger(before) || before < 0) throw new AppError(400,'Некорректная позиция в истории.');
  const options = {limit:pageSize, offsetId:before};
  let result;
  const UnreadRequest={mentions:Api.messages.GetUnreadMentions,reactions:Api.messages.GetUnreadReactions,pollVotes:Api.messages.GetUnreadPollVotes}[mode];
  if (UnreadRequest) {
    const page = await client.invoke(new UnreadRequest({peer:entry.peer,topMsgId:entry.topic, ...options,addOffset:0,maxId:0,minId:0}));
    result = page.messages || [];
    const entities = new Map([...(page.users || []),...(page.chats || [])].map(e=>[String(utils.getPeerId(e)),e]));
    for(const message of result) message._finishInit?.(client,entities,entry.peer);
  } else {
    if (mode === 'recent') {
      if(entry.topic) options.replyTo=entry.topic;
    } else {
      options.search=mode === 'search' ? text.trim() : '';
      const Filter=searchFilters.get(mode);
      if(Filter)options.filter=new Filter({});
      if (entry.topic) options.topMsgId=entry.topic;
    }
    result=await client.getMessages(entry.peer,options);
  }
  const messages=result.filter(m=>belongsToChat(m,entry)).map(project);
  const last=result.at(-1)?.id;
  return {messages, next:result.length===options.limit && last && last!==before ? last : null};
}

export async function pinnedBanner(client, entry, before=0) {
  if(!Number.isSafeInteger(before) || before<0 || before>2147483647)throw new AppError(400,'Некорректная позиция в истории.');
  const fetchPage=offsetId=>client.invoke(new Api.messages.Search({
    peer:entry.peer,topMsgId:entry.topic || undefined,q:'',filter:new Api.InputMessagesFilterPinned(),
    minDate:0,maxDate:0,offsetId,addOffset:0,limit:entry.peer instanceof Api.InputPeerChannel ? 1 : 25,maxId:0,minId:0,hash:0n,
  }));
  let page=await fetchPage(before);
  if(before && !page.messages?.length){before=0;page=await fetchPage(0);}
  const first=page.messages?.[0];
  if(!first || !belongsToChat(first,entry) || before && first.id>=before)return {message:null,count:0};
  const entities=new Map([...(page.users || []),...(page.chats || [])].map(e=>[String(utils.getPeerId(e)),e]));
  first._finishInit?.(client,entities,entry.peer);
  const count=Number.isSafeInteger(page.count) && page.count>0 ? page.count :
    !before && page instanceof Api.messages.Messages ? page.messages.length : null;
  const offset=before ? page.offsetIdOffset : 0;
  const position=!page.inexact && count && Number.isSafeInteger(offset) && offset>=0 && offset<count ? count-offset : null;
  return {message:serializeMessage(first),count,position,approximate:!!page.inexact};
}

export async function scopedMessage(client,entry,id) {
  if (!Number.isSafeInteger(id) || id<=0) throw new AppError(400,'Выбери сообщение.');
  const [message]=await client.getMessages(entry.peer,{ids:[id]});
  if (message?.id!==id || !belongsToChat(message,entry)) throw new AppError(404,'Сообщение больше недоступно в этой переписке.');
  return message;
}

export async function summarizePost(client,entry,{id,language,editDate}) {
  if(entry.row.kind!=='channel' || entry.topic || entry.row.protectedContent || entry.entity?.noforwards)
    throw new AppError(403,'Для этой публикации резюме недоступно.');
  if(!['en','ru','fr'].includes(language) || !(editDate===null || Number.isSafeInteger(editDate) && editDate>=0))
    throw new AppError(400,'Обнови публикацию и попробуй ещё раз.');
  async function readSource(){
    const message=serializeMessage(await scopedMessage(client,entry,id));
    if(!message.canSummarize)throw new AppError(409,'Для этой публикации резюме недоступно.');
    if(message.editDate!==editDate)throw new AppError(409,'Публикация изменилась. Открой её ещё раз.');
    return message;
  }
  const source=await readSource();
  let summary;
  try{
    summary=await client.invoke(new Api.messages.SummarizeText({peer:entry.peer,id,toLang:language}));
  }catch(error){
    if(['MSG_ID_INVALID','MESSAGE_ID_INVALID','INPUT_TEXT_EMPTY','SUMMARY_NOT_AVAILABLE'].includes(error.errorMessage))
      throw new AppError(409,'Для этой публикации резюме недоступно.');
    throw error;
  }
  const text=spoilerPreview(summary?.text,summary?.entities).trim();
  if(!text)throw new AppError(409,'Telegram пока не вернул резюме. Попробуй позже.');
  if((await readSource()).text!==source.text)
    throw new AppError(409,'Публикация изменилась. Открой её ещё раз.');
  return {id,editDate,text};
}

export async function aroundMessage(client,entry,id,{timeline=false}={}) {
  const target=await scopedMessage(client,entry,id);
  const side=timeline?20:8;
  const result=await client.getMessages(entry.peer,{limit:2*side+1,offsetId:id,addOffset:-side,...(entry.topic?{replyTo:entry.topic}:{})});
  const byId=new Map(result.filter(m=>belongsToChat(m,entry)).map(m=>[m.id,m]));
  byId.set(id,target);
  // The scrollable feed pages from both edges. Out-of-band album members could
  // move an edge past intervening messages. The album viewer loads them separately.
  if(!timeline && target.groupedId){
    for(const member of await albumMessages(client,entry,target))byId.set(member.id,member);
  }
  return {target:id,messages:[...byId.values()].sort((a,b)=>a.id-b.id).map(serializeMessage)};
}

export async function messageLink(client,entry,id) {
  if (!(entry.entity instanceof Api.Channel)) throw new AppError(400,'Ссылка доступна в канале или супергруппе.');
  const message=await scopedMessage(client,entry,id);
  if(!(message instanceof Api.Message) || message.media?.ttlSeconds || message.noforwards || entry.entity.noforwards){
    throw new AppError(403,'Для этого сообщения копирование недоступно.');
  }
  const {link}=await client.invoke(new Api.channels.ExportMessageLink({channel:utils.getInputChannel(entry.peer),id,
    thread:!!(entry.topic || message.replyTo?.forumTopic),grouped:false}));
  return {link};
}

export async function albumAround(client,entry,id,group) {
  if(typeof group!=='string' || !/^-?[1-9]\d{0,18}$/.test(group))throw new AppError(400,'Выбери альбом.');
  const anchor=await scopedMessage(client,entry,id);
  if(String(anchor.groupedId)!==group)throw new AppError(404,'Альбом больше недоступен.');
  const members=await albumMessages(client,entry,anchor);
  return {messages:members.map(serializeMessage)};
}

export async function albumMessages(client,entry,anchor) {
  // Other forum topics and plain messages can interleave even within one nine-second album.
  const reply=anchor.replyTo;
  const topic=entry.topic || (entry.row.forum && (reply?.forumTopic ? reply.replyToTopId || reply.replyToMsgId : 1));
  const scope=topic && topic!==entry.topic ? {...entry,topic} : entry;
  const kindOf=m=>albumKind({albumId:m.groupedId,expiring:m.media?.ttlSeconds,
    attachment:attachmentDetails(m),visual:visualMedia(m,{reveal:true})});
  const kind=kindOf(anchor);
  if(!kind)return [];
  // Documents sent as files can have different MIME types. History includes all of them.
  const scopeOptions=kind==='visual' ? {search:'',filter:new Api.InputMessagesFilterPhotoVideo(),...(topic && {topMsgId:topic})}
    : topic ? {replyTo:topic} : {};
  const nearby=await client.getMessages(entry.peer,{limit:100,offsetId:anchor.id,addOffset:-50,...scopeOptions});
  const rows=new Map();
  for(const message of [...nearby,anchor]){
    if(String(message.groupedId)!==String(anchor.groupedId) || !belongsToChat(message,scope) || !!message.out!==!!anchor.out)continue;
    if(anchor.fromId && message.fromId && utils.getPeerId(anchor.fromId)!==utils.getPeerId(message.fromId))continue;
    if(kindOf(message)===kind)rows.set(message.id,message);
  }
  return [...rows.values()].sort((a,b)=>a.id-b.id);
}

export async function pinMessage(client,entry,{id,pin,onlyMe}) {
  if(!entry.row.canPin)throw new AppError(403,'В этом чате нет права закреплять сообщения.');
  if(typeof pin!=='boolean' || typeof onlyMe!=='boolean')throw new AppError(400,'Укажи параметры закрепления.');
  const message=await scopedMessage(client,entry,id);
  if(!!message.pinned!==pin) {
    const privatePeer=['bot','user','saved'].includes(entry.row.kind);
    await client.invoke(new Api.messages.UpdatePinnedMessage({peer:entry.peer,id,unpin:!pin,silent:true,pmOneside:privatePeer&&onlyMe}));
  }
  return {};
}

async function scopedBatch(client, entry, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length>100 || ids.some(id=>!Number.isSafeInteger(id) || id<1)) {
    throw new AppError(400,'Выбери от одного до ста сообщений.');
  }
  const ordered=[...new Set(ids)].sort((a,b)=>a-b);
  const result=await client.getMessages(entry.peer,{ids:ordered});
  const byId=new Map(result.filter(m=>belongsToChat(m,entry)).map(m=>[m.id,m]));
  return ordered.map(id=>byId.get(id)).filter(Boolean);
}

export async function visibleMessages(client, entry, ids) {
  return (await scopedBatch(client, entry, ids)).map(serializeMessage);
}

async function selectedMessages(client, entry, ids) {
  const result = await scopedBatch(client, entry, ids);
  if (result.length !== new Set(ids).size) throw new AppError(409,'Часть сообщений больше недоступна. Обнови выделение.');
  return result;
}

export async function forwardSelected(client, source, target, input) {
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
  const randomId=ordered.map(id=>{
    const key=input.version===2?operation+':'+id:[requestId,source.row.id,target.row.id,target.topic || 0,id].join(':');
    return createHash('sha256').update(key).digest().readBigInt64BE();
  });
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

export async function deleteSelected(client, entry, {ids, forEveryone}) {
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
