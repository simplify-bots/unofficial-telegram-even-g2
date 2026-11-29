import {setTimeout as delay} from 'node:timers/promises';
import {botApi, downloadBotVoice, managerKey} from './bot-api.mjs';
import {assistantStore, lockAssistantManager} from './assistant-store.mjs';
import {askAssistant} from './openrouter.mjs';
import {transcribeAudio} from './dictation.mjs';
import {studioBrief,studioSource} from './studio-brief.mjs';
import {reminderCommand,deliverReminder} from './reminders.mjs';
import {assistantLanguage,syncAssistantMenu} from './assistant-menu.mjs';
import {demoLimitMessages} from './src/demo-allowance.js';

const replies={
  ru:{
    aiQuota:demoLimitMessages.openrouter.ru,voiceQuota:demoLimitMessages.deepgram.ru,
    manager:'Открой приложение для Even G2 и выбери «Создать личного бота» под своим аккаунтом.',
    intro:'Я твой личный помощник для очков. Отправь /ai_on, чтобы общаться текстом и голосом. Голосовые обрабатывает сервис распознавания речи, а ответы готовит внешний ИИ-сервис. Оба сервиса указаны на телефоне в разделе «Голос и ИИ». Для продолжения разговора я сохраняю последние четыре вопроса и ответа. /forget очищает память, /ai_off выключает ИИ. Твои напоминания — в /reminders, учебный пример — в /brief_demo.',
    forwarded:'Задай вопрос или команду своими словами. Пересланные сообщения остаются в Telegram.',
    on:'Можно писать или присылать голосовые. Голосовые обрабатывает сервис распознавания речи, а ответы готовит ИИ-сервис. Помню последние четыре вопроса и ответа. Очистить память — /forget.',off:'ИИ отключён, контекст очищен.',forgot:'Контекст очищен.',
    voiceOff:'Распознавание голосовых выключено. Напиши вопрос или включи распознавание речи на телефоне в разделе «Голос и ИИ».',
    voiceSize:'Telegram разрешает боту загружать до 20 МБ. Пришли запись по частям.',
    voiceLong:'В расшифровке больше 4096 символов. Раздели вопрос на несколько голосовых.',
    voiceDownload:'Не удалось загрузить голосовое из Telegram. Отправь его ещё раз или напиши вопрос.',
    voiceEmpty:'Не удалось разобрать слова. Запиши голосовое ещё раз или напиши вопрос.',
    voiceKey:'Проверь ключ для распознавания речи в разделе «Голос и ИИ» на телефоне или выбери ключ приложения.',
    voiceLimit:'Сервис распознавания исчерпал квоту или временно ограничил запросы. Можно написать вопрос текстом.',
    voiceError:'Сервис распознавания временно недоступен. Попробуй ещё раз или напиши вопрос.',
    timeout:'Модель не успела ответить. Попробуй ещё раз.',error:'Не удалось получить ответ от модели. Попробуй позже.',
    limited:'Лимит бесплатных ответов временно исчерпан. Попробуй позже.',
    access:'ИИ-сервис ограничил доступ для этого ключа. Проверь его в настройках телефона.',
    key:'Добавь ключ ИИ-сервиса в разделе «Голос и ИИ» на телефоне.'
  },
  en:{
    aiQuota:demoLimitMessages.openrouter.en,voiceQuota:demoLimitMessages.deepgram.en,
    manager:'Open the Even G2 app, sign in and choose Create my bot.',
    intro:'I’m your personal assistant for the glasses. Send /ai_on to chat by text or voice. A speech recognition service transcribes voice notes and an external AI service answers. Both services are listed under Voice & AI on your phone. I save the last four questions and answers so we can continue the conversation. Use /forget to clear my memory or /ai_off to turn AI off. See /reminders for your reminders or /brief_demo for a sample.',
    forwarded:'Please use your own words. Forwarded messages stay in Telegram.',
    on:'Send a text or a voice note. A speech recognition service transcribes voice notes and an AI service answers. I remember the last four questions and answers. Use /forget to clear my memory.',off:'AI is off and the context has been cleared.',forgot:'Conversation context cleared.',
    voiceOff:'Voice recognition is off. Type your question or enable speech recognition under Voice & AI on your phone.',
    voiceSize:'Telegram lets bots download up to 20 MB. Send the recording in shorter parts.',
    voiceLong:'The transcript exceeds 4096 characters. Split your question into shorter voice notes.',
    voiceDownload:'I couldn’t download that voice note from Telegram. Send it again or type your question.',
    voiceEmpty:'I couldn’t make out any words. Try recording again or type your question.',
    voiceKey:'Check your speech recognition key under Voice & AI on your phone or choose the app key.',
    voiceLimit:'Voice recognition reached its quota or rate limit. You can still type your question.',
    voiceError:'Voice recognition is temporarily unavailable. Try again or type your question.',
    timeout:'The model took too long. Please try again.',error:'The model could not answer. Please try again later.',
    limited:'The free request limit was reached. Please try again later.',
    access:'The AI service restricted access for this key. Check it in the phone app.',
    key:'Add your AI service key under Voice & AI in the phone app.'
  },
  fr:{
    aiQuota:demoLimitMessages.openrouter.fr,voiceQuota:demoLimitMessages.deepgram.fr,
    manager:'Ouvrez l’application Even G2, connectez-vous et choisissez de créer votre bot.',
    intro:'Je suis votre assistant personnel pour les lunettes. Envoyez /ai_on pour discuter par écrit ou par message vocal. Un service de reconnaissance vocale transcrit vos messages et un service d’IA externe vous répond. Les deux services sont indiqués dans Voix et IA sur votre téléphone. Je conserve les quatre dernières questions et réponses pour poursuivre la conversation. /forget efface ma mémoire et /ai_off désactive l’IA. Vos rappels sont dans /reminders et un exemple dans /brief_demo.',
    forwarded:'Posez votre question avec vos propres mots. Les messages transférés restent dans Telegram.',
    on:'Écrivez ou envoyez un message vocal. Un service de reconnaissance vocale transcrit vos messages et un service d’IA vous répond. Je garde les quatre dernières questions et réponses. /forget efface ma mémoire.',off:'L’IA est désactivée et le contexte a été effacé.',forgot:'Le contexte de la conversation a été effacé.',
    voiceOff:'La reconnaissance vocale est désactivée. Écrivez votre question ou activez la reconnaissance vocale dans Voix et IA sur votre téléphone.',
    voiceSize:'Telegram autorise les bots à télécharger jusqu’à 20 Mo. Envoyez le message vocal en plusieurs parties.',
    voiceLong:'La transcription dépasse 4096 caractères. Divisez votre question en plusieurs messages vocaux.',
    voiceDownload:'Impossible de télécharger ce message vocal depuis Telegram. Renvoyez-le ou écrivez votre question.',
    voiceEmpty:'Je n’ai pas compris les mots. Réessayez ou écrivez votre question.',
    voiceKey:'Vérifiez votre clé de reconnaissance vocale dans Voix et IA sur votre téléphone ou choisissez la clé de l’application.',
    voiceLimit:'Le quota ou la limite de requêtes du service vocal a été atteint. Vous pouvez écrire votre question.',
    voiceError:'La reconnaissance vocale est temporairement indisponible. Réessayez ou écrivez votre question.',
    timeout:'Le modèle a mis trop de temps à répondre. Réessayez.',error:'Le modèle n’a pas pu répondre. Réessayez plus tard.',
    limited:'La limite de requêtes gratuites est atteinte. Réessayez plus tard.',
    access:'Le service d’IA a restreint l’accès pour cette clé. Vérifiez-la sur le téléphone.',
    key:'Ajoutez votre clé du service d’IA dans Voix et IA sur le téléphone.'
  }
};

