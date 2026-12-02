import {Api,utils} from 'teleproto';
import {AppError} from './app-error.js';
import {reactionKey,reactionSummary} from './telegram-message-parts.js';

const catalogByClient = new WeakMap();
async function catalog(client) {
  const previous = catalogByClient.get(client);
  if (previous?.expires > Date.now()) return previous.promise;
  const promise = Promise.all([client.invoke(new Api.messages.GetAvailableReactions({hash:0})),
    client.invoke(new Api.help.GetAppConfig({hash:0})),client.getMe()]).then(([available,settings,owner])=>{
    const values = new Map((settings.config?.value || []).map(pair=>[pair.key,pair.value?.value]));
    const limit = name => Number.isInteger(values.get(name)) && values.get(name)>0 ? values.get(name) : null;
    return {standard:available.reactions.filter(r=>!r.inactive && (!r.premium || owner.premium)).map(r=>r.reaction),
      titles:new Map(available.reactions.map(r=>[r.reaction,r.title])),premium:!!owner.premium,
      maxChosen:limit(owner.premium?'reactions_user_max_premium':'reactions_user_max_default') || 1,
      maxDistinct:limit('reactions_uniq_max') || 11};
  });
  catalogByClient.set(client,{promise,expires:Date.now()+300_000});
  try { return await promise; }
  catch(error) { if(catalogByClient.get(client)?.promise===promise)catalogByClient.delete(client); throw error; }
}

async function policy(client,entry,fresh) {
  const {entity}=entry;
  if(entity instanceof Api.User) return {availableReactions:new Api.ChatReactionsAll({allowCustom:true})};
  if(!fresh && entry.reactionPolicy?.expires>Date.now())return entry.reactionPolicy.value;
  const result=await client.invoke(entity instanceof Api.Chat ? new Api.messages.GetFullChat({chatId:entity.id})
    : new Api.channels.GetFullChannel({channel:utils.getInputChannel(entity)}));
  entry.reactionPolicy={expires:Date.now()+30000,value:{availableReactions:result.fullChat.availableReactions,reactionsLimit:result.fullChat.reactionsLimit}};
  return entry.reactionPolicy.value;
}

