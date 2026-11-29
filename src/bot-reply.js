// A keyboard can outlive the window of recent messages. Carry it across overlapping
// snapshots, but discard it if a gap could conceal a removal or a replacement.
export function replyKeyboardSnapshot(page, previous) {
  const {messages}=page;
  const first=messages[0]?.id, last=messages.at(-1)?.id;
  const markup=messages.findLast(message=>!message.out && ['reply','hide','force'].includes(message.keyboard));
  let keyboard=null;
  if(markup?.keyboard==='reply' && markup.buttons?.some(row=>row.length)){
    const {id,buttons,singleUse,persistent,inputPlaceholder,sender}=markup;
    keyboard={id,buttons,singleUse,persistent,inputPlaceholder,sender};
  }else if(!markup && page.more && previous?.keyboard && previous.keyboard.id<first && previous.last>=first){
    keyboard=previous.keyboard;
  }
  return {keyboard,last};
}

export function activeReplyKeyboard(state) {
  if(state.peer?.canSend===false || state.topic?.closed)return null;
  const scope=JSON.stringify([state.active,state.topic?.id || 0]);
  return state.replyKeyboards?.get(scope)?.keyboard ?? null;
}

// Telegram's selective markup is filtered by the server. Only a fresh, unanswered
// prompt in the active chat or topic should change the default composer.
export function pendingBotReply(state) {
  const peer = state.peer;
  if (state.view.name !== 'feed' || !state.chatDirectory || !peer?.canSend ||
      !['bot', 'group'].includes(peer.kind) || state.topic?.closed || state.catchup) return null;
  const rows = state.latestHistory?.messages ?? state.messages;
  if (!rows || !Number.isSafeInteger(state.botReplyAfter)) return null;
  const scope = JSON.stringify([state.active, state.topic?.id || 0]);
  const after = Math.max(state.botReplyAfter, state.dismissedBotReplies?.get(scope) || 0);
  let request = null;
  for (const message of rows) {
    if (message.id <= after) continue;
    if (message.out) {
      if (request && (message.replyId === request.id || peer.kind === 'bot')) request = null;
    } else if (message.keyboard === 'force') request = message;
    else if (message.keyboard === 'reply' || message.keyboard === 'hide') request = null;
  }
  return request;
}