function modelError(error,copy){
  if(error?.demoService==='summaries' || error?.demoService==='shared')return demoLimitMessages[error.demoService][Object.keys(replies).find(lang=>replies[lang]===copy)];
  if(error?.demoService==='openrouter')return copy.aiQuota;
  if(error?.message==='Добавь личный API-ключ в настройках телефона.' || error?.message==='Ассистенту нужен ключ ИИ-сервиса. Проверь настройки на телефоне.')return copy.key;
  if(error?.name==='TimeoutError')return copy.timeout;
  if(error?.message?.startsWith('Лимит бесплатных'))return copy.limited;
  if(error?.message?.startsWith('ИИ-сервис ограничил'))return copy.access;
  return copy.error;
}

function speechError(error,copy){
  if(error?.demoService==='shared')return demoLimitMessages.shared[Object.keys(replies).find(lang=>replies[lang]===copy)];
  if(error?.demoService==='deepgram')return copy.voiceQuota;
  const message=error?.message || '';
  if(/не удалось распознать речь/.test(message))return copy.voiceEmpty;
  if(/ключ/i.test(message))return copy.voiceKey;
  if(/закончились средства|Слишком много запросов/.test(message))return copy.voiceLimit;
  return copy.voiceError;
}

async function voiceQuestion({voice,loadVoice,recognize,store,owner,current,signal,copy}){
  const off=()=>store.providers.mode(owner)==='off';
  if(off())return {notice:copy.voiceOff};
  let file;
  try{file=await loadVoice(voice,signal);}
  catch(error){return {notice:error.code==='voice_size'?copy.voiceSize:copy.voiceDownload};}
  if(!current() || off())return {notice:copy.voiceOff};
  try {
    const credentials=store.providers.credentials(owner,'deepgram','dictation');
    credentials.beforeSend=()=>{
      if(!current() || off() || store.providers.credentials(owner,'deepgram','dictation').key!==credentials.key)
        throw Error('Настройки изменились. Повтори расшифровку.');
    };
    const {text}=await recognize(file.bytes,file.type,signal,'auto',false,false,credentials);
    if(off())return {notice:copy.voiceOff};
    if(!text?.trim())return {notice:copy.voiceEmpty};
    return text.length>4096?{notice:copy.voiceLong}:{text};
  }catch(error){return {notice:off()?copy.voiceOff:speechError(error,copy)};}
}

