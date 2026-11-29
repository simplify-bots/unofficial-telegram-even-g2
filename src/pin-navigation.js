// Telegram orders pins newest first. The banner points above the first visible message.
export function pinAboveViewport(head, firstId, pages) {
  if (!head?.message || !firstId || firstId > head.message.id || (head.count === 1 && !head.approximate)) return head;
  for (const page of pages) {
    if ((page.before && firstId > page.before) || (page.next && firstId <= page.next)) continue;
    const index = page.messages.findIndex(message => message.id < firstId);
    if (index < 0) {
      if (!page.next) return head;
      continue;
    }
    const message = page.messages[index];
    if (message.id === head.message.id) return head;
    let position = page.position ?? null;
    if (!page.next) position = page.messages.length - index;
    else if (page.messages[0].id === head.message.id && head.position) position = head.position - index;
    return {message, count:head.count, approximate:head.approximate, position:position > 0 ? position : null};
  }
}

export function nearestPinnedId(messages, anchor) {
  if (!anchor) return messages[0]?.id;
  const index = messages.findIndex(message => message.id <= anchor.id);
  if (index < 0) return messages.at(-1)?.id;
  const older = messages[index], newer = messages[index - 1];
  if (!newer || older.id === anchor.id) return older.id;
  // Message IDs can have large gaps, especially in private chats.
  if (older.date <= anchor.date && anchor.date <= newer.date && newer.date > older.date) {
    return anchor.date - older.date <= newer.date - anchor.date ? older.id : newer.id;
  }
  return anchor.id - older.id <= newer.id - anchor.id ? older.id : newer.id;
}

// On the display cards run from oldest to newest. Loading older pins prepends cards.
export function pinnedListFocus(actions, previous, index, anchorId) {
  const old=previous?.[index];
  const first=previous?.find(action=>action.detail);
  const latest=actions.findLastIndex(action=>action.detail);
  if(old?.action==='moreResults' && first){
    const boundary=actions.findIndex(action=>action.detail?.id===first.detail.id);
    if(actions[boundary-1]?.detail)return boundary-1;
    if(boundary>=0 && !actions.some(action=>action.action==='moreResults'))return boundary;
  }
  if(old && !old.detail && (first || latest<0)){
    const control=actions.findIndex(action=>action.action===old.action && !action.disabled);
    if(control>=0)return control;
  }
  const id=old?.detail?.id ?? anchorId;
  if(id!=null){
    const row=actions.findIndex(action=>action.detail && action.detail.id>=id);
    if(row>=0)return row;
  }
  return latest>=0 ? latest : 0;
}
