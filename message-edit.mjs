import {createHash} from 'node:crypto';
import {Api,utils} from 'teleproto';
import {AppError,serializeMessage,editKind} from './telegram.mjs';
import {scopedMessage} from './message-tools.mjs';

function assertEditable(entry,message){
  if(!editKind(message) || !(message.out || entry.row.kind==='saved' || entry.row.kind==='channel' && entry.row.canEditPosts))
    throw new AppError(403,'Это сообщение нельзя изменить.');
}
function version(message){
  const hash=createHash('sha256').update(message.message || '').update('\0'+String(message.editDate || 0));
  for(const e of message.entities || [])hash.update(e.getBytes());
  hash.update('\0'+String(message.media?.photo?.id || message.media?.document?.id || ''));
  return hash.digest('base64url');
}
export async function openEdit(client,entry,id){
  const message=await scopedMessage(client,entry,id);
  assertEditable(entry,message);
  const rights=await client.invoke(new Api.messages.GetMessageEditData({peer:entry.peer,id}));
  const kind=editKind(message);
  if(kind==='caption' && !rights.caption)throw new AppError(403,'Telegram запретил менять подпись.');
  return {id,text:message.message || '',kind,version:version(message)};
}

const styles=new Set(['MessageEntityBold','MessageEntityItalic','MessageEntityUnderline','MessageEntityStrike','MessageEntitySpoiler',
  'MessageEntityBlockquote','MessageEntityCode','MessageEntityPre']);
const validBoundary=(text,index)=>Number.isInteger(index) && index>=0 && index<=text.length &&
  !(index>0 && /[\uD800-\uDBFF]/u.test(text.charAt(index-1)) && /[\uDC00-\uDFFF]/u.test(text.charAt(index)));

export function revisedEntities(message,steps,finalText){
  if(!Array.isArray(steps) || steps.length>8192)throw new AppError(400,'Некорректная последовательность правок.');
  let text=message.message || '';
  let spans=(message.entities || []).map(entity=>({entity,start:entity.offset,end:entity.offset+entity.length}));
  for(const step of steps){
    const {start,end,insert}=step || {};
    if(typeof insert!=='string' || !insert.isWellFormed() || !validBoundary(text,start) || !validBoundary(text,end) ||
       end<start || text.length+insert.length-(end-start)>4096)throw new AppError(400,'Некорректная позиция правки.');
    const delta=insert.length-(end-start);
    for(const span of spans){
      if(span.end<=start)continue;
      if(span.start>=end){span.start+=delta;span.end+=delta;continue;}
      // Special entities (custom emoji, links and mentions) only survive if their original text survives.
      if(!styles.has(span.entity.className)){span.end=span.start;continue;}
      const newStart=span.start<start?span.start:start;
      const newEnd=span.end>end?span.end+delta:start+insert.length;
      span.start=newStart;span.end=newEnd;
    }
    spans=spans.filter(span=>span.end>span.start);
    text=text.slice(0,start)+insert+text.slice(end);
  }
  if(text!==finalText)throw new AppError(400,'Текст не совпадает с правками.');
  return spans.map(({entity,start,end})=>new entity.constructor({...entity,offset:start,length:end-start}));
}

export async function saveEdit(client,entry,input){
  const {id,text,steps,version:expected}=input;
  if(typeof text!=='string' || text.length>4096 || !text.isWellFormed() || typeof expected!=='string' || !/^[\w-]{43}$/u.test(expected))
    throw new AppError(400,'Проверь длину и содержимое сообщения.');
  const run=async()=>{
    const old=await scopedMessage(client,entry,id);
    assertEditable(entry,old);
    if(!text.trim() && editKind(old)!=='caption')throw new AppError(400,'Сообщение не может быть пустым.');
    if((old.message || '')===text)return {message:serializeMessage(old)};
    const conflict=()=>new AppError(409,'Сообщение изменилось на другом устройстве.');
    if(version(old)!==expected)throw conflict();
    const entities=revisedEntities(old,steps,text);
    for(let i=0;i<entities.length;i++){
      const e=entities[i];
      if(e instanceof Api.MessageEntityMentionName)entities[i]=new Api.InputMessageEntityMentionName({
        offset:e.offset,length:e.length,userId:utils.getInputUser(await client.getInputEntity(e.userId))});
    }
    try{
      await client.invoke(new Api.messages.EditMessage({peer:entry.peer,id,message:text,entities,noWebpage:!(old.media instanceof Api.MessageMediaWebPage),
        invertMedia:!!old.invertMedia}));
    }catch(error){if(error.errorMessage!=='MESSAGE_NOT_MODIFIED')throw error;}
    const saved=await scopedMessage(client,entry,id);
    if((saved.message || '')!==text)throw conflict();
    return {message:serializeMessage(saved)};
  };
  const pending=(entry.editWrite || Promise.resolve()).then(run);
  entry.editWrite=pending.catch(()=>{});
  return pending;
}
