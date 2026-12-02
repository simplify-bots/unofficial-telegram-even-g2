import {Api} from 'teleproto';
import {AppError} from './app-error.js';
import {reactionKey,reactionSummary} from './telegram-message-parts.js';
import {inputSource,requireSaved} from './telegram-saved.js';

const self=new Api.InputPeerSelf();
const emojiSegments=new Intl.Segmenter(undefined,{granularity:'grapheme'});
const invalid=()=>new AppError(400,'Выбери метку Избранного.');
export function tagReaction(key){
  if(typeof key!=='string' || !key || key.length>64)throw invalid();
  if(/^custom:[1-9]\d{0,18}$/.test(key) && BigInt(key.slice(7))<=9223372036854775807n)
    return new Api.ReactionCustomEmoji({documentId:BigInt(key.slice(7))});
  if(emojiSegments.segment(key).containing(0)?.segment===key && /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(key))return new Api.ReactionEmoji({emoticon:key});
  throw invalid();
}

async function describeOptions(client,options){
  const ids=options.filter(tag=>tag.key.startsWith('custom:')).map(tag=>BigInt(tag.key.slice(7)));
  const docs=ids.length ? await client.getCustomEmojiDocuments(ids).catch(()=>[]) : [];
  const alt=new Map(docs.map(doc=>['custom:'+String(doc.id),doc.attributes?.find(a=>a instanceof Api.DocumentAttributeCustomEmoji)?.alt]));
  return options.map(option=>({...option,emoji:option.key.startsWith('custom:') ? alt.get(option.key) || '✧' : option.key}));
}

function tagsOf(message){
  const old=message.reactions?.results || [];
  const legacy=old.length>0 && !message.reactions.reactionsAsTags;
  const chosen=legacy?[]:old.filter(r=>reactionKey(r.reaction)).sort((a,b)=>(a.chosenOrder ?? 0)-(b.chosenOrder ?? 0));
  return {legacy,chosen,previous:chosen.map(r=>reactionKey(r.reaction))};
}

export function createSavedTagOperations(scopedMessage){
  async function savedTags(client,entry,{id,source}={}){
    requireSaved(entry);
    const peer=source ? await inputSource(client,source,entry.row.id) : undefined;
    const [me,index,defaults,message]=await Promise.all([client.getMe(),client.invoke(new Api.messages.GetSavedReactionTags({hash:0n,peer:id?undefined:peer})),
      id ? client.invoke(new Api.messages.GetDefaultTagReactions({hash:0n})) : null,id ? scopedMessage(client,entry,id) : null]);
    const {previous,legacy}=tagsOf(message || {});
    const found=new Map();
    for(const item of [...(index.tags || [])].sort((a,b)=>b.count-a.count)){
      const key=reactionKey(item.reaction);
      if(key)found.set(key,{key,title:item.title || '',count:item.count});
    }
    for(const key of [...(defaults?.reactions || []).map(reactionKey),...previous])if(key && !found.has(key))found.set(key,{key,title:'',count:0});
    return {premium:!!me.premium,id,legacy,previous,options:await describeOptions(client,[...found.values()])};
  }

  async function changeSavedTag(client,entry,input){
    requireSaved(entry);
    const reaction=tagReaction(input.key);
    const work=(entry.writingSavedTag || Promise.resolve()).then(async()=>{
      if(!(await client.getMe()).premium)throw new AppError(403,'Для изменения меток нужен Telegram Premium.');
      if(input.action==='rename'){
        if(typeof input.title!=='string' || typeof input.previousTitle!=='string' || [...input.title].length>12 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(input.title))
          throw new AppError(400,'Название метки может содержать до 12 символов.');
        const index=await client.invoke(new Api.messages.GetSavedReactionTags({hash:0n}));
        const tag=index.tags?.find(item=>reactionKey(item.reaction)===input.key);
        if(!tag)throw invalid();
        const name=input.title.trim();
        if((tag.title || '')===name)return {};
        if((tag.title || '')!==input.previousTitle)throw new AppError(409,'Метки изменились. Открой их ещё раз.');
        await client.invoke(new Api.messages.UpdateSavedReactionTag({reaction,title:name || undefined}));return {};
      }
      if(input.action!=='toggle' || !Array.isArray(input.previous) || input.previous.some(k=>typeof k!=='string') || typeof input.selected!=='boolean')throw invalid();
      const message=await scopedMessage(client,entry,input.id),live=tagsOf(message);
      if(!(message instanceof Api.Message) || live.legacy)throw new AppError(409,'В сообщении сохранены старые реакции.');
      if(live.previous.includes(input.key)!==input.selected){
        if(live.previous.length!==input.previous.length || live.previous.some(k=>!input.previous.includes(k)))throw new AppError(409,'Метки изменились. Открой их ещё раз.');
        const keep=live.chosen.map(item=>item.reaction).filter(r=>reactionKey(r)!==input.key);
        if(input.selected)keep.push(reaction);
        await client.invoke(new Api.messages.SendReaction({peer:self,msgId:input.id,reaction:keep}));
      }
      const result=await scopedMessage(client,entry,input.id);
      return {summary:reactionSummary(result),asTags:!!result.reactions?.reactionsAsTags};
    });
    entry.writingSavedTag=work.catch(()=>{});return work;
  }
  return {savedTags,changeSavedTag};
}
