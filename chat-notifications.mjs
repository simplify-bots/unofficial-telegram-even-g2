import {Api} from 'teleproto';
import {AppError} from './src/app-error.js';

export const indefinitely = 2147483647;
const notifyPeer = entry => new Api.InputNotifyPeer({peer:entry.peer});
const target = entry => entry.topic
  ? new Api.InputNotifyForumTopic({peer:entry.peer,topMsgId:entry.topic})
  : notifyPeer(entry);
const setting = async (client,peer) =>
  (await client.invoke(new Api.account.GetNotifySettings({peer}))).muteUntil ?? null;

export async function notificationState(client,entry) {
  if(entry.row.kind==='saved')throw new AppError(400,'Для Избранного этот режим недоступен.');
  const local=await setting(client,target(entry));
  let until=local;
  if(until===null && entry.topic)until=await setting(client,notifyPeer(entry));
  if(until===null){
    const Type=entry.row.kind==='channel'?Api.InputNotifyBroadcasts:
      entry.row.kind==='group'?Api.InputNotifyChats:Api.InputNotifyUsers;
    until=await setting(client,new Type()) ?? 0;
  }
  return {local,until,muted:until>Date.now()/1000,topic:!!entry.topic};
}

export async function changeNotifications(client,entry,input) {
  const {until,expected}=input;
  if(!Number.isSafeInteger(until) || until<0 || until>indefinitely ||
      (expected!==null && (!Number.isSafeInteger(expected) || expected<0 || expected>indefinitely))){
    throw new AppError(400,'Выбери срок отключения уведомлений.');
  }
  const job=(entry.notificationWrite || Promise.resolve()).then(async()=>{
    const before=await notificationState(client,entry);
    if(before.local===until)return before;
    if(before.local!==expected)throw new AppError(409,'Настройки изменились. Открой уведомления ещё раз.');
    if(until>0 && until<=Date.now()/1000)throw new AppError(400,'Срок отключения уже истёк.');
    await client.invoke(new Api.account.UpdateNotifySettings({
      peer:target(entry),settings:new Api.InputPeerNotifySettings({muteUntil:until}),
    }));
    return notificationState(client,entry);
  });
  entry.notificationWrite=job.catch(()=>{});
  return job;
}
