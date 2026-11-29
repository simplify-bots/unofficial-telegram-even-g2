import {t} from './i18n.js';
import {messagePreview} from './message-preview.js';

export const sourceTitle=source=>source.own?t('Мои заметки'):source.hidden?t('Скрытый автор'):source.name || t('Удалённый аккаунт');

export function savedSourcesModel(view,peer){
  const back={label:t('← Назад'),action:'back'};
  const rows=view.sources.map(source=>{
    const detail={...source,name:sourceTitle(source),preview:messagePreview(source.latest),icon:source.own?'✎':source.hidden?'◌':undefined};
    return {label:detail.name,action:'savedSource',value:detail,detail};
  });
  const all={label:t('Все сообщения'),action:'savedFeed'};
  return {title:t('Избранное'),forum:peer,subtitle:t('По чатам'),headerAction:all.label,emptyLabel:t('Сохранённых сообщений пока нет'),
    actions:[back,all,...rows,...(view.next?[{label:t('Ещё чаты'),action:'moreSavedSources'}]:[])]};
}

export function savedTagModel(view){
  const filter=view.name==='savedFilter',title=t(filter?'Поиск в Избранном':'Метки');
  const action=(label,action,value,disabled=false)=>({label,action,value,disabled});
  const tags=view.options.map(tag=>({...action([tag.emoji,tag.title].filter(Boolean).join(' '),filter?'selectTag':'toggleTag',tag,!filter && (!view.premium || view.legacy)),
    tag,checked:view.previous.includes(tag.key)}));
  const access=view.legacy?t('В сообщении сохранены старые реакции.'):!filter && !view.premium?t('Для изменения меток нужен Telegram Premium.'):'';
  const actions=[action(t('← Назад'),'back')];
  if(filter)actions.push(action(view.text || t('Поиск'),'editTagQuery'));
  actions.push(...tags);
  if(filter){
    if(view.premium && view.previous.length===1 && tags.some(a=>a.tag.key===view.previous[0] && a.tag.count>0))actions.push(action(t('Имя метки'),'renameTag'));
    actions.push(action(t('Найти'),'findTagged',undefined,!view.text && !view.previous.length));
  }else{
    if(view.premium && !view.legacy)actions.push(action(t('Наборы эмодзи'),'emojiPacks'));
    actions.push(action(t('Готово'),'doneTags'));
  }
  return {title,body:access || (filter?view.source?.name || t('Все сообщения'):view.preview),tagPanel:{filter},actions};
}
