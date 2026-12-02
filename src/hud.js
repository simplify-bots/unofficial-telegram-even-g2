import {activeReplyKeyboard,pendingBotReply} from './bot-reply.js';
import {composerEmoji,emojiCaption} from './emoji-captions.js';
import {emojiPackModel} from './emoji-pack.js';
import {editExcerpt} from './edit-conflict.js';
import {stickerPicker} from './sticker-picker.js';
import {businessModel} from './business-replies.js';
import {digestModel} from './digest-ui.js';
import {catchUpModel} from './catch-up.js';
import {albumMembers,canForwardMessage} from './album.js';
import {telegramChatLink} from './telegram-links.js';
import {servicePeer,serviceHistory} from './service-inbox.js';
import {adBubble,adImage,adLabel,adRef,decorateFeed} from './sponsored.js';
import {savedSourcesModel,savedTagModel} from './saved-dialogs.js';
import {photoRegions,photoWindow} from './photo-zoom.js';
import {galleryModel,sharedSections} from './shared-media.js';
import {scheduledView} from './scheduled.js';
import {mayChooseAttachments,maySendAttachments} from './attachment-formats.js';
import {attachmentCard,messagePreview,outgoingReceipt,receiptLabel,rowReceipt,serviceLabel,pinnedEventTarget,phonePlaybackMedia,sharedAudioDetails} from './message-preview.js';
import {t, language} from './i18n.js';
import {commandText} from './bot-commands.js';
import {composerRows,editableWords} from './composer.js';
import {messageActionView} from './message-actions.js';
import {chatPoll} from './poll.js';
import {isSpoiled,spoilerPreview} from './rich-text.js';
import {historyPassageOffset} from './quote.js';
import {latestUnreadBadge} from './read-position.js';
import {speechLanguages} from './speech-language.js';
import {visibleArticle,postSummaryMatches} from './article.js';
import {miniButtonRows} from './web-display.js';
export const GLASSES_APP_NAME = 'Unofficial Telegram';

const mediaLabels = {
  MessageMediaPhoto: 'Фото',
  MessageMediaDocument: 'Вложение',
  MessageMediaPoll: 'Опрос',
  MessageMediaGeo: 'Местоположение',
  MessageMediaContact: 'Контакт',
};

function activityLabel(activity,group){
  if(!activity)return '';
  if(activity.count>1)return t(activity.allTyping?'Несколько участников печатают…':'Несколько участников активны…');
  const label={typing:'печатает…',voice:'записывает голосовое…',round:'записывает видеосообщение…',video:'записывает видео…',
    audioUpload:'отправляет аудио…',photoUpload:'отправляет фото…',videoUpload:'отправляет видео…',fileUpload:'отправляет файл…',sticker:'выбирает стикер…'}[activity.kind];
  return label?(group && activity.name?activity.name+' ':'')+t(label):'';
}

