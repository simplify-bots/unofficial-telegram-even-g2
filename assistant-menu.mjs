import timers from 'node:timers/promises';

export function assistantLanguage(code) {
  const language=code?.toLowerCase().split(/[-_]/)[0];
  return language==='ru' || language==='fr' ? language : 'en';
}

const commands=[
  ['brief_demo','Try an AI brief on the Studio North sample','AI-выжимка на примере Studio North','Essayer le résumé IA du scénario Studio North'],
  ['remind','Set a reminder','Создать напоминание','Créer un rappel'],
  ['reminders','Show my reminders','Мои напоминания','Voir mes rappels'],
  ['cancel','Cancel a reminder','Отменить напоминание','Annuler un rappel'],
  ['ai_on','Enable text and voice chat with memory','Включить диалог текстом и голосом с памятью','Activer le dialogue écrit et vocal avec mémoire'],
  ['ai_off','Turn off AI and clear the conversation context','Отключить AI и очистить контекст','Désactiver l’IA et effacer le contexte'],
  ['forget','Clear the conversation context','Очистить контекст разговора','Effacer le contexte de la conversation'],
  ['help','How to use my assistant','Как пользоваться ассистентом','Comment utiliser mon assistant']
];

export function assistantCommands(language) {
  const index=language==='ru'?2:language==='fr'?3:1;
  return commands.map(row=>({command:row[0],description:row[index]}));
}

export async function syncAssistantMenu({owner,call,active,signal}) {
  const scope={type:'chat',chat_id:owner};
  for(const language of ['', 'ru', 'fr']){
    const desired=assistantCommands(language);
    const params={scope,language_code:language};
    let backoff=5;
    while(active() && !signal.aborted){
      try {
        const current=await call('getMyCommands',params,signal);
        if(!active() || signal.aborted)return;
        if(!Array.isArray(current))throw Error('Некорректный ответ Telegram на getMyCommands.');
        const matches=current.length===desired.length && desired.every(({command,description},i)=>
          current[i].command===command && current[i].description===description && !current[i].is_ephemeral);
        if(!matches)await call('setMyCommands',{...params,commands:desired},signal);
        break;
      } catch(error) {
        if(signal.aborted || !active() || [401,404].includes(error.status))return;
        // A new private chat can become available only after its owner presses Start.
        const seconds=Math.max(backoff,Number(error.retryAfter)||0);
        await timers.setTimeout((seconds+1)*1000,undefined,{signal,ref:false}).catch(()=>{});
        backoff=Math.min(120,backoff*2);
      }
    }
  }
}
