import {createHash} from 'node:crypto';
import {Api,utils} from 'teleproto';
import {getTopics,getProfile} from './chat-tools.mjs';
import {chatInfo} from './dialogs.mjs';
import {aroundMessage,scopedMessage} from './message-tools.mjs';
import {AppError} from './telegram.mjs';

export async function resolveLinkedChat(session,link) {
  const client=session.authorized(),directory=session.directory();
  let entry;
  if(link.username){
    const row=await directory.resolve(link.username);
    entry=directory.entries.get(row.id);
  }else{
    const id=utils.getPeerId(new Api.PeerChannel({channelId:BigInt(link.channel)}));
    entry=directory.entries.get(id) || await directory.recover(id);
  }
  if(!entry || entry.row.kind==='community')throw new AppError(404,'Диалог по этой ссылке недоступен.');
  if(link.start!==null && entry.row.kind!=='bot')throw new AppError(400,'Эта ссылка предназначена для бота.');
  return openPeerDestination(client,entry,link);
}

async function openPeerDestination(client,entry,link) {
  let topic,topicId=link.thread,context;
  if(link.post && entry.row.forum){
    if(!topicId){
      const raw=await scopedMessage(client,entry,link.post);
      topicId=raw.action instanceof Api.MessageActionTopicCreate ? raw.id :
        raw.replyTo?.forumTopic ? raw.replyTo.replyToTopId || raw.replyTo.replyToMsgId : 1;
    }
    const page=await getTopics(client,entry,{},topicId);
    topic=page.topics[0];
    if(!topic)throw new AppError(404,'Тема больше недоступна.');
  }
  if(link.post && (!topic || link.post!==topic.id)){
    if(link.thread && !entry.row.forum)throw new AppError(400,'Эта ветка недоступна.');
    context=await aroundMessage(client,topic ? entry.topics.get(topic.id) : entry,link.post);
  }
  return {peer:entry.row,topic,context,profile:link.profile ? await getProfile(client,entry) : null,start:link.start};
}

export async function resolveNamedMention(session,source,id,userId) {
  if(typeof userId!=='string' || !/^[1-9]\d{0,18}$/.test(userId))throw new AppError(400,'Профиль недоступен.');
  const client=session.authorized(),message=await scopedMessage(client,source,id);
  if(!message.entities?.some(e=>e instanceof Api.MessageEntityMentionName && String(e.userId)===userId))
    throw new AppError(404,'Профиль недоступен.');
  const directory=session.directory();
  let entry=directory.entries.get(userId);
  if(entry?.entity?.deleted)throw new AppError(404,'Профиль недоступен.');
  try{
    if(!entry){
      const ref=new Api.InputPeerUserFromMessage({peer:source.peer,msgId:id,userId:BigInt(userId)});
      const [entity]=await client.invoke(new Api.users.GetUsers({id:[utils.getInputUser(ref)]}));
      if(!(entity instanceof Api.User) || entity.deleted || String(entity.id)!==userId)throw new AppError(404,'Профиль недоступен.');
      const row=chatInfo(entity);
      entry={row,entity,name:row.name,peer:entity.min || !entity.accessHash?ref:utils.getInputPeer(entity)};
    }
    const profile=await getProfile(client,entry);
    if(!directory.entries.has(userId))directory.entries.set(userId,entry);
    return {peer:entry.row,profile};
  }catch(error){
    if(['USER_ID_INVALID','USER_DEACTIVATED','PEER_ID_INVALID','MESSAGE_ID_INVALID','MSG_ID_INVALID'].includes(error.errorMessage))
      throw new AppError(404,'Профиль недоступен.');
    throw error;
  }
}

export function forwardDestination(header,mode) {
  if(!header || header.imported)return null;
  if(mode==='saved')return header.savedFromPeer && header.savedFromMsgId>0
    ? {peer:header.savedFromPeer,post:header.savedFromMsgId} : null;
  if(mode!=='author' || !header.fromId)return null;
  return {peer:header.fromId,post:header.fromId instanceof Api.PeerChannel && header.channelPost>0 ? header.channelPost : null};
}

export async function resolveForwardOrigin(session,source,id,mode) {
  const client=session.authorized();
  const message=await scopedMessage(client,source,id);
  const target=forwardDestination(message.fwdFrom,mode);
  if(!target || mode==='saved' && source.row.kind!=='saved')throw new AppError(404,'Источник пересылки недоступен.');
  const directory=session.directory(),peerId=utils.getPeerId(target.peer);
  const author=message.forward?.chat || message.forward?.sender;
  const username=author && utils.getPeerId(author)===peerId ? author.username : undefined;
  try {
    const entry=directory.entries.get(peerId) || await directory.recover(peerId,username);
    if(!entry || entry.row.kind==='community')throw new AppError(404,'Источник пересылки недоступен.');
    return await openPeerDestination(client,entry,{post:target.post,profile:!target.post,start:null});
  } catch(error) {
    if(error.status===404 || ['CHANNEL_PRIVATE','CHANNEL_INVALID','CHAT_FORBIDDEN','USER_ID_INVALID','MSG_ID_INVALID'].includes(error.errorMessage))
      throw new AppError(404,'Источник пересылки недоступен.');
    throw error;
  }
}

export async function startLinkedBot(session,entry,{start,requestId}) {
  if(entry.row.kind!=='bot' || !entry.entity?.bot || !entry.row.canSend || typeof start!=='string' ||
    !/^[\w-]{0,64}$/.test(start) || typeof requestId!=='string' || !/^[0-9a-f]{32}$/.test(requestId))
    throw new AppError(400,'Не удалось запустить бота по этой ссылке.');
  if(!start)return session.send(entry.row.id,'/start',undefined,undefined,requestId);
  const randomId=createHash('sha256').update([session.ownerId,entry.row.id,'start',start,requestId].join(':')).digest().readBigInt64LE() || 1n;
  try{
    await session.authorized().invoke(new Api.messages.StartBot({bot:utils.getInputUser(entry.entity),peer:entry.peer,startParam:start,randomId}));
  }catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
  session.invalidate();return {};
}
