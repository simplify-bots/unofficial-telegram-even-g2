import {Api,utils} from 'teleproto';

const activityByAction={
  SendMessageTypingAction:'typing',
  SendMessageRecordAudioAction:'voice',
  SendMessageRecordRoundAction:'round',
  SendMessageRecordVideoAction:'video',
  SendMessageUploadAudioAction:'audioUpload',
  SendMessageUploadPhotoAction:'photoUpload',
  SendMessageUploadVideoAction:'videoUpload',
  SendMessageUploadRoundAction:'videoUpload',
  SendMessageUploadDocumentAction:'fileUpload',
  SendMessageChooseStickerAction:'sticker',
  SendMessageCancelAction:'cancel',
};
const outgoingActions={typing:Api.SendMessageTypingAction,voice:Api.SendMessageRecordAudioAction,cancel:Api.SendMessageCancelAction};
export const typingUpdates=[Api.UpdateUserTyping,Api.UpdateChatUserTyping,Api.UpdateChannelUserTyping];
const scopeKey=(peer,topic)=>peer+':'+(topic>1?topic:0);
const peerId=peer=>String(utils.getPeerId(peer));

export class TypingActivity {
  entries=new Map();

  update(update,owner,now=Date.now()){
    const kind=activityByAction[update.action?.className];
    if(!kind)return;
    let peer;
    if(update instanceof Api.UpdateUserTyping)peer=new Api.PeerUser({userId:update.userId});
    else if(update instanceof Api.UpdateChatUserTyping)peer=new Api.PeerChat({chatId:update.chatId});
    else if(update instanceof Api.UpdateChannelUserTyping)peer=new Api.PeerChannel({channelId:update.channelId});
    else return;

    const scope=scopeKey(peerId(peer),update.topMsgId);
    const actor=peerId(update.fromId || peer);
    if(actor===String(owner))return;
    this.prune(now);
    const key=scope+'/'+actor;
    this.entries.delete(key);
    if(kind==='cancel')return;
    this.entries.set(key,{scope,actor,kind,expires:now+6000});
    if(this.entries.size>256)this.entries.delete(this.entries.keys().next().value);
  }

  prune(now){
    for(const [key,item] of this.entries)if(item.expires<=now)this.entries.delete(key);
  }

  visible(peer,topic,lookup,now=Date.now()){
    this.prune(now);
    const scope=scopeKey(peer,topic);
    const actors=[...this.entries.values()].filter(actor=>actor.scope===scope);
    if(!actors.length)return null;
    const first=actors[0];
    return {
      kind:first.kind,name:lookup?.(first.actor) || '',count:actors.length,
      allTyping:actors.every(actor=>actor.kind==='typing'),
      ttlMs:Math.min(...actors.map(actor=>actor.expires))-now,
    };
  }

  sent(peer,actor,topic){
    if(peer && actor)this.entries.delete(scopeKey(peer,topic)+'/'+actor);
  }
}

export async function publishTyping(client,entry,kind){
  if(!Object.hasOwn(outgoingActions,kind))throw Object.assign(Error('Действие недоступно.'),{status:400});
  if(entry.closed || ['channel','saved'].includes(entry.row?.kind))return false;
  if(kind==='typing' && !entry.row?.canSend || kind==='voice' && !entry.row?.canVoice)return false;
  return client.invoke(new Api.messages.SetTyping({
    peer:entry.peer,topMsgId:entry.topic>1?entry.topic:undefined,action:new outgoingActions[kind]({}),
  }));
}
