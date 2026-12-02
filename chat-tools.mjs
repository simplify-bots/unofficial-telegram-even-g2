import {describeService} from './service-messages.mjs';
import {rememberTopicOutbox, retryStaleTopicCount, topicInboxState} from './forum-unread.mjs';
import { Api, utils } from 'teleproto';
import { mediaTitle } from './dialogs.mjs';
import { spoilerPreview } from './src/rich-text.js';
import { emojiAlternatives } from './custom-emoji.mjs';
import { AppError } from './telegram.mjs';

function managesTopics(entity) {
  if (entity instanceof Api.User) return !!(entity.bot && entity.botForumCanManageTopics);
  return entity instanceof Api.Channel && !!(entity.forum && !entity.left && (entity.creator || entity.adminRights?.manageTopics));
}

export {getProfile,groupsInCommon} from './src/telegram-profiles.js';

export async function getTopics(client, entry, cursor, topicId, query='') {
  const {result, topics} = await retryStaleTopicCount(async () => {
    const result = topicId ? await client.invoke(new Api.messages.GetForumTopicsByID({peer:entry.peer,topics:[topicId]}))
      : await client.getForumTopics(entry.peer, { limit: 50, offsetDate: cursor.date, offsetId: cursor.message, offsetTopic: cursor.topic,
          ...(query && {search:query}) });
    return {result, topics:await describeTopics(client, entry, result, topicId ? [topicId] : null)};
  });
  if(topicId)return {topics,next:null};
  // This cache stores peers for later operations. Its size can include previously viewed pages.
  // Count just the topics traversed in this particular pagination pass.
  const previous=entry.topicScan;
  const matched=cursor.topic && previous?.query===query && ['topic','message','date'].every(k=>previous.next[k]===cursor[k]);
  const seen=matched?previous.seen:new Set();
  for(const topic of result.topics){
    if(topic instanceof Api.ForumTopic)seen.add(topic.id);
    else seen.delete(topic.id);
  }
  const last=result.topics.findLast(t=>t instanceof Api.ForumTopic);
  const next=last && seen.size<result.count && last.id!==cursor.topic ? {
    date:(result.orderByCreateDate?last.date:result.messages.find(m=>m.id===last.topMessage)?.date) || last.date,
    message:last.topMessage,topic:last.id} : null;
  entry.topicScan=next?{seen,next,query}:null;
  return {topics,next};
}

export async function unreadForumTopics(client,directory,entry,after) {
  const {ids,...page}=await directory.unreadTopicIds(entry,after);
  if(!ids.length)return {...page,topics:[]};
  const topics = await retryStaleTopicCount(async () => {
    const result=await client.invoke(new Api.messages.GetForumTopicsByID({peer:entry.peer,topics:ids}));
    return describeTopics(client,entry,result,ids);
  });
  const byId=new Map(topics.filter(t=>t.unread>0).map(t=>[t.id,t]));
  return {...page,topics:ids.map(id=>byId.get(id)).filter(Boolean)};
}

async function describeTopics(client,entry,result,ids) {
  const messages = new Map(result.messages.map(m => [m.id, m]));
  const entities = new Map([...result.users || [], ...result.chats || []].map(e => [utils.getPeerId(e).toString(), e]));
  const latestEntity=entities.get(entry.row.id);
  if(latestEntity && !latestEntity.min)entry.entity=latestEntity;
  const iconIds = result.topics.filter(t => !t.hidden && t.iconEmojiId).map(t => String(t.iconEmojiId));
  const icons = await emojiAlternatives(client, iconIds).catch(() => new Map());
  entry.topics ??= new Map();
  const topics = [];
  for (const topic of result.topics) {
    if (ids && !ids.includes(topic.id)) continue;
    if (!(topic instanceof Api.ForumTopic) || topic.hidden) {
      entry.topics.delete(topic.id);
      continue;
    }
    const latest = messages.get(topic.topMessage);
    const sender = latest?.fromId && entities.get(utils.getPeerId(latest.fromId).toString());
    const body = spoilerPreview(latest?.message,latest?.entities);
    const previewService = describeService(latest);
    const previewInfo = previewService ? undefined : {out:!!latest?.out,sender:sender && utils.getDisplayName(sender),
      media:!body && !latest?.richMessage && !(latest?.media instanceof Api.MessageMediaPoll), body:(body || mediaTitle(latest) || '').slice(0,160)};
    const readOutbox = rememberTopicOutbox(entry, topic.id, topic.readOutboxMaxId);
    const {readInbox, unread} = topicInboxState(entry, topic);
    const info = { previewService,previewInfo,kind:entry.row.kind,readOutbox,
      receiptId:latest?.out && !latest.post && !latest.action ? latest.id : null,
      id: topic.id, name: topic.title || 'Тема', closed: !!topic.closed, canManage: managesTopics(entry.entity), unread,
      mentions:topic.unreadMentionsCount || 0, unreadReactions:topic.unreadReactionsCount || 0,
      unreadPollVotes:topic.unreadPollVotesCount || 0,
      pinned: !!topic.pinned, icon: icons.get(String(topic.iconEmojiId)) || '',
      iconId: topic.iconEmojiId ? String(topic.iconEmojiId) : null, iconColor: topic.iconColor,
      date: latest?.date || topic.date,
      preview: (spoilerPreview(latest?.message,latest?.entities) || mediaTitle(latest) || '').replace(/\s+/gu, ' ').trim(),
      sender: latest && !latest.action && (latest.out ? 'Вы' : sender && utils.getDisplayName(sender)) || '',
    };
    const scoped = entry.topics.get(topic.id) || {};
    Object.assign(scoped, { peer: entry.peer, entity: entry.entity, topic: topic.id, closed:info.closed, name: info.name,
      row: { ...entry.row, topMessage:topic.topMessage,readInbox,readOutbox,unread,
        mentions:info.mentions,unreadReactions:info.unreadReactions,unreadPollVotes:info.unreadPollVotes,canSend: !topic.closed && entry.row.canSend, canVoice: !topic.closed && entry.row.canVoice } });
    entry.topics.set(topic.id, scoped);
    topics.push(info);
  }
  if(ids)for(const id of ids)if(!topics.some(t=>t.id===id))entry.topics.delete(id);
  return topics;
}

export async function currentForumTopic(client, entry, id) {
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new AppError(400, 'Выбери тему.');
  const result=await getTopics(client,entry,{},id);
  return result.topics[0] || null;
}

export async function setTopicClosed(client, entry, input) {
  if (typeof input.closed !== 'boolean' || typeof input.previousName !== 'string') throw new AppError(400, 'Выбери тему.');
  entry.entity=await client.getEntity(entry.peer);
  const topic=await currentForumTopic(client,entry,input.id);
  if (!topic) throw new AppError(404, 'Тема больше недоступна.');
  if (!topic.canManage) throw new AppError(403, 'Нет прав на управление темой.');
  if (topic.name !== input.previousName) throw new AppError(409, 'Название темы изменилось. Открой её ещё раз.');
  if (topic.closed === input.closed) return topic;
  await client.invoke(new Api.messages.EditForumTopic({peer:entry.peer,topicId:topic.id,closed:input.closed}));
  return currentForumTopic(client,entry,topic.id);
}