export function presenceLabel(presence, now=Date.now()) {
  if(!presence)return '';
  if(presence.kind==='online')return presence.until*1000>now?t('в сети'):t('недавно в сети');
  if(presence.kind==='offline' && presence.at>0) {
    const minutes=Math.max(0,Math.floor((now-presence.at*1000)/60000));
    if(minutes<1)return t('только что в сети');
    if(minutes<60)return t('в сети ')+minutes+t(' мин. назад');
    return t('в сети ')+new Intl.DateTimeFormat(language(),{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(presence.at*1000);
  }
  return {recent:t('недавно в сети'),week:t('в сети на этой неделе'),month:t('в сети в этом месяце')}[presence.kind] || '';
}
function zoomButton(image) {
  return item(t(image.height>image.width?'По ширине':'Увеличить'),'zoomPhoto',image);
}

function chatVisual(state,message,revealed,assetIndex) {
  const image=message.visual;
  if(!image)return null;
  if(message.mediaSpoiler && !revealed)return {...image,hidden:true};
  const params=new URLSearchParams();
  if(Number.isInteger(assetIndex))params.set('asset',String(assetIndex));
  if(state.topic)params.set('topic',state.topic.id);
  if(message.mediaSpoiler)params.set('reveal','1');
  const base='/api/chats/'+state.active+'/media/'+message.id+'/'+image.key;
  if(image.kind==='filePhoto'){
    params.set('detail','1');
    const path=base+'?'+params;
    params.delete('detail');params.set('preview','grid');
    return {...image,path,thumbnail:image.thumb?base+'?'+params:null,fileName:message.attachment?.name};
  }
  const fullPath=base+(params.size?'?'+params:'');
  if(!['round','video'].includes(image.kind))return {...image,path:fullPath};
  params.set('preview','1');
  return {...image,path:image.thumb?base+'?'+params:null,fullPath};
}

function articleMediaKey(message,asset){
  return [message.id,message.editDate || 0,asset.index,asset.visual.key].join(':');
}
function articleRow(state,message,group,showSpoilers){
  if(group.section){
    const {key,expanded,title}=group.section;
    const label=title || t('Раздел');
    return {actions:[{...item((expanded?'⌄  ':'›  ')+label,'articleSection',key),
      description:(expanded?t('Свернуть'):t('Развернуть'))+' · '+label,slot:'section:'+key}]};
  }
  if(group.asset){
    const asset=group.asset,key=articleMediaKey(message,asset);
    const image=chatVisual(state,{id:message.id,visual:asset.visual,mediaSpoiler:asset.spoiler},state.revealedArticleMedia?.has(key),asset.index);
    const label={gif:'Открыть GIF',sticker:'Открыть стикер',round:'Смотреть кружок',video:'Смотреть видео',photo:'Открыть фото'}[image.kind];
    const action=image.hidden?item(t('Показать спойлер'),'articleSpoiler',key):item(t(label),'view',{
      name:'media',articleOrigin:{id:message.id,index:asset.index,key:image.key},conceal:asset.spoiler?key:null,
      image:image.fullPath?{...image,path:image.fullPath,playing:true,animated:true}:image});
    return {image,assetIndex:asset.index,actions:[{...action,slot:'asset:'+key}]};
  }
  return {actions:group.buttons.filter(b=>(!b.hidden || showSpoilers) && (b.assetIndex==null ||
    state.revealedArticleMedia?.has(articleMediaKey(message,message.article.assets[b.assetIndex])))).map(b=>({
    ...buttonItem(message,b,state.busy || message.out),slot:'article:'+b.row+':'+b.column}))};
}

function badgeDescription(badge){
  if(badge==='verified')return t('Подтверждено Telegram');
  if(badge==='scam')return t('Метка SCAM от Telegram');
  if(badge==='fake')return t('Метка FAKE от Telegram');
  return '';
}

export function item(label, action, value, disabled = false) {
  return { label, action, value, disabled };
}

function mediaLabel(message) {
  return t(mediaLabels[message.media] ?? 'Вложение');
}

function buttonItem(message, button, busy) {
  const { text, row, column } = button;
  let action;
  if (['callback','reply','mini','url','copy'].includes(button.kind)) {
    action = item(text, 'press', { messageId: message.id, button }, busy);
  } else if (button.kind === 'disabled') action = item(text, 'disabled', undefined, true);
  else action = item(text, 'phoneOnly');
  const mark = { mini: 'window', url: '↗', copy: 'copy' }[button.kind];
  const typeLabel = { mini: t('мини-приложение'), url: t('ссылка'), copy: t('Копировать'), disabled: t('Недоступно'), unsupported: t('на телефоне') }[button.kind];
  return { ...action, mark, tone: button.tone, description: typeLabel ? text + ' · ' + typeLabel : text, slot: `${row}:${column}` };
}

function textLines(text, width) {
  const pattern = new RegExp(`.{1,${width}}(?:\\s|$)|.{1,${width}}`, 'gu');
  return text.split(/\r?\n/).flatMap(line => {
    if (!line.trim()) return [''];
    return (line.match(pattern) ?? []).map(part => part.trimEnd());
  });
}

export function textPages(text, { width = 32, rows = 4 } = {}) {
  const lines = textLines(text, width);
  const pages = [];
  for (let index = 0; index < lines.length; index += rows) pages.push(lines.slice(index, index + rows).join('\n'));
  return pages.length ? pages : [''];
}

function buttonRows(message, busy) {
  return message?.buttons.map(row => row.map(button => buttonItem(message, button, busy))) ?? [];
}

function chatScene(state, entry) {
  if(state.active===servicePeer && state.view.name==='feed'){
    state={...state,messages:serviceHistory(state.messages,state.serviceNotices,{more:state.more,newer:state.catchup?.next})};
  }
  if (state.topic?.closed) entry = { ...entry, canSend:false, canVoice:false };
  const votes=(state.topic || entry)?.unreadPollVotes;
  const pollVotes=state.chatDirectory && state.view.name==='feed' && entry?.kind!=='saved' && votes>0 ?
    {...item(t('Голоса')+' '+(votes>99?'99+':String(votes)),'pollVotes'),description:t('Новые голоса')+' · '+votes} : null;
  const byId = new Map(state.messages.map(m=>[m.id,m]));
  const reply = activeReplyKeyboard(state);
  const prompt = pendingBotReply(state);
  const backToReply=!!state.view.replyTrail?.length;
  return {
    key: `${state.active}:${state.topic?.id || 0}:${state.chatEpoch}`,
    revision: state.revision,pollVotes,itemsOnly:!state.chatDirectory,
    messages: state.messages.map(message => {
      const note=message.audio, transcript=note && state.transcripts?.get(message.id+':'+note.key);
      const pinTarget=state.chatDirectory && pinnedEventTarget(message);
      const target=pinTarget || (message.replyId!==state.topic?.id || message.quoteText ? message.replyId : null);
      const cached=target && state.replySources?.get(target);
      const original=target && (byId.get(target) || cached?.source);
      const pinMissing=pinTarget && cached?.source===null && (!original || Date.now()-cached.at<60000);
      const pinnedEvent=pinTarget && {
        text:original && !pinMissing ? (original.expiring ? t('Вложение') : original.preview ?? messagePreview(original)) :
          t(pinMissing?'Сообщение недоступно':'Открыть сообщение'),
        target:pinTarget,missing:pinMissing,
      };
      const quote=!pinnedEvent && (target || message.quoteText) && {
        id:target || null,fromReply:message.id, missing:!original && cached?.source===null,
        author:original?.out ? t('Вы') : original?.sender || message.quoteAuthor || (original && ['user','bot'].includes(entry?.kind) ? entry.name : t('Исходное сообщение')),
        text:spoilerPreview(message.quoteText,message.quoteEntities) || (original ? original.preview ?? messagePreview(original) : cached?.source===null ? t('Сообщение недоступно') : t('Открыть сообщение')),
      };
      const showSpoilers=state.revealedSpoilers?.has(message.id);
      const playable=phonePlaybackMedia(message,showSpoilers);
      const playback=playable && state.notePlayback?.id===message.id && state.notePlayback.key===playable.key ? state.notePlayback : null;
      const time=seconds=>Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
      const elapsed=playback && ['playing','paused'].includes(playback.status);
      const rate=elapsed && new Intl.NumberFormat(language()).format(playback.rate || 1)+'×';
      const duration=note && (elapsed?time(playback.seconds)+' / ':'')+time(note.duration);
      const video=['round','video'].includes(playable?.kind);
      const playLabel=({loading:'Загрузка…',paused:'Продолжить',playing:'Пауза',ended:video?'Смотреть снова':'Слушать снова'})[playback?.status] ||
        (video?'Смотреть на телефоне':'Слушать на телефоне');
      const phoneAction=playable && (state.chatDirectory || note) && {
        ...item(t(playLabel),'listenAudio',message.id,playback?.status==='loading'),
        slot:'listen',token:playable.key,progress:playback?.status==='loading',
      };
      const reader=state.chatDirectory && !message.mediaSpoiler && !message.expiring && message.attachment?.reader;
      const documentAction=reader && {...item(t(reader.kind==='pdf'?'Открыть PDF':'Читать текст'),'openDocument',message.id),
        slot:'document',token:reader.key};
      const canSummarize=state.chatDirectory && entry?.kind==='channel' && !entry.protectedContent && message.canSummarize;
      const brief=canSummarize && postSummaryMatches(state.view.postBrief,message,language()) ? state.view.postBrief : null;
      const heading=t('AI-резюме Telegram');
      const visible=brief?.expanded ? {text:heading+'\n'+brief.text,rows:[],
        entities:[{className:'MessageEntityBold',offset:0,length:heading.length}]} : visibleArticle(message,state.sectionToggles,showSpoilers);
      const summaryRow=canSummarize && {at:0,actions:[{...item(t(brief?.request?'Готовим резюме…':
        brief?.expanded?'Показать оригинал':'Кратко о публикации'),'postSummary',message.id,!!brief?.request),progress:!!brief?.request,slot:'post-summary'}]};
      const author=[message.forwardName,message.forwardSignature].filter(Boolean).join(' · ');
      const forwardHeader=message.forwarded && {
        author,peer:message.forwardPeer, label:t('Пересланное сообщение'),action:'forwardOrigin',value:{id:message.id,mode:'author'},
        description:[t(message.forwardAction==='post'?'Открыть исходную публикацию':'Профиль автора'),author].filter(Boolean).join(' · '),
        disabled:!state.chatDirectory || !message.forwardAction,
      };
      const prefix=[entry?.kind==='group' && message.sender,
        !note && !message.visual && !message.poll && !message.service && !message.attachment && !message.article && (t(message.mediaTitle) || (message.media && mediaLabel(message)))].filter(Boolean).join('\n');
      const hasSpoiler=(message.mediaSpoiler && message.visual && showSpoilers) || visible.entities.some(e=>e.className==='MessageEntitySpoiler' && e.assetIndex==null);
      const entities=visible.entities.filter(e=>{
        if(e.className!=='MessageEntitySpoiler')return true;
        if(e.assetIndex==null)return !showSpoilers;
        const asset=message.article?.assets?.[e.assetIndex];
        return !asset || !state.revealedArticleMedia?.has(articleMediaKey(message,asset));
      });
      const rich=entities.map(e=>{
        const offset=e.offset+(prefix?prefix.length+1:0);
        const span={...e,offset};
        if(!state.chatDirectory || !['MessageEntityMention','MessageEntityMentionName'].includes(e.className) || isSpoiled(e,entities))return span;
        const label=visible.text.slice(e.offset,e.offset+e.length);
        const byName=e.className==='MessageEntityMentionName';
        if(!label || (byName ? !/^[1-9]\d{0,18}$/.test(e.userId) : !/^@[a-z][a-z0-9_]{0,31}$/i.test(label)))return span;
        const key=message.id+':mention:'+e.offset;
        span.mention={...item(label,'mentionProfile',{key,id:message.id,...(byName?{user:e.userId}:{username:label.slice(1)})}),
          description:t('Профиль')+' · '+label};
        return span;
      });
      const transcriptLabel=transcript?.loading?'Распознаём…':transcript?.expanded?'Свернуть':
        transcript?.noSpeech?'Развернуть':transcript?.text?'Показать текст':transcript?.pending?'Проверить':transcript?.error?'Повторить':'Прочитать';
      const audioRows=note ? [[
        ...(note.canTranscribe!==false ?
          [{...item(t(transcriptLabel),'readAudio',message.id,!!transcript?.loading),slot:'transcript',token:note.key,progress:!!transcript?.loading}] : []),
        ...(phoneAction?[phoneAction]:[]),
        ...(transcript?.expanded && entry?.canSend && !state.topic?.closed ?
          [{...item(t('Ответить'),'quickReply',message.id),slot:'reply'}] : []),
      ]] : [];
      const card=attachmentCard(message.attachment ||
        (message.visual?.kind==='filePhoto' && (!message.mediaSpoiler || showSpoilers) && {kind:'file'}));
      if(card && message.attachment?.thumbKey && !message.mediaSpoiler && !message.expiring){
        const params=new URLSearchParams({preview:'grid'});
        if(state.topic)params.set('topic',state.topic.id);
        card.thumbnail='/api/chats/'+state.active+'/media/'+message.id+'/'+message.attachment.thumbKey+'?'+params;
      }
      const fileCard=card?.kind==='file' || card?.kind==='music';
      const plainText=message.text && !message.media && !message.visual && !message.attachment;
      const senderName=message.out ? t('Вы') : message.sender;
      const senderAvatar=entry?.kind==='group' && !message.service && senderName ? {
        ...message.senderPortrait, name:senderName,
        source:{chatId:entry.id,messageId:message.id,topicId:state.topic?.id},
      } : null;
      return {
      id: message.id,senderAvatar,deviceNotice:message.deviceNotice,deviceReceipt:message.deviceReceipt,quote,forwardHeader,albumId:message.albumId,
      albumSender:message.albumSender,albumTopic:message.albumTopic,hasCaption:!!message.text,captionAbove:!!message.captionAbove,out: message.out, date: message.date,edited:!!message.editDate && !message.service,
      receipt:message.out && !message.service ? outgoingReceipt(entry?.kind,message.id,state.readOutbox) : null,
      service: serviceLabel(message),pinnedEvent,unreadStart:message.id===state.unreadId,reactions:entry?.kind==='saved' && message.asTags ? (message.reactions || []).map(r=>{
        const tag=state.savedTagNames?.get(r.key);return {...r,tagTitle:tag?.title,label:[tag?.emoji || r.label,tag?.title].filter(Boolean).join(' ')};
      }) : message.reactions || [],
      audio:note && {kind:note.kind,waveform:note.waveform,duration,
        transcriptStart:transcript?.expanded || transcript?.partial ? (visible.text ? visible.text.length+1 : 0) : null,
        seekAction:(elapsed || playback?.status==='ended') && {...item(duration,'audioSeek',{id:message.id,key:note.key}),description:t('Перемотка')+' · '+duration},
        speedAction:rate && {...item(rate,'audioSpeed',message.id),description:t('Скорость воспроизведения')+' · '+rate},
        unread:!!note.unread && (message.out ? entry?.kind==='user' : !state.playedNotes?.has(message.id+':'+note.key)),
        progress:elapsed && note.duration?Math.min(1,playback.seconds/note.duration):null,title:note.kind==='round'?t('Видеокружок'):t('Голосовое сообщение')},
      reactionPicker:entry?.kind!=='saved' && message.canReact,
      quickReaction:state.chatDirectory && entry?.kind!=='saved' && message.canReact &&
        (fileCard || plainText) && !message.poll && !message.audio &&
        !message.article && !message.service && message.keyboard!=='inline' ? {
          ...item(t('Добавить реакцию'),'reactionPicker',message.id),
          description:[t('Добавить реакцию'),message.out && t('Вы'),(fileCard?card.title:messagePreview(message)).replace(/\s+/gu,' ').slice(0,70)].filter(Boolean).join(' · '),
        } : null,
      savedTags:entry?.kind==='saved' && message.asTags,
      poll:chatPoll(message,state),visual:chatVisual(state,message,showSpoilers),card,phoneAction:!note && phoneAction,documentAction,
      articleRows:[...(summaryRow?[summaryRow]:[]),...visible.rows.map(group=>({at:group.at+(prefix?prefix.length+1:0),...articleRow(state,message,group,showSpoilers)})).filter(row=>row.actions.length)],
      rich,article:!!message.article,textStart:prefix?prefix.length+1:0,
      body: [prefix,visible.text,
        transcript?.expanded && (transcript.noSpeech?t('Речь не обнаружена'):transcript.text),transcript?.partial && transcript.partial+'…',
        transcript?.pending && t('Telegram ещё расшифровывает запись.'),
        transcript?.error && t(transcript.error)].filter(Boolean).join('\n') || (note || message.visual || message.poll || message.attachment || message.article ? '' : t('Сообщение')),
      rows: [...(hasSpoiler?[[{...item(showSpoilers?t('Скрыть спойлер'):t('Показать спойлер'),'spoiler',message.id),slot:'spoiler'}]]:[]),
        ...((message.article?.part || message.article?.shortened) && state.chatDirectory ? [[{...item(t('Прочитать целиком'),'readArticle',message.id,state.busy),slot:'full-article'}]]:[]),
        ...audioRows,...(message.keyboard === 'inline' ? buttonRows(message, state.busy) : []),
        ...entities.filter(e => (['MessageEntityUrl','MessageEntityTextUrl'].includes(e.className) || !state.chatDirectory && e.className==='MessageEntityMention') && !isSpoiled(e,entities))
          .flatMap(e => {
            const literal=visible.text.slice(e.offset,e.offset+e.length);
            const url=e.className==='MessageEntityMention' ? 'https://t.me/'+literal.slice(1) : e.url || literal;
            try {
              const link = new URL(/^www\./i.test(url) ? 'https://' + url : url);
              const route=telegramChatLink(link.href);
              const label=route?.username?'@'+route.username:route?.post?t('Открыть сообщение'):link.hostname;
              return route || ['https:','http:'].includes(link.protocol) ? [[{ ...item(label,'link',link.href), mark:'↗', slot:'url'+e.offset }]] : [];
            } catch { return []; }
          })],
    };}),
    more: state.more, newer:!!state.catchup?.next, unreadId:state.unreadId,
    latest: state.view.name==='feed' && state.chatDirectory ? {
      ...item(t(backToReply?'К ответу':'К последним'),backToReply?'backToReply':'latest'),
      badge:entry?.kind==='saved' ? '' : latestUnreadBadge(state.latestHistory,state.readInbox)
    } : null,
    empty: state.revision ? (entry?.kind === 'bot' ? t('Здесь пока пусто. Начни с /start.') : t('Здесь пока нет сообщений.')) : t('Загружаем историю…'),
    dismissReply: prompt && {...item('×','dismissBotReply',prompt.id,state.busy),description:t('Скрыть запрос бота')},
    composer: prompt ? {...item('↳ '+(prompt.inputPlaceholder || t('Ответить боту')),'botReply',prompt.id,state.busy),
      description:t('Ответить боту')+' · '+(prompt.inputPlaceholder || messagePreview(prompt))} : item(state.topic?.closed ? t(state.topic.unavailable?'Тема больше недоступна.':'Тема закрыта') : entry?.canSend === false ? t('Только чтение') : state.busy ? t('Отправляем…') : reply?.inputPlaceholder || t('Написать…'), 'editor', 'message', state.busy || entry?.canSend === false),
    voice: state.chatDirectory && entry?.canVoice && !state.topic?.closed ? { ...item(t('Голос'), 'record', prompt?.id, state.busy), description: t(prompt?'Ответить голосовым':'Записать голосовое') } : null,
    commands: { ...item('⋯', 'view', { name: 'commands' }), description: t('Меню чата') },
    keyboard: reply ? item(t('Кнопки бота'), 'view', { name: 'reply' }) : null,
  };
}

function feedScene(state,peer){
  const chat=chatScene(state,peer);
  if(state.view.name==='feed'){
    if(state.view.replyHighlight){
      const {id,passage}=state.view.replyHighlight;
      highlightMessage(chat,state.messages.find(m=>m.id===id),passage,state);
    }
    decorateFeed(chat,state);
    if(peer?.kind==='saved'){chat.savedSources=item(t('По чатам'),'savedSources');chat.savedFilter=item(t('Поиск'),'savedFilter');}
  }
  chat.pinBanner=pinBanner(state.pinHead?.message && (state.view.viewportPin || state.pinHead),state.messages);
  return chat;
}

function pinBanner(head,messages){
  const pinned=head?.message;
  if(!pinned)return null;
  const summary=messagePreview(messages.find(m=>m.id===pinned.id) || pinned).replace(/\s+/gu,' ').trim().slice(0,220);
  const label=t('Закреплённое сообщение');
  const ordinal=head.count>1 ? (head.position ? head.position+' / '+head.count : (head.approximate?'≈ ':'')+head.count) : '';
  const heading=[label,ordinal].filter(Boolean).join(' · ');
  return {label:heading,summary,count:head.count,position:head.position,
    open:{...item(label,'openHistoryMessage',{id:pinned.id,fromPin:true}),description:heading+' · '+summary},
    list:item(t('Все закреплённые'),'pins')};
}

function pinnedListTitle(view,head){
  // A partial page and a banner from an earlier pin update cannot give an exact total.
  const matchingHead=head?.message && head.message.id===view.messages[0]?.id && head.revision===view.pinRevision;
  const count=view.next ? (matchingHead ? head.count : null) : view.messages.length;
  if(!Number.isSafeInteger(count) || count<1 || count<view.messages.length)return t('Закреплённые сообщения');
  const form=new Intl.PluralRules(language()).select(count);
  const noun=form==='one'?'закреплённое сообщение':form==='few'?'закреплённых сообщения':'закреплённых сообщений';
  return (view.next && head?.approximate?'≈ ':'')+count+' '+t(noun);
}

function highlightMessage(chat,source,passage,state){
  const bubble=source && chat.messages.find(m=>m.id===source.id);
  if(!bubble)return;
  bubble.highlight=true;
  const offset=historyPassageOffset(source,passage,state.transcripts);
  const brief=state.view.postBrief;
  if(offset!==null && !(brief?.expanded && postSummaryMatches(brief,source,language()))){
    bubble.passage={offset:bubble.textStart+offset,length:passage.text.length};
  }
}

export function homeActions(page, focus, status) {
  const actions=[{...item(t('К чатам'),'dismissHome'),icon:'bots'}];
  if(!page.directory)actions[0]={...item(t('Назад'),'dismissHome'),icon:'recent'};
  if(page.directory){
    actions.push({...item(t('Мой профиль'),'myProfile'),icon:'profile'},item(t('Дайджесты'),'digest'));
    if(page.directory.folders.length)actions.push({...item(t('Вкладки папок'),'homeFolders'),icon:'folder'});
    actions.push(item(t('Обучение'),'quickTour'));
  }
  actions.push(item(t('Закрыть приложение'),'closeApp'));
  const title=GLASSES_APP_NAME;
  return { title, actions:[...actions,item(t('← Назад'),'dismissHome')], sheet:{
    title,home:focus,page,quickCount:actions.length,count:0,status,
  }};
}

export function hudModel(state) {
  const { view, busy } = state;
  const back = item(t('← Назад'), 'back');
  const peer = state.chatDirectory ? state.peer : state.bots.find(entry => entry.username === state.active);
  const bot = peer?.kind==='saved' ? {...peer,name:t('Избранное')} : peer;
  if (state.stage==='loading') return {title:GLASSES_APP_NAME,
    body:t(state.connectionError?'Не удалось подключиться к серверу. Проверь соединение и повтори.':'Проверяем локальную сессию…'),
    actions:state.connectionError?[item(t('Повторить подключение'),'reconnect')]:[]};
  if (state.stage !== 'ready') return { title: GLASSES_APP_NAME, body: t('Войди в Telegram в приложении Even.'), actions: [] };
  if (state.notice) {
    const pages = textPages(state.notice.text);
    const page = Math.min(state.notice.page, pages.length - 1);
    const actions = [item(t('Закрыть'), 'dismiss')];
    if (page > 0) actions.unshift(item(t('↑ Назад по тексту'), 'noticePage', page - 1));
    if (page < pages.length - 1) actions.unshift(item(t('↓ Продолжить чтение'), 'noticePage', page + 1));
    return { title: state.notice.title, body: pages[page], notice:true, actions };
  }
  if(view.waitingForMiniApp)return {title:t('Открыть приложение'),body:t('Открываем…'),notice:true,actions:view.name==='reply'?[back]:[]};
  if(view.name==='document'){
    const ready=view.status==='ready',pdf=view.kind==='pdf';
    const canTurn=ready || view.status==='error' && view.count>1;
    const hint=t(ready && pdf && view.axis==='x'?'↑↓ Сдвиг в стороны':ready && pdf?'↑↓ Прокрутка':'↑↓ Страницы');
    const actions=[];
    if(canTurn && view.tools){
      if(ready)actions.push(item(t('Продолжить чтение'),'documentTools'));
      else actions.push(item(t('Повторить'),'documentPage',0));
      if(view.page<view.count)actions.push(item(t('Следующая страница'),'documentPage',1));
      if(view.page>1)actions.push(item(t('Предыдущая страница'),'documentPage',-1));
      if(ready && pdf){
        const next=view.zoom===1?'150%':view.zoom===1.5?'250%':'100%';
        actions.push(item(t('Масштаб')+' · '+next,'documentZoom'));
        if(view.zoom>1)actions.push(item(t(view.axis==='x'?'Прокрутка по вертикали':'Прокрутка по горизонтали'),'documentAxis'));
        actions.push(item(t(view.original?'Тёмная бумага':'Оригинал страницы'),'documentPaper'));
      }
      actions.push(item(t('Закрыть файл'),'documentClose'));
    }else if(canTurn)actions.push(item(t('Параметры чтения'),'documentTools'));
    else actions.push(item(t('Закрыть файл'),'documentClose'));
    return {title:view.title,body:t(view.status==='error'?view.error:view.status==='loading'?'Загрузка…':view.empty?'Файл пуст.':''),
      readerPage:{kind:view.kind,page:view.page,count:view.count,status:view.status,zoom:view.zoom,axis:view.axis,
        x:view.x,y:view.y,tools:view.tools,original:!!view.original,canvas:view.canvas,rows:view.rows,hint},actions};
  }
  if(view.name==='sponsorDetails'){
    const ad=view.ad;
    const bubble=adBubble(ad);
    bubble.rows=bubble.rows.map(row=>row.filter(a=>a.action!=='sponsorOptions')).filter(row=>row.length);
    if(ad.sponsorInfo || ad.additionalInfo)bubble.rows.push([{...item(t('О рекламодателе'),'sponsorInfo',adRef(ad)),slot:'info'}]);
    if(ad.canReport)bubble.rows.push([{...item(t('Пожаловаться'),'sponsorReport',adRef(ad)),slot:'report'}]);
    return {title:adLabel(ad),actions:[],chat:{key:'sponsor:'+ad.peer+':'+ad.id,itemsOnly:true,messages:[bubble],composer:back,empty:''}};
  }
  if(view.name==='sponsorConfirm')return {title:t('Открыть ссылку?'),body:view.url,
    actions:[back,item(t('Открыть')+' · '+view.host,'confirmSponsor',view.ref,busy)]};
  if(view.name==='sponsorReport')return {title:view.title,actions:[...view.options.map(o=>item(o.label,'sponsorReport',{...view.ref,option:o.id},busy)),back]};
  if(view.name==='sponsorPlayer'){
    const ad=view.ad,image=adImage(ad,'media',true);
    return {title:ad.title,body:adLabel(ad),image,mediaTap:ad.sound && item(ad.button,'sponsorClick',adRef(ad,'fullscreenMedia')),
      actions:[item(t('Пауза / пуск'),'toggleMedia',image.path),item(ad.button,'sponsorClick',adRef(ad,'fullscreenButton')),back]};
  }
  if(view.name==='mentionPicker'){
    const people=view.choices.map(person=>({...item(person.name,'insertMention',person),person,
      description:[person.name,person.username && '@'+person.username].filter(Boolean).join(' · ')}));
    const search=item(t('Поиск'),'searchMentions');
    const more=view.next!=null?[item(t('Ещё'),'moreMentions')]:[];
    return {title:t('Упомянуть'),subtitle:view.query || state.topic?.name || bot?.name,
      people:{id:'mentions:'+view.scope+':'+view.query,search:true,empty:t('Участники не найдены')},
      actions:[back,search,...people,...more]};
  }
  if(view.name==='businessReplies' || view.name==='businessReview')return businessModel(view,bot,busy);
  const delivery=scheduledView(view,bot,state.topic,busy);
  if(delivery)return delivery;
  if(view.name==='savedFilter' || view.name==='savedTagPicker')return savedTagModel(view);
  if (view.name==='savedSources')return savedSourcesModel(view,bot);
  if (view.name==='sharedMedia') return galleryModel(view,state);
  if (view.name === 'messageResults') {
    const selecting=view.selected instanceof Map;
    const pins=view.mode==='pins';
    const title=pins?pinnedListTitle(view,state.pinHead):sharedSections[view.mode]?t(sharedSections[view.mode]):{savedSource:view.query,polls:t('Опросы'),recent:t('Сообщения'),savedSearch:t('Результаты поиска'),search:t('Результаты поиска'),mentions:t('Упоминания'),reactions:t('Новые реакции'),pollVotes:t('Новые голоса')}[view.mode];
    const items=view.messages.map(m=>{
      const name=m.out?t('Вы'):m.sender || bot.name;
      const audio=Object.hasOwn(sharedSections,view.mode) ? sharedAudioDetails(m) : null;
      const preview=(audio?.preview || messagePreview(m)).replace(/\s+/gu,' ').trim();
      const checked=selecting && view.selected.has(m.id);
      const detail={id:m.id,name,preview,date:m.date,icon:selecting?(checked?'✓':'○'):m.pinned?'⌖':'›'};
      if(audio?.duration)detail.durationLabel=audio.duration;
      if(pins)Object.assign(detail,{out:!!m.out,checked});
      return {...item((checked?'✓ ':'')+[name,preview,detail.durationLabel].filter(Boolean).join(' · '),selecting?'toggleMessage':'openHistoryMessage',detail),detail};
    });
    const savedSource=view.mode==='savedSource';
    const header=savedSource && !selecting?item(t('Поиск'),'savedFilter',view.source):selecting?item(t('Действия')+' · '+view.selected.size,'selectedActions',undefined,!view.selected.size):item(t('Выбрать'),'startSelecting');
    const more=view.next?[item(t(pins?'Более ранние закрепы':'Ещё сообщения'),'moreResults')]:[];
    if(pins){
      const control=view.loadError?item(t('Повторить'),'retryPins'):{...header,disabled:!items.length || header.disabled};
      return {title,subtitle:[bot.name,state.topic?.name].filter(Boolean).join(' › '),forum:bot,
        pinnedList:{selecting,focusId:view.focusId},headerAction:control.label,
        emptyLabel:view.loadError || t(view.initialLoad?'Загружаем закрепы…':'Пока нет закреплённых сообщений'),
        actions:[back,control,...more,...items.reverse()]};
    }
    return {title:selecting?t('Выбор сообщений'):title,forum:bot,subtitle:view.mode==='savedSource'?t('Избранное'):view.query || bot.name,headerAction:header.label,emptyLabel:t('Сообщений не найдено'),
      actions:[back,header,...items,...more]};
  }
  if(view.name==='editConflict'){
    const panel={local:view.localExcerpt,remote:view.remoteExcerpt,
      hint:t(view.merge?'Можно совместить изменения.':'При открытии версии Telegram твой текст останется в буфере очков.')};
    return {title:t('Сообщение изменилось'),editConflict:panel,actions:[
      ...(view.merge?[item(t('Объединить правки'),'resolveEdit','merge')]:[]),
      item(t('Править версию Telegram'),'resolveEdit','latest'),back]};
  }
  if(view.name==='reviewCloudDraft'){
    const cloud=view.cloud;
    const body=cloud.editable?(cloud.text || t('Пустой черновик')):t('Черновик с оформлением или вложением');
    const remote=cloud.replyId?'↳ '+(cloud.quote?.preview || t('Сообщение из Telegram'))+' · '+body:body;
    const local=(view.localReply?'↳ '+(view.localReply.text || t('Ответ на сообщение'))+' · ':'')+(view.local || t('Пустой черновик'));
    const hint=[bot?.name,state.topic?.name].filter(Boolean).join(' · ');
    const excerpts=remote!==local ? {remoteExcerpt:editExcerpt(local,remote),localExcerpt:editExcerpt(remote,local)} : {};
    return {title:t(view.differs?'Сравнить черновики':'Черновик в Telegram'),editConflict:{remote,local,...excerpts,hint},
      actions:[...(cloud.editable?[item(t('Взять из Telegram'),'useCloudDraft'),
        ...(view.differs?[item(t('Заменить своим'),'keepLocalDraft')]:[])]:[]),back]};
  }
  const actionOrigin=state.stack?.at(-1);
  const actionView=messageActionView(view.name==='messageActions'?{...view,closed:state.topic?.closed ?? view.closed,
    postSummaryAction:state.chatDirectory && ['feed','historyWindow'].includes(actionOrigin?.name)}:view,bot);
  if(actionView && view.name==='messageActions'){
    const context=state.stack?.findLast(v=>v.name==='historyWindow' || v.name==='feed');
    const window=context?.name==='historyWindow';
    const background=chatScene(context?{...state,view:context,messages:window?context.messages:state.messages}:state,bot);
    if(window)background.key+=':around:'+context.target;
    const quote=view.messages.length===1 ? actionView.body : actionView.title;
    return {...actionView,sheet:{messageIds:view.messages.map(m=>m.id).join(','),title:quote,chatTitle:state.topic?.name || bot.name,background,
      quickCount:actionView.actions.length-1,count:0,wrapFocus:true}};
  }
  if(actionView)return actionView;
  if(view.name.startsWith('digest')){
    const model=digestModel(view,back,state.chats);
    if(model)return model;
  }
  if(view.name==='digestEntry'){
    const rows=[...(view.row.unavailable?[]:[[item(t('Открыть чат'),'digestChat',view.row.id)]]),
      [item(t('Убрать из сводки'),'digestRemove',view.row.id)],[back]];
    return {title:view.row.name,body:view.row.preview,rows,actions:rows.flat()};
  }
  if(view.name==='digestZoneGroup'){
    const rows=[[item(view.local,'digestZoneDone',view.local),...(view.local==='UTC'?[]:[item('UTC','digestZoneDone','UTC')])]];
    for(let i=0;i<view.groups.length;i+=3)rows.push(view.groups.slice(i,i+3).map(g=>item(g,'digestZoneGroup',g)));
    rows.push([back]);
    return {title:t('Часовой пояс'),body:view.chosen,rows,actions:rows.flat()};
  }
  if(view.name==='digestSchedule'){
    const {time,zone,enabled}=view;
    const rows=[[item(time,'digestTimeEdit'),item(zone,'digestZoneEdit')],
      [item(enabled?t('Отключить расписание'):t('Включить расписание'),'digestSwitch',!enabled,!enabled && !view.canSchedule)],
      ...(state.assistantUsername?[[item(t('Тихие часы'),'quietHours')]]:[]),
      [back,item(t('Сохранить'),'digestSave')]];
    return {title:t('Расписание'),body:view.canSchedule?t('По расписанию бот присылает счётчики. AI-итог доступен по запросу.'):t('Для доставки нужны подключённый Telegram и личный бот'),
      rows,actions:rows.flat()};
  }
  if(view.name==='quietHours'){
    const {enabled,start,end,zone}=view;
    const rows=[[item(t(enabled?'Тихие часы включены':'Тихие часы выключены'),'quietSwitch',!enabled)],
      [item(t('Начало')+' · '+start,'digestTimeEdit','start'),item(t('Окончание')+' · '+end,'digestTimeEdit','end')],
      [item(zone,'digestZoneEdit')],[back,item(t('Сохранить'),'quietSave',undefined,start===end)]];
    return {title:t('Тихие часы'),body:t(start===end?'Выбери разное время начала и окончания.':'Звук напоминаний и сводок'),
      quietHours:{enabled,start,end},actions:rows.flat()};
  }
  if(view.name==='digestTimeEdit'){
    const [hour,minute]=view.time.split(':');
    const rows=[[item('− 1 '+t('ч'),'digestAdjust',-60),item('+ 1 '+t('ч'),'digestAdjust',60)],
      [item('− 10 '+t('мин'),'digestAdjust',-10),item('− 1 '+t('мин'),'digestAdjust',-1),item('+ 1 '+t('мин'),'digestAdjust',1),item('+ 10 '+t('мин'),'digestAdjust',10)],
      [back,item(t('Готово'),'digestTimeDone')]];
    const title={start:'Начало тихих часов',end:'Окончание тихих часов'}[view.field] || 'Время доставки';
    return {title:t(title),clockEditor:{hour,minute,zone:view.zone},actions:rows.flat()};
  }
  if(view.name==='digestZoneEdit'){
    const zones=view.zones.slice(view.start,view.start+4);
    const rows=zones.map(zone=>[item((zone===view.chosen?'✓ ':'')+zone,'digestZoneDone',zone)]);
    rows.push([back,...(view.start?[item('‹','digestZonePage',-4)]:[]),...(view.start+4<view.zones.length?[item('›','digestZonePage',4)]:[])]);
    return {title:t('Часовой пояс'),body:view.chosen,rows,actions:rows.flat()};
  }
  if (view.name === 'historyWindow') {
    const chat=chatScene({...state,messages:view.messages},bot);
    const target=view.messages.find(m=>m.id===view.target);
    chat.key+=':around:'+view.target;chat.newer=false;chat.unreadId=null;
    chat.more=false;
    if(view.fromPin){
      chat.pinTrail=true;
      chat.pinBanner=pinBanner(view.scrolledFromPin ? state.pinHead?.message && (view.viewportPin || state.pinHead) : view.pinHead,view.messages);
    }
    highlightMessage(chat,target,view.passage,state);
    const parent=state.stack?.at(-1);
    if((view.fromPin || parent?.mode==='pins') && ['photo','filePhoto'].includes(target?.visual?.kind) && !target.expiring){
      chat.pinnedPhotoId=target.id;
    }
    chat.composer=item(t(parent?.mode==='pins'?'К закреплённым':parent?.name==='catchUp'?'К выжимке':view.fromPinEvent?'К событию':view.fromLink==='origin'?'К исходному чату':(view.article || view.fromPin || view.fromLink)?'К переписке':parent?.sourceMessage?'К медиа':'К результатам'),'back');
    chat.commands=target?{...item('⋯','singleActions',target),description:t('Действия с сообщением')}:null;chat.keyboard=null;
    chat.voice=bot.canPin && target ? item(target.pinned?t('Снять'):t('Закрепить'),'pinDialog',target.id) : null;
    return {title:state.topic?.name || bot.name,actions:[],chat};
  }
  if(view.name==='linkedStart'){
    const rows=[[item(t('Запустить бота'),'linkedStart',undefined,busy),back]];
    return {title:bot.name,body:'/start'+(view.start?' '+view.start:''),rows,actions:rows.flat()};
  }
  if (view.name === 'pinDialog') {
    const actions=bot.kind==='user' && view.pin
      ? [item(t('Только у меня'),'applyPin',true),item(t('У обоих'),'applyPin',false)]
      : [item(view.pin?t('Закрепить'):t('Снять закрепление'),'applyPin',bot.kind==='user' || bot.kind==='saved')];
    const rows=[actions,[back]];
    return {title:view.pin?t('Закрепить сообщение?'):t('Снять закрепление?'),actions:rows.flat(),rows};
  }
  if(view.name==='speechLanguage'){
    const labels={keyboard:t('Как раскладка')+' · '+(speechLanguages[view.keyboard] || speechLanguages.ru),auto:t('Определить по записи'),...speechLanguages};
    const choice=id=>item((id===(state.speechPreference || 'keyboard')?'✓ ':'')+labels[id],'setSpeechLanguage',id);
    const rows=[['keyboard','auto'],['ru','en','fr'],['es','pt-BR']].map(group=>group.map(choice));
    rows.push([back]);
    return {title:t('Язык диктовки'),rows,actions:rows.flat()};
  }
  if (view.name === 'voice') {
    const seconds = state.voice?.seconds || 0;
    const duration = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    const recording = state.voice?.recording;
    if(state.voice?.dictation){
      const voice=state.voice,error=t(voice.inputIssue || voice.error || '');
      const label=speechLanguages[voice.language] || t('Определить по записи');
      const ready=voice.data && !voice.working;
      const status=voice.inputIssue?t('Диктовка'):error?t('Запись готова к повтору'):recording?t(voice.working?'Подключаем микрофон…':'Диктовка'):ready?t('Диктовка записана'):t('Расшифровываем…');
      const actions=voice.inputIssue?[item(t('Записать снова'),'recordDictationAgain'),...(voice.data?[item(t('Язык диктовки'),'speechLanguage')]:[])]:
        recording?[item(t('Остановить запись'),'stopVoice',undefined,busy)]:
        ready?[{...item(t(error?'Повторить':'Распознать'),'recognizeDictation'),description:t(error?'Повторить распознавание':'Распознать')},item(t('Язык диктовки'),'speechLanguage')]:[];
      return {title:status,body:error || label,dictation:{duration,label,error,recording,waveform:voice.waveform || [],recipient:voice.recipient || (voice.personal?t('Мои фразы'):bot?.name)},
        actions:[...actions,item(t('Отменить'),'cancelVoice')]};
    }
    const chat = chatScene(state, bot);
    chat.voiceDraft = {
      duration, recording, waveform: state.voice?.waveform || [],
      status: t(recording ? 'Запись голосового' : 'Голосовое'),
      cancel: item(t('Отменить'), 'back', undefined, busy),
      primary: recording
        ? {...item(t('Стоп'), 'stopVoice', undefined, busy), description: t('Остановить запись')}
        : {...item(t('Отправить'), 'sendVoice', undefined, busy), description: t('Отправить голосовое')},
    };
    return {title:state.topic?.name || bot?.name,subtitle:state.voice.reply?'↳ '+state.voice.reply.text:'',actions:[],chat};
  }
  if(view.name==='pollRetract'){
    const rows=[[back,item(t('Отозвать голос'),'pollConfirmRetract',view.id)]];
    return {title:t('Отозвать голос?'),body:view.question,rows,actions:rows.flat()};
  }
  if(view.name==='pickAttachment' || view.name==='attachment'){
    const recipient=[bot?.name,state.topic?.name].filter(Boolean).join(' · ');
    if(view.name==='pickAttachment'){
      const hint=state.topic?.closed?'Тема закрыта':mayChooseAttachments(bot)?
        'Выбери вложение в приложении Even на телефоне.':'В этот чат нельзя отправить такое вложение.';
      return {title:t('Прикрепить'),subtitle:recipient,body:t(hint),uploadPanel:{picking:true,reply:view.reply?.text},actions:[back]};
    }
    const count=view.parts.length,many=count>1,part=view.parts[view.index];
    const size=attachmentCard({kind:'file',size:part.size}).detail;
    const detail=[many && (view.index+1)+' / '+count,size].filter(Boolean).join(' · ');
    const locked=busy || !!view.uncertain;
    const modes=view.chooseMode?[false,true].map(asFile=>({...item(t(asFile?(many?'Как файлы':'Как файл'):(many?'Как фотографии':'Как фото')),'attachmentMode',asFile,locked),checked:asFile===view.asFile})):[];
    const paging=many?[{...item('‹','attachmentStep',-1,busy || !view.index),description:t('Предыдущее вложение')},
      {...item('›','attachmentStep',1,busy || view.index===count-1),description:t('Следующее вложение')}]:[];
    const actions=[...paging,...modes,item(t(view.caption?'Правка подписи':'Добавить подпись'),'editor','albumCaption',locked),
      ...(!view.asFile?[{...item(t('Под спойлером'),'attachmentSpoiler',undefined,locked),checked:!!view.spoiler}]:[]),
      ...(!view.asFile && view.caption?.trim()?[item(t(view.captionAbove?'Опустить подпись':'Поднять подпись'),'attachmentCaptionPosition',undefined,locked)]:[]),
      back,item(t(view.uncertain?'Повторить отправку':view.asFile?(many?'Отправить файлы':'Отправить файл'):'Отправить'),'sendAttachment',undefined,busy || !!state.topic?.closed || !maySendAttachments(bot,view.parts,view.asFile))];
    const title=view.asFile?(many?'Отправить файлы?':'Отправить файл?'):(many?'Отправить альбом?':'Отправить вложение?');
    return {title:t(title),subtitle:recipient,body:part.name,
      uploadPanel:{detail,thumbnail:part.thumbnail,many,caption:view.caption,asFile:view.asFile,reply:view.reply?.text},actions};
  }
  if(view.name==='albumSelection'){
    const actions=[back],allowed=view.members.filter(canForwardMessage);
    if(!view.members.length)return {title:t('Переслать альбом'),empty:t('Альбом больше недоступен.'),albumSelection:view.albumId,actions};
    for(const [i,message] of view.members.entries()){
      const image=chatVisual(state,message,state.revealedSpoilers?.has(message.id));
      const label=t(image.kind==='video'?'Видео':'Фото')+' '+(i+1);
      const checked=view.selected.has(message.id),disabled=!canForwardMessage(message);
      actions.push({...item(label,'albumToggle',message.id,disabled),image,checked,
        description:label+' · '+t(disabled?'Пересылка недоступна':checked?'Выбрано':'Не выбрано')});
    }
    const active=view.members.findIndex(m=>m.id===view.id);
    actions.push(item(t(view.selected.size===allowed.length && allowed.length?'Снять все':'Выбрать все'),'albumSelectAll',undefined,!allowed.length));
    if(active>=0)actions.push(item(t('Только №')+' '+(active+1),'albumSelectOne',view.id,!canForwardMessage(view.members[active])));
    actions.push(item(t('Дальше')+' · '+view.selected.size,'albumRecipients',undefined,!view.selected.size));
    return {title:t('Переслать альбом'),subtitle:allowed.length?t('Выбрано')+' · '+view.selected.size+' / '+view.members.length:t('Пересылка недоступна'),
      albumSelection:view.albumId,actions};
  }
  if(view.name==='albumMedia'){
    const members=view.members || albumMembers(state.messages,view.albumId);
    const index=members.findIndex(m=>m.id===view.id),message=members[index];
    if(!message)return {title:t('Альбом'),body:t('Сообщение недоступно'),actions:[back]};
    const visual=chatVisual(state,message,state.revealedSpoilers?.has(message.id));
    const image=visual.fullPath?{...visual,path:visual.fullPath,playing:true,animated:true}:visual;
    const actions=[];
    if(index>0)actions.push({...item(t('Предыдущее'),'albumStep',members[index-1].id),step:-1});
    if(image.hidden)actions.push(item(t('Показать спойлер'),'spoiler',message.id));
    else{
      if(image.kind==='photo')actions.push(zoomButton(image));
      if(image.animated)actions.push(item(t('Пауза / пуск'),'toggleMedia',image.path));
      if(message.mediaSpoiler)actions.push(item(t('Скрыть спойлер'),'spoiler',message.id));
    }
    if(index+1<members.length)actions.push({...item(t('Следующее'),'albumStep',members[index+1].id),step:1});
    if(view.sourceMessage)actions.push(item(t('К сообщению'),'openHistoryMessage',{id:message.id}));
    actions.push(back);
    if(!bot?.protectedContent && canForwardMessage(message))actions.push({...item(t('Переслать'),'forwardAlbum',message.id),header:true});
    const caption=spoilerPreview(message.text,message.entities).replace(/\s+/gu,' ').trim();
    return {title:t('Альбом')+' · '+(index+1)+' / '+members.length,body:caption,image,albumId:view.albumId,actions};
  }
  if(view.name==='photoZoom'){
    const crop=photoWindow(view.image,view);
    const axis=t(view.axis==='x'?'По горизонтали':'По вертикали');
    const title=t('Фото')+'  ·  '+new Intl.NumberFormat(language(),{maximumFractionDigits:1}).format(crop.magnification)+'×';
    if(view.locating){
      const regions=photoRegions(view);
      return {title:t('Выбрать участок'),image:view.image,photoZoom:crop,photoLocator:regions,tools:true,inverted:!!view.inverted,
        actions:regions.points.map((point,index)=>item(t('Участок')+' '+(index+1)+' / '+regions.points.length,'photoRegion',point)).concat(back)};
    }
    const actions=view.tools?[
      item('＋','photoLevel',1,view.level>=2),item('−','photoLevel',-1,!view.level),
      {...item(view.axis==='x'?'↕':'↔','photoAxis',undefined,
        view.axis==='x'?crop.h>=view.image.height-.001:crop.w>=view.image.width-.001),description:t(view.axis==='x'?'По вертикали':'По горизонтали')},
      {...item(t('Участок'),'photoLocate'),description:t('Выбрать участок')},
      {...item(t(view.inverted?'Вернуть':'Негатив'),'photoTextMode'),checked:!!view.inverted,
        description:t(view.inverted?'Вернуть исходные тона фото':'Инвертировать тона фото')},
      item(t('Готово'),'photoTools'),item(t('Целиком'),'photoFit')
    ]:[item(t('Масштаб и сдвиг'),'photoTools')];
    const position=new Intl.NumberFormat(language(),{style:'percent'}).format(view[view.axis]);
    const body=[view.tools?t('Масштаб и сдвиг'):'↑ ↓  '+axis+' · '+position,view.inverted && t('Инверсия включена')].filter(Boolean).join(' · ');
    return {title,body,image:view.image,photoZoom:crop,inverted:!!view.inverted,tools:view.tools,actions};
  }
  if (view.name === 'media') return {title:view.image.fileName || (view.image.kind==='gif'?'GIF':t({sticker:'Стикер',round:'Видеокружок',video:'Видео',photo:'Фото'}[view.image.kind] || 'Фото')),
    body:view.image.previewOnly?t('Миниатюра · файл больше 32 МБ'):undefined,
    image:view.image,actions:[...(['photo','filePhoto'].includes(view.image.kind) && !view.image.hidden?[zoomButton(view.image)]:[]),...(view.image.kind==='gif' || view.image.animated?[item(t('Пауза / пуск'),'toggleMedia',view.image.path)]:[]),
      ...(view.conceal?[item(t('Скрыть спойлер'),'articleSpoiler',view.conceal)]:[]),...(view.sourceMessage?[item(t('К сообщению'),'openHistoryMessage',{id:view.sourceMessage})]:[]),back]};
  if (view.name === 'topics') {
    const topics=view.topics || [],next=view.next;
    const initial=!view.checked && !topics.length;
    const loading=Boolean(view.scanning || (view.pending && initial));
    const emptyLabel=view.error || (loading?t('Загружаем темы…'):view.query?t('Темы не найдены'):view.unreadOnly?t('Все темы прочитаны'):t('Нет доступных тем'));
    const actions = [back, item(t('Профиль'), 'profile'),
      view.query?item(t('Закрыть поиск'),'clearTopicSearch'):item(t(view.unreadOnly?'Показать все темы':'Показать непрочитанные темы'),'toggleUnreadTopics'),
      item(t('Найти тему'),'topicSearch'),
      ...topics.map(topic => {
      const status=receiptLabel(rowReceipt(topic));
      return {...item(topic.name,'topic',topic),description:status ? topic.name+' · '+status : undefined};
    })];
    if (next) actions.push(item(t('Ещё темы'),'moreTopics',undefined,!!view.pending));
    if(view.error)actions.push(item(t('Повторить'),'retryTopics'));
    return { title: bot?.name || t('Темы'), forum: bot, identityBadge:bot?.identityBadge, identityDescription:badgeDescription(bot?.identityBadge),
      topicFilter:{active:!!view.unreadOnly && !view.query,query:view.query,focusId:view.focusTopic},subtitle:view.query || (topics.length?view.error:undefined),
      emptyLabel:topics.length?undefined:emptyLabel,loading,actions };
  }
  if(view.name==='profilePhotos'){
    const current=view.photos[view.index];
    const path='/api/chats/'+view.peerId+'/profile-photos?'+new URLSearchParams({key:current.key,id:current.id});
    const date=current.date && new Intl.DateTimeFormat(language(),{day:'numeric',month:'short',year:'numeric'}).format(current.date*1000);
    return {title:view.title,body:[date,String(view.index+1)+' / '+view.photos.length+(view.next?'+':'')].filter(Boolean).join(' · '),
      image:{kind:'photo',path,width:current.width,height:current.height},
      actions:[zoomButton({kind:'photo',path,width:current.width,height:current.height}),...(view.index?[item(t('Предыдущее'),'profilePhotoStep',-1)]:[]),
        ...(view.index+1<view.photos.length || view.next?[item(t('Следующее'),'profilePhotoStep',1)]:[]),back]};
  }
  if(view.name==='commonGroups'){
    const rows=view.chats.map(chat=>({...item(chat.name,'openCommonGroup',chat.id),person:chat}));
    return {title:t('Общие группы'),subtitle:bot.name,people:{id:'common:'+bot.id,focus:view.focus,empty:t('Общих групп пока нет')},
      actions:[back,...rows,...(view.next?[item(t('Показать ещё'),'commonGroupsMore')]:[])]};
  }
  if (view.name === 'profile') {
    const p = state.profile;
    const kind = { bot:t('Бот'), channel:t('Канал'), group:t('Группа'), user:t('Пользователь') }[p.kind];
    const actions = [back];
    if(p.photo)actions.push(item(t('Фото профиля'),'profilePhotos'));
    if(p.kind==='bot' && p.mainApp)actions.push(item(t('Открыть приложение'),'mainApp'));
    if(['user','bot'].includes(p.kind) && p.canSend && !state.topic?.closed)
      actions.push(item(t('Написать в чат'),'profileMessage'));
    if(p.kind!=='saved' && p.id===state.active && !state.topic)actions.push(item(t('Уведомления'),'notifications'));
    if(p.kind==='user' && p.commonChatsCount!==0){
      const count=p.commonChatsCount;
      actions.push(item(t('Общие группы')+(count>0?' · '+count:''),'commonGroups'));
    }
    if (['group','channel','saved'].includes(p.kind))actions.push(item(t('Опросы'),'polls'));
    if (p.communityAvailable && p.communityId) actions.push(item(t('Чаты сообщества'), 'community', p.communityId));
    if(p.digestSelected!==undefined)actions.push(item(t(p.digestSelected?'Подборки чата':'В сводку'),'digestChoose',p.id));
    for(const [section,name] of Object.entries(sharedSections)){
      actions.push({...item(t(name),['photos','gifs'].includes(section)?'galleryTab':'profileShared',section),sharedSection:section});
    }
    return { title:t(p.kind==='saved'?'Мой профиль':'Профиль'), profile:p, profileFocus:view.focus, profilePage:view.page ?? 0,
      identityDescription:badgeDescription(p.identityBadge), body:p.about?.trim() || t('Описание не указано.'),
      sub:[badgeDescription(p.identityBadge),presenceLabel(p.presence) || kind,p.username && '@'+p.username,p.count && (p.count+' '+t('участников'))].filter(Boolean).join(' · '), actions };
  }
  if(view.name==='emojiPacks'){
    const rows=view.packs.map(pack=>{
      const params=new URLSearchParams({cover:pack.id,section:view.section || 'installed'});
      if(state.topic)params.set('topic',state.topic.id);
      const coverPath=pack.coverId?'/api/emoji/'+pack.coverId:'/api/chats/'+state.active+'/emoji-packs?'+params;
      return {...item(pack.name,'emojiPack',pack),detail:{...pack,coverPath,preview:String(pack.count)+' · '+t('Эмодзи')}};
    });
    const featured=view.section==='featured';
    const switchSection=item(t(featured?'Установленные':'Рекомендованные'),'emojiPackSection',featured?'installed':'featured');
    return {title:t('Наборы эмодзи'),forum:{id:'emoji-packs-'+view.section,name:t('Эмодзи'),focusPack:view.focusPack},subtitle:t(featured?'Рекомендованные':'Установленные'),
      headerAction:switchSection.label,emptyLabel:t(featured?'Нет рекомендованных наборов':'Нет установленных наборов эмодзи'),actions:[back,switchSection,...rows]};
  }
  if(view.name==='emojiPack')return emojiPackModel(view,back);
  if (view.name === 'emoji') {
    const actions=composerEmoji.map(e=>({...item(e,'insertEmoji',e),caption:emojiCaption(e),description:e+' · '+emojiCaption(e)}));
    const editor=state.stack?.findLast(v=>v.name==='editor');
    if(state.chatDirectory && ['message','quickReply'].includes(editor?.target))actions.unshift(item(t('Наборы эмодзи'),'emojiPacks'));
    actions.push(back);return {title:t('Эмодзи'),standardEmoji:true,wrapKeyboard:true,actions};
  }
  if (view.name === 'editWords') {
    const parts = editableWords(state.draft);
    return {title:t(view.anchor?'Конец выделения':'Выбери слово'),wordPicker:state.draft,wordCursor:view.anchor?.start ?? state.cursor,rangeAnchor:view.anchor,actions:[
      ...parts.map(m=>item(m.text, 'word', {start:m.start, end:m.end})), back]};
  }
  if (view.name === 'quoteStart' || view.name === 'quoteEnd') {
    const end=view.name==='quoteEnd';
    return {title:t(end?'Выбери конец цитаты':'Выбери начало цитаты'),wordPicker:view.display,
      wordCursor:view.wordCursor ?? 0,rangeAnchor:end?view.anchor:undefined,
      actions:[...view.parts.map(range=>item(view.display.slice(range.start,range.end),'quoteWord',range)),back]};
  }
  if (view.name === 'word') {
    const editor=state.stack.findLast(v=>v.name==='editor');
    const rows = [
      [item(t('Заменить с клавиатуры'),'replaceWord'),...(editor?.dictation && !editor.field?.closed?[item(t(view.multiple?'Продиктовать замену':'Заменить слово диктовкой'),'dictateWord')]:[])],
      ...(!view.multiple && editableWords(state.draft).length>1?[[item(t('Выделить до слова'),'extendWords')]]:[]),
      [item(t(view.multiple?'В начало выделения':'Вставить перед словом'),'cursorWord','start'),item(t(view.multiple?'В конец выделения':'Вставить после слова'),'cursorWord','end')],
      [item(t(view.multiple?'Стереть выделенное':'Удалить слово'),'deleteWord'),back],
    ];
    return {title:t('Правка'),body:state.draft.slice(view.start,view.end),rows,actions:rows.flat()};
  }
  if(view.name==='savedGifs'){
    const gif=view.gifs[view.index],title=t('Сохранённые GIF');
    if(!gif)return {title,savedGifs:true,body:t('Пока нет сохранённых GIF. Открой меню сообщения с GIF и выбери «Сохранить GIF».'),actions:[back]};
    const many=view.gifs.length>1,lock=busy || !!view.uncertain;
    return {title:title+' · '+(view.index+1)+' / '+view.gifs.length,body:[bot?.name,state.topic?.name].filter(Boolean).join(' · '),
      savedGifs:true,image:gif,actions:[...(many?[item(t('Предыдущее'),'gifStep',-1,lock),item(t('Следующее'),'gifStep',1,lock)]:[]),
        item(t(view.uncertain?'Повторить отправку':'Отправить'),'sendGif',gif.id,busy || !!state.topic?.closed || !bot?.canGif),back]};
  }
  if(view.name==='stickers')return stickerPicker(view,busy);
  if(view.name==='stickerConfirm'){
    const recipient=[bot?.name,state.topic?.name].filter(Boolean).join(' · ');
    const sticker=view.sticker;
    const original=view.reply?.text;
    return {title:t(original?'Ответить стикером':'Отправить стикер?'),body:!sticker.visual && original?recipient+'\n↳ '+original:recipient,
      stickerReply:sticker.visual && original,image:sticker.visual?{...sticker.visual,path:'/api/stickers/'+sticker.id+'/content'}:undefined,
      actions:[item(t(view.uncertain?'Повторить отправку':'Отправить'),'sendSticker',sticker.id,busy || state.topic?.closed || !(bot?.canSticker ?? bot?.canSend)),
        item(t(view.favorite?'Убрать из избранных':'В избранные'),'stickerFavorite',!view.favorite,busy),back]};
  }
  if (view.name === 'web' && state.web?.popup) {
    const {popup}=state.web;
    const labels={ok:'OK',cancel:t('Отменить'),close:t('Закрыть')};
    const actions=popup.buttons.map((b,index)=>({
      ...item(labels[b.type] || b.text,'webPopup',{token:popup.token,index}),destructive:b.type==='destructive'
    }));
    return {title:popup.title || state.web.host,web:state.web,webPopup:popup,actions};
  }
  if (view.name === 'web' || view.name === 'webMenu') {
    const web = state.web;
    if(web.choice){
      const choice=web.choice;
      const choose=(label,command,args={})=>item(label,'webChoice',{token:choice.token,command,...args});
      const actions=choice.options.map(o=>({...choose(o.label || t('Без названия'),'pick',{index:o.index,selected:!o.selected}),
        disabled:o.disabled,checked:o.selected,group:o.group,token:choice.token}));
      const page=choice.offset/choice.pageSize;
      if(page)actions.push(choose(t('Назад по списку'),'page',{page:page-1}));
      if(choice.offset+choice.options.length<choice.total)actions.push(choose(t('Ещё'),'page',{page:page+1}));
      if(choice.multiple)actions.push(choose(t('Готово'),'done'));
      actions.push(choose(t('Отмена'),'cancel'));
      return {title:choice.label || t('Выбор на странице'),web,webSheet:true,webChoice:choice,actions};
    }
    const nativeRows=miniButtonRows(web).map(row=>row.map(key=>{
      const button=web[key];
      return {...item(button.text ?? button,'webAct',key,button.active===false),token:button.token,progress:button.progress};
    }));
    if (view.name==='web') return {title:web.title || web.host || t('Браузер'),web,nativeRows,
      actions:[item(t('Управление'),'webMenu')]};
    const tile = (icon, label, detail, action, value) => ({...item(label, action, value), icon, detail});
    const actions = [
      ...nativeRows.flat(),
      tile('browse', web.focused ? t('Листать страницу') : t('Выбирать кнопки'), t('Жестами на очках'), 'webMode'),
      tile('zoom', t('Масштаб'), Math.round(web.zoom * 100) + '%', 'webAct', 'zoom'),
      tile('contrast', t('Оформление'), web.contrast ? t('Для очков') : t('Исходное'), 'webAct', 'appearance'),
      ...(web.canGoBack ? [tile('previous',t('Назад'),t('По странице'),'webAct','back')] : []),
      tile('chat',t(web.returnLabel || 'Вернуться в чат'),t('Закрыть страницу'),'closeWeb'),
      {...item(t('Свернуть панель'),'back'), icon:'close'}
    ];
    return {title: web.title || web.host, web, webSheet:true, nativeRows, actions};
  }
  if(view.name==='dialogActions'){
    const row=view.row;
    const actions=[];
    if(['user','group','channel','saved'].includes(row.kind))
      actions.push({...item(t('Быстрый дайджест'),'quickDigest',row.id,busy),icon:'catchUp'});
    if (row.kind==='bot' && row.mainApp) actions.push(item(t(view.openingApp?'Открываем…':'Открыть приложение'),'directoryApp',row.id,busy));
    const read=!!(row.unread || row.unreadMark);
    if(row.topMessage)
      actions.push(item(t(read?'Пометить прочитанным':'Пометить непрочитанным'),read?'dialogRead':'dialogUnread',undefined,busy));
    if(row.kind!=='saved' && row.id!=='777000')
      actions.push(item(t(row.archived?'Из архива':'В архив'),row.archived?'dialogUnarchive':'dialogArchive',undefined,busy));
    actions.push({...item(t('В сводку'),'digestChoose',row.id,busy),icon:'digest'});
    const directory=hudModel({...state,view:{name:'chats'}});
    const title=row.kind==='saved'?t('Избранное'):row.name;
    return {title,actions:[...actions,back],sheet:{title,directory,focusId:row.id,quickCount:actions.length,count:0}};
  }
  if (view.name === 'community') {
    const actions = [back, item(t('Описание'), 'communityAbout'), ...view.members.map(row => {
      const kind = {group: 'Группа', channel: 'Канал', bot: 'Бот', user: 'Личный чат'}[row.kind];
      const detail = {...row, preview: row.preview || t(row.readable ? kind : 'История недоступна')};
      return {...item(row.name, 'communityMember', detail, !row.readable), detail};
    })];
    return {title: view.community.name, forum: view.community, subtitle: t('Чаты сообщества'),
      emptyLabel: t('Нет доступных чатов'), actions};
  }
  if (view.name === 'chats') {
    const chats = state.chats.map(chat => chat.kind==='saved'?{...chat,name:t('Избранное')}:chat);
    const folderNames = new Map(state.folders.map(f => [f.id, f.title]));
    const actions = [item(t('Избранное'), 'saved'), item(t('Поиск'), 'editor', 'search'),
      state.query ? item(t('Закрыть поиск'), 'clearSearch') : item(t('Вкладки папок'), 'folderTabs'),
      ...chats.flatMap(chat => {
        const details = [chat.identityBadge && badgeDescription(chat.identityBadge),chat.muted && t('Без звука'),receiptLabel(rowReceipt(chat)),
          ...(chat.folderTags || []).map(id => folderNames.get(id))].filter(Boolean);
        const row = {...item(chat.name, 'open', chat.id), chat,
          description: details.length ? [chat.name, ...details].join(' · ') : undefined};
        if (chat.kind !== 'bot' || !chat.mainApp || chat.unread || chat.unreadMark ||
            chat.mentions || chat.unreadReactions || chat.unreadPollVotes) return [row];
        const progress = view.openingApp === chat.id;
        const label = t(progress ? 'Открываем…' : 'Открыть');
        return [row, {...item(label, 'directoryApp', chat.id), progress,
          description:(progress ? label : t('Открыть приложение'))+' · '+chat.name}];
      })];
    if (state.chatMore) actions.push(item(t('Ещё чаты'), 'moreChats'));
    if (state.query && /^@?[a-z][a-z0-9_]{3,31}$/i.test(state.query)) actions.push(item(t('Открыть')+' @' + state.query.replace(/^@/, ''), 'resolve', state.query));
    if (state.chatError) actions.push(item(t('Повторить'), 'retryChats'));
    return { title: state.query ? t('Поиск') : t('Чаты'), actions, directory: {
      assistant: !!state.assistantUsername, folder: state.folder, folders: state.folders.map(f=>['all','archive'].includes(f.id)?{...f,title:t(f.title)}:f), query: state.query, focusId: state.lastChat, focusApp:view.appFocus,
      hint: state.chatError || (state.scanning ? t('Загружаем чаты…') : t('Чатов пока нет')),
    } };
  }
  if (view.name === 'bots') {
    const offset = view.page * 18;
    const actions = state.bots.slice(offset, offset + 18).map(entry => item(entry.name, 'open', entry.username));
    if (offset) actions.push(item(t('↑ Другие боты'), 'botsPage', view.page - 1));
    if (offset + 18 < state.bots.length) actions.push(item(t('↓ Другие боты'), 'botsPage', view.page + 1));
    actions.push(item(t('+ Добавить бота'), 'editor', 'bot'));
    return { title: t('Telegram · Боты'), body: '', actions };
  }
  if(view.name==='topicStatus'){
    const stale=!state.topic?.canManage || state.topic.id!==view.id || state.topic.name!==view.previousName || state.topic.closed===view.closed;
    const confirm=item(t(view.closed?'Закрыть тему':'Открыть тему'),'changeTopicStatus',undefined,busy || stale);
    return {title:t(view.closed?'Закрыть тему?':'Снова открыть тему?'),body:view.previousName,
      rows:[[back,confirm]],actions:[back,confirm]};
  }
  if (view.name === 'editor') {
    const title = view.target==='digestName'?t(view.rename?'Переименовать':'Новая подборка'):view.target==='topicSearch'?t('Найти тему'):view.target==='mentionSearch'?t('Найти участника'):view.target==='personalPhrase'?t(view.originalPhrase?'Изменить фразу':'Новая фраза'):view.target==='tagName'?t('Имя метки'):view.target==='tagQuery'?t('Поиск в Избранном'):view.target==='albumCaption'?t('Подпись к альбому'):view.target==='editSent' ? t(view.edit.kind==='caption'?'Правка подписи':'Правка сообщения') : view.target === 'bot' ? t('Добавить бота') : view.target === 'search' || view.target==='forwardSearch' ? t('Поиск чатов') : view.target==='historySearch'?t('Найти в переписке'):view.reply?t('Ответ на сообщение'):t('Новое сообщение');
    const cursor = state.cursor ?? state.draft.length;
    const rows = composerRows(view,state.draft,cursor,busy,!!state.clipboard,!!(state.account?.premium && bot?.kind==='user' && view.target==='message' && !view.reply),state.personalPhrases,bot?.canSend && !state.topic?.closed ? state.botCommands : [],bot);
    let wordHint;
    if (view.section === 'words') {
      const typedGroups = Array.from(view.pattern || '', n => Number(n) + 1).join(' · ');
      const prefix = rows.flat().find(k => k.literalPrefix)?.literalPrefix;
      if (view.spelling !== undefined) wordHint = view.spelling + '…';
      else if (prefix) wordHint = t('По буквам «{word}»').replace('{word}',prefix) + ' · ' + typedGroups;
      else wordHint = typedGroups || t('По одной группе на букву');
    }
    const closed=state.topic?.closed && ['message','quickReply'].includes(view.target);
    if(closed)for(const button of rows.flat())if(['dictate','submit','silentSend','confirmDelivery','pickDelivery'].includes(button.action))button.disabled=true;
    return {title: view.target === 'webText' ? view.field.label || t('Ввод на странице') : title, editor: true,
      wrapKeyboard:['keys','words','marks'].includes(view.section),
      composer: {target:view.target,afterDictation:!!state.draft && view.recognizedDraft===state.draft,recipient: view.section==='dictationReview' ? [bot?.name,state.topic?.name].filter(Boolean).join(' › ') : view.reply ? (view.reply.quote?'❝ ':'↳ ')+messagePreview(view.reply) :
        view.target==='webText' ? view.field.label || t('Ввод на странице') : ['message','editSent'].includes(view.target) ? state.topic?.name || bot?.name : '', draft:state.draft,cursor,customEmoji:view.customEmoji,
        placeholder:view.reply ? view.reply.placeholder : view.target==='message' ? activeReplyKeyboard(state)?.inputPlaceholder : view.target==='digestName' ? t('Название подборки') : t('Ввести текст'),
        fieldHost:view.target==='webText'?state.web?.host:undefined,
        selectionText:view.selection ? state.draft.slice(view.selection.start,view.selection.end) : '',
        hint:view.section==='botCommands'?t('Вставить команду'):view.field?.closed?t('Страница закрылась'):view.field && state.draft.length>view.field.limit?t('Сократи текст')+' · '+state.draft.length+'/'+view.field.limit:
          closed?t(state.topic.unavailable?'Тема больше недоступна.':'Тема закрыта'):view.target==='personalPhrase'?t('На этом устройстве')+' · '+state.draft.trim().length+' / 240':view.section==='personal'?t(view.managePhrases?'Выбери фразу для правки':'Мои фразы'):view.section==='words' ? wordHint :
          view.section==='dictationReview'?(view.reply?'↳ '+messagePreview(view.reply):t('После диктовки')):view.selection?.start===0 && view.selection.end===state.draft.length?t('Выделено всё'):undefined,
        section:view.section || 'compose', group:view.group, alphabet:view.alphabet, pattern:view.pattern}, rows, actions:rows.flat()};
  }
  if (view.name === 'notifications') {
    const settings=view.settings;
    let status=t('Уведомления включены');
    if(settings.muted){
      status=settings.until===2147483647?t('Без звука'):t('Без звука до')+' '+new Intl.DateTimeFormat(language(),{
        day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',
      }).format(new Date(settings.until*1000));
    }
    const actions=[item(t('Включить звук'),'setNotifications',0,busy || !settings.muted),
      item(t('На 1 час'),'setNotifications',3600,busy),item(t('На 8 часов'),'setNotifications',28800,busy),
      item(t('Отключить бессрочно'),'setNotifications','forever',busy || settings.until===2147483647),back];
    return {title:t('Уведомления'),notificationPanel:{name:state.topic?.name || bot?.name,
      scope:t(state.topic?'Тема':'Чат'),status,muted:settings.muted},actions};
  }
  if(view.name==='catchUp')return catchUpModel(view,[bot?.name,state.topic?.name].filter(Boolean).join(' · '),bot?.kind,state.guest===true);
  if (view.name === 'commands') {
    const thread = state.topic || bot;
    const saved=bot?.kind==='saved';
    const profile=state.chatDirectory && item(t(saved?'Мой профиль':'Профиль'),'profile');
    const primary=state.chatDirectory ? [
      {...item(t('Поиск'),saved?'savedFilter':'historySearch'),icon:'historySearch'},
      item(t('Закреплённые'),'pins'),item(t('Кратко'),'catchUp'),
      saved?item(t('По чатам'),'savedSources'):item(t('Уведомления'),'notifications'),
    ] : [];
    const quick = [
      ...(profile?[profile]:[]),...primary,
      ...(state.chatDirectory ? [
        ...(mayChooseAttachments(bot) && !state.topic?.closed ? [item(t('Прикрепить'),'pickAttachment',undefined,busy)] : []),
        ...((bot?.canSticker ?? bot?.canSend) && !state.topic?.closed ? [item(t('Стикеры'),'stickers')] : []),
        ...(bot?.canGif && !state.topic?.closed ? [item(t('Сохранённые GIF'),'savedGifs')] : []),
        item(t('Сообщения'),'recent'),
        ...(bot?.canSend && !state.topic?.closed ? [item(t('Отложенные'),'scheduled')] : []),
        ...(thread?.unreadPollVotes ? [{...item(t('Новые голоса'),'pollVotes'),icon:'pollVotes'}] : []),
        ...(thread?.mentions ? [item(t('Упоминания'),'mentions')] : []),
        ...(thread?.unreadReactions ? [item(t('Новые реакции'),'reactions')] : []),
        ...(state.topic?.canManage?[{...item(t(state.topic.closed?'Открыть тему':'Закрыть тему'),'topicStatus'),
          icon:state.topic.closed?'reopenTopic':'closeTopic'}]:[]),
        ...(bot?.kind==='bot' && state.assistantUsername && bot.username?.toLowerCase()===state.assistantUsername.toLowerCase()?[item(t('Тихие часы'),'quietHours')]:[]),
        item(t('Дайджесты'),'digest'),item(t('Обучение'),'quickTour')] : []),
      item(t('К последним'), 'latest'), item(t('Чаты'), 'bots'),
    ];
    const commands = (bot?.canSend===false || state.topic?.closed ? [] : state.botCommands || []).map(cmd=>
      ({...item(commandText(cmd),'sendBotCommand',commandText(cmd),busy),commandDescription:cmd.description,commandBot:cmd.username,commandPortrait:cmd.portrait}));
    const feed=state.stack?.findLast(page=>page.name==='feed') || {name:'feed'};
    return {
      title: t('Меню чата'),
      sheet: { title: state.topic?.name || bot?.name || t('Чат'), peer: bot, wrapFocus:true,
        chatActions:{hasProfile:!!profile,primaryCount:primary.length,parent:state.topic && bot?.name,focus:view.menuFocus},
        background: feedScene({...state,view:feed},bot), quickCount: quick.length, count: commands.length,
        error: state.commandsError && ['bot','group'].includes(bot?.kind) },
      actions: [...quick, ...commands, back],
    };
  }
  if (view.name === 'reply') {
    const keyboard=activeReplyKeyboard(state);
    const rows=buttonRows(keyboard,busy);
    const title=t('Кнопки бота');
    const chatTitle=state.topic?.name || bot?.name || title;
    return {title,sheet:{title,chatTitle,background:chatScene(state,bot),keyboardRows:rows.map(row=>row.length),
      keyboardId:keyboard?.id,caption:keyboard?.sender || bot?.name},
      actions:[...rows.flat(),{...back,description:t('Свернуть клавиатуру')}]};
  }
  const chat=feedScene(state,bot);
  const identityBadge=state.topic?undefined:bot?.identityBadge;
  return { title: state.topic ? '# ' + state.topic.name : bot?.name || 'Telegram', identityBadge, identityDescription:badgeDescription(identityBadge), subtitle:state.copyFeedback ? t('Скопировано в буфер очков') : activityLabel(state.activity,bot?.kind==='group') || presenceLabel(bot?.presence), body: '', actions: [], chat };
}
