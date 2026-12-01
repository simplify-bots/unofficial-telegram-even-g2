import {replyKeyboardSnapshot} from './src/bot-reply.js';
import {telegramChatLink} from './src/telegram-links.js';
import {forwardDestination,resolveLinkedChat} from './telegram-links.mjs';
import {TypingActivity,typingUpdates} from './typing.mjs';
import {ServiceUpdates} from './service-inbox.mjs';
import {deliveryOptions} from './scheduled.mjs';
import {describeService} from './service-messages.mjs';
import {readRichMessage} from './rich-message.mjs';
import {pollSummary} from './poll-model.mjs';
import { attachmentDetails, audioNote, visualMedia, belongsToChat } from './media.mjs';
import { DialogDirectory, mediaTitle, presenceOf } from './dialogs.mjs';
import { confirmTopicRead } from './forum-unread.mjs';
import { WebReader, miniTheme, webURL } from './web-reader.mjs';
import { encodeVoice } from './voice.mjs';
import { createHash,randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import {invalidateBusiness} from './business-replies.mjs';
import {outgoingEntities} from './mentions.mjs';
import {emojiEntity} from './custom-emoji.mjs';
import { Api, Logger, TelegramClient, utils } from 'teleproto';
import { Raw } from 'teleproto/events';
import { computeCheck } from 'teleproto/Password';
import { StringSession } from 'teleproto/sessions';

export const DEFAULT_BOT = { username: 'insightify_tgbot', name: 'Insightify' };
export const HISTORY_LIMIT = 200;
const RECONCILE_MS = 12_000;
const LOCAL_API_CONFIG = new URL('./telegram.local.env', import.meta.url);
const stickerUpdates=[Api.UpdateFavedStickers,Api.UpdateRecentStickers,Api.UpdateNewStickerSet,Api.UpdateStickerSets,Api.UpdateStickerSetsOrder].filter(Boolean);
const MESSAGE_UPDATES = [
  ...stickerUpdates, Api.UpdateSavedGifs,
  Api.UpdateNewMessage, Api.UpdateEditMessage, Api.UpdateDeleteMessages,Api.UpdateNewScheduledMessage,Api.UpdateDeleteScheduledMessages,
  Api.UpdateShortMessage, Api.UpdateShortChatMessage, Api.UpdateNewChannelMessage, Api.UpdateEditChannelMessage, Api.UpdateDeleteChannelMessages,
  Api.UpdateReadHistoryInbox, Api.UpdateReadHistoryOutbox, Api.UpdateReadChannelInbox, Api.UpdateReadChannelOutbox,
  Api.UpdateReadChannelDiscussionInbox, Api.UpdateReadChannelDiscussionOutbox, Api.UpdateReadMessagesContents, Api.UpdateChannelReadMessagesContents,
  Api.UpdateDialogUnreadMark, Api.UpdateFolderPeers, Api.UpdatePinnedDialogs, Api.UpdateDialogPinned, Api.UpdateNotifySettings,
  Api.UpdateDialogFilter, Api.UpdateDialogFilters, Api.UpdateDialogFilterOrder, Api.UpdateDraftMessage, Api.UpdateChannel,
  Api.UpdateEditForumTopic, Api.UpdatePinnedForumTopic, Api.UpdatePinnedForumTopics,
  Api.UpdateSavedDialogPinned,Api.UpdatePinnedSavedDialogs,Api.UpdateSavedReactionTags,
  Api.UpdateQuickReplies,Api.UpdateNewQuickReply,Api.UpdateDeleteQuickReply,Api.UpdateQuickReplyMessage,Api.UpdateDeleteQuickReplyMessages,
  Api.UpdateMessageReactions, Api.UpdateMessagePoll, Api.UpdateUserName, Api.UpdateUserStatus, Api.UpdatePinnedMessages, Api.UpdatePinnedChannelMessages, Api.UpdateBotCommands,
].filter(Boolean);

export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const errors = {
  VOICE_MESSAGES_FORBIDDEN: 'Получатель отключил голосовые сообщения.',
  CHAT_SEND_VOICES_FORBIDDEN: 'В этом чате нельзя отправлять голосовые.',
  TOPIC_CLOSED: 'Тема закрыта',
  REPLY_MESSAGE_ID_INVALID: 'Исходное сообщение исчезло или находится в другой теме.',
  QUOTE_TEXT_INVALID: 'Telegram не принял цитату. Проверь исходное сообщение и выбери фрагмент ещё раз.',
  QUOTE_TEXT_TOO_LONG: 'Цитата слишком длинная. Выбери более короткий фрагмент.',
  API_ID_INVALID: 'Telegram отклонил API ID или API Hash. Проверь данные приложения.',
  PHONE_NUMBER_INVALID: 'Проверь номер телефона и международный код.',
  PHONE_NUMBER_BANNED: 'Telegram ограничил вход с этого номера.',
  PHONE_CODE_INVALID: 'Код неверный. Проверь последнее сообщение от Telegram.',
  PHONE_CODE_EMPTY: 'Введи код входа.',
  PHONE_CODE_EXPIRED: 'Код истёк. Запроси новый.',
  PASSWORD_HASH_INVALID: 'Облачный пароль неверный.',
  USERNAME_INVALID: 'Telegram не нашёл этого бота.',
  USERNAME_NOT_OCCUPIED: 'Telegram не нашёл этого бота.',
  BOT_RESPONSE_TIMEOUT: 'Бот не подтвердил нажатие вовремя. Проверь новые сообщения перед повтором.',
  MESSAGE_EDIT_TIME_EXPIRED: 'Истёк срок редактирования сообщения в Telegram.',
  CHAT_SEND_STICKERS_FORBIDDEN:'В этот чат нельзя отправить стикер.',
  TOPIC_CLOSED:'Тема закрыта',
  MESSAGE_AUTHOR_REQUIRED: 'Telegram разрешает менять это сообщение только его автору.',
  MEDIA_CAPTION_TOO_LONG: 'Подпись превышает лимит Telegram для этого аккаунта.',
  SCHEDULE_TOO_MUCH:'Очередь отложенных сообщений Telegram заполнена.',
  SCHEDULE_DATE_TOO_LATE:'Telegram не принял выбранную дату.',
  SCHEDULE_DATE_INVALID:'Telegram не принял выбранную дату.',
  SCHEDULE_BOT_NOT_ALLOWED:'В этом чате отложенная отправка недоступна.',
  MESSAGE_ID_INVALID: 'Сообщение больше недоступно. История обновится.',
  DATA_INVALID: 'Кнопка изменилась. Выбери её в обновлённом сообщении.',
  AUTH_KEY_UNREGISTERED: 'Сессия Telegram недействительна. Выйди и подключись заново.',
  SESSION_REVOKED: 'Сессия Telegram отозвана. Выйди и подключись заново.',
};

export function safeError(error) {
  if (error instanceof AppError) return error;
  const code = error?.errorMessage ?? '';
  if (errors[code]) return new AppError(code === 'BOT_RESPONSE_TIMEOUT' ? 504 : 400, errors[code]);
  if (/FLOOD|TOO_MANY/.test(code)) {
    const seconds = Number(error.seconds);
    const secondsKnown=Number.isSafeInteger(seconds) && seconds>0;
    const result=new AppError(429, secondsKnown ? `Telegram ограничил запросы. Повтори через ${seconds} с.` : 'Telegram ограничил запросы. Повтори позже.');
    if(secondsKnown)result.retryAfter=seconds;
    return result;
  }
  if (/RECAPTCHA|FIREBASE|EMAIL/.test(code)) {
    return new AppError(400, 'Для этого входа Telegram потребовал дополнительную проверку. Этот MVP поддерживает код Telegram и облачный пароль.');
  }
  return new AppError(502, 'Telegram не смог обработать запрос. Проверь подключение и попробуй ещё раз.');
}

function describeButton(button, row, column) {
  if (typeof button.text !== 'string') return null;
  const type = button.type;
  const kind = type instanceof Api.InlineButtonTypeCallback && !type.requiresPassword ? 'callback'
    : type instanceof Api.InlineButtonTypeCopy ? 'copy'
    : type instanceof Api.InlineButtonTypeDisabled ? 'disabled'
    : type instanceof Api.ButtonTypeDefault ? 'reply'
    : type instanceof Api.InlineButtonTypeUrl ? 'url'
    : type instanceof Api.InlineButtonTypeWebView || type instanceof Api.ButtonTypeSimpleWebView ? 'mini' : 'unsupported';
  const id = createHash('sha256').update(JSON.stringify([
    type?.className, button.text, type?.data?.toString('base64'), type?.url, type?.requiresPassword, ...(kind === 'copy' ? [type.copyText] : []),
  ])).digest('base64url').slice(0, 18);
  const style = button.style;
  const tone = style?.bgDanger ? 'danger' : style?.bgSuccess ? 'success' : style?.bgPrimary ? 'primary' : null;
  return { id, row, column, text: button.text, kind, tone, ...(kind === 'url' ? { url: type.url } : {}) };
}

export const reactionKey = reaction => reaction instanceof Api.ReactionEmoji ? reaction.emoticon
  : reaction instanceof Api.ReactionCustomEmoji ? 'custom:'+String(reaction.documentId) : null;

export function reactionSummary(message) {
  return (message.reactions?.results || []).flatMap(({reaction,count,chosenOrder})=>{
    const key = reactionKey(reaction);
    if (!key && !(reaction instanceof Api.ReactionPaid)) return [];
    return [{key:key || 'paid',label:reaction.emoticon || (key ? '✧' : '★'),count,chosen:Number.isInteger(chosenOrder)}];
  });
}

export function editKind(message){
  if(!(message instanceof Api.Message) || message.fwdFrom || message.viaBotId || message.viaBusinessBotId ||
     message.replyMarkup || message.richMessage || message.factcheck || message.paidMessageStars)return null;
  const media=message.media;
  if(!media || media instanceof Api.MessageMediaEmpty || media instanceof Api.MessageMediaWebPage)return 'text';
  if(media instanceof Api.MessageMediaPhoto)return 'caption';
  if(media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document &&
      !media.document.attributes?.some(a=>a instanceof Api.DocumentAttributeSticker || a instanceof Api.DocumentAttributeCustomEmoji ||
        a instanceof Api.DocumentAttributeVideo && a.roundMessage))return 'caption';
  return null;
}

const quoteEntityTypes = new Set(['MessageEntityBold','MessageEntityItalic','MessageEntityUnderline',
  'MessageEntityStrike','MessageEntitySpoiler','MessageEntityCustomEmoji']);

export function quoteFields(original,quote) {
  if(quote===undefined || quote===null)return {};
  if(typeof quote.text!=='string' || !quote.text.trim() || !quote.text.isWellFormed() || !original?.message || original.richMessage)
    throw new AppError(400,'Выбери текст исходного сообщения.');
  const offset=quote.offset ?? original.message.indexOf(quote.text);
  const end=offset+quote.text.length;
  if(!Number.isSafeInteger(offset) || offset<0 || original.message.slice(offset,end)!==quote.text)
    throw new AppError(409,'Текст сообщения изменился. Выбери цитату заново.');
  const entities=[];
  for(const entity of original.entities || []) {
    if(!quoteEntityTypes.has(entity.className))continue;
    const from=Math.max(offset,entity.offset),to=Math.min(end,entity.offset+entity.length);
    if(to<=from)continue;
    if(entity instanceof Api.MessageEntityCustomEmoji && (from!==entity.offset || to!==entity.offset+entity.length))continue;
    entities.push(new entity.constructor({offset:from-offset,length:to-from,documentId:entity.documentId}));
  }
  return {quoteText:quote.text,quoteOffset:offset,...(entities.length && {quoteEntities:entities})};
}

export function serializeMessage(message) {
  return formatMessage(message,readRichMessage(message.richMessage));
}

export async function messageReplyTarget(client,entry,replyId,quote) {
  if(!entry.row || !Number.isSafeInteger(replyId) || replyId<=0)throw new AppError(400,'Выбери сообщение для ответа.');
  const [original]=await client.getMessages(entry.peer,{ids:[replyId]});
  if(original?.id!==replyId || !belongsToChat(original,entry))throw new AppError(409,'Исходное сообщение исчезло или находится в другой теме.');
  return {replyTo:replyId,topMsgId:entry.topic && entry.topic!==1 && entry.topic!==replyId ? entry.topic : undefined,
    ...(quote && {quoted:quoteFields(original,quote)})};
}

export async function fullArticle(client,entry,id) {
  if(!Number.isSafeInteger(id) || id<1)throw new AppError(400,'Выбери сообщение.');
  const raw=await client.getRichMessage(entry.peer,id);
  if(!belongsToChat(raw,entry) || raw.id!==id || !raw.richMessage)throw new AppError(404,'Сообщение недоступно.');
  return formatMessage(raw,readRichMessage(raw.richMessage,Infinity));
}

export async function groupMessageAvatar(client,directory,entry,id) {
  if(entry.row?.kind!=='group' || !Number.isSafeInteger(id) || id<1)return null;
  const [message]=await client.getMessages(entry.peer,{ids:[id]});
  if(message?.id!==id || !(message instanceof Api.Message) || !(message.fromId instanceof Api.PeerUser) || !belongsToChat(message,entry))return null;
  const entity=message.sender || await message.getSender();
  const photo=entity?.photo?.photoId;
  if(!photo)return null;
  return directory.photo({entity,row:{photo:String(photo)}});
}

function formatMessage(message,article) {
  const markup = message.replyMarkup;
  const entities = article?.entities ?? (message.entities ?? []).map(emojiEntity);
  const addressed = !markup?.selective || !!message.mentioned;
  const keyboard = markup instanceof Api.ReplyInlineMarkup ? 'inline'
    : !addressed ? null
    : markup instanceof Api.ReplyKeyboardForceReply && !message.out && !message.post && !message.viaBusinessBotId ? 'force'
    : markup instanceof Api.ReplyKeyboardMarkup ? 'reply'
    : markup instanceof Api.ReplyKeyboardHide ? 'hide' : null;
  const buttons = keyboard === 'inline' || keyboard === 'reply'
    ? markup.rows.map((row, i) => row.buttons.map((button, j) => describeButton(button, i, j)).filter(Boolean)).filter(row => row.length)
    : [];
  const reply=message.replyTo;
  const senderPhoto=message.sender?.photo?.photoId;
  const fwd=message.fwdFrom;
  const author=message.forward?.chat || message.forward?.sender;
  const origin=forwardDestination(fwd,'author');
  const samePeer=!reply?.replyToPeerId || (message.peerId && utils.getPeerId(reply.replyToPeerId)===utils.getPeerId(message.peerId));
  return {
    ...(message.post && message.summaryFromLanguage && !message.noforwards && !message.media?.ttlSeconds &&
      !message.media?.spoiler && !article?.part && !article?.shortened && !article?.assets.some(a=>a.spoiler) &&
      !entities.some(e=>e.className==='MessageEntitySpoiler') && {canSummarize:true}),
    ...(article && {article:{part:article.part,shortened:article.shortened,sections:article.sections,
      assets:article.assets.map(({source,...metadata})=>metadata),
      rows:article.buttons.map(({at,items,parents,order},row)=>({at,parents,order,
      buttons:items.map((raw,column)=>({...describeButton(raw,row,column),article:true,hidden:!!raw.hidden,assetIndex:raw.assetIndex}))}))}}),
    ...(message.groupedId && {albumId:String(message.groupedId),
      ...(message.fromId && {albumSender:String(utils.getPeerId(message.fromId))}),
      ...(reply?.forumTopic && {albumTopic:reply.replyToTopId || reply.replyToMsgId})}),
    ...(message.invertMedia && {captionAbove:true}),
    ...(message.media?.ttlSeconds && {expiring:true}),
    editKind:editKind(message), attachment:attachmentDetails(message), reactions:reactionSummary(message), ...(message.reactions?.reactionsAsTags && {asTags:true}), canReact:message instanceof Api.Message || !!message.reactionsArePossible,
    ...(message.reactions?.canSeeList && !message.reactions.reactionsAsTags && {canSeeReactors:true}),
    poll:pollSummary(message),audio:audioNote(message), pinned:!!message.pinned, protectedContent:!!message.noforwards,
    replyId:samePeer ? reply?.replyToMsgId : undefined,
    ...(reply?.quoteText && {quoteText:reply.quoteText,quoteOffset:reply.quoteOffset,quoteAuthor:reply.replyFrom?.fromName,quoteEntities:(reply.quoteEntities || []).map(emojiEntity)}),
    forwarded:!!fwd,...(fwd && {
      forwardName:fwd.fromName || (author && utils.getDisplayName(author)) || undefined,
      forwardSignature:fwd.postAuthor || undefined,
      forwardPeer:origin ? utils.getPeerId(origin.peer) : undefined,
      forwardAction:origin ? (origin.post?'post':'profile') : undefined,
      savedOrigin:!!forwardDestination(fwd,'saved'),
    }),
    service: message.action ? mediaTitle(message) : undefined, serviceMeta:describeService(message),
    ...(senderPhoto && message.fromId instanceof Api.PeerUser && {senderPortrait:{
      id:String(message.fromId.userId),photo:String(senderPhoto),
    }}),
    id: message.id, visual: visualMedia(message,{reveal:true}),mediaSpoiler:!!message.media?.spoiler, sender: message.sender && !message.out ? utils.getDisplayName(message.sender) : '', mediaTitle: article?'':mediaTitle(message), voiceDuration: message.voice?.attributes?.find(a => a.voice)?.duration, text:article?.text || message.message || '', out: Boolean(message.out),
    date: message.date, editDate: message.editDate ?? null, keyboard, buttons, entities,
    ...((keyboard==='reply' || keyboard==='force') && markup.placeholder && {inputPlaceholder:markup.placeholder}),
    ...(keyboard==='reply' && markup.persistent && {persistent:true}),
    singleUse: Boolean(markup?.singleUse), media: message.media && !(message.media instanceof Api.MessageMediaEmpty)
      && !(message.media instanceof Api.MessageMediaWebPage) ? message.media.className : null,
  };
}

// Stable for retries of one user action, distinct for a second deliberate tap.
async function sendOnce(client,identity,params) {
  const randomId=createHash('sha256').update(JSON.stringify(identity)).digest().readBigInt64LE() || 1n;
  try {
    await client.invoke(new Api.messages.SendMessage({...params,randomId}));
  } catch(error) {
    if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;
  }
}

function credentialsFrom(env) {
  const apiId = Number(env.TELEGRAM_API_ID);
  const apiHash = env.TELEGRAM_API_HASH?.trim() ?? '';
  return Number.isSafeInteger(apiId) && apiId > 0 && /^[a-f\d]{32}$/i.test(apiHash) ? { apiId, apiHash } : null;
}

export function configuredCredentials() {
  const credentials = credentialsFrom(process.env);
  if (credentials) return credentials;
  try {
    return credentialsFrom(parseEnv(readFileSync(LOCAL_API_CONFIG, 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new AppError(500, 'Не удалось прочитать локальную конфигурацию Telegram. Проверь файл telegram.local.env.');
  }
}

function createClient(session, credentials) {
  return new TelegramClient(new StringSession(session), credentials.apiId, credentials.apiHash, {
    connectionRetries: 2, requestRetries: 1, floodSleepThreshold: 0, baseLogger: new Logger('none'),
  });
}

// A page boundary may land on the second file of an album. Include its earlier
// members so the first frame already has Telegram's shared caption and reactions.
async function historyPage(client,peer,options,batch,limit,requested=limit){
  const page=batch.slice(0,limit),edge=page.at(-1);
  if(page.length<limit || !edge?.groupedId)return {page,more:page.length===limit};
  const known=batch.slice(limit,limit+10);
  const sameAlbum=m=>m.id<edge.id && String(m.groupedId)===String(edge.groupedId);
  const tail=known.length===10 || batch.length<requested ? known : await client.getMessages(peer,{...options,limit:10,offsetId:edge.id});
  const count=tail.findLastIndex(sameAlbum)+1;
  return {page:page.concat(tail.slice(0,count)),more:tail.length>count || tail.length===10};
}

export class TelegramSession {
  client = null;
  credentials = null;
  account = null;
  pending = null;
  stage = 'phone';
  version = 1;
  pinRevision = 0;
  stickerRevision = 0;
  gifRevision = 0;
  activity=new TypingActivity();
  serviceUpdates=new ServiceUpdates();
  bots = new Map([[DEFAULT_BOT.username, { ...DEFAULT_BOT }]]);
  busy = false;

  state() {
    return {
      chatDirectory: true, liveChanges: true, stage: this.stage, needsCredentials: !configuredCredentials(), account: this.account,
      bots: [...this.bots.values()].map(({ username, name }) => ({ username, name })),
      viaApp: this.pending?.viaApp ?? true,
    };
  }

  async authenticate(operation, input) {
    if (this.busy) throw new AppError(409, 'Дождись завершения предыдущего запроса.');
    this.busy = true;
    try {
      if (operation === 'start') await this.requestCode(input);
      if (operation === 'code') await this.signIn(input.code);
      if (operation === 'password') await this.checkPassword(input.password);
      if (operation === 'reset') await this.disconnect();
      if (operation === 'logout') {
        await this.authorized().invoke(new Api.auth.LogOut());
        await this.disconnect();
      }
      return this.state();
    } finally {
      this.busy = false;
    }
  }

  async requestCode({ phone, apiId, apiHash }) {
    if (this.stage === 'ready') throw new AppError(409, 'Аккаунт уже подключён.');
    const credentials = configuredCredentials() ?? { apiId: Number(apiId), apiHash: String(apiHash ?? '').trim() };
    const phoneNumber = String(phone ?? '').replace(/[\s()-]/g, '');
    if (!/^\+[1-9]\d{6,14}$/.test(phoneNumber)) throw new AppError(400, 'Введи номер в международном формате, например +33…');
    if (!Number.isSafeInteger(credentials.apiId) || credentials.apiId <= 0 || !/^[a-f\d]{32}$/i.test(credentials.apiHash)) {
      throw new AppError(400, 'Укажи API ID и API Hash из API development tools.');
    }
    await this.disconnect();
    const client = createClient('', credentials);
    this.client = client;
    this.credentials = credentials;
    try {
      await client.connect();
      const code = await client.sendCode(credentials, phoneNumber);
      if (code.emailRequired || code.emailCodeSent) throw new AppError(400, 'Telegram запросил вход через электронную почту. В этой версии доступен код из Telegram или SMS.');
      this.pending = { phoneNumber, phoneCodeHash: code.phoneCodeHash, viaApp: code.isCodeViaApp };
      this.stage = 'code';
    } catch (error) {
      await this.disconnect();
      throw error;
    }
  }

  async signIn(value) {
    if (this.stage !== 'code' || !this.pending) throw new AppError(409, 'Сначала запроси код.');
    const phoneCode = String(value ?? '').replace(/\s/g, '');
    if (!/^\d{3,10}$/.test(phoneCode)) throw new AppError(400, 'Код входа должен состоять из цифр.');
    const { phoneNumber, phoneCodeHash } = this.pending;
    try {
      const auth = await this.client.invoke(new Api.auth.SignIn({ phoneNumber, phoneCodeHash, phoneCode }));
      await this.finishLogin(auth);
    } catch (error) {
      if (error?.errorMessage !== 'SESSION_PASSWORD_NEEDED') throw error;
      this.pending = null;
      this.stage = 'password';
    }
  }

  async checkPassword(value) {
    if (this.stage !== 'password') throw new AppError(409, 'Ввод пароля пока недоступен.');
    if (typeof value !== 'string' || !value || value.length > 1024) throw new AppError(400, 'Введи облачный пароль Telegram.');
    const params = await this.client.invoke(new Api.account.GetPassword());
    await this.finishLogin(await this.client.invoke(new Api.auth.CheckPassword({ password: await computeCheck(params, value) })));
  }

  async finishLogin(auth) {
    if (!(auth instanceof Api.auth.Authorization) || !(auth.user instanceof Api.User)) {
      throw new AppError(400, 'Войди с уже существующим аккаунтом Telegram.');
    }
    this.setAuthorizedUser(auth.user);
  }

  setAuthorizedUser(user) {
    this.pending = null;
    this.ownerId = Number(user.id);
    this.account = { id:String(user.id),premium:!!user.premium,name: [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Telegram', username: user.username };
    this.stage = 'ready';
    this.client.addEventHandler(update=>this.activity.update(update,this.ownerId),new Raw({types:typingUpdates}));
    const stream=this.serviceUpdates;
    this.client.addEventHandler(update=>{
      if(this.serviceUpdates===stream && stream.receive(update))this.version++;
    },new Raw({types:[Api.UpdateServiceNotification]}));
    this.client.addEventHandler(update => this.invalidate(update), new Raw({ types: MESSAGE_UPDATES }));
  }

  savedLogin() {
    const session = this.authorized().session.save();
    if (!session) throw new AppError(409, 'Ключ сессии ещё недоступен.');
    return { session, credentials: this.credentials };
  }

  async restoreLogin(saved) {
    const { credentials } = saved;
    if (!credentialsFrom({ TELEGRAM_API_ID: credentials?.apiId, TELEGRAM_API_HASH: credentials?.apiHash })) {
      throw new AppError(401, 'Сохранённый вход недействителен.');
    }
    try {
      this.client = createClient(saved.session, credentials);
      this.credentials = credentials;
      await this.client.connect();
      const user = await this.client.getMe();
      if (!(user instanceof Api.User) || user.bot) throw new AppError(401, 'Сохранённый вход недействителен.');
      this.setAuthorizedUser(user);
    } catch (error) {
      await this.disconnect().catch(() => {});
      if (/^(AUTH_KEY_(UNREGISTERED|INVALID|DUPLICATED)|SESSION_(REVOKED|EXPIRED)|USER_DEACTIVATED(?:_BAN)?)$/.test(error.errorMessage ?? '')) {
        throw new AppError(401, 'Сохранённая сессия Telegram завершена.');
      }
      throw error;
    }
  }

  authorized() {
    if (this.stage !== 'ready' || !this.client) throw new AppError(401, 'Сначала войди в Telegram.');
    return this.client;
  }

  invalidate(update) {
    if(update instanceof Api.UpdateSavedGifs)this.gifRevision++;
    if(stickerUpdates.includes(update?.constructor))this.stickerRevision++;
    if(update?.className?.includes('QuickRepl'))invalidateBusiness(this.client);
    if(update instanceof Api.UpdatePinnedMessages || update instanceof Api.UpdatePinnedChannelMessages ||
        ((update instanceof Api.UpdateEditMessage || update instanceof Api.UpdateEditChannelMessage) && update.message?.pinned))
      this.pinRevision++;
    if(update instanceof Api.UpdateNewMessage || update instanceof Api.UpdateNewChannelMessage){
      const m=update.message,peer=m.peerId && utils.getPeerId(m.peerId).toString();
      const actor=m.fromId?utils.getPeerId(m.fromId).toString():m.peerId instanceof Api.PeerUser && !m.out?peer:null;
      this.activity.sent(peer,actor,m.replyTo?.replyToTopId || (m.replyTo?.forumTopic && m.replyTo.replyToMsgId));
    }else if(update instanceof Api.UpdateShortMessage && !update.out)this.activity.sent(String(update.userId),String(update.userId));
    else if(update instanceof Api.UpdateShortChatMessage)this.activity.sent('-'+update.chatId,String(update.fromId));
    if(update instanceof Api.UpdateUserStatus) {
      const entry=this.dialogs?.entries.get(String(update.userId));
      if(entry?.row?.kind==='user'){
        entry.row.presence=presenceOf(update.status);entry.entity.status=update.status;
      }
      return;
    }
    this.version += 1;
    this.dialogs?.invalidate(update);
  }

  directory() {
    const client = this.authorized();
    return this.dialogs ??= new DialogDirectory(client);
  }

  async sendVoice(id, pcm, topic, replyId, requestId) {
    const entry = this.getBot(id, topic);
    if (entry.closed || !entry.row?.canVoice) throw new AppError(403, 'В этом чате нельзя отправлять голосовые.');
    if(requestId!==undefined && (typeof requestId!=='string' || !/^[a-f0-9]{32}$/.test(requestId)))throw new AppError(400,'Некорректный идентификатор отправки.');
    const scope=await this.messageReplyScope(entry,replyId);
    let note;
    try { note = await encodeVoice(pcm); }
    catch (error) { throw new AppError(400, error.code === 'ENOENT' ? 'Для голосовых на сервере нужен FFmpeg.' : 'Не удалось подготовить голосовое сообщение.'); }
    const client=this.authorized();
    const file=await client.uploadFile({file:note.file,workers:1});
    const media=new Api.InputMediaUploadedDocument({file,mimeType:'audio/ogg',attributes:note.attributes});
    const replyTo=scope.replyTo && new Api.InputReplyToMessage({replyToMsgId:scope.replyTo,topMsgId:scope.topMsgId});
    // Ogg stream serial numbers can change on re-encoding. Identify the original recording.
    const identity=JSON.stringify(['voice',this.ownerId,entry.row.id,entry.topic || 0,replyId || 0,requestId ?? randomUUID()]);
    const randomId=createHash('sha256').update(identity).update(pcm).digest().readBigInt64LE() || 1n;
    try {
      await client.invoke(new Api.messages.SendMedia({peer:entry.peer,media,replyTo,randomId,message:'',clearDraft:false}));
    } catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
    this.invalidate();
    return {};
  }

  async older(id, before, limit, topic) {
    const entry = this.getBot(id, topic);
    const client=this.authorized(),peer=await this.botPeer(entry),options=entry.topic?{replyTo:entry.topic}:{};
    const batch=await client.getMessages(peer,{...options,limit,offsetId:before});
    const {page:messages,more}=await historyPage(client,peer,options,batch,limit);
    return { messages: messages.filter(m => entry.row ? belongsToChat(m,entry) : m instanceof Api.Message || m instanceof Api.MessageService).map(serializeMessage).reverse(),
      before: messages.at(-1)?.id || 0, more };
  }

  async botPeer(entry) {
    if (!entry.peer) {
      const entity = await this.authorized().getEntity(`@${entry.username}`);
      if (!(entity instanceof Api.User) || !entity.bot) throw new AppError(400, 'Этот username не принадлежит Telegram-боту.');
      entry.peer = await this.authorized().getInputEntity(entity);
      entry.name = entity.firstName || entry.name;
    }
    return entry.peer;
  }

  replyScope(entry) {
    return entry.topic && entry.topic !== 1 ? { replyTo: entry.topic } : {};
  }

  async messageReplyScope(entry,replyId,quote) {
    if(replyId===undefined){
      if(quote)throw new AppError(400,'Выбери сообщение для ответа.');
      return this.replyScope(entry);
    }
    return messageReplyTarget(this.authorized(),entry,replyId,quote);
  }

  getBot(username, topic) {
    this.authorized();
    const entry = this.dialogs?.entries.get(username) ?? this.bots.get(username);
    if (!entry) throw new AppError(404, 'Открой чат из списка ещё раз.');
    if (topic) {
      const scoped = entry.topics?.get(topic);
      if (!scoped) throw new AppError(404, 'Открой тему заново.');
      return scoped;
    }
    return entry;
  }

  async addBot(input) {
    this.authorized();
    const username = String(input ?? '').trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z][a-z0-9_]{3,31}$/.test(username)) throw new AppError(400, 'Укажи @username бота.');
    if (this.bots.has(username)) return this.state();
    if (this.bots.size >= 20) throw new AppError(400, 'В этой версии можно добавить до 20 ботов.');
    const entry = { username, name: username };
    await this.botPeer(entry);
    this.bots.set(username, entry);
    return this.state();
  }

  async history(username, { limit, after, force, topic }) {
    const entry = this.getBot(username, topic);
    const now = Date.now();
    const cached = entry.snapshot;
    if (!force && cached?.limit === limit && cached.version === this.version && now - cached.checkedAt < RECONCILE_MS) {
      return cached.revision === after ? null : cached.result;
    }
    if (entry.loading?.limit === limit) {
      const snapshot = await entry.loading.job;
      return !force && snapshot.revision === after ? null : snapshot.result;
    }
    const version = this.version;
    const job = this.fetchHistory(entry, limit, version);
    entry.loading = { limit, job };
    try {
      const snapshot = await job;
      return !force && snapshot.revision === after ? null : snapshot.result;
    } finally {
      if (entry.loading?.job === job) entry.loading = null;
    }
  }

  async fetchHistory(entry, limit, version) {
    const peer = await this.botPeer(entry);
    const client = this.authorized();
    // A private bot's active keyboard often predates the first screen. Look further
    // back on a cold open in the same history request, without adding bubbles to the feed.
    const botChat=!entry.row || entry.row.kind==='bot';
    const fetchLimit=botChat && !entry.keyboardState ? Math.max(100,limit) : limit;
    const options=entry.topic?{replyTo:entry.topic}:{};
    const batch=await client.getMessages(peer,{limit:fetchLimit,...options});
    const {page:messages,more:hasOlder}=await historyPage(client,peer,options,batch,limit,fetchLimit);
    const inChat=message=>entry.row ? belongsToChat(message,entry) : message instanceof Api.Message || message instanceof Api.MessageService;
    const history=messages.filter(inChat).map(serializeMessage).reverse();
    const priorMarkup=batch.slice(messages.length).find(m=>inChat(m) && !m.out && m.replyMarkup && (!m.replyMarkup.selective || m.mentioned) &&
      (m.replyMarkup instanceof Api.ReplyKeyboardMarkup || m.replyMarkup instanceof Api.ReplyKeyboardHide || m.replyMarkup instanceof Api.ReplyKeyboardForceReply));
    const window=priorMarkup ? [serializeMessage(priorMarkup),...history] : history;
    const keyboardState=replyKeyboardSnapshot({messages:window,more:batch.length>=fetchLimit},entry.keyboardState);
    const replyKeyboard=keyboardState.keyboard;
    const unreadVerified=await this.historyReadState(entry,peer,history,messages.length>=limit);
    const readOutbox=entry.row?.readOutbox;
    const readInbox=entry.row?.readInbox;
    const unread=entry.row?.unread;
    const mentions=entry.row?.mentions, unreadReactions=entry.row?.unreadReactions, unreadPollVotes=entry.row?.unreadPollVotes ?? 0;
    const unreadMark=(entry.topic ? this.dialogs?.entries.get(entry.row?.id)?.row : entry.row)?.unreadMark;
    const revision=createHash('sha256').update(JSON.stringify([history,readOutbox,readInbox,unread,unreadVerified,unreadMark,mentions,unreadReactions,unreadPollVotes,replyKeyboard])).digest('base64url').slice(0,20);
    const more=hasOlder && (!!entry.row || limit<HISTORY_LIMIT);
    const result={revision,messages:history,replyKeyboard,readOutbox,readInbox,unread,unreadVerified,unreadMark,mentions,unreadReactions,unreadPollVotes,name:entry.name,before:messages.at(-1)?.id || 0,more};
    const snapshot = { version, limit, checkedAt: Date.now(), revision, result };
    if(!entry.snapshot || entry.snapshot.version<=version){
      entry.keyboardState=keyboardState;
      entry.snapshot=snapshot;
    }
    return snapshot;
  }

  async historyReadState(entry,peer,history,fullPage) {
    if(!entry.row || entry.row.kind==='saved')return false;
    const boundary=entry.row.readInbox,head=history.at(-1)?.id;
    const initial=boundary===undefined && !entry.topic;
    const gap=fullPage && history[0]?.id>boundary+1;
    const now=Date.now();
    // Votes, mentions and reactions can change without advancing the inbox boundary.
    if(!initial && !gap && (entry.topic || now<Math.max(entry.nextActivityCount || 0,(entry.checkedAt || 0)+60000)))return false;
    // A folder's cached unread count may predate the new head. Ask once for this gap
    // and use the result only for the same chat (or topic), head and read boundary.
    const previous=entry.historyCounter;
    if(previous && previous.head===head && previous.boundary===boundary && now<previous.until)return previous.verified && previous.count===entry.row.unread;
    if(!initial && now<(entry.counterRetryAt || 0))return false;
    const client=this.authorized();
    let raw;
    try {
      if(entry.topic){
        const result=await client.invoke(new Api.messages.GetForumTopicsByID({peer,topics:[entry.topic]}));
        raw=result.topics.find(topic=>topic instanceof Api.ForumTopic && !topic.short && topic.id===entry.topic);
      }else{
        const result=await client.invoke(new Api.messages.GetPeerDialogs({peers:[new Api.InputDialogPeer({peer})]}));
        raw=result.dialogs[0];
      }
    }catch(error){
      if(initial)throw error;
      entry.counterRetryAt=Date.now()+Math.max(RECONCILE_MS,(Number(error.seconds)||0)*1000);
      return false;
    }
    entry.nextActivityCount=now+60000;
    if(!raw)return false;
    if(Number.isSafeInteger(raw.readOutboxMaxId))entry.row.readOutbox=Math.max(entry.row.readOutbox || 0,raw.readOutboxMaxId);
    if(!Number.isSafeInteger(raw.readInboxMaxId) || raw.readInboxMaxId<(entry.row.readInbox || 0))return false;
    Object.assign(entry.row,{readInbox:raw.readInboxMaxId,unread:raw.unreadCount,
      mentions:raw.unreadMentionsCount || 0,unreadReactions:raw.unreadReactionsCount || 0,unreadPollVotes:raw.unreadPollVotesCount || 0});
    if(!entry.topic)entry.row.unreadMark=!!raw.unreadMark;
    const verified=raw.topMessage===head && Number.isSafeInteger(raw.unreadCount);
    entry.historyCounter={head,boundary:entry.row.readInbox,count:raw.unreadCount,verified,until:now+RECONCILE_MS};
    return verified;
  }

  async readVisible(id,maxId,topic) {
    const entry=this.getBot(id,topic);
    if(!Number.isSafeInteger(maxId) || maxId<=0 || !entry.row)throw new AppError(400,'Некорректная отметка чтения.');
    const job=(entry.reading || Promise.resolve()).then(async()=>{
      if(entry.row.kind==='saved' || maxId<=(entry.row.readInbox || 0))return;
      const client=this.authorized();
      const cached=entry.snapshot?.result.messages.find(m=>m.id===maxId);
      if(!cached) {
        const [raw]=await client.getMessages(entry.peer,{ids:[maxId]});
        if(!belongsToChat(raw,entry) || raw.out)throw new AppError(404,'Входящее сообщение больше недоступно.');
      }else if(cached.out)throw new AppError(400,'Эта реплика отправлена вами.');
      if(entry.topic){
        await client.invoke(new Api.messages.ReadDiscussion({peer:entry.peer,msgId:entry.topic,readMaxId:maxId}));
        const forum=this.dialogs?.entries.get(id);
        if(forum)confirmTopicRead(forum,entry.topic,maxId);
      } else await client.markAsRead(entry.peer,maxId);
      if (maxId > (entry.row.readInbox || 0)) {
        entry.row.readInbox = maxId;
        if ((entry.topic || !entry.row.forum) && entry.row.topMessage > 0 && entry.row.topMessage <= maxId) {
          entry.row.unread = 0;
        }
      }
      this.invalidate();
    });
    entry.reading=job.catch(()=>{});
    await job;
    return {readInbox:entry.row.readInbox || 0};
  }

  async unreadPage(id, after, topic) {
    if(!Number.isSafeInteger(after) || after<0)throw new AppError(400,'Некорректная позиция чтения.');
    const entry=this.getBot(id,topic);
    const result=await this.authorized().getMessages(entry.peer,{reverse:true,minId:after,limit:41,...(entry.topic?{replyTo:entry.topic}:{})});
    const page=result.filter(m=>m.id>after && belongsToChat(m,entry)).sort((a,b)=>a.id-b.id);
    const messages=page.slice(0,40).map(serializeMessage);
    return {messages,next:page.length>40?messages.at(-1).id:null};
  }

  async send(username, value, topic, replyId, requestId, silent, scheduleDate,customEmoji,quote,mentions) {
    const entry = this.getBot(username, topic);
    if (entry.closed || entry.row && !entry.row.canSend) throw new AppError(403, 'В этом чате нельзя отправлять текст.');
    const delivery=deliveryOptions(silent,scheduleDate);
    const message = typeof value === 'string' ? value.trim() : '';
    if (!message || message.length > 4096) throw new AppError(400, 'Введи сообщение длиной до 4096 символов.');
    if (requestId !== undefined && (typeof requestId !== 'string' || !/^[0-9a-f]{32}$/.test(requestId))) {
      throw new AppError(400, 'Некорректный идентификатор отправки.');
    }
    const {quoted,...scope}=await this.messageReplyScope(entry,replyId,quote);
    const peer = await this.botPeer(entry);
    const client = this.authorized();
    const entities=await outgoingEntities(client,entry,message,customEmoji,mentions);
    if (requestId === undefined && !quoted) {
      await client.sendMessage(peer, { message, parseMode: false, ...(entities.length && {formattingEntities:entities}), ...scope, silent:delivery.silent,schedule:delivery.scheduleDate });
    } else {
      const peerId = entry.row?.id ?? utils.getPeerId(peer).toString();
      const identity = [this.ownerId, peerId, entry.topic || 0, replyId || 0, requestId ?? randomUUID(), message];
      if(quoted)identity.push([quoted.quoteText,quoted.quoteOffset]);
      if(entities.length)identity.push(entities.map(r=>[r.offset,r.length,r instanceof Api.MessageEntityCustomEmoji?String(r.documentId):
        r instanceof Api.MessageEntityMention?'@':'user:'+String(r.userId.userId ?? this.ownerId)]));
      if(delivery.silent || delivery.scheduleDate)identity.push(delivery);
      const replyTo = scope.replyTo && new Api.InputReplyToMessage({replyToMsgId:scope.replyTo, topMsgId:scope.topMsgId,...quoted});
      await sendOnce(client,identity,{peer,message,replyTo,...(entities.length && {entities}),...delivery});
    }
    this.invalidate();
    return delivery.scheduleDate?{scheduled:delivery.scheduleDate}:{};
  }

  async openBrowser(entry, target, type) {
    const client = this.authorized();
    const themeParams = new Api.DataJSON({ data: JSON.stringify(miniTheme) });
    let address = target, prolong;
    let bot = entry.peer;
    let mini = type !== 'url';
    if (type === 'url') {
      const route=telegramChatLink(target);
      if(route)return {linkedChat:await resolveLinkedChat(this,route)};
      const link = webURL(target);
      const parts = link.pathname.split('/').filter(Boolean);
      if (['t.me','telegram.me'].includes(link.hostname) && /^[a-z0-9_]+$/i.test(parts[0] || '')
          && (link.searchParams.has('startapp') || (parts.length === 2 && /^[a-z][a-z0-9_]*$/i.test(parts[1])))) {
        const entity = await client.getEntity('@' + parts[0]);
        if (entity.bot) {
          bot = utils.getInputUser(entity);
          const params = { peer: entry.peer, platform:'web', startParam:link.searchParams.get('startapp') || undefined, themeParams };
          const result = parts[1] ? await client.invoke(new Api.messages.RequestAppWebView({ ...params,
            app:new Api.InputBotAppShortName({ botId:bot, shortName:parts[1] }) }))
            : await client.invoke(new Api.messages.RequestMainWebView({ ...params, bot }));
          mini = true; address = result.url;
        }
      }
    } else {
      const params = { peer:entry.peer, bot, url:target, platform:'web', themeParams };
      const rpc = type === 'simple' ? new Api.messages.RequestSimpleWebView(params)
        : type === 'main' ? new Api.messages.RequestMainWebView(params) : new Api.messages.RequestWebView(params);
      const result = await client.invoke(rpc);
      address = result.url;
      if (result.queryId) prolong = () => client.invoke(new Api.messages.ProlongWebView({ peer:entry.peer, bot, queryId:result.queryId }));
    }
    await this.browser?.close();
    const reader = new WebReader();
    this.browser = reader;
    try { return { web: await reader.open(address, { mini, prolong }) }; }
    catch { throw new AppError(502, 'Не удалось открыть страницу во встроенном браузере. Проверь сеть и доступность Chrome на Mac.'); }
  }

  async press(username, input, topic) {
    const entry = this.getBot(username, topic);
    const { messageId, row, column, id } = input;
    if (!Number.isInteger(messageId) || messageId <= 0 || !Number.isInteger(row) || !Number.isInteger(column) || typeof id !== 'string') {
      throw new AppError(400, 'Выбери кнопку в сообщении бота.');
    }
    const client = this.authorized();
    const peer = await this.botPeer(entry);
    try {
      let [message] = await client.getMessages(peer, { ids: [messageId] });
      if(input.article && message?.richMessage?.part && !message.out && entry.row && belongsToChat(message,entry)) {
        const result=await client.invoke(new Api.messages.GetRichMessage({peer,id:messageId}));
        message=result.messages?.find(m=>m.id===messageId && belongsToChat(m,entry));
      }
      if(input.article!==true && message?.replyMarkup?.selective && !message.mentioned){
        throw new AppError(409,'Эта клавиатура адресована другому участнику.');
      }
      const raw = message instanceof Api.Message && !message.out ? (input.article===true
        ? readRichMessage(message.richMessage,Infinity)?.buttons[row]?.items[column]
        : message.replyMarkup?.rows?.[row]?.buttons?.[column]) : null;
      if (raw && (message.id !== messageId || (entry.row ? !belongsToChat(message, entry)
        : utils.getPeerId(message.peerId).toString() !== utils.getPeerId(peer).toString()))) {
        throw new AppError(409, 'Кнопка относится к другой переписке.');
      }
      const button = raw && describeButton(raw, row, column);
      if (button?.id !== id) throw new AppError(409, 'Бот изменил или удалил кнопку. История обновляется.');
      if(message.replyMarkup instanceof Api.ReplyKeyboardMarkup && entry.keyboardState){
        // A newer bot message may have replaced the entire keyboard while the old
        // message and the button at that position still exist in Telegram history.
        const active=await this.history(username,{limit:entry.snapshot?.limit || 40,topic});
        if(active.replyKeyboard?.id!==messageId)throw new AppError(409,'Бот изменил или удалил кнопку. История обновляется.');
      }
      if (button.kind === 'copy') return { copiedText: raw.type.copyText };
      if (button.kind === 'disabled') throw new AppError(409, 'Бот отключил эту кнопку.');
      if (button.kind === 'mini' || button.kind === 'url') {
        return this.openBrowser(entry, raw.type.url, button.kind === 'url' ? 'url'
          : raw.type instanceof Api.ButtonTypeSimpleWebView ? 'simple' : 'inline');
      }
      if (button.kind === 'callback') {
        const result = await client.invoke(new Api.messages.GetBotCallbackAnswer({ peer, msgId: messageId, data: raw.type.data }));
        return { notice: result.message ?? '', alert: Boolean(result.alert), url: result.url };
      }
      if (button.kind === 'reply') {
        if(entry.closed || entry.row?.canSend===false)throw new AppError(403,'В этом чате нельзя отправлять текст.');
        const scope=entry.row?.kind==='group'
          ? {replyTo:messageId,...(entry.topic && entry.topic!==1 && {topMsgId:entry.topic})} : this.replyScope(entry);
        if(input.requestId===undefined){
          await client.sendMessage(peer,{message:button.text,parseMode:false,...scope});
        }else{
          if(typeof input.requestId!=='string' || !/^[0-9a-f]{32}$/.test(input.requestId))throw new AppError(400,'Некорректный идентификатор отправки.');
          const identity=['keyboard',this.ownerId,utils.getPeerId(peer).toString(),entry.topic || 0,messageId,button.id,input.requestId];
          const replyTo=scope.replyTo && new Api.InputReplyToMessage({replyToMsgId:scope.replyTo,topMsgId:scope.topMsgId});
          await sendOnce(client,identity,{peer,message:button.text,replyTo});
        }
        return {};
      }
      throw new AppError(400, 'Этот тип кнопки недоступен для нажатия на очках.');
    } finally {
      this.invalidate();
    }
  }

  async disconnect() {
    const previous = this.client;
    this.client = null;
    this.credentials = null;
    this.pending = null;
    this.account = null;
    this.ownerId = null;
    this.stage = 'phone';
    this.dialogs = null;
    this.activity.entries.clear();
    this.serviceUpdates=new ServiceUpdates();
    this.stickers = null;
    this.gifs = null;
    await this.browser?.close(); this.browser = null;
    this.bots = new Map([[DEFAULT_BOT.username, { ...DEFAULT_BOT }]]);
    if (previous) await previous.destroy();
  }
}
