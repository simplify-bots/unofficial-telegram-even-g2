import {language,t} from './i18n.js';
import {formatService} from './service-format.js';
import {spoilerPreview} from './rich-text.js';

export function serviceLabel(message) {
  return formatService(message?.serviceMeta,language()) || message?.service || '';
}

export function phonePlaybackMedia(message,revealed=false) {
  if(!message || message.expiring || message.mediaSpoiler && !revealed)return null;
  if(message.audio?.kind==='voice' || message.audio?.kind==='round')return message.audio;
  if(['video','round'].includes(message.visual?.kind))return message.visual;
  return message.attachment?.playback || null;
}

// Older servers already send the event key and the same-peer reply ID separately.
export function pinnedEventTarget(message) {
  const id=message.replyId;
  return message.serviceMeta?.parts?.[0]?.key==='Закреплено сообщение' &&
    Number.isSafeInteger(id) && id>0 && id!==message.id ? id : null;
}

function mediaDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.max(1, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const tail = String(total % 60).padStart(2, '0');
  return minutes < 60 ? minutes + ':' + tail
    : Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') + ':' + tail;
}

export function sharedAudioDetails(message) {
  if (message.expiring || message.mediaSpoiler) return null;
  const note = message.audio;
  const round = note?.kind === 'round' || message.visual?.kind === 'round';
  const voice = note?.kind === 'voice' || message.voiceDuration != null;
  const file = message.attachment;
  const music = file?.kind === 'music' || file?.playback?.kind === 'audio';
  if (!round && !voice && !music) return null;

  const title = round ? t('Видеокружок') : voice ? t('Голосовое сообщение') : file.name || t('Аудио');
  const caption = spoilerPreview(message.text, message.entities);
  const preview = [...new Set([title, music && file.performer, caption].filter(Boolean))].join(' · ');
  const duration = mediaDuration(note?.duration) || (round ? mediaDuration(message.visual?.duration)
    : voice ? mediaDuration(message.voiceDuration) : mediaDuration(file.duration));
  return {preview, duration};
}

export function attachmentCard(info) {
  if(!info)return null;
  const label=t({contact:'Контакт',place:'Местоположение',live:'Геопозиция в реальном времени',file:'Файл',music:'Музыка'}[info.kind]);
  let details=[], copy='';
  if(info.kind==='contact'){details=[info.phone];copy=info.phone;}
  else if(info.kind==='file'){
    if(Number.isFinite(info.size) && info.size>=0){
      const level=Math.min(3,Math.floor(Math.log(Math.max(1,info.size))/Math.log(1024)));
      const unit=['byte','kilobyte','megabyte','gigabyte'][level];
      details=[new Intl.NumberFormat(language(),{style:'unit',unit,unitDisplay:'short',maximumFractionDigits:1}).format(info.size/(1024**level))];
    }
  }else if(info.kind==='music'){
    details=[[info.performer,mediaDuration(info.duration)].filter(Boolean).join(' · ')];
  }else{
    const until=info.expires && new Intl.DateTimeFormat(language(),{dateStyle:'short',timeStyle:'short'}).format(info.expires*1000);
    details=[info.address,info.point,until && t('Трансляция до')+' '+until];copy=info.point;
  }
  return {kind:info.kind,label,title:info.name || label,detail:details.filter(Boolean).join('\n'),copy};
}

export function messagePreview(message) {
  if (!message) return '';
  return message.poll?.question || spoilerPreview(message.text,message.entities) || serviceLabel(message) ||
    attachmentCard(message.attachment)?.title || (message.audio && t(message.audio.kind==='round'?'Видеокружок':'Голосовое сообщение')) || t(message.mediaTitle) || t('Сообщение');
}

export function rowPreview(row) {
  const event=formatService(row.previewService,language());
  if (event) return event.replace(/\s+/gu,' ').trim();
  const info=row.previewInfo;
  if (!info) return row.preview || '';
  const prefix=info.draft ? t('Черновик')+' · ' : info.out ? t('Вы')+': ' : info.sender ? info.sender+': ' : '';
  return (prefix+(info.media ? t(info.body) : info.body)).replace(/\s+/gu,' ').trim();
}

// readOutbox is Telegram's last read outgoing ID in this peer or topic.
export function outgoingReceipt(kind,id,readOutbox) {
  if(!['user','group','bot'].includes(kind) || !Number.isSafeInteger(id) || id<1 ||
    !Number.isSafeInteger(readOutbox) || readOutbox<0)return null;
  return id<=readOutbox?'read':'sent';
}

export function rowReceipt(row) {
  if(!row.previewInfo?.out || row.previewService)return null;
  // Older servers did not supply receiptId. Keep their ordinary dialog rows usable.
  const id=row.receiptId===undefined ? (!row.previewInfo.draft && row.topMessage) : row.receiptId;
  return outgoingReceipt(row.kind,id,row.forum ? row.topicOutbox : row.readOutbox);
}

export function receiptLabel(receipt) {
  return receipt ? t(receipt==='read'?'Прочитано':'Отправлено') : '';
}
