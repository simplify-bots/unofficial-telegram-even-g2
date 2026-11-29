import {t} from './i18n.js';
import {emojiCaption} from './emoji-captions.js';
import {attachmentCard,messagePreview} from './message-preview.js';
import {albumKind,canForwardMessage} from './album.js';
import {mayChooseAttachments} from './attachment-formats.js';
const action = (label, action, value, disabled=false) => ({label,action,value,disabled});
const summary = message => messagePreview(message).replace(/\s+/gu,' ').trim();
const panel = (title,body,rows) => ({title,body,rows,actions:rows.flat()});
export function messageActionView(view, peer) {
  const back=action(t('← Назад'),'back');
  if(view.name==='messageActions') {
    const {messages}=view;
    const single=messages.length===1;
    const ordinary=messages.every(m=>!m.service);
    const rows=[];
    if(single && ordinary && peer.canVoice && !view.closed)rows.push([action(t('Ответить голосовым'),'voiceReply',messages[0].id)]);
    if(single && peer.canSend && !view.closed)rows.push([action(t('Ответить'),'replyMessage',messages[0])]);
    if(single && messages[0].canReact && peer.kind!=='saved')rows.push([action(t(albumKind(messages[0])?'Реакции на альбом':'Реакции'),'reactionPicker',messages[0].id)]);
    if(single && view.hasItems)rows.push([{...action(t('Внутри сообщения'),'messageItems',messages[0].id),icon:'messageItems'}]);
    if(single && view.postSummaryAction && peer.kind==='channel' && !peer.protectedContent && messages[0].canSummarize)
      rows.push([{...action(t('AI-резюме Telegram'),'postSummaryFromMenu',messages[0].id),icon:'catchUp'}]);
    if(single && peer.kind==='saved' && messages[0].savedOrigin)
      rows.push([action(t('Перейти в исходный чат'),'forwardOrigin',{id:messages[0].id,mode:'saved'})]);
    if(single && messages[0].canSeeReactors && !['saved','channel'].includes(peer.kind) &&
        messages[0].reactions?.some(r=>r.count>0 && r.key!=='paid'))
      rows.push([action(t('Кто отреагировал'),'reactionAuthors',messages[0].id)]);
    if(single && ordinary && peer.kind==='saved')rows.push([action(t('Метки'),'savedTagPicker',messages[0].id)]);
    if (single && peer.canSend && !view.closed) {
      rows.push([action(t('Быстрый ответ'), 'quickReply', messages[0].id)]);
      const source=messages[0];
      if(ordinary && source.text?.trim() && !source.article && !source.expiring)
        rows.push([action(t('Цитировать'),'selectQuote',source.id)]);
    }
    if(single && ordinary && !view.closed && (peer.canSticker ?? peer.canSend))
      rows.push([{...action(t('Ответить стикером'),'stickers',messages[0].id),shortLabel:t('Стикер')}]);
    if(single && ordinary && !view.closed && mayChooseAttachments(peer)){
      rows.push([{...action(t('Ответить вложением'),'attachmentReply',messages[0].id),icon:'pickAttachment',shortLabel:t('Вложение')}]);
    }
    if(single && messages[0].editKind && (messages[0].out || peer.kind==='saved' || peer.canEditPosts))
      rows.push([action(t('Изменить'),'editSent',messages[0].id)]);
    if(single && !peer.protectedContent && !messages[0].protectedContent){
      const message=messages[0],card=attachmentCard(message.attachment);
      if(message.visual?.kind==='gif' && !message.mediaSpoiler && !message.expiring)
        rows.push([action(t('Сохранить GIF'),'saveMessageGif',message.id)]);
      if(message.text)rows.push([action(t('Копировать текст'),'copyMessage',message.id)]);
      if(ordinary && peer.messageLinks && !message.expiring)rows.push([action(t('Копировать ссылку'),'copyMessageLink',message.id)]);
      if(card?.copy)rows.push([action(t(card.kind==='contact'?'Копировать номер':'Копировать координаты'),'copyMessage',{card:message.id})]);
    }
    if(single && ordinary && peer.canPin)rows.push([action(t(messages[0].pinned?'Открепить':'Закрепить'),'pinDialog',messages[0].id)]);
    if(ordinary && !peer.protectedContent && messages.every(canForwardMessage)){
      const album=single && !view.explicitSelection && messages[0].albumId && ['photo','video'].includes(messages[0].visual?.kind);
      rows.push([{...action(t('Переслать'),album?'forwardAlbum':'forwardPicker',album?messages[0].id:undefined),icon:'forwardPicker'}]);
    }
    if(ordinary && (['saved','user','bot'].includes(peer.kind) || peer.canDeleteOthers || messages.every(m=>m.out))) {
      rows.push([action(t('Удалить…'),'confirmDelete')]);
    }
    if(single)rows.push([action(t('Выбрать'),'selectFromMessage',messages[0].id)]);
    rows.push([back]);
    return panel(single?t('Сообщение'):t('Выбрано')+' · '+messages.length,single?summary(messages[0]):peer.name,rows);
  }
  if(view.name==='reactionAuthors'){
    const people=new Map();
    for(const row of view.items){
      if(!people.has(row.id))people.set(row.id,{...row,reactions:new Map()});
      const person=people.get(row.id);
      person.date=Math.max(person.date,row.date);
      person.reactions.set(row.key,row.label);
    }
    const actions=[back];
    for(const p of people.values()){
      const label=p.own?t('Вы'):p.name || t('Удалённый аккаунт');
      const reactions=Array.from(p.reactions,([key,label])=>({key,label}));
      actions.push({...action(label,'reactorProfile',p.id),person:{id:p.id,name:label,photo:p.photo,available:p.available,date:p.date,reactions},
        description:label+' · '+reactions.map(r=>r.label).join(' ')});
    }
    if(view.next)actions.push(action(t('Показать ещё'),'moreReactors'));
    else if(view.error && !view.unavailable)actions.push(action(t('Повторить'),'retryReactors'));
    const empty=view.loading?t('Загрузка…'):t(view.error || 'Реакций пока нет');
    return {title:t('Кто отреагировал'),subtitle:view.error && people.size?t(view.error):peer.name,
      people:{id:view.id,focus:view.focus,empty,loading:view.loading},actions};
  }
  if(view.name==='reactionPicker') {
    const title=t(view.album?'Реакции на альбом':'Реакции');
    if(view.request || view.error || view.sending){
      const info=view.error?t(view.error):t(view.sending?'Отправляем реакцию…':'Загружаем реакции…');
      return {title,body:[info,view.preview].filter(Boolean).join('\n'),notice:true,
        actions:[back,...(view.error?[action(t('Повторить'),'retryReactionPicker',view.id)]:[])]};
    }
    const actions=view.options.map(option=>{
      const caption=emojiCaption(option.label,option.title || (option.key.startsWith('custom:')?t('Эмодзи из набора'):t('Эмодзи')));
      return {...action(option.label,'chooseReaction',option),caption,
        description:[option.label,caption,option.recent && t('Недавние'),t(option.chosen?'Убрать реакцию':'Добавить реакцию')].filter(Boolean).join(' · ')};
    });
    return {title,body:view.options.length || view.canBrowseCustom?view.preview:t('Для этого сообщения реакции недоступны.'),
      reactionGrid:true,actions:[back,...(view.canBrowseCustom?[action(t('Наборы эмодзи'),'emojiPacks')]:[]),...actions]};
  }
  if(view.name==='deleteSelection') {
    const personal=['user','bot','saved'].includes(peer.kind),all=['user','bot'].includes(peer.kind)?'У обоих':'У всех';
    const count=view.messages.length,total=view.ids.length,checked=view.status==='checked';
    const title=t(checked?'Результат удаления':view.status?'Проверка удаления':total===1?'Удалить сообщение?':'Удалить сообщения?');
    const recipient=[peer.name,view.topicName].filter(Boolean).join(' › ');
    const details=view.status==='checking'?t('Проверяем в Telegram…'):
      view.status==='denied'?t('Telegram не разрешил удалить выбранные сообщения.'):
      view.status==='unknown'?t('Пока неизвестно, какие сообщения остались.'):
      checked?t('В переписке осталось {left} из {total}').replace('{left}',count).replace('{total}',total):
      t('Выбрано')+' · '+total;
    const choices=[action(t(view.status?'К переписке':'Отмена'),'back')];
    if(!view.status){
      if(personal)choices.push(action(t('Только у меня'),'applyDelete',false));
      if(peer.kind!=='saved')choices.push(action(t(all),'applyDelete',true));
    }else if(view.status==='unknown')choices.push(action(t('Проверить в Telegram'),'checkDelete'));
    else if(checked && count && (personal || peer.canDeleteOthers || view.messages.every(m=>m.out)))
      choices.push(action(t('Удалить оставшиеся')+' · '+count,'applyDelete',view.forEveryone));
    const previews=view.status && !checked?[]:view.messages.slice(0,2).map(summary);
    const scope=view.status?t(view.forEveryone?all:'Только у меня'):'';
    return {title,subtitle:recipient,deletePanel:{details,scope,previews,more:previews.length>0 && count>previews.length?count-previews.length:0},actions:choices};
  }
  if(view.name==='forwardPicker') {
    const saved=action(t('Избранное'),'forwardSaved');
    const search=action(t('Поиск по чатам'),'forwardSearch');
    const tabs=view.query? action(t('Закрыть поиск'),'clearForwardSearch') : action(t('Вкладки папок'),'folderTabs');
    const actions=[saved,search,tabs,...view.chats.map(chat=>({
      ...action(chat.kind==='saved'?t('Избранное'):chat.name,'chooseForwardChat',chat.id),chat
    }))];
    if(view.more)actions.push(action(t('Показать ещё'),'moreForwardChats'));
    return {title:t('Кому переслать'),actions,directory:{
      back,folder:view.folder,query:view.query,focusId:view.focusId,
      folders:view.folders.map(f=>['all','archive'].includes(f.id)?{...f,title:t(f.title)}:f),
      hint:t('Нет доступных получателей')
    }};
  }
  if(view.name==='forwardTopics' || view.name==='digestTopics') {
    const select=view.name==='digestTopics'?'quickDigestTopic':'chooseForwardTopic';
    const topics=(view.topics || []).map(topic=>({...action(topic.name,select,topic),detail:topic}));
    const search=view.query?action(t('Закрыть поиск'),'clearTopicSearch'):action(t('Найти тему'),'topicSearch');
    const actions=[back,search,...topics];
    if(view.next)actions.push(action(t('Показать ещё'),'moreTopics',undefined,!!view.pending));
    if(view.error)actions.push(action(t('Повторить'),'retryTopics'));
    return {title:view.target.name,forum:view.target,recipientTopics:true,subtitle:view.query || t('Выбери тему'),headerAction:search.label,
      emptyLabel:view.error || (!topics.length && t(view.pending?'Загружаем темы…':view.query?'Нет доступных тем по запросу':'Нет доступных тем')),actions};
  }
  if(view.name==='forwardSettings') {
    const recipient=[view.target.name,view.topic?.name].filter(Boolean).join(' › ');
    const index=view.previewIndex || 0,message=view.messages[index];
    const author=view.hideAuthor?'':message.forwarded?message.forwardName:message.out?t('Вы'):message.sender || (peer.kind!=='group'?peer.name:'');
    const preview=messagePreview(view.hideCaption && message.media?{...message,text:''}:message);
    const hasCaption=view.messages.some(m=>m.media && m.text);
    const options=[action(view.hideAuthor?t('Без автора'):t('С именем автора'),'forwardOption','hideAuthor',view.uncertain)];
    if(hasCaption)options.push(action(view.hideCaption?t('Без подписи'):t('С подписью'),'forwardOption','hideCaption',view.uncertain));
    options.push(action(view.silent?t('Без звука'):t('Со звуком'),'forwardOption','silent',view.uncertain));
    const steps=view.messages.length>1?[action(t('Предыдущее сообщение'),'forwardStep',-1,index===0),
      action(t('Следующее сообщение'),'forwardStep',1,index===view.messages.length-1)]:[];
    return {title:t('Переслать')+' · '+view.messages.length,subtitle:recipient,
      forwardPreview:{author,text:preview,chat:view.target.name,topic:view.topic?.name,position:(index+1)+' / '+view.messages.length},
      actions:[...steps,...options,action(t(view.uncertain?'Повторить пересылку':'Переслать сюда'),'applyForward'),back]};
  }
  if(view.name==='forwardResult'){
    return panel(t('Переслано')+' · '+view.count,[view.target.name,view.topic?.name].filter(Boolean).join(' › '),[
      [action(t(view.topic?'Перейти в тему':'Перейти в чат'),'openForwardResult'),action(t('Закрыть'),'back')]]);
  }
  return null;
}
