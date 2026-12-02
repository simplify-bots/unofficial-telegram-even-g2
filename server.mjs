import {createGuestDemo} from './guest-demo.mjs';
import {chatCatchUp,rememberCatchUpTranscript} from './catch-up-chat.mjs';
import {sendProgressResult,sendTranscript} from './transcript-response.mjs';
import {transcribeRecording} from './recording-provider.mjs';
import {clientAssetType} from './client-assets.mjs';
import {listProfilePhotos,profilePhotoAsset} from './profile-photos.mjs';
import {publishTyping} from './typing.mjs';
import {changeScheduled,scheduledList} from './scheduled.mjs';
import {diagnosticRoute} from './diagnostic-route.mjs';
import { Api } from 'teleproto';
import { animatedVideo, fetchAudioNote, markAudioPlayed, fetchVisual, fetchSticker, stickerThumbnail, getAudioMessage, telegramTranscript } from './media.mjs';
import {fetchArticleAsset} from './rich-message.mjs';
import { currentForumTopic, getProfile, getTopics, groupsInCommon, setTopicClosed, unreadForumTopics } from './chat-tools.mjs';
import {savedGifs,savedGifContent,sendSavedGif,saveMessageGif} from './saved-gifs.mjs';
import {getStickers,sendSticker,setFavoriteSticker} from './stickers.mjs';
import {checkPoll,voteInPoll,readPollVotes} from './polls.mjs';
import {openEdit,saveEdit} from './message-edit.mjs';
import {businessReplies,sendBusinessReply} from './business-replies.mjs';
import {customEmojiAsset,emojiPackCover,emojiPacks} from './custom-emoji.mjs';
import {changeSavedTag,savedTags,tagReaction} from './saved-tags.mjs';
import {savedDialogs,savedHistory} from './saved-dialogs.mjs';
import {reactionAuthors,reactionPicker,setReaction} from './reactions.mjs';
import {digestCounts,dailyDigests} from './digest.mjs';
import {digestReport} from './digest-report.mjs';
import {mentionCandidates} from './mentions.mjs';
import {getDraft,saveDraft} from './drafts.mjs';
import {notificationState,changeNotifications} from './chat-notifications.mjs';
import {organizeDialog} from './dialog-actions.mjs';
import {readAlbum,sendAttachments} from './album-upload.mjs';
import {mayChooseAttachments} from './src/attachment-formats.js';
import {resolveForwardOrigin,resolveNamedMention,startLinkedBot} from './telegram-links.mjs';
import {sponsoredAction,sponsoredAsset,sponsoredMessages} from './sponsored.mjs';
import { albumAround, aroundMessage, visibleMessages, findInChat, pinnedBanner, pinMessage, forwardSelected, deleteSelected, messageLink, summarizePost } from './message-tools.mjs';
import { transcribe, transcribeAudio } from './dictation.mjs';
import { maxVoiceBytes } from './voice.mjs';
import { createHash,randomBytes } from 'node:crypto';
const runId=randomBytes(12).toString('hex');
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { AppError, configuredCredentials, fullArticle, groupMessageAvatar, HISTORY_LIMIT, TelegramSession, safeError } from './telegram.mjs';
import { createSessionStore, privateStateRoot } from './session-store.mjs';
import { accessPolicy, preflightAllowed, allowedRequestHeaders } from './web-origin.mjs';
import {checkAssistantUsername,createManagedAssistant,managedBotCapacity,recoverManagedAssistant,startPersonalChat} from './managed-creation.mjs';
import { assistantStore } from './assistant-store.mjs';
import {updateAssistantPhoto} from './assistant-photo.mjs';
import { managerKey } from './bot-api.mjs';
import { publicDeviceTelegramCredentials,telegramAppConfigPath } from './device-telegram-config.mjs';
import {deviceBrowserPath,deviceBrowserSessions} from './device-browser.mjs';
import {deviceSummaryPath} from './src/device-summary-relay.js';

const dist = new URL('./dist/', import.meta.url);
const port = Number(process.env.BOT_DIALOG_PORT) || 5173;
const access = accessPolicy(port, process.env.BOT_DIALOG_PUBLIC_ORIGIN, process.env.BOT_DIALOG_WEBVIEW_ORIGIN);
const sessions = new Map();
const restoring = new Map();
let sessionStore;
if(process.env.BOT_DIALOG_DB_HOST){
  if(!access.deviceMode)throw Error('Managed sessions require a public HTTPS origin');
  const {managedState,managedSessions}=await import('./managed-state.mjs');
  sessionStore=managedSessions(await managedState(),port);
}else sessionStore=createSessionStore(port, privateStateRoot(), { devices: access.deviceMode });
const managerToken = await managerKey();
const personalState=assistantStore(managerToken?.split(':')[0] || '0');
const assistants = managerToken ? personalState : null;
const digest=personalState.digest;
const publishDigests=dailyDigests(digest,sessionStore,restoreSaved);
const rememberCookie = `bot_dialog_remember_${port}`;
async function servePage(request, response, pathname) {
  const file = pathname === '/' ? '/index.html' : pathname;
  const type = clientAssetType(file);
  if (!type || (request.method !== 'GET' && request.method !== 'HEAD')) return json(response, 404, { error: 'Не найдено.' });
  const contents = await readFile(new URL(file.slice(1), dist));
  response.writeHead(200, {
    'Content-Type': type.startsWith('text/') ? type+'; charset=utf-8' : type,
    'Cache-Control': file === '/index.html' ? 'no-store' : file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(request.method === 'HEAD' ? undefined : contents);
}

function json(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  });
  response.end(data === undefined ? undefined : JSON.stringify(data));
}

async function sendSummary(request,response,run){
  const controller=new AbortController(),abort=()=>controller.abort();
  response.once('close',abort);
  try{
    return await sendProgressResult(response,controller.signal,request.headers.accept==='application/x-ndjson',
      onAttempt=>run(controller.signal,onAttempt),safeError);
  }finally{response.off('close',abort);}
}

async function sendEmojiAsset(response,load,optional=false){
  const controller=new AbortController();
  response.once('close',()=>controller.abort());
  let asset;
  try{asset=await load(controller.signal);}
  catch(error){if(error instanceof RangeError)throw new AppError(413,error.message);throw error;}
  if(!asset){
    if(optional)return json(response,204);
    throw new AppError(404,'Эмодзи больше недоступен.');
  }
  response.writeHead(200,{'Content-Type':asset.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'X-Even-Text-Color':asset.textColor?'1':'0','Access-Control-Expose-Headers':'X-Even-Text-Color'});
  response.end(asset.bytes);
}

async function readBody(request,limit=16_384) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new AppError(415, 'Ожидался JSON.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > limit) throw new AppError(413, 'Запрос слишком велик.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Not an object');
    return value;
  } catch {
    throw new AppError(400, 'Некорректный запрос.');
  }
}

