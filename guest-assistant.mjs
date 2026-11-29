import {AppError} from './telegram.mjs';
import {reminderCommand} from './reminders.mjs';
import {checkTime,localClock} from './local-clock.mjs';
import {digestClock,digestText} from './digest.mjs';
import {assistantIdentity,assistantUsername} from './src/assistant-identity.js';
import {readJpeg} from './assistant-photo.mjs';

export function guestAssistantState(){
  return {linked:true,ai:true,contextAfter:1,reminders:new Map(),quiet:{bot:88,enabled:false,start:'22:00',end:'08:00',zone:'UTC'}};
}
const invalid=()=>new AppError(400,'Проверь настройки ассистента.');
const copy={
  ru:['Память диалога очищена.','Ассистент включён.','Ответы ИИ отключены. Отправь /ai_on, чтобы включить их.','Вопрос и историю диалога обрабатывает внешний ИИ-сервис. Для напоминания отправь /remind 1m и текст.'],
  en:['Conversation memory cleared.','Assistant enabled.','AI replies are off. Send /ai_on to enable them.','An external AI service processes your question and chat history. Send /remind 1m followed by your reminder.'],
  fr:['Mémoire de la conversation effacée.','Assistant activé.','Les réponses IA sont désactivées. Envoie /ai_on pour les activer.','Un service d’IA externe traite ta question et l’historique de la conversation. Envoie /remind 1m suivi de ton rappel.'],
};
export function assistantCommand(w,text,id,lang){
  const a=w.assistant,command=text.trim().toLowerCase(),strings=copy[lang];
  if(command==='/start' || command==='/help')return strings[3];
  if(command==='/forget' || command==='/ai_off'){a.contextAfter=id+1;if(command==='/ai_off')a.ai=false;return strings[command==='/forget'?0:2];}
  if(command==='/ai_on'){a.ai=true;return strings[1];}
  const list=a.reminders;
  const reminder=reminderCommand({text,message_id:id,date:Math.floor(Date.now()/1000)},{
    reminders:()=>[...list.values()].sort((a,b)=>a.due-b.due),
    cancelReminder:(_b,_o,key)=>list.delete(key),
    scheduleReminder:(_b,_o,source,value)=>{
      if(list.size>=32)throw new AppError(409,'В демо можно сохранить до 32 напоминаний.');
      list.set(source,{...value,source,status:'pending'});
    },
  },88,w.account.id,lang);
  return reminder ?? (a.ai?null:strings[2]);
}
export function deliverGuestEvents(w){
  if(!w.assistant.linked)return;
  const rows=w.messages.get('88'),peer=w.entry('88').row;
  function push(text){
    if(rows.length>=100)return false;
    rows.push({id:w.nextId('88'),date:Math.floor(Date.now()/1000),out:false,sender:peer.name,text,entities:[],buttons:[],canReact:true});
    w.revision++;return true;
  }
  for(const [id,r] of w.assistant.reminders)if(r.due<=Date.now() && push('⏰ '+r.text))w.assistant.reminders.delete(id);
  for(const list of w.lists.values())if(list.enabled){
    const {day,due}=digestClock(list.time,list.zone);
    if(due && list.lastDay!==day && push(digestText(w.counters(null,list.chats),list.language,list.name)))list.lastDay=day;
  }
}
export async function guestAssistantSettings(w,path,post,req,params,body){
  const a=w.assistant,peer=w.entry('88').row;
  const status=()=>({enabled:true,online:true,editableIdentity:true,usernameLookup:true,conversationEnabled:a.linked && a.ai,
    ...(a.linked?{username:peer.username,botId:88}:a.pending?{pending:{suggestion:'studio_assistant_bot',displayName:peer.name}}:{})});
  if(path==='/assistant/quiet-hours'){
    if(!a.linked)throw invalid();
    if(post){
      const {bot,enabled,start,end,zone}=await body();checkTime(start);checkTime(end);localClock(zone);
      if(bot!==88 || start===end || typeof enabled!=='boolean')throw invalid();
      a.quiet={bot,enabled,start,end,zone};
    }
    return a.quiet;
  }
  if(path==='/assistant/photo' && post){
    if(!a.linked || params.get('bot')!=='88')throw invalid();
    const photo=await readJpeg(req);
    if(!a.linked)throw invalid();
    a.photo=Buffer.from(await photo.arrayBuffer());peer.photo=String(++w.revision);
    return {bot:88,photoId:peer.photo};
  }
  if(path==='/assistant/capacity')return {owned:Number(a.linked),limit:1};
  if(path==='/assistant/username' && post){
    const {username}=await body(),name=assistantUsername(username);
    return {availability:!name?'invalid':w.chats.some(c=>c.id!=='88' && c.username===name.toLowerCase())?'occupied':'available'};
  }
  if(path==='/assistant'){
    if(post){
      const {action,profile}=await body();
      if(action==='revoke'){
        if(w.working)throw new AppError(409,'Дождись ответа ассистента.');
        a.linked=false;a.pending=false;a.photo=null;a.ai=false;a.reminders.clear();a.contextAfter=w.messages.get('88').at(-1)?.id || 1;
        delete peer.photo;for(const list of w.lists.values())list.enabled=false;
      }else if(action==='prepare' && !a.linked)a.pending=true;
      else if(action==='create' && !a.linked){
        const p=assistantIdentity(profile);
        if(p.error || !a.pending || w.chats.some(c=>c!==peer && c.username===p.username?.toLowerCase()))throw invalid();
        peer.name=p.name;peer.username=p.username.toLowerCase();a.linked=true;a.ai=true;a.pending=false;
      }else if(!['open','prepare','create','check'].includes(action))throw invalid();
      w.revision++;
    }
    return status();
  }
  throw invalid();
}

