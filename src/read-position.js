// The end of a message must have reached the visible area. A tall message can span several screens.
export function visibleInboxId(bubbles, top, height) {
  const bottom=top+height;
  let latest=0;
  for(const bubble of bubbles){
    if(bubble.y>=bottom)break;
    if(bubble.bottom<=top || bubble.bottom>bottom)continue;
    if(bubble.message.readThrough!==undefined)latest=Math.max(latest,bubble.message.readThrough);
    else if(!bubble.message.deviceNotice && !bubble.message.sponsored && !bubble.message.out)latest=Math.max(latest,bubble.message.lastId ?? bubble.message.id);
  }
  return latest;
}

export function visibleMessageIds(bubbles, top, height) {
  const ids = [];
  for (const bubble of bubbles) {
    if (bubble.y >= top + height) break;
    if (bubble.bottom <= top || bubble.message.sponsored || bubble.message.deviceNotice) continue;
    if (bubble.message.album) ids.push(...bubble.message.album.map(item => item.id));
    else ids.push(bubble.message.id);
  }
  return ids;
}

// Receipt requires an answer row on the displayed frame. A title alone can fill the G2 screen.
export function visiblePollVotes(bubbles,top,height){
  const bottom=top+height,visible=[];
  for(const bubble of bubbles){
    if(bubble.y>=bottom)break;
    const poll=bubble.message.poll;
    if(!poll?.unreadVotes || bubble.bottom<=top)continue;
    if(bubble.controls.some(c=>c.pollOption && Math.min(c.y+c.h,bottom)-Math.max(c.y,top)>=16))
      visible.push({id:bubble.message.id,pollId:poll.id,version:poll.unreadVotes});
  }
  return visible;
}

export function latestUnreadBadge(history, readInbox) {
  if (!history?.messages.length || !Number.isSafeInteger(history.readInbox)) return '';
  const boundary = Math.max(history.readInbox, readInbox || 0);
  const rows = history.messages;
  const known = rows.filter(message => message.id > boundary && !message.out).length;
  const partial = history.more && rows[0].id > boundary+1;
  const hasTotal = partial && history.unreadVerified && boundary === history.readInbox && Number.isSafeInteger(history.unread) && history.unread >= known;
  const count = hasTotal ? history.unread : known;
  if (!count) return '';
  if (count > 99) return '99+';
  return String(count) + (partial && !hasTotal ? '+' : '');
}

function overlaps(a,b){
  return a.length && b.length && a[0].id<=b.at(-1).id && b[0].id<=a.at(-1).id;
}

function includePage(existing,page){
  return [...existing.filter(m=>m.id<page[0].id),...page,...existing.filter(m=>m.id>page.at(-1).id)];
}

// Only join pages that cover a common stretch of this chat. Message IDs can have
// large gaps in private chats and forum topics, even between consecutive messages.
export function historyAtReply(state,page){
  let messages=page.messages;
  let more=messages[0].id>1;
  if(overlaps(state.messages,messages)){
    if(state.messages[0].id<=messages[0].id)more=state.more;
    messages=includePage(state.messages,messages);
  }
  const head=state.latestHistory;
  if(head && overlaps(head.messages,messages)){
    if(head.messages[0].id<=messages[0].id)more=head.more;
    messages=includePage(head.messages,messages);
    return {messages,more,before:messages[0].id,older:messages.filter(m=>m.id<head.messages[0].id),catchup:null};
  }
  return {messages,more,before:messages[0].id,older:[],catchup:{messages,next:messages.at(-1).id,moreBefore:more}};
}

// A delayed read must not overwrite a message which changed while the request was in flight.
export function reconcileMessages(rows, originals, replacements) {
  if (!rows?.some(row => originals.get(row.id) === row)) return rows;
  let changed = false;
  const result = [];
  for (const row of rows) {
    if (originals.get(row.id) !== row) { result.push(row); continue; }
    const current = replacements.get(row.id);
    if (current && JSON.stringify(row) === JSON.stringify(current)) result.push(row);
    else {
      changed = true;
      if (current) result.push(current);
    }
  }
  return changed ? result : rows;
}
