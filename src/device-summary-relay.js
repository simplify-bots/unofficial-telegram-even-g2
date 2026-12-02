import {AppError} from './app-error.js';
import {catchUpMessageLimit} from './catch-up-ranges.js';

export const deviceSummaryPath='/api/guest/device-summary';
export const deviceSummaryLimit=384*1024;
export const openRouterMode=owner=>'even-openrouter-mode-v1:'+owner;
const badSummary=()=>new AppError(400,'Проверь данные для сводки.');

export function summaryPayload({window,viewer,discussions,minutes,language,zone,detail,channel}){
  const ids=new Map(window.rows.map((row,index)=>[row.id,index+1]));
  const authors=new Map();
  const rows=window.rows.map(row=>{
    const mine=viewer!=null && row.author!=null && row.author===viewer;
    if(!mine && row.author!=null && !authors.has(row.author))authors.set(row.author,authors.size+1);
    return {id:ids.get(row.id),date:row.date,author:mine?'reader':authors.get(row.author),replyId:ids.get(row.replyId),
      discussion:row.discussion,publishedAsChannel:!!row.publishedAsChannel,
      text:row.text || '',audio:row.audio && {text:row.audio.text || ''}};
  });
  return {rows,discussions,minutes,language,zone,detail,channel:!!channel,partial:!!window.partial};
}

export function validateSummaryPayload(input){
  const {rows,channel,partial,discussions}=input || {};
  if(typeof channel!=='boolean' || typeof partial!=='boolean' || !Array.isArray(rows) || !rows.length || rows.length>catchUpMessageLimit ||
    (discussions!==undefined && (!Array.isArray(discussions) || !discussions.length || discussions.length>12)))throw badSummary();
  const ids=new Set(),chats=new Map();
  const smallNumber=value=>Number.isSafeInteger(value) && value>=0 && value<=2147483647;
  for(const chat of discussions || []){
    if(!chat || !smallNumber(chat.chat) || chat.chat===0 || chats.has(chat.chat) || typeof chat.title!=='string' || chat.title.length>128)
      throw badSummary();
    const {unread,mentions,reactions,marked}=chat;
    if(![unread,mentions,reactions].every(smallNumber) || typeof marked!=='boolean')throw badSummary();
    chats.set(chat.chat,{chat:chat.chat,title:chat.title,unread,mentions,reactions,marked});
  }
  const clean=rows.map(row=>{
    if(!row || !smallNumber(row.id) || !row.id || ids.has(row.id) || !smallNumber(row.date) ||
      typeof row.text!=='string' || row.text.length>4096 || (row.audio!==undefined &&
        (typeof row.audio?.text!=='string' || row.audio.text.length>8192)) ||
      (row.author!==undefined && row.author!=='reader' && !smallNumber(row.author)) ||
      (row.replyId!==undefined && !smallNumber(row.replyId)) ||
      (chats.size?!chats.has(row.discussion):row.discussion!==undefined) || typeof row.publishedAsChannel!=='boolean')throw badSummary();
    ids.add(row.id);
    const {id,date,text,author,discussion,replyId,publishedAsChannel}=row;
    return {id,date,text,author,discussion,replyId,publishedAsChannel,...(row.audio && {audio:{text:row.audio.text}})};
  });
  return {window:{rows:clean,partial},viewer:'reader',channel,...(chats.size && {discussions:[...chats.values()]})};
}

export async function hostedDeviceSummary(relay,args){
  if(!await args.authorize())throw new AppError(403,'AI-анализ этого чата недоступен при действующих ограничениях.');
  const body=JSON.stringify(summaryPayload(args));
  if(new TextEncoder().encode(body).length>deviceSummaryLimit)throw new AppError(413,'Слишком много текста. Выбери меньший охват.');
  const response=await relay(deviceSummaryPath,{body,headers:{'Content-Type':'application/json'},signal:args.signal});
  const payload=await response.json().catch(()=>null);
  args.signal?.throwIfAborted();
  if(!response.ok || !payload)throw new AppError(response.ok?502:response.status,payload?.error || 'Не удалось подготовить AI-выжимку. Повтори запрос.');
  return payload;
}
