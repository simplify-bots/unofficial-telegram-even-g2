import {tMessageLimit,tPreviewCoverage,tSummaryCoverage} from './i18n.js';
import {t} from './i18n.js';

export const digestName=list=>list.name || t('Мой дайджест');
const addHint=()=>t('Зажми чат → В сводку');
const chatCount=number=>t('Чаты')+' · '+number;
const action=(label,type,value,disabled=false)=>({label,action:type,value,disabled});
function row(label,type,value,preview,icon){
  return {...action(label,type,value),detail:{id:value.id,name:label,preview,icon}};
}
function forum(id,title,subtitle,back,button,items,emptyLabel){
  return {title,subtitle,digestDirectory:true,forum:{id},headerAction:button.label,actions:[back,button,...items],emptyLabel};
}
export function digestStats(rows){
  const known=rows.filter(r=>!r.countsUnavailable && !r.unavailable && Number.isFinite(r.unread));
  if(!known.length)return t('Счётчики недоступны');
  const sum=key=>known.reduce((n,r)=>n+(r[key] || 0),0);
  return [t('Непрочитано')+' '+sum('unread'),t('Упоминания')+' '+sum('mentions'),t('Новые реакции')+' '+sum('reactions')].join(' · ')+
    (known.length!==rows.length?' · '+t('Чаты')+' '+known.length+'/'+rows.length:'');
}
const skippedLabels={
  protected:'защита контента',expiring:'автоудаление',spoiler:'скрыто спойлером',forwarded:'переслано',
  viaBot:'через бота',richMessage:'статья Telegram',chatSender:'от имени канала или группы',
  unknownAuthor:'автор неизвестен',noText:'без текста',
};
export function digestSkipped(row){
  if(!row?.skipped)return '';
  const reason=skippedLabels[row.skipReason];
  return t('Пропущено')+' '+row.skipped+(reason?' ('+t(reason)+')':'');
}
function reportCoverage(row,ready,review=false){
  const status={restricted:'AI-анализ недоступен',unavailable:'История недоступна',empty:'Нет сообщений за этот период',
    noText:'В выбранных сообщениях нет доступного текста.',included:'В выжимке'};
  const reviewed=['included','empty','noText'].includes(row.status);
  const details=[];
  if(row.status!=='included')details.push(row.status?t(row.reason || status[row.status]):t('Входит в анализ'));
  if(reviewed)details.push(review?tPreviewCoverage(row.count,row.included,row.kind==='channel',row.partial):tSummaryCoverage(row.count,ready?row.included:undefined,row.kind==='channel'));
  if(row.partial && !review)details.push(tMessageLimit('Только последние {n} сообщений'));
  if(row.missingVoice)details.push(t('Записей без текста')+' · '+row.missingVoice);
  if(reviewed && row.skipped)details.push(digestSkipped(row));
  return details.join(' · ');
}
export function digestModel(view,back,chats=[]){
  if(view.name==='digests' || view.name==='digestChoose'){
    const choose=view.name==='digestChoose';
    const items=view.catalog.lists.map(list=>{
      const selected=choose && list.chats.some(c=>c.id===view.chatId);
      const subtitle=[choose?t(selected?'Добавлено':'Добавить'):null,chatCount(list.chats.length),list.enabled?list.time:null].filter(Boolean).join(' · ');
      return {...row(digestName(list),choose?'digestMembership':'digestOpen',{id:list.listId,selected},subtitle,choose?(selected?'✓':'+'):'≡'),checked:selected};
    });
    return forum(view.name,choose?t('Выбери подборки'):t('Дайджесты'),choose?view.chatName:addHint(),back,
      action(t('Новая подборка'),'digestNew'),items);
  }
  if(view.name==='digest'){
    const list=view.config;
    const items=view.rows.map(r=>{
      const preview=r.unavailable?t('Счётчики недоступны'):digestStats([r]);
      const known=chats.find(chat=>chat.id===r.id);
      // Older previews have no photo field. Use the directory or request the current thumbnail once.
      const {photo=known?known.photo:true,kind=known?.kind}=r;
      const portrait={id:r.id,name:r.title,kind,photo:r.unavailable || kind==='saved'?null:photo};
      return {...row(r.title,'digestEntry',{...r,name:r.title,preview},preview),portrait};
    });
    const manage=row(t('Настройки подборки'),'digestManage',{id:list.listId},list.enabled?list.time+' · '+list.zone:t('Название и расписание'),'≡');
    return forum('digest-'+list.listId,digestName(list),addHint(),back,action(t('Запросить дайджест'),'digestRun',undefined,!list.chats.length),
      [manage,...items]);
  }
  if(view.name==='digestManage'){
    const list=view.config;
    const rows=[[action(t('Переименовать'),'digestRename'),action(t('Расписание'),'digestSchedule')],
      ...(list.listId==='main'?[]:[[action(t('Удалить подборку'),'digestDelete')]]),[back]];
    return {title:digestName(list),body:t('Название и расписание'),rows,actions:rows.flat()};
  }
  if(view.name==='digestDelete'){
    const rows=[[back,action(t('Удалить подборку'),'digestDeleteConfirm')]];
    return {title:t('Удалить подборку?'),body:digestName(view.config),rows,actions:rows.flat()};
  }
  if(view.name==='digestReportChats'){
    const items=view.rows.map(r=>{
      const coverage=reportCoverage(r,view.ready,view.review);
      const preview=view.review?coverage:[r.status && coverage,digestStats([r])].filter(Boolean).join(' · ');
      return row(r.title,'digestReportChat',r,preview,view.review?(r.status && r.status!=='included'?'–':'✓'):undefined);
    });
    return forum('digest-sources-'+view.listId,t('Чаты подборки'),view.title,back,action(t('Готово'),'back'),items);
  }
  if(view.name==='digestReportChat'){
    const r=view.row;
    return {title:r.title,digestDetails:true,body:[reportCoverage(r,view.ready,view.review),view.review?null:t('Всего в чате')+' · '+digestStats([r]),r.marked && t('Отмечено непрочитанным')].filter(Boolean).join('\n'),
      actions:[back]};
  }
  return null;
}
