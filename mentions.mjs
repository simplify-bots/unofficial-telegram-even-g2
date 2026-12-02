import {Api,utils} from 'teleproto';
import {AppError} from './src/app-error.js';
import {chatInfo} from './src/telegram-chat-info.js';
export {outgoingEntities} from './src/telegram-outgoing.js';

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