async function readGlassesAudio(request) {
  if (request.headers['content-type'] !== 'application/octet-stream') throw new AppError(415, 'Ожидалась запись G2.');
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxVoiceBytes) throw new AppError(413, 'Запись длиннее двух минут.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function recognizeRecording(request, response, session, searchParams) {
  session.authorized();
  const owner=session.ownerId;
  if (session.transcribing) throw new AppError(409, 'Предыдущая диктовка ещё обрабатывается.');
  session.transcribing = true;
  const controller = new AbortController();
  const disconnected = () => controller.abort();
  response.once('close', disconnected);
  try {
    const providers=personalState.providers;
    if(providers.mode(owner)==='off')throw new AppError(409,'Диктовка отключена. Включи распознавание речи на телефоне в разделе «Голос и ИИ».');
    const pcm = await readGlassesAudio(request);
    if (response.destroyed) return;
    if (pcm.length < 16000 || pcm.length % 2) throw new AppError(400, 'Для диктовки нужно от половины секунды до двух минут звука.');
    if(session.ownerId!==owner)throw new AppError(409,'Аккаунт изменился. Открой настройки заново.');
    if(providers.mode(owner)==='off')throw new AppError(409,'Диктовка отключена. Включи распознавание речи на телефоне в разделе «Голос и ИИ».');
    const transcript = await transcribe(pcm, request.headers['x-even-speech-language'], controller.signal, searchParams.get('fragment')==='1',providers.credentials(owner,'deepgram','dictation'));
    if (!response.destroyed) json(response, 200, transcript);
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error instanceof AppError) throw error;
    throw new AppError(502, error.message);
  } finally {
    response.off('close', disconnected);
    session.transcribing = false;
  }
}

function rememberedToken(request) {
  if (access.deviceMode && request.headers.origin !== process.env.BOT_DIALOG_PUBLIC_ORIGIN) return undefined;
  return request.headers.cookie?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(rememberCookie + '='))?.slice(rememberCookie.length + 1);
}

function setRememberCookie(response, entry) {
  // Browsers cap cookie lifetimes. Renew the device cookie on each successful restore.
  const maxAge = entry?.expiresAt === null ? 400 * 86400 : Math.max(0, Math.ceil(((entry?.expiresAt || 0) - Date.now()) / 1000));
  response.setHeader('Set-Cookie', `${rememberCookie}=${maxAge ? entry.token : ''}; Max-Age=${maxAge}; Path=/api/session; HttpOnly; SameSite=Strict${access.deviceMode ? '; Secure' : ''}`);
}

function hasSavedLogin(entry) {
  return entry.expiresAt === null || entry.expiresAt > Date.now();
}

function visibleSession(entry, additional) {
  return {
    ...entry.session.state(),
    ...(entry.session.stage==='ready' && {deepgramMode:personalState.providers.mode(entry.session.ownerId)}),
    sessionPersistence: true,
    remembered: hasSavedLogin(entry),
    deviceScope:entry.session.stage==='ready'?createHash('sha256').update('service-inbox/'+entry.token).digest('hex').slice(0,24):null,
    // Older clients use a numeric deadline for their device-local inbox and phrases.
    rememberUntil:entry.expiresAt === null ? Number.MAX_SAFE_INTEGER : entry.expiresAt || 0,
    ...additional,
  };
}

async function restoreSaved(saved) {
  if (!saved) return null;
  const existing = sessions.get(saved.token);
  if (existing?.session.stage === 'ready') return existing;
  if (restoring.has(saved.token)) return restoring.get(saved.token);

  const restore = (async () => {
    if (sessions.size >= 20) throw new AppError(429, 'Слишком много локальных сессий.');
    const session = new TelegramSession();
    try {
      await session.restoreLogin(saved);
    } catch (error) {
      if (error.status !== 401) throw new AppError(502, 'Не удалось восстановить сохранённый вход. Повтори подключение.');
      await sessionStore.forget(saved.token);
      return null;
    }
    const entry = { token: saved.token, session, expiresAt: saved.expiresAt, lastSeen: Date.now() };
    sessions.set(entry.token, entry);
    return entry;
  })();
  restoring.set(saved.token, restore);
  try { return await restore; }
  finally { restoring.delete(saved.token); }
}

// Earlier packages offered a seven-day opt-in. Keep that promise for requests from those clients.
const legacyLoginDuration = 7 * 86400000;

async function remember(entry, response, expiresAt = null) {
  try {
    entry.expiresAt = await sessionStore.save(entry.token, entry.session.savedLogin(), expiresAt);
  } catch {
    throw new AppError(500, 'Не удалось сохранить вход на этом устройстве. Текущая сессия продолжает работать.');
  }
  setRememberCookie(response, entry);
}

async function changeLogin(entry, operation) {
  if (sessions.get(entry.token) !== entry) throw new AppError(401, 'Локальная сессия завершена. Открой приложение заново.');
  if (entry.changingLogin) throw new AppError(409, 'Дождись завершения предыдущего запроса.');
  entry.changingLogin = true;
  try { return await operation(); }
  finally { entry.changingLogin = false; }
}

async function forget(entry, response, owner = entry.session.ownerId) {
  await sessionStore.forget(entry.token);
  if(owner){
    const device=sessionStore.reference(entry.token);
    for(const config of digest.scheduled()){
      if(config.owner===owner && config.device===device)digest.expire(config.owner,config.revision,config.list_id);
    }
  }
  entry.expiresAt = 0;
  setRememberCookie(response, null);
}

async function recoverChat(session,id,topic,username) {
  const directory=session.directory();
  const chat=directory.entries.get(id) || await directory.recover(id,username);
  if(!chat) {
    if(directory.sources.some(s=>!s.done))throw new AppError(503,'Восстанавливаем список чатов. Повтори через несколько секунд.');
    throw new AppError(404,'Этот диалог больше недоступен.');
  }
  if (chat.row.kind === 'community') throw new AppError(400, 'Выбери чат сообщества.');
  if(topic && !chat.topics?.has(topic)){
    if(!chat.row.forum)throw new AppError(404,'У этого диалога нет тем.');
    await getTopics(session.authorized(),chat,{},topic);
    if(!chat.topics.has(topic))throw new AppError(404,'Тема больше недоступна.');
  }
}

const guestDemo=createGuestDemo({providers:personalState.providers,json,readBody,readGlassesAudio,sendSummary});
const deviceBrowser=deviceBrowserSessions();