export function personalAssistant({store, bot, owner, send, ask=askAssistant, loadVoice, recognize=transcribeAudio}) {
  // Owners who enabled the earlier text-only mode keep that in-memory mode until /ai_on.
  let legacyHistory=[],legacyRevision=0;
  const askForOwner=(text,context,options)=>ask(text,context,{...options,...store.providers.credentials(owner,'openrouter')});
  return async (update,signal)=>{
    const m=update.message;
    if ((!m?.text && !m?.voice?.file_id) || signal?.aborted || m.chat?.type!=='private' || m.chat.id!==owner || m.from?.id!==owner || m.from.is_bot || m.sender_chat) return;
    const binding=store.byBot(bot);
    if (binding?.owner!==owner) return;
    const language=assistantLanguage(m.from.language_code),copy=replies[language];
    const text=m.text?.trim() || '';
    const addressed=/^\/(\w+)@(\w+)(?:\s|$)/.exec(text);
    if(addressed && addressed[2].toLowerCase()!==binding.username?.toLowerCase())return;
    const forwarded = m.forward_origin || m.forward_from || m.forward_from_chat || m.forward_date || m.forward_sender_name || m.via_bot || m.is_automatic_forward;
    const reminder = text && !forwarded ? reminderCommand(m,store,bot,owner,language) : null;
    const command=text.split(/\s/,1)[0].split('@')[0].toLowerCase();
    const source=studioSource(command,language);
    let answer;
    if (forwarded || m.voice && m.has_protected_content) answer = copy.forwarded;
    else if (reminder !== null) answer = reminder;
    else if(command==='/brief_demo'){
      try{answer=await studioBrief(language,signal,(text,history,options)=>ask(text,history,{...options,...store.providers.summaryCredentials(owner)()}));}
      catch(error){answer=modelError(error,copy);}
    }else if(source)answer=source;
    else if(command==='/start' || command==='/help') answer=copy.intro;
    else if(command==='/ai_on') {
      legacyHistory=[];legacyRevision++;
      store.consent(owner,bot,true);answer=copy.on;
    } else if(command==='/ai_off' || command==='/forget') {
      legacyHistory=[];legacyRevision++;
      if(command==='/ai_off') store.consent(owner,bot,false);
      else store.forget(owner,bot);
      answer=command==='/ai_off'?copy.off:copy.forgot;
    } else if(!binding.consent || m.voice && !binding.conversation) answer=copy.intro;
    else {
      const {conversation}=binding, revision=legacyRevision;
      const current=()=>{
        const latest=store.byBot(bot);
        return !signal?.aborted && latest?.owner===owner && latest.consent && latest.conversation===conversation &&
          (conversation || revision===legacyRevision);
      };
      const sourceId=m.message_id ?? null;
      let turn=conversation && store.turn(conversation,sourceId);
      if(!turn){
        const input=m.voice?await voiceQuestion({voice:m.voice,loadVoice,recognize,store,owner,current,signal,copy}):{text};
        if(!current())return;
        answer=input.notice;
        if(!answer && m.voice && !input.text.startsWith('/'))answer=reminderCommand({...m,text:input.text},store,bot,owner,language);
        if(!answer){
          const history=conversation?store.history(conversation):legacyHistory;
          try {
            answer=await askForOwner(input.text,history,{signal});
            if(!current())return;
            if(conversation)turn=store.remember(conversation,sourceId,input.text,answer);
            else legacyHistory=[...history,{role:'user',content:input.text},{role:'assistant',content:answer}].slice(-8);
          }catch(error){answer=modelError(error,copy);}
        }
      }
      if(!current() || turn?.delivered)return;
      await send(owner,turn?.answer ?? answer,signal);
      if(turn)store.delivered(conversation,turn.id);
      return;
    }
    if (!signal?.aborted && store.byBot(bot)?.owner===owner) await send(owner,answer,signal);
  };
}

