import {t} from './i18n.js';

export function chatPoll(message,state){
  const poll=message.poll;
  if(!poll)return null;
  const selected=poll.choices.filter(c=>c.chosen).map(c=>c.key);
  const pending=state.pollChoices?.get(poll.id) || [];
  const verified=state.pollAccess?.get(poll.id);
  const needsCheck=(poll.restricted || poll.partial) && verified===undefined;
  const available=!poll.closed && !poll.voted && !needsCheck && verified!==false && !state.busy;
  const options=poll.choices.map(choice=>({...choice,marked:choice.chosen || available && poll.multiple && pending.includes(choice.key),
    label:choice.text || t('Вложение'),action:'pollOption',value:{id:message.id,key:choice.key},disabled:!available}));
  const actions=[];
  if(!poll.closed && !poll.voted && needsCheck)actions.push({label:t('Проверить доступ'),action:'pollCheck',value:message.id});
  if(available && poll.multiple)actions.push({label:t('Голосовать'),action:'pollSubmit',value:message.id,disabled:!pending.length});
  if(poll.voted && !poll.locked && !poll.closed)actions.push({label:t('Отозвать голос'),action:'pollRetract',value:message.id});
  const meta=[t(poll.quiz?'Викторина':'Опрос'),t(poll.public?'Публичный':'Анонимный')];
  if(poll.closed)meta.push(t('Завершён'));else if(verified===false)meta.push(t('Голосование недоступно.'));
  else if(poll.multiple && !poll.voted)meta.push(t('Несколько ответов'));
  return {id:poll.id,unreadVotes:poll.unreadVotes,meta:meta.join(' · '),question:poll.question,options,actions,total:poll.total,selected,solution:poll.solution};
}