async function api(request, response, url) {
  if(url.pathname.startsWith('/api/guest/'))return guestDemo(request,response,url);
  const { pathname, searchParams } = url;
  const method = request.method;
  if (pathname === telegramAppConfigPath && method === 'GET') {
    return json(response, 200, {credentials:publicDeviceTelegramCredentials(process.env,configuredCredentials)});
  }
  if(pathname===deviceBrowserPath && method==='POST')return json(response,200,await deviceBrowser(await readBody(request)));
  const token = request.headers.authorization?.replace(/^Bearer /, '');
  let entry = token && sessions.get(token);
  if (pathname === '/api/session' && method === 'POST') {
    const { launch, persistLogin } = await readBody(request);
    if (launch && !access.deviceMode) {
      const saved = await sessionStore.consumeLaunchTicket(launch);
      if (saved) {
        setRememberCookie(response, saved);
        const restored = await restoreSaved(saved);
        if (!restored) setRememberCookie(response, null);
        entry = restored ?? entry;
      }
    }
    const cookie = rememberedToken(request);
    if (!entry && token) entry = await restoreSaved(await sessionStore.load(token));
    if (!entry && cookie) {
      entry = await restoreSaved(await sessionStore.load(cookie));
      if (!entry) setRememberCookie(response, null);
    }
    let persistenceWarning;
    if (entry?.session.stage === 'ready' && persistLogin === true && entry.expiresAt > Date.now() && !entry.changingLogin) {
      try { await changeLogin(entry, async () => {
        if (await sessionStore.load(entry.token)) await remember(entry, response);
      }); }
      catch (error) { persistenceWarning = error.message; }
    }
    if (entry && hasSavedLogin(entry)) setRememberCookie(response, entry);
    if (!entry) {
      if (sessions.size >= 20) throw new AppError(429, 'Слишком много локальных сессий.');
      const newToken = randomBytes(32).toString('base64url');
      entry = { token: newToken, session: new TelegramSession(), lastSeen: Date.now() };
      sessions.set(newToken, entry);
    }
    entry.lastSeen = Date.now();
    return json(response, 200, visibleSession(entry, { token: entry.token, persistenceWarning }));
  }
  if(!entry && token && /^[A-Za-z0-9_-]{43}$/.test(token))entry=await restoreSaved(await sessionStore.load(token));
  if (!entry) throw new AppError(401, 'Локальная сессия завершена. Открой приложение заново.');
  entry.lastSeen = Date.now();
  const { session } = entry;
  if(pathname==='/api/providers' && ['GET','POST'].includes(method)){
    session.authorized();
    const owner=session.ownerId,providers=personalState.providers;
    if(!Number.isSafeInteger(owner) || owner<=0)throw new AppError(401,'Войди в Telegram.');
    if(method==='POST'){
      const input=await readBody(request,4096);
      if(session.ownerId!==owner)throw new AppError(409,'Аккаунт изменился. Открой настройки заново.');
      providers.update(owner,input);
    }
    return json(response,200,providers.settings(owner));
  }
  if (pathname === '/api/dictate' && method === 'POST') return recognizeRecording(request, response, session, searchParams);
  if(pathname==='/api/digest' && ['GET','POST'].includes(method)){
    const client=session.authorized(),owner=session.ownerId,account=session.account;
    if(!Number.isSafeInteger(owner) || !account)throw new AppError(401,'Войди в Telegram.');
    const checkOwner=()=>{
      if(session.ownerId!==owner || session.account!==account)throw new AppError(409,'Аккаунт изменился. Открой настройки заново.');
    };
    const resolveEntry=async id=>{
      if(typeof id!=='string' || !/^-?\d{1,20}$/.test(id))throw new AppError(400,'Этот диалог недоступен для сводки.');
      await recoverChat(session,id);
      checkOwner();
      return session.getBot(id);
    };
    const input=method==='POST'?await readBody(request,4096):{};
    checkOwner();
    let listId=input.listId ?? searchParams.get('listId') ?? 'main';
    if(typeof listId!=='string')throw new AppError(400,'Подборка больше недоступна.');
    if(method==='POST'){
      if(input.action==='create'){
        const chat=input.id===undefined?undefined:await resolveEntry(input.id);
        listId=digest.create(owner,input.name,chat);
      }else if(input.action==='rename')digest.rename(owner,listId,input.name);
      else if(input.action==='delete'){digest.remove(owner,listId);listId='main';}
      else if(input.action==='select' && typeof input.selected==='boolean' && typeof input.id==='string' && /^-?\d{1,20}$/.test(input.id)){
        const chat=input.selected?await resolveEntry(input.id):{row:{id:input.id}};
        digest.select(owner,chat,input.selected,listId);
      }else if(input.action==='report'){
        return sendSummary(request,response,(signal,onAttempt)=>digestReport({session,digest,listId,input,signal,onAttempt,resolveEntry,
          credentials:personalState.providers.summaryCredentials(owner)}));
      }else if(input.action==='preview'){
        digest.visible(owner,listId);
        const rows=await digestCounts(client,digest.peers(owner,listId),session.directory());
        checkOwner();return json(response,200,{rows});
      }else if(input.action==='schedule' && typeof input.enabled==='boolean'){
        const bot=input.enabled && assistants?.byOwner(owner)?.bot;
        if(input.enabled && (!bot || !await sessionStore.load(entry.token)))throw new AppError(409,'Для доставки нужны выбранные чаты, подключённый Telegram и личный бот.');
        checkOwner();
        digest.configure(owner,{...input,bot:bot || null,device:sessionStore.reference(entry.token)},Date.now(),listId);
      }else throw new AppError(400,'Действие со сводкой недоступно.');
    }
    return json(response,200,{...digest.visible(owner,listId),lists:digest.catalog(owner),canSchedule:!!assistants?.byOwner(owner) && hasSavedLogin(entry)});
  }
  if(pathname==='/api/assistant/quiet-hours' && ['GET','POST'].includes(method)){
    session.authorized();
    const owner=session.ownerId, binding=Number.isSafeInteger(owner) && assistants?.byOwner(owner);
    if(!binding)throw new AppError(409,'Подключи личного бота.');
    if(method==='POST'){
      const settings=await readBody(request);
      if(settings.bot!==binding.bot)throw new AppError(409,'Личный бот изменился. Открой настройки заново.');
      assistants.setQuietHours(binding.bot,owner,settings);
    }
    return json(response,200,assistants.quietHours(binding.bot,owner));
  }
  if(pathname==='/api/assistant/capacity' && method==='GET'){
    const client=session.authorized();
    if(!assistants)throw new AppError(503,'Сервис личных ботов временно недоступен. Попробуй позже.');
    return json(response,200,await managedBotCapacity(client));
  }
  if(pathname==='/api/assistant/username' && method==='POST'){
    const client=session.authorized();
    if(!assistants)throw new AppError(503,'Сервис личных ботов временно недоступен. Попробуй позже.');
    const {username}=await readBody(request);
    return json(response,200,{availability:await checkAssistantUsername(client,username)});
  }
  if(pathname==='/api/assistant/photo' && method==='POST'){
    const result=await updateAssistantPhoto({client:session.authorized(),store:assistants,owner:session.ownerId,
      managerId:managerToken?.split(':')[0],target:searchParams.get('bot'),request});
    const chat=session.dialogs?.entries.get(String(result.bot));
    if(chat)session.dialogs.dirty.set(String(result.bot),chat.peer);
    session.invalidate();
    return json(response,200,result);
  }
  if (pathname==='/api/assistant' && ['GET','POST'].includes(method)) {
    session.authorized();
    const owner=session.ownerId;
    if(!assistants || !Number.isSafeInteger(owner)) return json(response,200,{enabled:false});
    let current=assistants.byOwner(owner);
    const manager=assistants.online();
    const status=()=>{
      const linked=assistants.byOwner(owner);
      const pending=linked?undefined:assistants.pending(owner) ?? assistants.lastLimit(owner);
      return {enabled:true,editableIdentity:true,usernameLookup:true,online:!!manager,retryAt:assistants.retryAt(),username:linked?.username,botId:linked?.bot,
        conversationEnabled:!!(linked?.consent && linked.conversation),
        pending:pending && {...pending,manager}};
    };
    if(method==='GET') return json(response,200,status());
    const {action,suggestion,profile}=await readBody(request);
    if(action==='revoke') {assistants.revoke(owner);return json(response,200,{});}
    if(action==='prepare'){
      if(current)return json(response,200,status());
      if(!manager)throw new AppError(503,'Сервис личных ботов временно недоступен. Попробуй позже.');
      assistants.renewName(owner);
      const suggested=assistants.prepare(owner);
      // Older clients confirm through the official Telegram link.
      const link=new URL('https://t.me/newbot/'+manager+'/'+suggested);
      const prepared=status();
      link.searchParams.set('name',prepared.pending?.displayName || 'Even Assistant');
      return json(response,200,{...prepared,url:link.href});
    }
    if(action==='create'){
      if(current)return json(response,200,status());
      if(!manager)throw new AppError(503,'Сервис личных ботов временно недоступен. Попробуй позже.');
      if(!suggestion || suggestion!==assistants.pending(owner)?.suggestion)throw new AppError(409,'Заявка истекла. Начни создание заново.');
      await createManagedAssistant(session.authorized(),assistants,owner,manager,managerToken.split(':')[0],suggestion,profile);
      return json(response,200,status());
    }
    if(action==='check'){
      if(!current && typeof suggestion==='string'){
        await recoverManagedAssistant(session.authorized(),assistants,owner,managerToken.split(':')[0],suggestion);
      }
      return json(response,200,status());
    }
    if(action==='open' && current) {
      const client=session.authorized(),bot=await client.getEntity('@'+current.username);
      if(!bot.bot || Number(bot.id)!==current.bot) throw new AppError(409,'Имя личного бота изменилось.');
      if (!session.openingAssistant || session.openingAssistant.id !== current.bot) {
        const opening = { id:current.bot };
        opening.promise = startPersonalChat(client,bot,managerToken,()=>assistants.byOwner(owner)?.bot===current.bot)
          .finally(()=>{ if (session.openingAssistant === opening) delete session.openingAssistant; });
        session.openingAssistant = opening;
      }
      await session.openingAssistant.promise;
      return json(response,200,{username:current.username});
    }
    throw new AppError(400,'Действие с личным ботом недоступно.');
  }
  if (method === 'GET' && pathname === '/api/changes') {
    session.authorized();
    const peer=searchParams.get('peer'),topic=Number(searchParams.get('topic')) || 0;
    const activity=peer && /^-?\d+$/.test(peer)?session.activity.visible(peer,topic,id=>session.dialogs?.entries.get(id)?.row.name):null;
    return json(response, 200, { revision: session.version, instance:runId,stickerRevision:session.stickerRevision,gifRevision:session.gifRevision,pinRevision:session.pinRevision,noticeRevision:session.serviceUpdates.revision,activity });
  }
  if(method==='GET' && pathname==='/api/service-notices'){
    session.authorized();
    const after=Number(searchParams.get('after') || 0);
    if(!Number.isSafeInteger(after) || after<0)throw new AppError(400,'Некорректная позиция.');
    return json(response,200,{instance:runId,revision:session.serviceUpdates.revision,items:session.serviceUpdates.since(after)});
  }
  if (method === 'POST' && pathname === '/api/session/remember') {
    const { enabled } = await readBody(request);
    session.authorized();
    if (enabled === true) await changeLogin(entry, () => remember(entry, response, Date.now() + legacyLoginDuration));
    else if (enabled === false) await changeLogin(entry, () => forget(entry, response));
    else throw new AppError(400, 'Укажи, сохранять ли вход.');
    return json(response, 200, visibleSession(entry));
  }
  if (method === 'POST' && /^\/api\/auth\/(start|code|password|reset|logout)$/.test(pathname)) {
    const operation = pathname.split('/').at(-1);
    const input = await readBody(request);
    return changeLogin(entry, async () => {
      const wasReady = session.stage === 'ready', owner = session.ownerId;
      await session.authenticate(operation, input);
      if (operation === 'start') entry.loginPersistence = input.persistLogin === true ? 'device' : input.remember === 'on' ? 'week' : 'tab';
      if (operation === 'reset' || operation === 'logout') {
        await forget(entry, response, owner);
        sessions.delete(entry.token);
        const next = { token: randomBytes(32).toString('base64url'), session: new TelegramSession(), lastSeen: Date.now() };
        sessions.set(next.token, next);
        return json(response, 200, visibleSession(next, { token: next.token }));
      }
      let persistenceWarning;
      if (!wasReady && session.stage === 'ready' && ['device','week'].includes(entry.loginPersistence)) {
        const expiresAt = entry.loginPersistence === 'week' ? Date.now() + legacyLoginDuration : null;
        try { await remember(entry, response, expiresAt); }
        catch (error) { persistenceWarning = error.message; }
      }
      return json(response, 200, visibleSession(entry, { persistenceWarning }));
    });
  }
  if (pathname === '/api/chats' && method === 'GET') {
    const limit = Math.max(1, Math.min(100000, Number(searchParams.get('limit')) || 32));
    const query = (searchParams.get('q') || '').trim().replace(/^@/, '').toLowerCase().slice(0, 80);
    const date=Number(searchParams.get('deviceDate')),unread=Number(searchParams.get('deviceUnread'));
    const localService=Number.isSafeInteger(date) && date>0 && date<Date.now()/1000+86400 && Number.isInteger(unread) && unread>=0 && unread<=64?{date,unread}:null;
    return json(response, 200, await session.directory().list({ folderId: searchParams.get('folder'), limit, query, recipients: searchParams.get('recipients') === '1',localService }));
  }
  if (pathname === '/api/chats/resolve' && method === 'POST') {
    const username = String((await readBody(request)).username || '').trim().replace(/^@/, '');
    if (username !== 'me' && !/^[a-z][a-z0-9_]{3,31}$/i.test(username)) throw new AppError(400, 'Проверь публичное имя Telegram.');
    return json(response, 200, await session.directory().resolve(username));
  }
  const communityRoute = pathname.match(/^\/api\/communities\/(-?\d{1,20})(\/avatar)?$/);
  if (communityRoute && method === 'GET') {
    const directory = session.directory(), id = communityRoute[1];
    if (communityRoute[2]) {
      const entry = directory.communities.get(id);
      const image = entry && await directory.photo(entry);
      if (!image?.length) return json(response, 204);
      response.writeHead(200, {'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
      return response.end(image);
    }
    const result = await directory.community(id);
    if (!result) throw new AppError(404, 'Сообщество недоступно.');
    return json(response, 200, result);
  }
  const topic = searchParams.has('topic') ? Number(searchParams.get('topic')) : undefined;
  if (topic !== undefined && (!Number.isSafeInteger(topic) || topic < 1)) throw new AppError(400, 'Некорректная тема.');
  const addressed=pathname.match(/^\/api\/chats\/(-?\d{1,20})\//);
  if(addressed) {
    const hint=request.headers['x-even-username'];
    await recoverChat(session,addressed[1],topic,typeof hint==='string' && /^(me|[a-z][a-z0-9_]{3,31})$/i.test(hint)?hint:undefined);
  }
  const catchUpChat=pathname.match(/^\/api\/chats\/(-?\d+)\/catch-up$/);
  if(method==='POST' && (catchUpChat || pathname==='/api/catch-up/example')){
    const account=session.account,owner=session.ownerId;
    session.authorized();
    const input=await readBody(request,512);
    if(!account || session.account!==account)throw new AppError(409,'Аккаунт изменился. Открой настройки заново.');
    return sendSummary(request,response,(signal,onAttempt)=>chatCatchUp({session,entry:catchUpChat?session.getBot(catchUpChat[1],topic):null,
      input,signal,onAttempt,credentials:personalState.providers.summaryCredentials(owner)}));
  }
  if (pathname === '/api/stickers' && method === 'GET') {
    const client = session.authorized();
    session.stickers ??= { documents: new Map() };
    return json(response, 200, await getStickers(client, session.stickers, searchParams.get('pack')));
  }
  if(pathname==='/api/gifs' && method==='GET'){
    const client=session.authorized();
    session.gifs ??= {};
    return json(response,200,{gifs:await savedGifs(client,session.gifs)});
  }
  const gifContent=pathname.match(/^\/api\/gifs\/(\d+)\/content$/);
  if(gifContent && method==='GET'){
    const controller=new AbortController();
    response.once('close',()=>controller.abort());
    let asset;
    try{asset=await savedGifContent(session.authorized(),session.gifs,gifContent[1],controller.signal);}
    catch(error){if(error instanceof RangeError)throw new AppError(413,error.message);throw error;}
    if(!asset)throw new AppError(404,'Этой GIF больше нет в сохранённых.');
    response.writeHead(200,{'Content-Type':asset.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    return response.end(asset.bytes);
  }
  const emoji=pathname.match(/^\/api\/emoji\/([1-9]\d{0,18})$/);
  if(emoji && method==='GET'){
    const preview=searchParams.get('preview')==='1';
    return sendEmojiAsset(response,signal=>customEmojiAsset(session.authorized(),emoji[1],signal,preview),preview);
  }
  if(pathname==='/api/stickers/favorite' && method==='POST'){
    const client=session.authorized();
    const {id,favorite}=await readBody(request);
    return json(response,200,await setFavoriteSticker(client,session.stickers,id,favorite));
  }
  const stickerContent=pathname.match(/^\/api\/stickers\/(\d+)\/content$/);
  if(stickerContent && method==='GET'){
    const doc=session.stickers?.documents.get(stickerContent[1]);
    if(!doc)throw new AppError(404,'Открой набор стикеров ещё раз.');
    const controller=new AbortController();
    response.once('close',()=>controller.abort());
    const image=await fetchSticker(session.authorized(),doc,controller.signal);
    if(!image)throw new AppError(404,'Стикер больше недоступен.');
    response.writeHead(200,{'Content-Type':image.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    return response.end(image.bytes);
  }
  const thumb = pathname.match(/^\/api\/stickers\/(\d+)\/thumb$/);
  if (thumb && method === 'GET') {
    const doc = session.stickers?.documents.get(thumb[1]);
    const size=stickerThumbnail(doc);
    if (!size) return json(response, 204);
    const data = await session.authorized().downloadMedia(doc, { thumb:size,requestTimeout:15000 });
    if (!data?.length) return json(response, 204);
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    return response.end(data);
  }
  if (pathname === '/api/browser' && method === 'POST') {
    const { action, id, ...input } = await readBody(request);
    if (!session.browser || session.browser.id !== id) throw new AppError(409, 'Это окно уже закрыто.');
    return json(response, 200, await session.browser.act(action, input));
  }
  const media = pathname.match(/^\/api\/chats\/(-?\d+)\/media\/(\d+)\/(\d+)$/);
  const note = pathname.match(/^\/api\/chats\/(-?\d+)\/audio\/(\d+)\/(\d+)\/(listen|transcribe|telegram-transcript|played)$/);
  if(note && (note[4]==='listen' ? method==='GET' : method==='POST')) {
    const recognizing=note[4]==='transcribe' || note[4]==='telegram-transcript';
    let recognitionSlot;
    const controller=new AbortController();
    response.once('close',()=>controller.abort());
    try {
      const scoped=session.getBot(note[1],topic);
      const client=session.authorized();
      const account=session.account;
      const message=await getAudioMessage(client,scoped,Number(note[2]),note[3]);
      if (!message) throw new AppError(404,'Запись больше недоступна.');
      const checkAccount=()=>{if(session.account!==account)throw new AppError(409,'Аккаунт изменился. Открой настройки заново.');};
      checkAccount();
      if (recognizing) {
        const slot = 'telegramTranscribing';
        if (session[slot]) throw new AppError(409,'Предыдущая запись ещё обрабатывается.');
        session[slot] = true;
        recognitionSlot = slot;
      }
      if(note[4]==='played'){
        if(await markAudioPlayed(client,scoped,message))session.version++;
        return json(response,200,{played:!message.out});
      }
      if (recognizing) {
        const signal=controller.signal,nativeOnly=note[4]==='telegram-transcript';
        const reportPending=note[4]==='telegram-transcript' || searchParams.get('pending')==='1';
        return await sendTranscript(response,signal,request.headers.accept==='application/x-ndjson',async onPartial=>{
          const result=await transcribeRecording({store:personalState.providers,account,chat:scoped,message,nativeOnly,signal,checkAccount,
            telegram:onTrial=>telegramTranscript(client,scoped,message.id,signal,{reportPending,onPartial,onTrial}),
            download:()=>fetchAudioNote(client,message,signal),
            deepgram:(asset,credentials)=>transcribeAudio(asset.bytes,asset.type,signal,'multi',false,false,credentials)});
          if(!signal.aborted && session.account===account)rememberCatchUpTranscript(account,scoped,message,result);
          return result;
        });
      }
      const asset=await fetchAudioNote(client,message,controller.signal);
      if(!asset)throw new AppError(404,'Запись больше недоступна.');
      if(asset.noSpeech)throw new AppError(422,'У записи нет звуковой дорожки.');
      response.writeHead(200,{'Content-Type':asset.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return response.end(asset.bytes);
    } catch(error) {if(error instanceof RangeError)throw new AppError(413,error.message);throw error;}
    finally {if(recognitionSlot)session[recognitionSlot]=false;}
  }
  if (media && method === 'GET') {
    const abort=new AbortController();
    response.once('close',()=>abort.abort());
    const entry=session.getBot(media[1],topic);
    let image,reason;
    const options={preview:searchParams.get('detail')==='1'?'detail':searchParams.get('preview')==='grid'?'grid':searchParams.get('preview')==='1',
      reveal:searchParams.get('reveal')==='1',playback:searchParams.get('play')==='1',document:searchParams.get('document')==='1',onUnavailable:value=>{reason=value;}};
    const article=searchParams.get('asset');
    try {
      if(article===null)image=await fetchVisual(session.authorized(),entry,Number(media[2]),media[3],abort.signal,options);
      else if(!options.playback && !options.document && /^\d{1,6}$/.test(article))image=await fetchArticleAsset(session.authorized(),entry,Number(media[2]),Number(article),media[3],abort.signal,options);
    }
    catch (error) { if(error instanceof RangeError) throw new AppError(413,error.message); throw error; }
    if(!image && options.document && reason==='incomplete')throw new AppError(502,'Не удалось загрузить документ.');
    if(!image) throw Object.assign(new AppError(404,options.document?'Документ больше недоступен.':options.playback?'Медиафайл больше недоступен.':'Изображение больше недоступно.'),{diagnostic:reason || 'empty'});
    response.writeHead(200,{'Content-Type':image.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    return response.end(image.bytes);
  }
  const asset = pathname.match(/^\/api\/chats\/(-?\d+)\/(avatar|voice|older|dictate|profile|profile-photos|common-groups|presence|topics|sticker|gif|save-gif|link|message-link|mention|mention-candidates|forward-origin|mainapp|attachment|album|find|around|visible|reaction|poll|edit|pin|forward|delete|draft|read|unread|notifications|article|post-summary|organize|typing|scheduled|start-bot|sponsors|saved-sources|saved-history|saved-tags|emoji-packs|business-replies)$/);
  if (asset) {
    const [, id, action] = asset;
    const entry = session.getBot(id, topic);
    if(action==='common-groups' && method==='GET')return json(response,200,await groupsInCommon(session,entry,searchParams.get('cursor') || '0'));
    if(action==='post-summary' && method==='POST')return json(response,200,await summarizePost(session.authorized(),entry,await readBody(request)));
    if(action==='mention-candidates' && method==='GET')return json(response,200,await mentionCandidates(session,entry,searchParams.get('q') || '',Number(searchParams.get('offset'))));
    if(action==='mention' && method==='GET')return json(response,200,await resolveNamedMention(session,entry,Number(searchParams.get('id')),searchParams.get('user')));
    if(action==='forward-origin' && method==='GET')return json(response,200,await resolveForwardOrigin(session,entry,Number(searchParams.get('id')),searchParams.get('mode')));
    if(action==='message-link' && method==='GET')return json(response,200,await messageLink(session.authorized(),entry,Number(searchParams.get('id'))));
    if(action==='album' && method==='GET')
      return json(response,200,await albumAround(session.authorized(),entry,Number(searchParams.get('id')),searchParams.get('group')));
    if(action==='profile-photos' && method==='GET'){
      const peer=session.getBot(id),client=session.authorized();
      if(!searchParams.has('key'))return json(response,200,await listProfilePhotos(client,peer,searchParams.get('cursor')));
      const controller=new AbortController();response.once('close',()=>controller.abort());
      const image=await profilePhotoAsset(client,peer,searchParams.get('key'),searchParams.get('id'),controller.signal,searchParams.get('detail')==='1');
      if(!image)throw new AppError(404,'Фотография профиля больше недоступна.');
      response.writeHead(200,{'Content-Type':image.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return response.end(image.bytes);
    }
    if(action==='sponsors'){
      const client=session.authorized(),post=searchParams.has('post')?Number(searchParams.get('post')):null;
      if(post!==null && (!Number.isSafeInteger(post) || post<1 || post>2147483647))throw new AppError(400,'Некорректная публикация.');
      if(method==='POST')return json(response,200,await sponsoredAction(client,entry,post,await readBody(request)));
      if(method==='GET'){
        if(!searchParams.has('asset'))return json(response,200,await sponsoredMessages(client,entry,post));
        const controller=new AbortController();
        response.once('close',()=>controller.abort());
        let image;
        try{image=await sponsoredAsset(client,entry,post,searchParams.get('id'),searchParams.get('asset'),searchParams.get('preview')==='1',controller.signal);}
        catch(error){if(error instanceof RangeError)throw new AppError(413,error.message);throw error;}
        if(!image)throw new AppError(404,'Вложение недоступно.');
        response.writeHead(200,{'Content-Type':image.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
        return response.end(image.bytes);
      }
    }
    if(action==='business-replies'){
      const client=session.authorized();
      if(method==='GET')return json(response,200,await businessReplies(client,entry,searchParams.has('id')?Number(searchParams.get('id')):null));
      if(method==='POST'){
        const result=await sendBusinessReply(client,entry,await readBody(request));session.invalidate();return json(response,200,result);
      }
    }
    if(action==='emoji-packs' && method==='GET'){
      const client=session.authorized(),section=searchParams.get('section') || 'installed';
      if(searchParams.has('cover'))return sendEmojiAsset(response,signal=>emojiPackCover(client,searchParams.get('cover'),entry,section,signal),true);
      return json(response,200,await emojiPacks(client,searchParams.get('id'),entry,section));
    }
    if(action==='saved-tags' && method==='GET'){
      const id=searchParams.has('id')?Number(searchParams.get('id')):undefined;
      if(id!==undefined && (!Number.isSafeInteger(id) || id<=0))throw new AppError(400,'Выбери сообщение.');
      return json(response,200,await savedTags(session.authorized(),entry,{id,source:searchParams.get('source')}));
    }
    if(action==='saved-tags' && method==='POST'){
      const result=await changeSavedTag(session.authorized(),entry,await readBody(request));session.invalidate();return json(response,200,result);
    }
    if(action==='saved-sources' && method==='GET'){
      const cursor=searchParams.has('peer') ? {peer:searchParams.get('peer'),date:Number(searchParams.get('date')),id:Number(searchParams.get('id'))}
        : searchParams.get('unpinned')==='1' ? {unpinned:true} : null;
      return json(response,200,await savedDialogs(session.authorized(),entry,cursor));
    }
    if(action==='saved-history' && method==='GET')return json(response,200,await savedHistory(session.authorized(),entry,{
      source:searchParams.get('source'),before:Number(searchParams.get('before') || 0),text:searchParams.get('q') || '',
      reactions:searchParams.getAll('tag').map(tagReaction)}));
    if(action==='scheduled' && method==='GET')return json(response,200,{messages:await scheduledList(session.authorized(),entry)});
    if(action==='scheduled' && method==='POST'){
      await changeScheduled(session.authorized(),entry,await readBody(request));
      session.invalidate();
      return json(response,200,{ok:true});
    }
    if(action==='start-bot' && method==='POST')return json(response,200,await startLinkedBot(session,entry,await readBody(request)));
    if(action==='typing' && method==='POST'){
      const accepted=await publishTyping(session.authorized(),entry,(await readBody(request)).kind);
      return json(response,200,{accepted});
    }
    if(action==='organize' && method==='POST'){
      const input=await readBody(request);
      const job=(entry.organizing || Promise.resolve()).then(()=>organizeDialog(session.authorized(),entry,input));
      entry.organizing=job.catch(()=>{});
      try{await job;}finally{session.directory().dirty.set(id,entry.peer);session.invalidate();}
      return json(response,200,{ok:true});
    }
    if(action==='article' && method==='GET')return json(response,200,await fullArticle(session.authorized(),entry,Number(searchParams.get('id'))));
    if(action==='notifications' && method==='GET')return json(response,200,await notificationState(session.authorized(),entry));
    if(action==='notifications' && method==='POST'){
      const result=await changeNotifications(session.authorized(),entry,await readBody(request));
      entry.row.muted=result.muted;
      session.invalidate();
      return json(response,200,result);
    }
    if(action==='read' && method==='POST')return json(response,200,await session.readVisible(id,(await readBody(request)).maxId,topic));
    if(action==='unread' && method==='GET')return json(response,200,await session.unreadPage(id,Number(searchParams.get('after')),topic));
    if(action==='draft' && method==='GET')return json(response,200,await getDraft(session.authorized(),entry));
    if(action==='draft' && method==='POST'){
      const result=await saveDraft(session.authorized(),entry,await readBody(request));session.invalidate();
      return json(response,200,result);
    }
    if (method==='POST' && (action==='forward' || action==='delete')) {
      const input=await readBody(request);
      if(action==='forward' && (typeof input.to!=='string' || !/^-?\d{1,20}$/.test(input.to) || (input.toTopic!==undefined &&
          (!Number.isSafeInteger(input.toTopic) || input.toTopic<1))))throw new AppError(400,'Выбери адресата и тему.');
      if(action==='forward'){
        await recoverChat(session,input.to);
        if(input.toTopic){
          const target=session.getBot(input.to);
          if(!target.row.forum || !(await currentForumTopic(session.authorized(),target,input.toTopic)))
            throw new AppError(404,'Тема больше недоступна.');
        }
      }
      const result=action==='forward' ? await forwardSelected(session.authorized(),entry,session.getBot(input.to,input.toTopic),input)
        : await deleteSelected(session.authorized(),entry,input);
      session.invalidate();return json(response,200,result);
    }
    if(method==='GET' && action==='presence') return json(response,200,{presence:entry.row.presence || null});
    if (method==='GET' && action==='find') return json(response,200,await findInChat(session.authorized(),entry,{
      mode:searchParams.get('mode'), text:searchParams.get('q') || '', before:Number(searchParams.get('before') || 0)}));
    if (method==='GET' && action==='visible') {
      const ids = searchParams.get('ids')?.split(',').map(Number);
      return json(response,200,{messages:await visibleMessages(session.authorized(),entry,ids)});
    }
    if (method==='GET' && action==='around') return json(response,200,await aroundMessage(session.authorized(),entry,Number(searchParams.get('id')),
      {timeline:searchParams.get('timeline')==='1'}));
    if(action==='edit' && method==='GET')return json(response,200,await openEdit(session.authorized(),entry,Number(searchParams.get('id'))));
    if(action==='edit' && method==='POST'){
      const result=await saveEdit(session.authorized(),entry,await readBody(request,512*1024));
      session.invalidate();return json(response,200,result);
    }
    if(action==='poll' && method==='GET')return json(response,200,await checkPoll(session.authorized(),entry,Number(searchParams.get('id'))));
    if(action==='poll' && method==='POST' && searchParams.get('view')==='read'){
      const result=await readPollVotes(session.authorized(),entry,await readBody(request));
      session.directory().dirty.set(id,entry.peer);session.invalidate();
      return json(response,200,result);
    }
    if(action==='poll' && method==='POST'){
      const result=await voteInPoll(session.authorized(),entry,await readBody(request));
      session.invalidate();return json(response,200,result);
    }
    if(action==='reaction' && method==='GET' && searchParams.get('view')==='authors')
      return json(response,200,await reactionAuthors(session.authorized(),entry,Number(searchParams.get('id')),searchParams.get('offset')));
    if(action==='reaction' && method==='GET')return json(response,200,await reactionPicker(session.authorized(),entry,Number(searchParams.get('id')),
      {includeRecent:searchParams.get('view')==='picker'}));
    if(action==='reaction' && method==='POST'){
      const result=await setReaction(session.authorized(),entry,await readBody(request));
      session.invalidate();return json(response,200,result);
    }
    if (method==='GET' && action==='pin') return json(response,200,await pinnedBanner(session.authorized(),entry,Number(searchParams.get('before'))));
    if (method==='POST' && action==='pin') {
      const result=await pinMessage(session.authorized(),entry,await readBody(request));
      session.pinRevision++;session.invalidate();return json(response,200,result);
    }
    if (method === 'POST' && action === 'link') return json(response, 200, await session.openBrowser(entry, (await readBody(request)).url, 'url'));
    if (method === 'POST' && action === 'mainapp') {
      if (!entry.entity?.bot || !entry.entity.botHasMainApp || entry.entity.deleted)
        throw new AppError(404, 'У этого бота больше нет основного мини-приложения.');
      return json(response, 200, await session.openBrowser(entry, undefined, 'main'));
    }
    if(method==='POST' && (action==='album' || action==='attachment' && /^multipart\/form-data\s*;/i.test(request.headers['content-type'] || ''))){
      if(entry.closed || !mayChooseAttachments(entry.row))throw new AppError(403,'В этот чат нельзя отправить такое вложение.');
      await sendAttachments(session.authorized(),entry,session.ownerId,await readAlbum(request,action==='attachment'));
      session.invalidate();return json(response,200,{});
    }
    if (method === 'POST' && action === 'attachment') {
      const type=request.headers['content-type'];
      if(entry.closed || !(type==='image/gif'?entry.row.canGif:entry.row.canPhoto))throw new AppError(403,'В этот чат нельзя отправить такое вложение.');
      if(!['image/png','image/jpeg','image/gif'].includes(type)) throw new AppError(415,'Выбери JPEG, PNG или GIF.');
      const chunks=[];let size=0;
      for await(const chunk of request){size+=chunk.length;if(size>16*1024*1024)throw new AppError(413,'Допустимый размер — до 16 МБ.');chunks.push(chunk);}
      const bytes=Buffer.concat(chunks);
      const valid=type==='image/jpeg'?bytes[0]===255 && bytes[1]===216:
        type==='image/png'?bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):/^GIF8[79]a$/.test(bytes.toString('ascii',0,6));
      if(!valid)throw new AppError(400,'Файл не соответствует выбранному формату.');
      const animation = type === 'image/gif' ? await animatedVideo(bytes) : null;
      const file = animation ? new File([animation.bytes], 'animation.mp4', {type:'video/mp4'})
        : new File([bytes], type === 'image/png' ? 'photo.png' : 'photo.jpg', {type});
      const attributes = animation ? [
        new Api.DocumentAttributeAnimated({}),
        new Api.DocumentAttributeVideo({ w:animation.width, h:animation.height, duration:animation.duration, nosound:true, supportsStreaming:true }),
      ] : undefined;
      await session.authorized().sendFile(entry.peer, { file, attributes, spoiler:searchParams.get('spoiler')==='1', ...session.replyScope(entry) });
      session.invalidate();return json(response,200,{});
    }
    if (action === 'profile' && method === 'GET') return json(response,200,{
      ...await getProfile(session.authorized(),entry,session.directory()),communityAvailable:session.directory().communities.has(entry.row.communityId),digestSelected:digest.contains(session.ownerId,entry.row.id)});
    if (action === 'topics' && (method === 'GET' || method === 'POST')) {
      if (!entry.row.forum) throw new AppError(400, 'В этом чате нет тем.');
      const parent=session.getBot(id),client=session.authorized();
      if(method==='POST'){
        const updated=await setTopicClosed(client,parent,await readBody(request));
        session.invalidate();return json(response,200,{topic:updated});
      }
      if(searchParams.has('id'))return json(response,200,{topic:await currentForumTopic(client,parent,Number(searchParams.get('id')))});
      const cursor = Object.fromEntries(['message','date','topic'].map(k => [k, Math.max(0, Number(searchParams.get('offset_' + k)) || 0)]));
      if(searchParams.get('unread')==='1')return json(response,200,await unreadForumTopics(client,session.directory(),parent,cursor.topic));
      const query=(searchParams.get('q') || '').trim();
      if(query.length>160)throw new AppError(400,'Слишком длинный поисковый запрос.');
      return json(response, 200, await getTopics(client, parent, cursor, undefined, query));
    }
    if(action==='gif' && method==='POST'){
      await sendSavedGif(session.authorized(),entry,session.ownerId,session.gifs,await readBody(request));
      session.invalidate();
      return json(response,200,{});
    }
    if(action==='save-gif' && method==='POST'){
      await saveMessageGif(session.authorized(),entry,await readBody(request));
      return json(response,200,{});
    }
    if (action === 'sticker' && method === 'POST') {
      await sendSticker(session.authorized(),entry,session.ownerId,session.stickers,await readBody(request));
      session.invalidate();
      return json(response, 200, {});
    }
    if (action === 'older' && method === 'GET') {
      const before = Number(searchParams.get('before'));
      if (!Number.isSafeInteger(before) || before < 1) throw new AppError(400, 'Некорректный номер сообщения.');
      return json(response, 200, await session.older(id, before, 40, topic));
    }
    if (action === 'avatar' && method === 'GET') {
      const directory=session.directory();
      const image=searchParams.has('message')
        ? await groupMessageAvatar(session.authorized(),directory,entry,Number(searchParams.get('message')))
        : await directory.photo(entry);
      if (!image?.length) return json(response, 204);
      response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return response.end(image);
    }
    if (action === 'dictate' && method === 'POST') return recognizeRecording(request, response, session, searchParams);
    if (action === 'voice' && method === 'POST'){
      const replyId=searchParams.has('reply')?Number(searchParams.get('reply')):undefined;
      return json(response,200,await session.sendVoice(id,await readGlassesAudio(request),topic,replyId,searchParams.get('requestId') ?? undefined));
    }
  }
  if (method === 'POST' && pathname === '/api/bots') {
    return json(response, 200, await session.addBot((await readBody(request)).username));
  }
  const match = pathname.match(/^\/api\/(?:bots|chats)\/(-?[a-z\d_]+)\/(history|send|press)$/);
  if (match) {
    const [, username, operation] = match;
    if (operation === 'history' && method === 'GET') {
      const limit = Math.min(HISTORY_LIMIT, Math.max(1, parseInt(searchParams.get('limit'), 10) || 40));
      const result = await session.history(username, { topic, limit, after: searchParams.get('after'), force: searchParams.get('force') === '1' });
      return result ? json(response, 200, result) : json(response, 204);
    }
    if (method === 'POST' && operation === 'send') {
      const {text,replyId,requestId,silent,scheduleDate,customEmoji,quote,mentions}=await readBody(request);
      return json(response,200,await session.send(username,text,topic,replyId,requestId,silent,scheduleDate,customEmoji,quote,mentions));
    }
    if (method === 'POST' && operation === 'press') return json(response, 200, await session.press(username, await readBody(request), topic));
  }
  throw Object.assign(new AppError(404, 'Не найдено.'),{diagnostic:'route'});
}

const lastLocalError=new Map();
const packagedDeviceRoutes=new Set([deviceBrowserPath,deviceSummaryPath,'/api/guest/session','/api/guest/dictate']);
const server = createServer((request, response) => {
  const { host, origin } = request.headers;
  if (!access.acceptsHost(host)) return json(response, 403, { error: 'Неизвестный адрес сервера.' });
  if (!request.url.startsWith('/') || request.url.startsWith('//')) return json(response, 400, { error: 'Некорректный адрес.' });
  const url = new URL(request.url, 'http://' + host);
  if (!url.pathname.startsWith('/api/')) {
    servePage(request, response, url.pathname).catch(() => json(response, 404, { error: 'Файл приложения не найден.' }));
    return;
  }
  if (request.method==='GET' && url.pathname===telegramAppConfigPath) {
    // Packaged WebViews can have opaque origins. This resource contains only the public app configuration.
    response.setHeader('Access-Control-Allow-Origin','*');
  } else if(packagedDeviceRoutes.has(url.pathname) && origin==='null' && access.deviceMode){
    response.setHeader('Access-Control-Allow-Origin','null');
    response.setHeader('Vary','Origin');
  } else {
    if (access.deviceMode) response.setHeader('Vary', 'Origin');
    if (origin || request.method === 'POST' || request.method === 'OPTIONS') {
      if (!access.allows(origin, host)) return json(response, 403, { error: 'Неизвестный источник запроса.' });
      if (access.deviceMode) response.setHeader('Access-Control-Allow-Origin', origin);
    }
  }
  if (request.method === 'OPTIONS') {
    if (!access.deviceMode || !preflightAllowed(request.headers['access-control-request-method'], request.headers['access-control-request-headers'])) {
      return json(response, 403, { error: 'Недопустимый запрос WebView.' });
    }
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST');
    response.setHeader('Access-Control-Allow-Headers', allowedRequestHeaders);
    response.setHeader('Access-Control-Max-Age', '600');
    return json(response, 204);
  }
  api(request, response, url).catch(error => {
    const { status, message, retryAfter } = safeError(error);
    if (retryAfter) {
      response.setHeader('Retry-After',String(retryAfter));
      if (access.deviceMode) response.setHeader('Access-Control-Expose-Headers','Retry-After');
    }
    if(!access.deviceMode && status>=400){
      const key=status+' '+diagnosticRoute(url.pathname)+(error.diagnostic?' '+error.diagnostic:'');
      if(Date.now()-(lastLocalError.get(key) || 0)>=60000){
        lastLocalError.set(key,Date.now());console.warn('Локальный API:',key);
      }
    }
    json(response, status, { error: message });
  });
});

const cleanup = setInterval(() => {
  void sessionStore.prune().catch(() => {});
  for (const [token, { lastSeen, session }] of sessions) {
    const idleLimit = session.stage === 'ready' ? 8 * 60 * 60_000 : 30 * 60_000;
    if (!session.busy && Date.now() - lastSeen > idleLimit) {
      sessions.delete(token);
      session.disconnect().catch(() => {});
    }
  }
}, 60_000);
cleanup.unref();
const digestTimer=setInterval(()=>void publishDigests().catch(()=>{}),60_000);
digestTimer.unref();
void sessionStore.prune().catch(() => {});
if(process.env.BOT_DIALOG_SYSTEMD_SOCKET==='1'){
  if(process.env.LISTEN_PID!==String(process.pid) || process.env.LISTEN_FDS!=='1' || !access.deviceMode)throw Error('Expected one systemd socket and a public origin');
  server.listen({fd:3},()=>console.log('Even G2 listening on its private socket'));
}else server.listen(port, '127.0.0.1', () => console.log(`Bot Dialog: http://127.0.0.1:${port}`));
