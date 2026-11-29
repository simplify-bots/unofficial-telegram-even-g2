// A topic-view forum counts unread threads in the chat list. Telegram's Dialog.unreadCount
// counts messages. Advance one Telegram page per refresh so large forums stay navigable.
export class RepeatedTopicOffset extends Error {}

class StaleTopicCount extends Error {}

export async function retryStaleTopicCount(load) {
  try { return await load(); }
  catch (error) {
    if (!(error instanceof StaleTopicCount)) throw error;
    return load();
  }
}

export function rememberTopicInbox(entry, id, maxId) {
  const row = entry.topics?.get(id)?.row;
  const known = Math.max(entry.inboxByTopic?.get(id) || 0, row?.readInbox || 0);
  if (!Number.isSafeInteger(maxId) || maxId < 0) return known || undefined;
  const latest = Math.max(known, maxId);
  if (latest > 0) {
    entry.inboxByTopic ??= new Map();
    entry.inboxByTopic.set(id, latest);
  }
  if (row) {
    row.readInbox = latest;
    if (row.topMessage > 0 && row.topMessage <= latest) row.unread = 0;
  }
  return latest;
}

export function topicInboxState(entry, topic) {
  const readInbox = rememberTopicInbox(entry, topic.id, topic.readInboxMaxId);
  if (topic.topMessage > 0 && topic.topMessage <= readInbox) return {readInbox, unread:0};
  if (topic.unreadCount > 0 && topic.readInboxMaxId < readInbox) {
    // Message IDs span the entire forum. Their difference cannot give a per-topic count.
    throw new StaleTopicCount('Обновляем счётчик прочтения темы.');
  }
  return {readInbox, unread:topic.unreadCount || 0};
}

export function confirmTopicRead(entry, id, maxId) {
  rememberTopicInbox(entry, id, maxId);
  delete entry.forumBadge;
}

export function visibleUnreadTopicIds(scan) {
  return [...scan.seen].filter(([,topic])=>!topic.hidden && topic.unread>0).map(([id])=>id);
}

export function nextTopicOffset(result,previous) {
  const last=result.topics.findLast(topic=>topic.className==='ForumTopic');
  if(!last)return null;
  if(previous?.offsetTopic===last.id)throw new RepeatedTopicOffset('Telegram не продвинул курсор тем.');
  const message=result.messages.find(item=>item.id===last.topMessage);
  return {offsetTopic:last.id,offsetId:last.topMessage,offsetDate:(result.orderByCreateDate?last.date:message?.date) || last.date};
}

export function rememberTopicOutbox(entry, topic, maxId) {
  const previous = entry.readByTopic?.get(topic);
  if (!Number.isSafeInteger(maxId) || maxId < 0) return previous;
  const latest = Math.max(previous ?? 0, maxId);
  entry.readByTopic ??= new Map();
  entry.readByTopic.set(topic, latest);
  if (entry.row.previewTopic === topic) entry.row.topicOutbox = latest;
  const scoped = entry.topics?.get(topic);
  if (scoped) scoped.row.readOutbox = latest;
  return latest;
}

export async function readForumBadgePage(client, peer, scan, unreadForTopic) {
  const result = await client.getForumTopics(peer, {limit: 100, ...scan.offset});
  // Validate the whole page before changing the scan. A retry can return a different page.
  const unread = new Map(result.topics.filter(t => t.className === 'ForumTopic')
    .map(t => [t.id, unreadForTopic ? unreadForTopic(t) : t.unreadCount || 0]));
  for (const topic of result.topics) {
    if (topic.className === 'ForumTopicDeleted') scan.seen.delete(topic.id);
    if (topic.className === 'ForumTopic') {
      scan.seen.set(topic.id, {
        hidden: !!topic.hidden, unread:unread.get(topic.id), mentions: topic.unreadMentionsCount || 0,
      });
    }
  }
  const last = result.topics.findLast(topic => topic.className === 'ForumTopic');
  if (!last || scan.seen.size >= result.count) {
    const topics = [...scan.seen.values()];
    const visible = topics.filter(topic => !topic.hidden);
    scan.mentions = visible.reduce((sum, topic) => sum + topic.mentions, 0);
    scan.folderUnread = topics.some(topic => topic.unread > 0);
    scan.folderMentions = topics.reduce((sum, topic) => sum + topic.mentions, 0);
    scan.unreadIds=visibleUnreadTopicIds(scan);
    return scan.unreadIds.length;
  }
  scan.offset=nextTopicOffset(result,scan.offset);
  return null;
}
