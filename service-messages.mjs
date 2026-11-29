import { utils } from 'teleproto';
import {formatService} from './src/service-format.js';

// Only fields meant for display belong here. Bot payloads and payment credentials are private.
const labels = {
  ChatEditPhoto: 'Обновлено фото чата', ChatDeletePhoto: 'Фото чата удалено',
  ChatMigrateTo: 'Группа стала супергруппой', ChannelMigrateFrom: 'Группа стала супергруппой',
  PinMessage: 'Закреплено сообщение', HistoryClear: 'История очищена',
  ChatJoinedByLink: 'Вступление по ссылке', ChatJoinedByRequest: 'Заявка на вступление принята',
  ChatJoinedViaCommunity: 'Вступление через сообщество', ContactSignUp: 'Теперь в Telegram',
  ScreenshotTaken: 'Сделан снимок экрана', BotAllowed: 'Боту разрешено отправлять сообщения',
  SecureValuesSent: 'Переданы данные Telegram Passport', SecureValuesSentMe: 'Получены данные Telegram Passport',
  GeoProximityReached: 'Участник рядом', InviteToGroupCall: 'Приглашение в голосовой чат',
  GroupCallScheduled: 'Запланирован голосовой чат', SetChatTheme: 'Изменена тема оформления',
  WebViewDataSent: 'Данные отправлены боту', WebViewDataSentMe: 'Получены данные приложения',
  GiftPremium: 'Подарок Telegram Premium', SuggestProfilePhoto: 'Предложено фото профиля',
  RequestedPeer: 'Выбран чат', RequestedPeerSentMe: 'Получены сведения о чате', SetChatWallPaper: 'Изменён фон чата',
  GiftCode: 'Подарочный код', GiveawayLaunch: 'Начался розыгрыш', GiveawayResults: 'Итоги розыгрыша',
  BoostApply: 'Добавлены голоса', PaymentSent: 'Платёж отправлен', PaymentSentMe: 'Платёж получен',
  PaymentRefunded: 'Возврат платежа', GiftStars: 'Подарены звёзды', PrizeStars: 'Выиграны звёзды',
  StarGift: 'Подарок', StarGiftUnique: 'Коллекционный подарок', PaidMessagesRefunded: 'Звёзды за сообщения возвращены',
  PaidMessagesPrice: 'Изменена цена сообщений', TodoCompletions: 'Список задач обновлён', TodoAppendTasks: 'Добавлены задачи',
  SuggestedPostSuccess: 'Предложенная публикация размещена', SuggestedPostRefund: 'Возврат за публикацию',
  GiftTon: 'Подарок в TON', SuggestBirthday: 'Предложена дата рождения', StarGiftPurchaseOffer: 'Предложение о покупке подарка',
  StarGiftPurchaseOfferDeclined: 'Предложение о покупке закрыто', NewCreatorPending: 'Ожидается смена владельца',
  ChangeCreator: 'У чата новый владелец', NoForwardsRequest: 'Запрос на изменение защиты контента',
  PollAppendAnswer: 'Добавлен вариант ответа', PollDeleteAnswer: 'Удалён вариант ответа',
  ManagedBotCreated: 'Создан управляемый бот', ChangeCommunity: 'Сообщество изменено', GramTransfer: 'Перевод Gram',
  WalletTonConnectRequest: 'Запрос подключения кошелька', StarGiftOnchainOffer: 'Предложение по подарку',
  BotInvite: 'Приглашение бота',
};

function duration(seconds) {
  for (const [unit, size] of [['дн.',86400],['ч',3600],['мин',60]]) {
    if (seconds % size === 0) return {value:seconds / size,unit};
  }
  return {value:seconds,unit:'с'};
}

export function describeService(message) {
  const a = message?.action;
  if (!a) return undefined;
  const type = a.className?.replace(/^MessageAction/, '');
  const actor = message.sender ? utils.getDisplayName(message.sender) : '';
  const event = (key, fields={}, by=actor) => ({actor:by,parts:[{key,...fields}]});
  const memberNames = () => (message.actionEntities || []).filter(Boolean).map(utils.getDisplayName).filter(Boolean).join(', ');
  const sender = message.fromId?.userId;
  switch (type) {
    case 'ChatCreate': return event('Создана группа',{title:a.title});
    case 'ChannelCreate': return event('Создан канал',{title:a.title},'');
    case 'ChatEditTitle': return event('Новое название',{title:a.title});
    case 'ChatAddUser': {
      if (a.users?.length===1 && sender != null && String(sender)===String(a.users[0])) return event('Вступление в группу');
      const names = memberNames();
      return names ? event('Добавлены в чат: {value}',{value:names}) : event('В чат добавлены участники');
    }
    case 'ChatDeleteUser': {
      if (sender != null && String(sender)===String(a.userId)) return event('Выход из группы');
      const names = memberNames();
      return names ? event('Удалён из группы: {value}',{value:names}) : event('Участник удалён из группы');
    }
    case 'TopicCreate': return event('Создана тема',{title:a.title});
    case 'TopicEdit': {
      const parts = [];
      if (typeof a.closed==='boolean') parts.push({key:a.closed?'Тема закрыта':'Тема открыта'});
      if (typeof a.hidden==='boolean') parts.push({key:a.hidden?'Тема скрыта':'Тема снова видна'});
      if (a.title) parts.push({key:'Название темы',title:a.title});
      if (a.iconEmojiId != null) parts.push({key:'Изменена иконка темы'});
      return parts.length ? {actor,parts} : event('Тема изменена');
    }
    case 'SetMessagesTTL': return a.period ? event('Автоудаление через {value}',duration(a.period)) : event('Автоудаление выключено');
    case 'CustomAction': return a.message?.trim() ? {literal:a.message} : event('Событие чата',{},'');
    case 'GameScore': return event('Очки в игре: {value}',{value:a.score});
    case 'GroupCall': return event(a.duration != null?'Голосовой чат завершён':'Начался голосовой чат',{},'');
    case 'PhoneCall': return event(a.reason?.className==='PhoneCallDiscardReasonMissed'?'Пропущенный звонок':(a.video?'Видеозвонок':'Звонок'),{},'');
    case 'ConferenceCall': return event(a.missed?'Пропущенный групповой звонок':'Групповой звонок',{},'');
    case 'SuggestedPostApproval': return event(a.rejected?'Публикация отклонена':a.balanceTooLow?'Недостаточно средств для публикации':'Публикация одобрена',{},'');
    case 'NoForwardsToggle': return event(a.newValue?'Защита контента включена':'Защита контента выключена');
    default: return Object.hasOwn(labels,type) ? event(labels[type]) : event('Событие чата',{},'');
  }
}

export function serviceText(message) {
  return formatService(describeService(message));
}
