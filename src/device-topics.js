import {Api} from 'teleproto';
import {AppError} from './app-error.js';
import {spoilerPreview} from './rich-text.js';
import {rememberTopicOutbox,retryStaleTopicCount,topicInboxState} from '../forum-unread.mjs';

const topicId=value=>Number.isSafeInteger(value) && value>=1 && value<=2147483647;

function describeTopics(chat,result){
  const messages=new Map((result.messages || []).map(message=>[message.id,message]));
  const canManage=chat.entity instanceof Api.User?!!chat.entity.botForumCanManageTopics:
    !!(chat.entity.creator || chat.entity.adminRights?.manageTopics);
  const topics=[];
  chat.topics??=new Map();
  for(const raw of result.topics){
    if(!(raw instanceof Api.ForumTopic) || raw.hidden){
      chat.topics.delete(raw.id);
      continue;
    }
    const message=messages.get(raw.topMessage);
    const {readInbox,unread}=topicInboxState(chat,raw);
    const info={id:raw.id,name:raw.title || 'Тема',kind:chat.row.kind,closed:!!raw.closed,canManage,
      readOutbox:rememberTopicOutbox(chat,raw.id,raw.readOutboxMaxId),unread,
      mentions:raw.unreadMentionsCount || 0,unreadReactions:raw.unreadReactionsCount || 0,
      unreadPollVotes:raw.unreadPollVotesCount || 0,pinned:!!raw.pinned,
      iconId:raw.iconEmojiId ? String(raw.iconEmojiId) : null,iconColor:raw.iconColor,
      date:message?.date || raw.date,preview:spoilerPreview(message?.message,message?.entities),
    };
    const row={...chat.row,name:info.name,canSend:!info.closed && chat.row.canSend,canVoice:!info.closed && chat.row.canVoice,
      topMessage:raw.topMessage,readInbox,readOutbox:info.readOutbox,unread,mentions:info.mentions};
    chat.topics.set(raw.id,{...chat,row,topic:raw.id,name:info.name,closed:info.closed});
    topics.push(info);
  }
  return topics;
}

export async function deviceTopic(client,chat,id){
  if(!chat.row.forum || !topicId(id))throw new AppError(400,'Выбери тему.');
  const topics=await retryStaleTopicCount(async ()=>{
    const result=await client.invoke(new Api.messages.GetForumTopicsByID({peer:chat.input,topics:[id]}));
    return describeTopics(chat,result);
  });
  return topics.find(topic=>topic.id===id) || null;
}

export async function deviceTopicPage(client,chat,params){
  if(!chat.row.forum)throw new AppError(400,'В этом чате нет тем.');
  const query=(params.get('q') || '').trim();
  if(query.length>160)throw new AppError(400,'Слишком длинный поисковый запрос.');
  const offset={offsetDate:Number(params.get('offset_date')) || 0,offsetId:Number(params.get('offset_message')) || 0,
    offsetTopic:Number(params.get('offset_topic')) || 0};
  if(Object.values(offset).some(n=>n<0 || n>2147483647 || !Number.isInteger(n)))throw new AppError(400,'Некорректная позиция в истории.');
  return retryStaleTopicCount(async ()=>{
    const result=await client.getForumTopics(chat.input,{limit:50,...offset,...(query && {search:query})});
    const topics=describeTopics(chat,result);
    const last=result.topics.findLast(topic=>topic instanceof Api.ForumTopic);
    const next=last && last.id!==offset.offsetTopic && result.count>result.topics.length ? {
      date:(result.orderByCreateDate?last.date:result.messages?.find(message=>message.id===last.topMessage)?.date) || last.date,
      message:last.topMessage,topic:last.id,
    }:null;
    return {topics:params.get('unread')==='1'?topics.filter(topic=>topic.unread || topic.mentions || topic.unreadReactions):topics,next};
  });
}

export async function setDeviceTopicClosed(client,chat,input){
  if(typeof input.closed!=='boolean' || typeof input.previousName!=='string')throw new AppError(400,'Выбери тему.');
  const topic=await deviceTopic(client,chat,input.id);
  if(!topic)throw new AppError(404,'Тема больше недоступна.');
  if(!topic.canManage)throw new AppError(403,'Нет прав на управление темой.');
  if(topic.name!==input.previousName)throw new AppError(409,'Название темы изменилось. Открой её ещё раз.');
  if(topic.closed===input.closed)return topic;
  await client.invoke(new Api.messages.EditForumTopic({peer:chat.input,topicId:topic.id,closed:input.closed}));
  return deviceTopic(client,chat,topic.id);
}
