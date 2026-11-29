import {localClock} from './local-clock.mjs';

const units = new Map([
  ...['m','min','minute','minutes','м','мин','минуту','минуты','минут'].map(unit=>[unit,60_000]),
  ...['h','hour','hours','heure','heures','ч','час','часа','часов'].map(unit=>[unit,3_600_000]),
  ...['d','day','days','j','jour','jours','д','день','дня','дней'].map(unit=>[unit,86_400_000]),
]);

export function reminderInput(input, date) {
  const match = /^(\d{1,5})\s*([a-zа-яё]+)\s+([\s\S]+)$/iu.exec(input.trim());
  if (!match) return null;
  const delay = Number(match[1]) * units.get(match[2].toLowerCase());
  const text = match[3].trim();
  if (!Number.isFinite(delay) || delay < 60_000 || delay > 365 * 86_400_000 || !text || text.length > 4000) return null;
  return {due: date + delay, text};
}

const reminderCopy={
  ru:{
    help:'Например, /remind 15m Позвонить. Можно написать «напомни через 2 часа проверить почту».',
    empty:'Предстоящих напоминаний нет.',cancel:'Чтобы снять напоминание, отправь /cancel и его номер.',
    number:'Укажи номер из /reminders, например /cancel 12.',removed:'Напоминание снято.',
    missing:'Это напоминание уже передаётся или отсутствует.', more:'Ещё напоминаний',
    pending:n=>'через '+n+' мин',sending:'передаётся',uncertain:'доставка не подтверждена',failed:'не доставлено',
    added:id=>'Напоминание #'+id+' добавлено. Посмотреть или отменить: /reminders.'
  },
  en:{
    help:'Try /remind 15m Call home, or write “remind me in 2 hours to check my email”.',
    empty:'No upcoming reminders.',cancel:'To cancel a reminder, send /cancel followed by its number.',
    number:'Use a number from /reminders, for example /cancel 12.',removed:'Reminder cancelled.',
    missing:'This reminder is already being sent or is no longer on the list.',more:'More reminders',
    pending:n=>'in '+n+' min',sending:'sending',uncertain:'delivery unconfirmed',failed:'not delivered',
    added:id=>'Reminder #'+id+' added. View or cancel it in /reminders.'
  },
  fr:{
    help:'Essayez /remind 15m Téléphoner ou écrivez « rappelle-moi dans 2 heures de vérifier mes e-mails ».',
    empty:'Aucun rappel à venir.',cancel:'Pour annuler un rappel, envoyez /cancel suivi de son numéro.',
    number:'Indiquez un numéro de /reminders, par exemple /cancel 12.',removed:'Rappel annulé.',
    missing:'Ce rappel est en cours d’envoi ou ne figure plus dans la liste.',more:'Autres rappels',
    pending:n=>'dans '+n+' min',sending:'envoi en cours',uncertain:'livraison non confirmée',failed:'non livré',
    added:id=>'Rappel nº '+id+' ajouté. Consultez /reminders pour le voir ou l’annuler.'
  }
};
export function reminderCommand(message, store, bot, owner, language='ru') {
  const input = message.text.trim();
  const copy=reminderCopy[language];
  const list = /^\/reminders(?:@\w+)?$/i.test(input);
  if (list) {
    const all = store.reminders(bot, owner);
    if (!all.length) return copy.empty+' '+copy.help;
    const lines = all.slice(0,15).map(row => {
      const minutes = Math.max(0,Math.ceil((row.due-Date.now())/60_000));
      const status = row.status==='pending'?copy.pending(minutes):copy[row.status];
      return '#'+row.source+' · '+status+' · '+row.text.replace(/\s+/gu,' ').slice(0,100);
    });
    if (all.length > lines.length) lines.push(copy.more+' · '+(all.length-lines.length));
    return lines.join('\n')+'\n\n'+copy.cancel;
  }
  if (/^\/cancel(?:@\w+)?(?:\s|$)/i.test(input)) {
    const id = /^\/cancel(?:@\w+)?\s+#?(\d+)$/i.exec(input)?.[1];
    if (!id || !Number.isSafeInteger(Number(id))) return copy.number;
    return store.cancelReminder(bot,owner,Number(id)) ? copy.removed : copy.missing;
  }
  const schedule = /^(?:\/remind(?:@\w+)?|напомни\s+через|remind\s+me\s+in|rappelle[-\s]moi\s+dans)(?:\s+|$)/iu.exec(input);
  if (!schedule) return null;
  const time = Number(message.date) * 1000 || Date.now();
  const reminder = reminderInput(input.slice(schedule[0].length),time);
  if (!reminder || !Number.isSafeInteger(message.message_id)) return copy.help;
  store.scheduleReminder(bot,owner,message.message_id,reminder);
  return copy.added(message.message_id);
}

// Bot API has no sendMessage idempotency key. Only retry a definite rate-limit rejection.
export async function deliverReminder({store,bot,owner,send,signal,now=Date.now()}) {
  if (signal?.aborted) return false;
  const row = store.claimReminder(bot,owner,now);
  if (!row) return false;
  try {
    const {enabled,start,end,zone}=store.quietHours(bot,owner);
    let silent=false;
    if(enabled){
      const {time}=localClock(zone,now);
      silent=start<end ? time>=start && time<end : time>=start || time<end;
    }
    await send(owner,(row.source<0?'':'⏰ ')+row.text,signal,silent);
    store.finishReminder(bot,owner,row.source,'sent');
  } catch (error) {
    if (error.status === 429) {
      const retryAt = now + (Math.max(1,Number(error.retryAfter) || 1)+1)*1000;
      store.finishReminder(bot,owner,row.source,'pending',retryAt);
    } else {
      store.finishReminder(bot,owner,row.source,[400,403].includes(error.status)?'failed':'uncertain');
    }
  }
  return true;
}