export function createTelegramReactions({emojiAlternatives,albumMessages,scopedMessage}){
  async function reactionMessage(client,entry,id) {
    const target=await scopedMessage(client,entry,id);
    if(!target.groupedId)return target;
    const [first]=await albumMessages(client,entry,target);
    return first && first.id!==id ? scopedMessage(client,entry,first.id) : target;
  }

  async function recentReactions(client) {
    let timer;
    try{
      const result=await Promise.race([client.invoke(new Api.messages.GetRecentReactions({limit:30,hash:0n})),
        new Promise(resolve=>{timer=setTimeout(resolve,1200);})]);
      return (result?.reactions || []).map(reactionKey).filter(Boolean);
    }catch{return [];}
    finally{clearTimeout(timer);}
  }

  async function choices(client,entry,id,{includeRecent=false,candidate,freshPolicy=false}={}) {
    const message=await reactionMessage(client,entry,id);
    if (entry.row.kind==='saved' || (!(message instanceof Api.Message) && !message.reactionsArePossible)) {
      throw new AppError(400,'Для этого сообщения реакции недоступны.');
    }
    const [list,chat,recent]=await Promise.all([catalog(client),policy(client,entry,freshPolicy),includeRecent?recentReactions(client):[]]);
    const current=message.reactions?.results || [];
    const chosen=current.filter(r=>reactionKey(r.reaction) && Number.isInteger(r.chosenOrder)).sort((a,b)=>a.chosenOrder-b.chosenOrder);
    const previous=chosen.map(r=>reactionKey(r.reaction));
    const existing=new Set(current.filter(r=>r.count>0).map(r=>reactionKey(r.reaction)).filter(Boolean));
    const allowed=chat.availableReactions;
    const permitted=allowed instanceof Api.ChatReactionsAll ? list.standard
      : allowed instanceof Api.ChatReactionsSome ? allowed.reactions.map(reactionKey).filter(k=>k && (k.startsWith('custom:') || list.standard.includes(k))) : [];
    const max=chat.reactionsLimit || list.maxDistinct;
    const available=new Set(permitted);
    const customAllowed=allowed instanceof Api.ChatReactionsAll && !!allowed.allowCustom;
    const packRestriction=existing.size>=max?'limit':!list.premium?'premium':null;
    if(customAllowed){
      // Anyone may join a custom reaction already on this message. Starting one requires Premium.
      for(const key of list.premium?[...existing,...recent,candidate]:existing){
        if(/^custom:[1-9]\d{0,18}$/.test(key) && BigInt(key.slice(7))<=0x7fffffffffffffffn)available.add(key);
      }
    }
    const ranked=new Set([...previous,...recent.filter(key=>available.has(key)),...available]);
    const options=[...ranked].filter(key=>previous.includes(key) || existing.has(key) || existing.size<max);
    return {message,chosen,previous,options,recent,titles:list.titles,maxChosen:list.maxChosen,
      canBrowseCustom:customAllowed,packRestriction:customAllowed?packRestriction:null};
  }

  async function reactionPicker(client,entry,id,{includeRecent=false}={}) {
    const {message,previous,options,recent,titles,canBrowseCustom,packRestriction}=await choices(client,entry,id,{includeRecent});
    const ids=options.filter(k=>k.startsWith('custom:')).map(k=>k.slice(7));
    const alt=await emojiAlternatives(client,ids).catch(()=>new Map());
    const summary=reactionSummary(message);
    const items=options.map(key=>{
      const label=key.startsWith('custom:')?alt.get(key.slice(7)) || '✧':key;
      return {key,label,title:titles.get(label),recent:recent.includes(key),chosen:previous.includes(key),
        count:summary.find(r=>r.key===key)?.count || 0};
    });
    return {id:message.id,previous,summary,canBrowseCustom,packRestriction,options:items};
  }

  async function setReaction(client,entry,{id,key,selected,previous,fromPicker}) {
    if(typeof key!=='string' || key.length>100 || typeof selected!=='boolean' || !Array.isArray(previous) ||
      previous.length>100 || previous.some(k=>typeof k!=='string' || k.length>100)) throw new AppError(400,'Проверь выбранную реакцию.');
    const work=(entry.writingReaction || Promise.resolve()).then(async()=>{
      const live=await choices(client,entry,id,{candidate:key,freshPolicy:selected});
      if(live.previous.includes(key)===selected) return {id:live.message.id,summary:reactionSummary(live.message)};
      if(JSON.stringify(previous)!==JSON.stringify(live.previous)) throw new AppError(409,'Реакции изменились. Открой выбор ещё раз.');
      if(!live.options.includes(key)){
        if(key.startsWith('custom:') && live.packRestriction==='premium')throw new AppError(403,'Для этой реакции нужен Telegram Premium.');
        if(live.packRestriction==='limit')throw new AppError(403,'Достигнут лимит разных реакций. Выбери реакцию, которая уже есть под сообщением.');
        throw new AppError(403,'Эта реакция недоступна в чате.');
      }
      const kept=live.chosen.map(r=>r.reaction).filter(r=>reactionKey(r)!==key);
      if(selected) kept.push(key.startsWith('custom:')?new Api.ReactionCustomEmoji({documentId:BigInt(key.slice(7))}):new Api.ReactionEmoji({emoticon:key}));
      let reply;
      try{
        reply=await client.invoke(new Api.messages.SendReaction({peer:entry.peer,msgId:live.message.id,reaction:kept.slice(-live.maxChosen),
          addToRecent:(fromPicker===true && selected) || undefined}));
      }catch(error){
        switch(error.errorMessage){
          case 'REACTION_INVALID':case 'REACTION_EMPTY':case 'DOCUMENT_INVALID':
            throw new AppError(400,'Telegram отклонил этот эмодзи. Выбери другую реакцию.');
          case 'PREMIUM_ACCOUNT_REQUIRED':throw new AppError(403,'Для этой реакции нужен Telegram Premium.');
          case 'REACTIONS_TOO_MANY':throw new AppError(409,'Достигнут лимит разных реакций. Выбери реакцию, которая уже есть под сообщением.');
          case 'CUSTOM_REACTIONS_TOO_MANY':throw new AppError(409,'Достигнут лимит эмодзи из наборов. Сними одну из своих реакций.');
          case 'CHAT_WRITE_FORBIDDEN':case 'USER_BANNED_IN_CHANNEL':
            throw new AppError(403,'В этом чате ты не можешь ставить реакции.');
          case 'MSG_ID_INVALID':case 'MESSAGE_ID_INVALID':throw new AppError(404,'Сообщение больше недоступно в этой переписке.');
          case 'MESSAGE_NOT_MODIFIED':break;
          default:throw error;
        }
      }
      const updates=reply?.updates || (reply?.update?[reply.update]:[]);
      const acknowledged=updates.findLast(u=>u instanceof Api.UpdateMessageReactions && u.msgId===live.message.id &&
        u.peer && utils.getPeerId(u.peer)===entry.row.id && u.reactions && !u.reactions.min);
      return {id:live.message.id,summary:reactionSummary(acknowledged || await scopedMessage(client,entry,live.message.id))};
    });
    entry.writingReaction=work.catch(()=>{});
    return work;
  }

  async function reactionAuthors(client,entry,id,offset) {
    if(offset!=null && (typeof offset!=='string' || offset.length>1024))throw new AppError(400,'Некорректная позиция в истории.');
    const hidden=()=>new AppError(403,'Telegram скрывает список участников для этого сообщения.');
    if(['saved','channel'].includes(entry.row.kind))throw hidden();
    const message=await reactionMessage(client,entry,id);
    if(!message.reactions?.canSeeList || message.reactions.reactionsAsTags)throw hidden();
    let page;
    try {
      page=await client.invoke(new Api.messages.GetMessageReactionsList({peer:entry.peer,id:message.id,offset:offset || undefined,limit:30}));
    } catch(error) {
      if(error.errorMessage==='BROADCAST_FORBIDDEN')throw hidden();
      if(error.errorMessage==='MSG_ID_INVALID')throw new AppError(404,'Сообщение больше недоступно в этой переписке.');
      throw error;
    }
    const entities=new Map([...page.users,...page.chats].map(peer=>[utils.getPeerId(peer),peer]));
    const keys=page.reactions.flatMap(r=>r.reaction instanceof Api.ReactionCustomEmoji?[String(r.reaction.documentId)]:[]);
    const alternatives=keys.length?await emojiAlternatives(client,keys).catch(()=>new Map()):new Map();
    const items=[];
    for(const row of page.reactions){
      const key=reactionKey(row.reaction);
      if(!key)continue;
      const id=utils.getPeerId(row.peerId),peer=entities.get(id);
      const name=peer && utils.getDisplayName(peer);
      const available=!!name && !peer.deleted && !/Forbidden|Empty/.test(peer.className);
      items.push({id,name:name || '',own:!!peer?.self,available,photo:available?peer.photo?.photoId?.toString():undefined,
        date:row.date,key,label:row.reaction.emoticon || alternatives.get(key.slice(7)) || '✧'});
    }
    const complete=!page.reactions.length || !offset && page.reactions.length>=page.count;
    return {items,total:page.count,next:!complete && page.nextOffset && page.nextOffset!==offset?page.nextOffset:null};
  }
  return {reactionPicker,setReaction,reactionAuthors};
}
