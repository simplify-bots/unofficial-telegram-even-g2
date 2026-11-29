import {Api,utils} from 'teleproto';
import {AppError} from './telegram.mjs';
import {chatInfo} from './dialogs.mjs';
import {sendEmojiEntities} from './custom-emoji.mjs';

const pageSize=24;

export async function mentionCandidates(session,entry,query='',offset=0) {
  if(entry.row?.kind!=='group' || !entry.row.canSend || entry.closed)throw new AppError(403,'В этом чате нельзя писать.');
  if(typeof query!=='string' || query.length>80 || !Number.isSafeInteger(offset) || offset<0)
    throw new AppError(400,'Проверь поисковый запрос.');
  const client=session.authorized(),q=query.trim().replace(/^@/,'');
  let users,participants,next=null;
  if(entry.entity instanceof Api.Chat){
    const result=await client.invoke(new Api.messages.GetFullChat({chatId:entry.entity.id}));
    users=result.users;
    const members=result.fullChat.participants;
    if(!(members instanceof Api.ChatParticipants))throw new AppError(403,'Telegram скрывает список участников.');
    participants=members.participants;
  }else{
    const filter=new Api.ChannelParticipantsMentions({q,topMsgId:entry.topic || undefined});
    const result=await client.invoke(new Api.channels.GetParticipants({channel:utils.getInputChannel(entry.peer),filter,offset,limit:pageSize+1,hash:0n}));
    users=result.users;participants=result.participants || [];
    if(participants.length>pageSize)next=offset+pageSize;
    participants=participants.slice(0,pageSize);
  }
  const byId=new Map((users || []).map(u=>[String(u.id),u]));
  const directory=session.directory();
  let choices=[];
  for(const p of participants){
    const user=byId.get(String(p.userId ?? p.peer?.userId));
    if(!(user instanceof Api.User) || user.deleted)continue;
    const name=utils.getDisplayName(user),username=user.username || user.usernames?.find(u=>u.active)?.username || '';
    if(!name && !username)continue;
    if(!username && !user.self && (user.min || !user.accessHash))continue;
    const id=String(user.id),row=chatInfo(user);
    if(!directory.entries.has(id) && !user.min && (user.self || user.accessHash))
      directory.entries.set(id,{entity:user,peer:utils.getInputPeer(user),name:row.name,row});
    choices.push({id,name:name || username,username,photo:directory.entries.has(id)?String(user.photo?.photoId || ''):''});
  }
  if(entry.entity instanceof Api.Chat){
    const needle=q.toLowerCase();
    choices=choices.filter(u=>(u.name+' '+u.username).toLowerCase().includes(needle));
    if(choices.length>offset+pageSize)next=offset+pageSize;
    choices=choices.slice(offset,offset+pageSize);
  }
  return {choices,next};
}

// Telegram expects InputUser for named mentions. Keep access hashes on the server.
export async function outgoingEntities(client,entry,text,emoji,mentions=[]) {
  const entities=await sendEmojiEntities(client,entry,text,emoji);
  if(!Array.isArray(mentions) || mentions.length>text.length)throw new AppError(400,'Проверь упоминание.');
  const resolved=new Map();
  for(const r of mentions){
    if(!r || !Number.isInteger(r.offset) || !Number.isInteger(r.length) || r.offset<0 || r.length<1 || r.offset+r.length>text.length)
      throw new AppError(400,'Проверь упоминание.');
    const label=text.slice(r.offset,r.offset+r.length);
    if(!label.isWellFormed() || !label.trim() || /[\r\n]/.test(label))throw new AppError(400,'Проверь упоминание.');
    if(r.userId===undefined){
      if(!/^@[a-z][a-z0-9_]{0,31}$/i.test(label))throw new AppError(400,'Проверь упоминание.');
      entities.push(new Api.MessageEntityMention({offset:r.offset,length:r.length}));
    }else{
      if(typeof r.userId!=='string' || !/^[1-9]\d{0,18}$/.test(r.userId) || BigInt(r.userId)>9223372036854775807n)
        throw new AppError(400,'Проверь упоминание.');
      if(!resolved.has(r.userId)){
        try{resolved.set(r.userId,utils.getInputUser(await client.getInputEntity(new Api.PeerUser({userId:BigInt(r.userId)}))));}
        catch(error){
          if(error.code>=500 || error.seconds)throw error;
          throw new AppError(422,'Не удалось открыть участника. Выбери его ещё раз.');
        }
      }
      entities.push(new Api.InputMessageEntityMentionName({offset:r.offset,length:r.length,userId:resolved.get(r.userId)}));
    }
  }
  entities.sort((a,b)=>a.offset-b.offset);
  if(entities.some((e,i)=>i && entities[i-1].offset+entities[i-1].length>e.offset))throw new AppError(400,'Проверь упоминание.');
  return entities;
}