async function poll({key,bot,types,handle,store,signal,onCycle,onReceived,onError}) {
  let failures=0;
  while(!signal.aborted) {
    try {
      const next = await onCycle?.();
      if (signal.aborted) break;
      const timeout = Number.isInteger(next) ? Math.min(20,Math.max(1,next)) : 20;
      const updates=await botApi(key,'getUpdates',{offset:store.offset(bot),timeout,allowed_updates:types},signal);
      onReceived?.();
      for(const update of updates) {
        if (signal.aborted) break;
        await handle(update,signal);
        store.advance(bot,update.update_id+1);
      }
      failures=0;
    } catch(error) {
      if(signal.aborted) break;
      onError?.(error);
      // Authentication or deletion of a child needs a fresh credential from its manager.
      if([401,404].includes(error.status)) throw error;
      const seconds=Math.max(error.retryAfter || 0, Math.min(90,2**Math.min(7,++failures)));
      console.warn('Ассистент: следующий опрос через',seconds,'с. Код',error.status || 'сеть');
      await delay((seconds+1)*1000,undefined,{signal}).catch(()=>{});
    }
  }
}

export async function runManager(signal) {
  const key=await managerKey();
  if(!key) throw Error('Настрой TELEGRAM_MANAGER_TOKEN на сервере.');
  const id=Number(key.split(':')[0]),unlock=lockAssistantManager(id);
  if(!unlock)return;
  try{await runBotWorkers(key,id,assistantStore(id),signal);}
  finally{unlock();}
}

