import {Api,utils} from 'teleproto';
import {AppError} from './app-error.js';
import {spoilerPreview} from './rich-text.js';

// Below ten seconds Telegram delivers immediately. Leave time for the network round trip.
export function scheduledTime(date,now=Math.floor(Date.now()/1000)){
  if(!Number.isSafeInteger(date) || date<now+30 || date>now+365*86400)
    throw new AppError(400,'Выбери время от 30 секунд до года вперёд.');
  return date;
}

export function deliveryOptions(silent,date){
  if(silent!==undefined && typeof silent!=='boolean')throw new AppError(400,'Проверь параметры отправки.');
  return {...(silent?{silent:true}:{}),...(date!==undefined?{scheduleDate:scheduledTime(date)}:{})};
}

function belongs(message,entry){
  if(!(message instanceof Api.Message) || !message.peerId || String(utils.getPeerId(message.peerId))!==entry.row.id)return false;
  if(!entry.topic)return true;
  const reply=message.replyTo;
  const topic=reply?.forumTopic?(reply.replyToTopId || reply.replyToMsgId):1;
  return topic===entry.topic;
}

export function createScheduledOperations(fingerprint){
  async function preview(message,entry){
    const media=message.media?.document || message.media?.photo;
    const version=await fingerprint([message.id,message.date,message.editDate,message.message,String(media?.id || ''),message.replyTo?.replyToMsgId]);
    return {id:message.id,date:message.date,text:spoilerPreview(message.message,message.entities),attachment:!!message.media,
      canChange:!!(message.out || entry.row.canEditPosts || entry.row.kind==='saved'),version};
  }

  async function scheduledList(client,entry){
    const {messages}=await client.invoke(new Api.messages.GetScheduledHistory({peer:entry.peer,hash:0n}));
    return (await Promise.all((messages || []).filter(message=>belongs(message,entry)).map(message=>preview(message,entry))))
      .sort((a,b)=>a.date-b.date || a.id-b.id);
  }

  async function changeScheduled(client,entry,input){
    const {id,action,version}=input;
    if(!Number.isSafeInteger(id) || id<=0 || !['now','cancel','move'].includes(action) ||
      typeof version!=='string' || !/^[\w-]{43}$/.test(version))throw new AppError(400,'Проверь отложенное сообщение.');
    if(entry.closed || !entry.row?.canSend)throw new AppError(403,'В этом чате нельзя отправлять текст.');
    if(action==='move')scheduledTime(input.date);
    const run=async()=>{
      const {messages}=await client.invoke(new Api.messages.GetScheduledMessages({peer:entry.peer,id:[id]}));
      const message=messages?.find(m=>m.id===id && belongs(m,entry));
      if(!message)throw new AppError(409,'Сообщения уже нет в очереди. Обнови список.');
      const current=await preview(message,entry);
      if(!current.canChange)throw new AppError(403,'Нет прав на это сообщение.');
      if(current.version!==version)throw new AppError(409,'Отложенное сообщение изменилось. Открой его заново.');
      const params={peer:entry.peer,id:[id]};
      if(action==='move'){
        if(current.date!==input.date)await client.invoke(new Api.messages.EditMessage({peer:entry.peer,id,scheduleDate:scheduledTime(input.date)}));
      }else if(action==='now')await client.invoke(new Api.messages.SendScheduledMessages(params));
      else await client.invoke(new Api.messages.DeleteScheduledMessages(params));
    };
    const job=(entry.scheduleWrite || Promise.resolve()).then(run);
    entry.scheduleWrite=job.catch(()=>{});
    await job;
  }
  return {scheduledList,changeScheduled};
}
