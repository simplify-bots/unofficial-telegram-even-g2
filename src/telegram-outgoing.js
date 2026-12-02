import {Api,utils} from 'teleproto';
import {AppError} from './app-error.js';
import {sendEmojiEntities} from './telegram-emoji.js';

// Telegram expects an InputUser for named mentions.
export async function outgoingEntities(client,entry,text,emoji,mentions=[]) {
  const entities=await sendEmojiEntities(client,entry,text,emoji);
  if(!Array.isArray(mentions) || mentions.length>text.length)throw new AppError(400,'Проверь упоминание.');
  const resolved=new Map();
  for(const r of mentions){
    if(!r || !Number.isInteger(r.offset) || !Number.isInteger(r.length) || r.offset<0 || r.length<1 || r.offset+r.length>text.length)
      throw new AppError(400,'Проверь упоминание.');
    const label=text.slice(r.offset,r.offset+r.length);
    if(!label.isWellFormed() || !label.trim() || /[\r\n]/.test(label))throw new AppError(400,'Проверь упоминание.');
    if(r.userId===undefined){
      if(!/^@[a-z][a-z0-9_]{0,31}$/i.test(label))throw new AppError(400,'Проверь упоминание.');
      entities.push(new Api.MessageEntityMention({offset:r.offset,length:r.length}));
    }else{
      if(typeof r.userId!=='string' || !/^[1-9]\d{0,18}$/.test(r.userId) || BigInt(r.userId)>9223372036854775807n)
        throw new AppError(400,'Проверь упоминание.');
      if(!resolved.has(r.userId)){
        try{resolved.set(r.userId,utils.getInputUser(await client.getInputEntity(new Api.PeerUser({userId:BigInt(r.userId)}))));}
        catch(error){
          if(error.code>=500 || error.seconds)throw error;
          throw new AppError(422,'Не удалось открыть участника. Выбери его ещё раз.');
        }
      }
      entities.push(new Api.InputMessageEntityMentionName({offset:r.offset,length:r.length,userId:resolved.get(r.userId)}));
    }
  }
  entities.sort((a,b)=>a.offset-b.offset);
  if(entities.some((e,i)=>i && entities[i-1].offset+entities[i-1].length>e.offset))throw new AppError(400,'Проверь упоминание.');
  return entities;
}