async function runBotWorkers(key,id,store,signal) {
  const workers=new Map();
  function launch(bot,owner) {
    const previous = workers.get(bot);
    previous?.control.abort();
    const worker = { owner,control:new AbortController() };
    const { control } = worker;
    workers.set(bot,worker);
    const stop=AbortSignal.any([signal,control.signal]);
    worker.task = (async()=>{
      await previous?.task;
      let failures=0;
      while(!stop.aborted && store.byBot(bot)?.owner===owner){
        try {
          const token=await botApi(key,'getManagedBotToken',{user_id:bot},stop);
          if(Number(token.split(':')[0])!==bot) throw Error('Некорректный бот в ответе менеджера.');
          const send=(chat_id,text,signal,silent=false)=>botApi(token,'sendMessage',{
            chat_id,text,disable_notification:silent,link_preview_options:{is_disabled:true},
          },signal);
          const handle=personalAssistant({store,bot,owner,send,loadVoice:(voice,signal)=>downloadBotVoice(token,voice,signal)});
          const menuControl=new AbortController();
          const menu=syncAssistantMenu({owner,active:()=>store.byBot(bot)?.owner===owner,
            signal:AbortSignal.any([stop,menuControl.signal]),call:(...args)=>botApi(token,...args)});
          try {
            await poll({key:token,bot,types:['message'],handle,store,signal:stop,
              onCycle:async()=>{
                if(store.byBot(bot)?.owner!==owner){control.abort();return;}
                await deliverReminder({store,bot,owner,send,signal:stop});
                const due=store.nextReminder(bot,owner);
                return due === undefined ? 20 : Math.ceil((due-Date.now())/1000);
              }});
          } finally {
            menuControl.abort();
            await menu;
          }
          break;
        } catch(e) {
          if(stop.aborted) break;
          await delay((1+Math.max(e.retryAfter || 0, Math.min(90,2**Math.min(++failures,7))))*1000,undefined,{signal:stop}).catch(()=>{});
        }
      }
    })().finally(()=>{if(workers.get(bot)===worker) workers.delete(bot);});
  }
  try {
    const retryAt=store.retryAt();
    if(retryAt)await delay(retryAt-Date.now(),undefined,{signal});
    const me=await botApi(key,'getMe',{},signal);
    if(me.id!==id || !me.can_manage_bots) throw Error('Включи режим управления ботами у мастер-бота в BotFather.');
    store.heartbeat(me.username);
    await poll({key,bot:id,types:['managed_bot','message'],store,signal,onReceived:()=>store.heartbeat(me.username),onError:store.noteLimit,
      onCycle:()=>{
        // The owner's app can restore a binding while this worker is already polling.
        for(const {bot,owner} of store.all())if(workers.get(bot)?.owner!==owner)launch(bot,owner);
      },
      handle:async update=>{
        if(update.managed_bot) {
          const event=update.managed_bot;
          if(store.accept(event)) launch(event.bot.id,event.user.id);
          else workers.get(event.bot.id)?.control.abort();
        } else if(update.message?.chat?.type==='private' && /^\/start(?:\s|$)/.test(update.message.text || '')) {
          await botApi(key,'sendMessage',{chat_id:update.message.chat.id,text:replies[assistantLanguage(update.message.from?.language_code)].manager},signal);
        }
      }});
  } catch(error) {
    store.noteLimit(error);throw error;
  } finally {
    const active=[...workers.values()];
    for(const worker of active)worker.control.abort();
    await Promise.allSettled(active.map(worker=>worker.task));
    store.close();
  }
}

if(import.meta.main){
  const stop=new AbortController();
  process.once('SIGTERM',()=>stop.abort());process.once('SIGINT',()=>stop.abort());
  while(!stop.signal.aborted) {
    try { await runManager(stop.signal); break; }
    catch(error){
      if(stop.signal.aborted)break;
      if(!error.status || [401,404].includes(error.status)){console.error(error.message);process.exitCode=1;break;}
      await delay(Math.max(10,error.retryAfter || 0)*1000+1000,undefined,{signal:stop.signal}).catch(()=>{});
    }
  }
}
