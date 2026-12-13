import {activeReplyKeyboard,pendingBotReply,replyKeyboardSnapshot} from './bot-reply.js';
import {assistantIdentity} from './assistant-identity.js';
import {assistantPhotoForm} from './assistant-photo.js';
import {deviceDeepgram,providerSettings} from './provider-settings.js';
import {dictateOnDevice} from './deepgram.js';
import {usernameFeedback} from './assistant-username.js';
import {openPhotoZoom,panPhoto,changePhotoZoom} from './photo-zoom.js';
import {PersonalPhrases,phraseLength} from './personal-phrases.js';
import {dictationLanguage,speechPreference} from './speech-language.js';
import {mentionSlot,memberInsertion} from './mention.js';
import {editedEmoji,editedRanges,sameRanges,trimmedRanges} from './emoji-text.js';
import {historyPassageOffset,quoteWords,sameQuote} from './quote.js';
import {historyAtReply,reconcileMessages} from './read-position.js';
import {nearestPinnedId,pinAboveViewport} from './pin-navigation.js';
import {editExcerpt,rebaseEdit} from './edit-conflict.js';
import {DeviceInbox,servicePeer} from './service-inbox.js';
import {adEntity,adTarget,adLabel,adRef,exposureTracker,videoAdClock} from './sponsored.js';
import {typingPublisher} from './typing.js';
import {adjustTime,timePreset} from './scheduled.js';
import {activateGalleryTab,appendGalleryPage,createGalleryList,focusGalleryTile,moveGallery,nearGalleryEnd,sharedSections} from './shared-media.js';
import {focusPackEmoji} from './emoji-pack.js';
import {albumKind,albumMembers,canForwardMessage} from './album.js';
import {mayChooseAttachments,maySendAttachments,supportsAttachment} from './attachment-formats.js';
import {attachmentCard,messagePreview,pinnedEventTarget,phonePlaybackMedia} from './message-preview.js';
import {documentSession} from './document-session.js';
import {t,language,setLanguage,deviceLocale,supportedLocale,localizeRequestError} from './i18n.js';
import {bindLanguagePicker} from './language-picker.js';
import './style.css';
import { apiURL } from '../endpoint.mjs';

const apiOrigin = import.meta.env.VITE_BOT_DIALOG_API || '';
const guestMode=new URLSearchParams(location.search).get('guest')==='1';
function guestLocation(enabled){
  const url=new URL(location.href);
  url.hash='';url.searchParams.delete('chat');url.searchParams.delete('message');
  if(enabled){url.searchParams.set('guest','1');url.searchParams.set('preview','1');}
  else {url.searchParams.delete('guest');url.searchParams.delete('preview');}
  return url;
}
const devicePackage=import.meta.env.VITE_DEVICE_TELEGRAM_PACKAGE==='1';
const deviceAvailable=devicePackage || location.protocol==='https:' || location.hostname==='127.0.0.1';
const localPreview=!guestMode && deviceAvailable && (devicePackage ||
  new URLSearchParams(location.search).get('localTelegram')==='1');
const localApi=localPreview ? import('./local-preview-api.js').then(async module=>module.createLocalPreviewApi({
  origin:apiOrigin,...(devicePackage
    ? {loadCredentials:signal=>module.requestDeviceTelegramCredentials(apiOrigin,fetch,signal)}
    : {appCredentials:await module.fetchDeviceTelegramCredentials(apiOrigin)}),
})) : null;
const fetchAPI = async (path, options) => localApi ? (await localApi).request(path, options)
  : fetch(apiURL(guestMode?'/api/guest/'+path.slice(5):path, apiOrigin), {
    ...options, redirect: 'error', credentials: apiOrigin ? 'omit' : 'same-origin',
  });
import { createGlasses } from './glasses.js';
import { GLASSES_APP_NAME, homeActions, hudModel } from './hud.js';
import {hasSeenQuickTour,moveQuickTour,quickTourModel,rememberQuickTour,startQuickTour} from './quick-tour.js';
import { webInput } from './web-input.js';
import {commandPrefix,commandText,matchingCommands} from './bot-commands.js';
import { boundary, dictatedInsert, draftWordPrefix, editRange, insertWord, matchingPhrases, prepareKeyboardWords, previousWordStart } from './composer.js';
import {spoilerPreview} from './rich-text.js';
import {postSummaryMatches} from './article.js';
import {visibleArticle} from './article.js';
import {digestName} from './digest-ui.js';
import {adjustCatchUpMinutes,guestAttestation,catchUpAttestation,channelCatchUpAttestation,defaultSummaryDetail,digestAttestation,summaryDetails,validCatchUpMinutes} from './catch-up-ranges.js';
import {readProgressStream} from './transcript-stream.js';

const $ = selector => document.querySelector(selector);
const phoneProviders=providerSettings($('#provider-settings'),api,mode=>{state.deepgramMode=mode;},guestMode,localPreview);
const updateLanguagePicker=bindLanguagePicker($('.language-picker'),chooseLanguage);
const query = new URLSearchParams(location.search);
const traceDevice = (operation, result) => {
  if (query.get('diagnostics')==='1') console.info('[Even G2]',operation,result);
};
const simulatorLaunch = query.get('simulator') === '1';
const storageKey=localPreview?'even-device-ui-session':
  (apiOrigin ? 'bot-dialog-session:' + apiOrigin : 'bot-dialog-session')+(guestMode?':guest':'');
const sessionSummarySettings=new Map();
const topicViews=new Set(['topics','forwardTopics','digestTopics']);
const languageKey = 'even-interface-language-choice';
const speechKey = 'even-dictation-language';
let languagePreference = 'auto';
try {
  const saved = localStorage.getItem(languageKey);
  if (saved !== null) languagePreference = supportedLocale(saved) || 'auto';
  else {
    const legacy = localStorage.getItem('even-interface-language');
    if (legacy !== null) {
      // Older clients also wrote ru automatically, or en in the simulator, without recording a choice.
      if (legacy === 'fr' || (legacy === 'en' && !simulatorLaunch)) languagePreference = legacy;
      localStorage.setItem(languageKey, languagePreference);
    }
  }
} catch { /* In an embedded view the preference can last only for this session. */ }
let previewLanguage = supportedLocale(query.get('lang'));
function applyLanguage() {
  setLanguage(previewLanguage || supportedLocale(languagePreference) || deviceLocale([...(navigator.languages || []),navigator.language]));
}
applyLanguage();
// Record the original interface copy before account and Telegram data enter the document.
const staticNodes=[];
for(const parent of document.querySelectorAll('form label, form button, form a, #device-credential-hint, #assistant-setup > strong, #assistant-username-hint, #assistant-photo > *, #assistant-limit-help > *, #assistant-revoke, #assistant-disconnect p, #assistant-disconnect-cancel, #stop-playback, #reconnect, #reopen-display, #preview-title, .preview button, #media-import, .preview > p, #guest-examples-title, .guest-example > *, [data-guest-picker]')) {
  for(const node of parent.childNodes) if(node.nodeType===Node.TEXT_NODE && node.textContent.trim())staticNodes.push([node,node.textContent]);
}
const staticAria=[...document.querySelectorAll('[aria-label]')].filter(el=>el.id!=='glass-preview').map(el=>[el,el.getAttribute('aria-label')]);
let deviceStatus=guestMode || query.has('preview')?'Предпросмотр в браузере':'Ожидаем Even G2';
function localizePhone() {
  document.documentElement.lang=language();
  updateLanguagePicker(previewLanguage || languagePreference);
  for(const [node,source] of staticNodes)node.textContent=source.replace(source.trim(),t(source.trim()));
  for(const [el,source] of staticAria)el.setAttribute('aria-label',t(source));
  const snapshotButton=document.querySelector('[data-g2=snapshot]');
  snapshotButton.title=snapshotButton.getAttribute('aria-label');
  $('#device-status').textContent=t(deviceStatus);
  if(guestMode){
    const signIn=$('#guest-sign-in');
    signIn.textContent=t('Войти в Telegram');
    signIn.href=guestLocation(false).href;
    signIn.hidden=false;
  }
  $('#logout').textContent=t(guestMode?'Выйти из демо':'Выйти');
  phoneProviders.localize();
}
localizePhone();
const preview = $('#glass-preview');
if(guestMode){
  const app=$('#bot-dialog-app');
  app.classList.add('guest-demo');
  app.prepend(preview.closest('.preview'));
}
const localSimulator=simulatorLaunch && location.hostname==='127.0.0.1';
let homePanel;
let quickTour=null;
let keyboardAlphabet;
preview.closest('.preview').hidden = !(guestMode || query.has('preview'));
let guestMessage=guestMode?Number(query.get('message')):0;
let initialChat = query.get('chat')?.replace(/^@/, '');
const state = {
  stage: 'loading', bots: [], active: null, messages: [], revision: null, limit: 40, more: false,
  generation: 0, replySources:new Map(), dismissedBotReplies:new Map(), busy: false, view: { name: 'bots', page: 0 }, stack: [], chatEpoch: 0,
  folders: [], folder: '', chats: [], chatLimit: 32, chatMore: false, query: '', lastChat: null, peer: null,
  chatError: '', scanning: false, voice: null, before: 0, older: [], replyKeyboards: new Map(), draft: '', notice: null,
};
try {state.speechPreference=speechPreference(localStorage.getItem(speechKey));}
catch {state.speechPreference='keyboard';}
let token;
let openedDocument;
const typing=typingPublisher((path,kind)=>api(path,{kind}),()=>token);
let activityTimer;
function updateActivity(activity,elapsed=0){
  clearTimeout(activityTimer);
  let next=null;
  if(activity && activity.ttlMs>elapsed){
    const {ttlMs,...label}=activity;
    next=label;
    activityTimer=setTimeout(()=>updateActivity(null),ttlMs-elapsed);
  }
  if(JSON.stringify(state.activity || null)!==JSON.stringify(next)){
    state.activity=next;
    renderHud();
  }
}
function noteTyping(kind){
  if(state.stage==='ready' && state.chatDirectory && state.active && !state.topic?.closed &&
    !['channel','saved'].includes(state.peer?.kind) && (kind==='voice'?state.peer?.canVoice:state.peer?.canSend))
    typing.pulse(scoped('typing'),kind);
}
try { token = sessionStorage.getItem(storageKey) || ((guestMode || apiOrigin) && localStorage.getItem(storageKey)); } catch { /* The embed can disable storage. */ }
const locationHash = new URLSearchParams(location.hash.slice(1));
let launch = guestMode?null:locationHash.get('launch');
let bootJob,bootTimer,bootDelay=1000;
if (launch) {
  locationHash.delete('launch');
  const hash = locationHash.size ? '#' + locationHash.toString() : '';
  history.replaceState(history.state, '', location.pathname + location.search + hash);
}
let refreshTask;
let replyJump;
let retryAfter = 0;
let listGeneration = 0;
let listTask;
const folderCache = new Map();
const botMenus = new Map();
let botMenuTask;
const drafts = new Map();
const pendingCommands = new Map();
const draftKey = () => JSON.stringify([state.active, state.topic?.id || 0]);
const tabDraftsKey='even-working-drafts';
function updateTabDrafts() {
  try {
    if(state.stage==='ready' && state.remembered && state.account?.id && drafts.size) {
      sessionStorage.setItem(tabDraftsKey,JSON.stringify({owner:state.account.id,items:[...drafts]}));
    }else sessionStorage.removeItem(tabDraftsKey);
  }catch{/* A restricted WebView may keep working drafts in memory only. */}
}
let nextListRefresh = 0;
let listHoldUntil = 0;
let voiceBlob;
let attachment;
const linkedOrigins=[];
const deviceStorage={
  getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),
  removeItem:key=>localStorage.removeItem(key),
};
const deviceInbox=new DeviceInbox(deviceStorage);
const phrases=new PersonalPhrases(deviceStorage,navigator.locks);
try{
  for(const key of Object.keys(localStorage).filter(k=>k.startsWith('even-service-inbox:'))){
    let expires=0;
    try{expires=JSON.parse(localStorage.getItem(key))?.expires;}catch{}
    if(!(expires>Date.now()))localStorage.removeItem(key);
  }
}catch{/* The SDK also works with in-memory storage. */}
window.addEventListener('storage',event=>{
  if(phrases.key && (event.key===phrases.key || event.key===null)){phrases.refresh();renderHud();}
  if(!deviceInbox.namespace || event.key!==deviceInbox.namespace)return;
  if(event.newValue){
    try{const cached=JSON.parse(event.newValue);if(cached.expires>Date.now())deviceInbox.merge(cached.rows,true);}catch{return;}
  }else deviceInbox.forget();
  folderCache.clear();nextListRefresh=0;renderHud();
});
let deviceCursor={instance:null,revision:0};
const rootView = () => ({ name: state.chatDirectory ? 'chats' : 'bots', page: 0 });
const scoped = (op,active=state.active,topic=state.topic) => chatPath(active) + '/' + op + (topic ? (op.includes('?') ? '&' : '?') + 'topic=' + topic.id : '');
const deliveryId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
const chatPath = (active = state.active) => '/api/' + (state.chatDirectory ? 'chats/' : 'bots/') + encodeURIComponent(active);
const sponsorPath=ref=>'/api/chats/'+encodeURIComponent(ref.peer)+'/sponsors'+(ref.post?'?post='+ref.post:'');
const exposure=exposureTracker(ref=>api(sponsorPath(ref),{action:'view',id:ref.id}));

const forms = { start: $('#phone-form'), code: $('#code-form'), password: $('#password-form') };
const authTitles = {
  loading: ['Подключение Telegram', 'Проверяем локальную сессию…'],
  phone: ['Войти в Telegram', 'Войди, чтобы открыть свои чаты на дисплее очков.'],
  code: ['Введи код', 'Введи код, который Telegram отправил для этого входа.'],
  password: ['Облачный пароль', 'Telegram запросил пароль двухэтапной защиты.'],
  ready: ['Telegram подключён', 'Открой список чатов на дисплее очков.'],
};

async function api(path, body, {speechLanguage,signal,onProgress}={}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if(guestMode)headers['Accept-Language']=language();
  if(state.peer && path.startsWith('/api/chats/'+state.peer.id+'/') && (state.peer.username || state.peer.kind==='saved')) {
    headers['X-Even-Username']=state.peer.kind==='saved'?'me':state.peer.username;
  }
  if(speechLanguage)headers['X-Even-Speech-Language']=speechLanguage;
  if(onProgress && typeof ReadableStream!=='undefined' && 'body' in Response.prototype)
    headers.Accept='application/x-ndjson';
  const multipart=body instanceof FormData;
  const binary = body instanceof Blob;
  if (body !== undefined && !multipart) headers['Content-Type'] = binary ? (body.type || 'application/octet-stream') : 'application/json';
  const response = await fetchAPI(path, {
    headers, signal, method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined ? {} : { body: binary || multipart ? body : JSON.stringify(body) }), cache: 'no-store',
  });
  if (response.status === 204) return null;
  if (!response.ok) {
    const result=await response.json().catch(()=>null);
    const header=response.headers.get('Retry-After');
    const wait=header && (/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now());
    throw Object.assign(new Error(localizeRequestError(result?.error || 'Запрос не выполнен.')),{status:response.status,retryAfterMs:Math.max(0,wait || 0)});
  }
  if(onProgress && response.headers.get('Content-Type')?.startsWith('application/x-ndjson'))
    return readProgressStream(response,onProgress);
  return response.json();
}

function transientConnection(error){
  return !error.status || error.status===408 || error.status===429 || error.status>=500;
}

function renderHud() {
  const alphabet = state.view.name === 'editor' && ['keys','words'].includes(state.view.section) ? state.view.alphabet : undefined;
  if (alphabet !== keyboardAlphabet) {
    keyboardAlphabet = alphabet;
    prepareKeyboardWords(alphabet)?.then(loaded => {
      if (loaded && state.view.name === 'editor' && state.view.alphabet === alphabet) renderHud();
    });
  }
  if(openedDocument && (state.stage!=='ready' || openedDocument.view.generation!==state.generation ||
      state.view!==openedDocument.view && !state.stack.includes(openedDocument.view))){
    openedDocument.dispose();openedDocument=null;
  }
  state.serviceNotices=deviceInbox.rows;state.personalPhrases=phrases.rows;
  if(state.view.name==='reply' && !state.notice && !activeReplyKeyboard(state) && state.stack.length){
    back();
    return;
  }
  if(state.stage==='ready' && !state.notice && !quickTour){
    const popup=deviceInbox.rows.find(r=>r.popup && !r.dismissed);
    if(popup)state.notice={title:'Telegram',text:popup.text,page:0,deviceKey:popup.key};
  }
  if(!(state.view.name==='editor' && state.view.target==='message') && !state.voice?.recording)typing.stop();
  const picking=state.view.name==='pickAttachment' || (query.has('preview') && state.view.name==='feed');
  const phone=$('#attachment-phone');
  phone.hidden=state.stage!=='ready' || !picking || !mayChooseAttachments(state.peer) || state.topic?.closed || state.busy || !!state.notice;
  if(!phone.hidden){
    $('#attachment-destination').textContent=[state.peer?.kind==='saved'?t('Избранное'):state.peer?.name,state.topic?.name].filter(Boolean).join(' · ');
    const quote=$('#attachment-reply');
    quote.hidden=!state.view.reply;
    quote.textContent=state.view.reply?'↳ '+state.view.reply.text:'';
  }
  if(quickTour && !state.notice){
    glasses.present(quickTourModel(quickTour));
    return;
  }
  const model=hudModel(state);
  model.rootPage=!state.notice && (state.stage!=='ready' ||
    (!state.stack.length && (state.view.name==='bots' || state.view.name==='chats' && !state.query)));
  if(homePanel && (!model.rootPage || homePanel.stage!==state.stage || homePanel.view!==state.view))homePanel=null;
  preparePlayer(model);
  const seek=state.view.seek;
  if(seek && !state.notice){
    if(seek.path ? model.image?.path===seek.path : model.chat && messageWithAudio(seek.id,seek.key)){
      const time=seconds=>Math.floor(seconds/60)+':'+String(Math.floor(seconds)%60).padStart(2,'0');
      const step=t('{n} с').replace('{n}',seek.step);
      glasses.present({title:t('Перемотка'),subtitle:seek.label,body:time(seek.at)+' / '+time(seek.duration),
        seekPanel:seek,keepImage:model.image,actions:[
          {label:'−'+step,action:'seekStep',value:-1},
          {label:t('С этого места'),action:'seekApply'},
          {label:'+'+step,action:'seekStep',value:1}
        ]});
      return;
    }
    delete state.view.seek;
  }
  glasses.present(homePanel ? homeActions(model,homePanel.focus,homePanel.status) : model);
}

function preparePlayer(model){
  const view=state.view;
  const image=model.image;
  if(image?.playing){
    image.resumeTime=view.resumeTime;
    // Play through the phone's selected audio route only after an explicit tap.
    if(image.sound!==false && (image.kind==='video' || image.kind==='round')){
      const back=model.actions.findIndex(a=>a.action==='back');
      model.actions.splice(back<0?model.actions.length:back,0,{label:view.sound?t('Без звука'):t('Со звуком'),
        description:t(view.sound?'Выключить звук видео':'Слушать на телефоне'),action:'playerSound',value:image.path});
    }
    if(['media','albumMedia'].includes(view.name) && ['round','video'].includes(image.kind) && !image.previewOnly && !image.hidden){
      const back=model.actions.findIndex(a=>a.action==='back');
      model.actions.splice(back<0?model.actions.length:back,0,{label:t('Перемотка'),action:'videoSeek',value:image.path});
    }
    view.playerPath=image.path;
  }
  const regularPlayer=v=>v?.name==='media' || v?.name==='albumMedia';
  if(state.peer?.kind!=='channel' || !regularPlayer(view) && !state.stack.some(regularPlayer)){
    state.videoSponsors=null;return;
  }
  if(!regularPlayer(view) || image?.kind!=='video' || !image.playing || state.notice){
    state.videoSponsors?.clock.sample(null,performance.now());return;
  }
  const post=view.id || view.mediaPost || view.sourceMessage;
  if(!Number.isInteger(post))return;
  let batch=state.videoSponsors;
  if(!batch || batch.peer!==state.active || (batch.expires && Date.now()>=batch.expires)){
    batch={peer:state.active,post,items:[],clock:videoAdClock(),path:image.path};
    state.videoSponsors=batch;
    void api(sponsorPath(batch)).then(data=>{
      if(state.videoSponsors!==batch)return;
      Object.assign(batch,data,{items:data.items.filter(ad=>Number.isFinite(ad.maxDuration) && ad.maxDuration>0).map(ad=>({...ad,peer:batch.peer,post}))});
      batch.clock.load(batch);renderHud();
    }).catch(()=>{batch.expires=Date.now()+30000;});
  }
  batch.path=image.path;
  const overlay=batch.clock.overlay();
  if(!overlay)return;
  const {ad,canHide}=overlay;
  const info={label:t('Об объявлении'),action:'sponsorOptions',value:adRef(ad)};
  const open={label:ad.button || adLabel(ad),description:adLabel(ad)+' · '+ad.title,action:'sponsorClick',value:adRef(ad)};
  model.videoOverlay={ad,canHide,start:model.actions.length};
  model.actions.push(open,info,{label:t('Скрыть'),action:'hideVideoAd',disabled:!canHide});
}

function samplePlayer(){
  const view=state.view, round=view.image;
  if(view.name==='media' && round?.kind==='round' && !state.notice){
    const sample=glasses.mediaPosition(round.path,true);
    if(sample?.played && sample.time>0 && (sample.playing || sample.ended)){
      const id=view.mediaPost || view.sourceMessage;
      const message=messageWithAudio(id,round.key);
      if(message)void reportAudioPlayback(message);
    }
  }
  const batch=state.videoSponsors;
  if(!batch)return;
  const sample=glasses.mediaPosition(batch.path,true);
  const previous=batch.clock.overlay();
  const next=batch.clock.sample(sample?.playing && !state.notice?sample:null,performance.now());
  if(previous?.ad.id!==next?.ad.id || previous?.canHide!==next?.canHide)renderHud();
}

function renderConnection() {
  const ready = state.stage === 'ready';
  const [title, description] = authTitles[state.stage] ?? authTitles.loading;
  const deviceLink=$('#device-telegram-link');
  deviceLink.hidden=!deviceAvailable || devicePackage || guestMode || state.stage!=='phone';
  deviceLink.textContent=t(localPreview?'Обычный вход':'Войти напрямую в Telegram');
  const deviceUrl=new URL(location.href);
  if(localPreview)deviceUrl.searchParams.delete('localTelegram');
  else deviceUrl.searchParams.set('localTelegram','1');
  deviceLink.href=deviceUrl.href;
  $('#try-guest').hidden=guestMode || !['phone','loading'].includes(state.stage);
  $('#try-guest').textContent=t('Попробовать без входа');
  $('#guest-tools').hidden=!guestMode || !ready;
  $('[data-guest-chat="studio_desk_bot"]').hidden=!state.guestWorkshop;
  for(const button of document.querySelectorAll('[data-guest-chat="me"],[data-guest-chat="studio_assistant"]'))button.hidden=!state.guestMediaLab;
  $('#guest-reset').textContent=t('Сбросить учебные чаты');
  $('#screen-title').textContent = t(guestMode?'Гостевая демонстрация':title);
  $('#description').textContent = t(guestMode?'Выбери пример, чтобы открыть его в очках или в предпросмотре. Для голоса и сводок по умолчанию используются ключи приложения.':state.stage === 'code' && state.viaApp
    ? 'Код придёт в Telegram на устройстве, где ты уже вошёл.' : description);
  forms.start.hidden = state.stage !== 'phone';
  forms.code.hidden = state.stage !== 'code';
  forms.password.hidden = state.stage !== 'password';
  $('#credential-fields').hidden = !state.needsCredentials;
  $('#device-credential-hint').hidden = !localPreview;
  for (const input of $('#credential-fields').querySelectorAll('input')) input.required = !!state.needsCredentials;
  $('#account').hidden = !ready;
  phoneProviders.account(ready?String(state.account.id):null);
  if (ready) {
    $('#account-name').textContent = guestMode?t('Гостевой профиль'):state.account.name;
    $('#account-handle').hidden=guestMode;
    $('#account-handle').textContent = state.account.username ? `@${state.account.username}` : t('Аккаунт Telegram');
  } else {
    $('#account-name').textContent = '';
    $('#account-handle').textContent = '';
  }
  renderHud();
}

let assistant=null,nextAssistantCheck=0,nextAssistantRecovery=0,assistantRequest=0;
let disconnectPrompt=null,disconnectNotice='';
const assistantPhoto=assistantPhotoForm($('#assistant-photo'),api,storageKey+':assistant-photo');
const identityDraftKey=storageKey+':assistant-identity';
let capacityCheck, botFatherScope;
$('#assistant-manage').addEventListener('click',()=>{
  if(assistant?.pending?.issue==='limit')botFatherScope=$('#assistant-identity').dataset.draft;
});
function checkAfterBotFather(){
  if(document.hidden || !botFatherScope)return;
  const sameDraft=botFatherScope===$('#assistant-identity').dataset.draft;
  botFatherScope=undefined;
  if(sameDraft)void checkBotCapacity();
}
window.addEventListener('focus',checkAfterBotFather);
document.addEventListener('visibilitychange',checkAfterBotFather);
$('#assistant-capacity').onclick=()=>{
  botFatherScope=undefined;
  if(!capacityCheck?.loading)void checkBotCapacity();
};
async function checkBotCapacity(focusResult=true){
  if(state.stage!=='ready' || assistant?.pending?.issue!=='limit' || capacityCheck?.loading)return;
  const check={scope:$('#assistant-identity').dataset.draft,loading:true};
  capacityCheck=check;
  showAssistant(assistant);
  try{
    const result=await api('/api/assistant/capacity',undefined,{signal:AbortSignal.timeout(10000)});
    if(!Number.isSafeInteger(result.owned) || result.owned<0 ||
        (result.limit!==null && !(Number.isSafeInteger(result.limit) && result.limit>0)))throw Error();
    Object.assign(check,result);
  }catch{check.failed=true;}
  if(capacityCheck!==check)return;
  check.loading=false;
  showAssistant(assistant);
  if(focusResult && check.limit && check.owned<check.limit && document.activeElement===document.body)$('#assistant-status').focus();
}
$('#assistant-copy-command').onclick=async()=>{
  const feedback=$('#assistant-copy-status');
  try{
    await navigator.clipboard.writeText('/deletebot');
    feedback.textContent=t('Команда скопирована. Вставь её в чате с @BotFather.');
  }catch{
    feedback.textContent=t('Введи /deletebot в чате с @BotFather.');
  }
};
$('#assistant-identity').addEventListener('input',({currentTarget:form})=>{
  if(form.hidden || !form.dataset.draft)return;
  const {name,username}=Object.fromEntries(new FormData(form));
  try {
    const unsubmitted=!assistant?.pending?.issue && !assistant?.pending?.displayName;
    sessionStorage.setItem(identityDraftKey,JSON.stringify({scope:form.dataset.draft,unsubmitted,name,username,expires:Date.now()+7*86400000}));
  }catch{/* The current form still holds the edits when tab storage is unavailable. */}
});
const updateUsernameFeedback=usernameFeedback($('#assistant-identity [name=username]'),$('#assistant-username-hint'),api);
function needsAssistantRecovery(pending){
  return ['unknown','waiting'].includes(pending?.issue) || (pending?.issue==='checking' && pending.detail<=Date.now());
}
function showAssistant(data) {
  assistant=data;
  const username = data?.username || null;
  if (state.assistantUsername !== username) { state.assistantUsername = username; renderHud(); }
  const ready=state.stage==='ready' && data?.enabled;
  $('#assistant-setup').hidden=!ready;
  if(!ready || disconnectPrompt?.username!==username || disconnectPrompt?.botId!==data?.botId)disconnectPrompt=null;
  if(!ready || username || data?.pending)disconnectNotice='';
  renderDisconnect();
  const identity=$('#assistant-identity');
  const pending=data?.pending;
  identity.hidden=!(ready && data.editableIdentity && data.online && pending?.suggestion && !data.username &&
    !pending.expired && !['different','unknown','waiting','checking','flood','awaitingStatus'].includes(pending.issue));
  const ownerScope=state.stage==='ready' && state.account?.id ? String(state.account.id)+'/' : '';
  const requestKey=username ? ':linked' : pending?.suggestion;
  const draftKey=ready && ownerScope && requestKey ? ownerScope+requestKey : '';
  if(botFatherScope && (pending?.issue!=='limit' || botFatherScope!==draftKey))botFatherScope=undefined;
  if(capacityCheck && (pending?.issue!=='limit' || capacityCheck.scope!==draftKey))capacityCheck=undefined;
  if(identity.dataset.draft!==draftKey){
    identity.dataset.draft=draftKey;
    let draft;
    try {
      const saved=JSON.parse(sessionStorage.getItem(identityDraftKey));
      const sameOwner=ownerScope && typeof saved?.scope==='string' && saved.scope.startsWith(ownerScope);
      const renew=saved?.unsubmitted && !pending?.issue && !pending?.displayName;
      if(sameOwner && !username && saved.expires>Date.now() && typeof saved.name==='string' &&
          typeof saved.username==='string' && (saved.scope===draftKey || renew)){
        if(draftKey)draft=saved;
      }else if(saved && (data || state.stage!=='ready'))sessionStorage.removeItem(identityDraftKey);
    }catch{/* Use the identity last confirmed with Telegram. */}
    identity.elements.namedItem('name').value=draft?.name ?? (pending?.displayName || 'Even Assistant');
    identity.elements.namedItem('username').value=draft?.username ?? (pending?.suggestion || '');
  }
  updateUsernameFeedback(!identity.hidden && data?.usernameLookup ? draftKey : '');
  const photoSetup=ready && data.editableIdentity && pending?.suggestion;
  $('#assistant-photo').hidden=!ready || !(username || photoSetup);
  assistantPhoto.update(ready?state.account?.id:null,data?.botId,username,photoSetup);
  if(!ready) return;
  let status=t(data.online?'Это будет твой личный AI-бот в Telegram. Ему можно писать с очков и получать от него напоминания.':'Сервис подключения временно недоступен.');
  if(!data.online && data.retryAt>Date.now()){
    const time=new Intl.DateTimeFormat(language(),{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(data.retryAt);
    status=t('Telegram ограничил создание ботов. Следующая проверка')+' · '+time;
  }
  const p=data.pending;
  const roomAvailable=!!capacityCheck?.limit && capacityCheck.owned<capacityCheck.limit;
  const confirmedFull=!!capacityCheck?.limit && capacityCheck.owned>=capacityCheck.limit;
  let label=data.online?'Создать личного бота':'Проверить подключение';
  if(p){
    label='Подтвердить создание';
    status=[t('Создать для аккаунта'),state.account?.username?'@'+state.account.username:state.account?.name,
      identity.hidden && p.suggestion?'· @'+p.suggestion:'',p.manager?'· '+t('Управляет')+' @'+p.manager:''].filter(Boolean).join(' ');
    if(p.issue==='limit'){
      const owner=state.account?.username?'@'+state.account.username:state.account?.name;
      status=[t('Достигнут лимит ботов'),owner,p.detail && t('максимум {count}').replace('{count}',String(p.detail))].filter(Boolean).join(' · ')+'.\n'
        +t('Открой @BotFather и отправь /deletebot. Выбери бота, которым больше не пользуешься, и подтверди удаление в Telegram. Затем вернись сюда и продолжи создание личного AI-ассистента.');
      label=p.expired?'Продолжить настройку':'Повторить создание';
      if(capacityCheck){
        if(roomAvailable){
          status=[t('Есть место для твоего личного AI-бота'),owner].filter(Boolean).join(' · ')+'.\n'+
            t(p.expired?'Нажми «Продолжить настройку», чтобы вернуться к имени и фото.':'Проверь имя и @username, затем подтверди создание.');
          if(!p.expired)label='Подтвердить создание';
        }else if(!capacityCheck.limit){
          status=[t('При последней попытке Telegram сообщил о лимите ботов'),owner].filter(Boolean).join(' · ')+'.';
          if(!capacityCheck.loading)status+='\n'+t('Если ты уже освободил место, продолжи создание. Если Telegram снова сообщит о лимите, открой @BotFather и выбери ненужного бота через /deletebot.');
        }
        const count=capacityCheck.loading?'Проверяем количество ботов…':capacityCheck.failed?'Не удалось проверить количество ботов.':
          capacityCheck.limit?'Сейчас ботов: {owned} из {limit}.':'Сейчас ботов: {owned}. Telegram не вернул точный лимит.';
        status+='\n'+t(count).replace('{owned}',String(capacityCheck.owned)).replace('{limit}',String(capacityCheck.limit));
      }
      if(p.expired && p.suggestion){
        const name=identity.elements.namedItem('name').value,handle=identity.elements.namedItem('username').value.trim().replace(/^@/,'');
        status+='\n'+[name,handle && '@'+handle].filter(Boolean).join(' · ');
      }
    }else if(p.issue==='awaitingStatus'){
      status=t('Ответ на запрос создания не получен. Проверим, появился ли твой бот.');
      label='Проверить результат';
    }else if(p.issue==='waiting' || p.issue==='checking' || p.issue==='unknown'){
      status=t(p.issue==='waiting'?'Telegram создал бота. Ждём подтверждения от мастер-бота.':
        p.issue==='unknown'?'Ответ Telegram не получен. Проверяем, появился ли бот.':'Проверяем результат создания в Telegram…');
      label=p.issue==='checking' && p.detail>Date.now()?'Проверить подключение':'Проверить в Telegram';
    }else if(p.issue==='available'){
      status=t('Бот пока не найден в твоём аккаунте. Можно повторить создание с тем же именем.');label='Повторить создание';
    }else if(p.issue==='different'){
      status=t('Не удалось подтвердить владельца и мастер-бота для этого имени. Можно выбрать другое.');label='Подобрать другое имя';
    }else if(p.issue==='name'){
      status=t(data.editableIdentity?'Telegram не принял имя или @username. Исправь данные и повтори.':'Telegram отклонил предложенное имя бота. Можно получить другое.');
      label=data.editableIdentity?'Подтвердить создание':'Подобрать другое имя';
    }else if(p.issue==='flood' && p.detail>Date.now()){
      status=t('Telegram просит подождать до')+' '+new Intl.DateTimeFormat(language(),{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(p.detail);
      label='Проверить подключение';
    }else if(p.issue==='manager' || p.issue==='retry'){
      status=t(p.issue==='manager'?'Telegram не разрешил мастер-боту создавать ботов.':'Не удалось связаться с Telegram. Попробуй ещё раз.');label='Повторить';
    }
  }
  if(data.username){
    const hint=data.conversationEnabled?'Можно писать и отправлять голосовые.':'Для общения текстом и голосом отправь в диалоге /ai_on.';
    status=t('Твой личный AI-бот')+' · @'+data.username+'\n'+t(data.online?hint:'Сервис ассистента временно недоступен.');
  }
  $('#assistant-status').textContent=guestMode?t('Учебный бот виден только в твоём демо.')+' '+status:status;
  if(!data.username && p && !data.online){
    $('#assistant-status').textContent+='\n'+t('Сервис подключения временно недоступен.');
    label='Проверить подключение';
  }
  $('#assistant-action').textContent=t(data.username?'Открыть диалог':label);
  $('#assistant-action').hidden=!username && data.online && p?.issue==='limit' && !p.expired && (!capacityCheck || confirmedFull || !!capacityCheck.loading);
  $('#assistant-limit-help').hidden=!!data.username || p?.issue!=='limit' || roomAvailable;
  $('#assistant-capacity').disabled=!!capacityCheck?.loading;
  if($('#assistant-limit-help').hidden)$('#assistant-copy-status').textContent='';
  $('#assistant-revoke').hidden=!data.username;
}
function focusAssistantLimit(data,trigger){
  if(data.pending?.issue!=='limit' || data.username || document.hidden)return;
  if(document.activeElement!==trigger && document.activeElement!==document.body)return;
  const status=$('#assistant-status');
  status.focus({preventScroll:true});
  if(status.getBoundingClientRect().top<0 || $('#assistant-manage').getBoundingClientRect().bottom>window.innerHeight)
    status.scrollIntoView({block:'start'});
}
async function checkAssistant(forceRecovery=false) {
  if(disconnectPrompt?.busy || (guestMode && !state.guestMediaLab))return;
  const account=state.account,request=++assistantRequest;
  const pending=assistant?.pending;
  const verify=needsAssistantRecovery(pending) && (forceRecovery || (assistant.online && Date.now()>=nextAssistantRecovery));
  nextAssistantCheck=Date.now()+60000;
  if(verify)nextAssistantRecovery=nextAssistantCheck;
  let data;
  try {data=await api('/api/assistant',verify?{action:'check',suggestion:pending.suggestion}:undefined,{signal:AbortSignal.timeout(15000)});}
  catch(error){
    if(verify && request===assistantRequest && error.retryAfterMs)nextAssistantRecovery=Date.now()+error.retryAfterMs;
    throw error;
  }
  if(account!==state.account || state.stage!=='ready' || request!==assistantRequest)return;
  const restoredLimit=!assistant?.online && data.online && !data.username && data.pending?.issue==='limit';
  showAssistant(data);
  if(pending?.issue==='awaitingStatus')focusAssistantLimit(data,$('#assistant-action'));
  if(restoredLimit)void checkBotCapacity(false);
  if(!needsAssistantRecovery(data.pending))nextAssistantRecovery=0;
  nextAssistantCheck=data.retryAt>Date.now()?data.retryAt:Date.now()+(data.pending?5000:60000);
}
async function openAssistant() {
  const generation = state.generation;
  const data = await api('/api/assistant',{action:'open'});
  if (generation === state.generation && data.username) await resolveChat(data.username);
}
$('#assistant-action').onclick=async()=>{
  const button=$('#assistant-action'),account=state.account,trigger=document.activeElement;
  if(button.hidden){$('#assistant-capacity').click();return;}
  button.disabled=true;
  ++assistantRequest;
  let creating=false;
  try {
    if(assistant?.username) await openAssistant();
    else {
      const p=assistant?.pending;
      if(p?.issue==='awaitingStatus'){await checkAssistant();return;}
      if(needsAssistantRecovery(p)){
        $('#assistant-status').textContent=t('Проверяем результат создания в Telegram…');
        await checkAssistant(true);
        return;
      }
      if(!assistant?.online ||
        (['checking','flood'].includes(p?.issue) && p.detail>Date.now())){await checkAssistant();return;}
      const create=p && !p.expired && p.issue!=='different' && (p.issue!=='name' || assistant.editableIdentity);
      $('#assistant-status').textContent=t(create?'Отправляем запрос на создание…':'Готовим имя личного бота…');
      nextAssistantCheck=Infinity;
      const identity=$('#assistant-identity');
      let profile;
      if(create && !identity.hidden){
        profile=assistantIdentity(Object.fromEntries(new FormData(identity)));
        if(profile.error)throw Error(profile.error);
        await assistantPhoto.confirmIdentity(profile.username);
        if(account!==state.account)return;
      }
      if(create){capacityCheck=undefined;creating=true;}
      const data=await api('/api/assistant',create?{action:'create',suggestion:p.suggestion,profile}:{action:'prepare'},
        {signal:AbortSignal.timeout(15000)});
      if(account!==state.account)return;
      showAssistant(data);
      if(create)focusAssistantLimit(data,trigger);
    }
  } catch(e){
    if(account!==state.account)return;
    if(creating && (!e.status || e.status===408 || e.status>=500)){
      // The server may already have submitted the request. Read its saved result first.
      showAssistant({...assistant,pending:{...assistant.pending,issue:'awaitingStatus'}});
    }else if(creating && e.status===409){
      // The request expired or another tab replaced it. Refresh before the owner retries.
      await checkAssistant().catch(()=>{});
      if(account===state.account && !assistant?.username)$('#assistant-status').textContent=e.message;
    }else if(assistant?.pending?.issue==='awaitingStatus'){
      $('#assistant-status').textContent=t('Пока не удалось проверить результат. Проверь подключение и попробуй ещё раз.');
    }else if(e.name==='TimeoutError'){
      $('#assistant-status').textContent=t('Не удалось связаться с Telegram. Попробуй ещё раз.');
    }else $('#assistant-status').textContent=t(e.message);
  }
  finally {button.disabled=false;if(nextAssistantCheck===Infinity)nextAssistantCheck=Date.now()+5000;}
};
$('#assistant-identity').onsubmit=event=>{event.preventDefault();$('#assistant-action').click();};
function renderDisconnect(){
  const prompt=disconnectPrompt,busy=!!prompt?.busy;
  $('#assistant-revoke').setAttribute('aria-expanded',String(!!prompt));
  $('#assistant-disconnect').hidden=!prompt;
  $('#assistant-disconnect-title').textContent=prompt?t('Отключить @{bot}?').replace('{bot}',prompt.username):'';
  $('#assistant-disconnect-cancel').disabled=busy;
  $('#assistant-disconnect-confirm').disabled=busy;
  $('#assistant-disconnect-confirm').textContent=t(busy?'Отключаем…':'Отключить');
  $('#assistant-disconnect-status').textContent=t(prompt?.error || disconnectNotice);
}
function cancelDisconnect(){
  if(!disconnectPrompt || disconnectPrompt.busy)return;
  disconnectPrompt=null;
  renderDisconnect();
  $('#assistant-revoke').focus();
}
$('#assistant-revoke').onclick=()=>{
  if(disconnectPrompt){cancelDisconnect();return;}
  if(!assistant?.username)return;
  disconnectPrompt={username:assistant.username,botId:assistant.botId};
  renderDisconnect();
  $('#assistant-disconnect-cancel').focus();
};
$('#assistant-disconnect-cancel').onclick=cancelDisconnect;
$('#assistant-disconnect').onkeydown=event=>{
  if(event.key==='Escape'){event.preventDefault();cancelDisconnect();}
};
$('#assistant-disconnect-confirm').onclick=async()=>{
  const prompt=disconnectPrompt;
  if(!prompt || prompt.busy)return;
  prompt.busy=true;
  prompt.error='';
  ++assistantRequest;
  renderDisconnect();
  try{
    const result=await api('/api/assistant',{action:'revoke'},{signal:AbortSignal.timeout(15000)});
    if(disconnectPrompt!==prompt)return;
    if(result.enabled===false || result.username)throw Error();
    disconnectNotice='Ассистент отключён.';
    // Earlier servers acknowledge revocation with an empty object.
    showAssistant(result.enabled?result:{...assistant,username:null,botId:null,pending:null,conversationEnabled:false});
    $('#assistant-action').focus();
  }catch(error){
    if(disconnectPrompt!==prompt)return;
    prompt.busy=false;
    prompt.error=error.status && error.status<500 && error.message?error.message:'Не удалось подтвердить отключение. Проверь подключение и попробуй ещё раз.';
    renderDisconnect();
    $('#assistant-disconnect-confirm').focus();
  }
};

function adoptSessionToken(next) {
  if (!next) return;
  const previous = token;
  token = next;
  try {
    if (apiOrigin && previous && next !== previous && localStorage.getItem(storageKey) === previous) localStorage.removeItem(storageKey);
    sessionStorage.setItem(storageKey, next);
    if (guestMode) localStorage.setItem(storageKey, next);
  } catch { /* The open tab can still use the token in memory. */ }
}

function applySession(result) {
  const wasReady = state.stage === 'ready' && (!state.account?.id || !result.account?.id || state.account.id===result.account.id);
  Object.assign(state, result);
  const scope=state.stage==='ready' && state.account?.id?state.account.id+'/'+(state.deviceScope || 'temporary'):null;
  if(scope!==deviceInbox.scope){
    if(deviceInbox.scope)deviceInbox.forget();
    deviceCursor={instance:null,revision:0};
  }
  phrases.configure(scope,state.remembered && !!state.deviceScope,state.rememberUntil);
  deviceInbox.configure(scope,state.remembered && !!state.deviceScope,state.rememberUntil);
  if (!guestMode && apiOrigin && token) {
    try {
      if (state.stage === 'ready' && state.remembered) localStorage.setItem(storageKey, token);
      else if (localStorage.getItem(storageKey) === token) localStorage.removeItem(storageKey);
    } catch { /* The current session can still use its in-memory token. */ }
  }
  if(!state.remembered)updateTabDrafts();
  if (state.stage !== 'ready' || !wasReady) {
    quickTour=null;
    if(state.view.name==='catchUp')state.view.request?.abort();
    clearTimeout(activityTimer);state.activity=null;typing.stop();
    Object.assign(state, {
      active: null, messages: [], generation: state.generation + 1, revision: null, limit: 40, more: false,
      view: { name: 'bots', page: 0 }, stack: [], draft: '', notice: null,
    });
    Object.assign(state, { view: rootView(), chats: [], folders: [], folder: '', chatLimit: 32, query: '',
      scanning: state.stage === 'ready', chatError: '', peer: null, lastChat: null, chatMore: false, older: [], before: 0 });
    listGeneration++;
    listHoldUntil=0;
    state.originCommunity = null;linkedOrigins.length=0;
    folderCache.clear();
    botMenus.clear();
    state.clipboard = '';
    state.copyFeedback = null;
    drafts.clear();
    state.dismissedBotReplies.clear();
    pendingCommands.clear();
    if(state.stage==='ready' && state.remembered && state.account?.id) {
      try {
        const saved=JSON.parse(sessionStorage.getItem(tabDraftsKey));
        if(saved?.owner===state.account.id && Array.isArray(saved.items)) {
          for(const [key,value] of saved.items) if(typeof key==='string' && typeof value?.draft==='string')drafts.set(key,value);
        }
      }catch{/* A tab without local storage still loads the Telegram draft. */}
    }
    updateTabDrafts();
    clearAudioNotes();attachment=null;
    assistantRequest++;nextAssistantRecovery=0;showAssistant(null);
    if((!guestMode || state.guestMediaLab) && state.stage==='ready' && state.chatDirectory) void checkAssistant().catch(()=>{});
    void cancelVoice();
    state.replySources.clear();state.pinHead=null;state.sponsors=null;exposure.reset();
    glasses.clearAvatars();
    state.replyKeyboards.clear();
    if (state.stage === 'ready' && state.chatDirectory) {
      void refreshList();
      if (initialChat && /^(me|[a-z][a-z0-9_]{3,31})$/i.test(initialChat)) {
        const username = initialChat;
        initialChat = null;
        void resolveChat(username,{view:state.view,delay:1000});
      }else if(state.account?.id && !hasSeenQuickTour(state.account.id))quickTour=startQuickTour();
    }
  }
  renderConnection();
}

function showNotice(text, title = GLASSES_APP_NAME) {
  state.notice = { title, text, page: 0 };
  renderHud();
}

function forward(view,{replace=false}={}) {
  replyJump?.abort();
  const current=state.view,path=current.playerPath;
  if(current.name==='catchUp')current.request?.abort();
  current.postBrief?.request?.abort();
  stopGalleryRequest(current);
  if(current.name==='feed' || current.name==='historyWindow'){
    const source=['albumMedia','reactionPicker','document'].includes(view.name) ? view.id
      : view.name==='media' ? view.articleOrigin?.id ?? view.mediaPost : view.name==='messageActions' && view.messages.length===1 ? view.messages[0].id : null;
    current.mediaPlace=source?glasses.mediaPlace(source,view.articleOrigin):null;
  }
  if(path){
    current.resumeTime=glasses.mediaPosition(path)?.time ?? current.resumeTime;
    current.sound=false;
  }
  if(!replace)state.stack.push(state.view);
  state.view = view.name==='editor' ? {...view,dictation:state.stage==='ready'} : {...view};
  renderHud();
}

function back() {
  replyJump?.abort();
  if(!state.notice && state.view.name==='document' && state.view.tools){
    state.view.tools=false;renderHud();return;
  }
  if(!state.notice && state.view.name==='photoZoom' && state.view.tools){
    if(state.view.locating)state.view.locating=false;
    else state.view.tools=false;
    renderHud();return;
  }
  if(!state.notice && state.view.seek){finishSeek(false);return;}
  if(state.notice?.deviceKey)deviceInbox.dismiss(state.notice.deviceKey);
  if(!state.notice && state.view.name==='deleteSelection' && state.view.status){
    const origin=state.stack.findLastIndex(v=>v.name==='feed' || v.name==='historyWindow');
    if(origin>=0)state.view=state.stack.splice(origin)[0];else showFeed();
    renderHud();void refresh({force:true});return;
  }
  const documentId=!state.notice && state.view.name==='document' && state.view.id;
  const returnToMessage=!state.notice && ['media','albumMedia','messageActions','reactionPicker','document'].includes(state.view.name);
  const viewedAlbumItem=state.view.name==='albumMedia' ? state.view.id : undefined;
  const actionSource=!state.notice && state.view.name==='messageActions' && state.view.source;
  const returnControl=!state.notice && (state.view.fromPinEvent && state.view.fromPinEvent+':pin-event' || state.view.fromMention || state.view.fromForward || state.view.returnChatControl);
  if (!state.notice && state.view.name === 'web') {
    if (state.web?.popup) void webAct('popup',{token:state.web.popup.token});
    else if(state.web?.choice)void webAct('choice',{token:state.web.choice.token,command:'cancel'});
    else void webAct('close');
    return;
  }
  if (!state.notice && state.view.name === 'voice') {
    if (!state.busy || state.voice?.working) void cancelVoice();
    return;
  }
  if (!state.notice && state.view.name==='forwardPicker' && state.view.query) { void loadRecipients(state.view); return; }
  if (!state.notice && topicViews.has(state.view.name) && state.view.query) { filterTopics(''); return; }
  if (!state.notice && state.view.name === 'chats' && state.query) { resetList(state.folder); return; }
  if (state.notice) state.notice = null;
  else if (state.view.name === 'editor' && state.view.spelling !== undefined) delete state.view.spelling;
  else if (state.view.name === 'editor' && state.view.group !== undefined) delete state.view.group;
  else if(state.view.name==='editor' && state.view.section==='personal'){state.view.section='phrases';state.view.managePhrases=false;}
  else if (state.view.name === 'editor' && state.view.section === 'reviewReply') state.view.section = 'phrases';
  else if (state.view.name === 'editor' && state.view.section && state.view.section !== 'compose'
    && !(state.view.openedWithPhrases && state.view.section==='phrases')) {
    const parent={keys:'compose',words:'keys',marks:'keys',phraseMatches:'keys',deliveryTime:'delivery',dictationReview:'compose'};
    state.view.section=parent[state.view.section] || state.view.inputSection || 'compose';
  }
  else if (state.view.name === 'editor' && state.view.selection) delete state.view.selection;
  else {
    const previous = state.stack.pop();
    if (!previous) return;
    state.view.postBrief?.request?.abort();
    stopGalleryRequest(state.view);
    if(state.view.name==='catchUp' || state.view.name==='reactionPicker')state.view.request?.abort();
    if(previous.name==='linkedOrigin'){
      restoreLinkedOrigin();
      if(returnControl)glasses.focusChatControl(returnControl);
      return;
    }
    if (state.view.name === 'editor') {
      if(state.view.target==='message' && state.view.dirty)void syncEditorDraft(state.view);
      if(state.view.target==='webText' && state.web && !state.web.closed)void webAct('cancelField',{token:state.view.field.token}).catch(()=>{});
      if(state.view.returnDraft)Object.assign(state,state.view.returnDraft);
      else state.draft = '';
    }
    if(state.view.name==='attachment')attachment=null;
    state.view = previous;
    if(previous.name==='albumSelection'){
      previous.checkedAt=0;
      void refreshAlbum(previous,true);
    }
    if(previous.name==='web' && state.web?.closed){leaveWeb();return;}
    if(previous.name==='catchUp' && previous.needsReview)void readCatchUp();
    if(topicViews.has(previous.name)){
      if(previous.name==='topics')state.topic=undefined;
      previous.pending=null;
      void fetchTopics();
    }
    if (previous.name === 'chats') {
      if (state.originCommunity) state.lastChat = state.originCommunity.community.id;
      state.originCommunity = null;
      void refreshList();
    }
  }
  renderHud();
  if(returnToMessage && state.view.mediaPlace)glasses.restoreMediaPlace(state.view.mediaPlace,viewedAlbumItem);
  if(documentId && !glasses.focusChatControl(documentId+':document'))glasses.focusChatControl('media:'+documentId);
  if(actionSource && ['feed','historyWindow'].includes(state.view.name))glasses.focusMessage(actionSource);
  if(returnControl)glasses.focusChatControl(returnControl);
}

function resetList(folder, query = '') {
  if (state.view.name === 'chats' && state.folder === folder && state.query === query) return;
  listGeneration++;linkedOrigins.length=0;
  const cached = !query && folderCache.get(folder);
  Object.assign(state, { view: rootView(), stack: [], folder, query, chatLimit: 32, chats: cached?.chats || [], chatMore: !!cached?.more,
    lastChat: null, scanning: true, chatError: '', active: null, peer: null, generation: state.generation + 1 });
  renderHud();
  void refreshList();
}

async function refreshList() {
  if (!state.chatDirectory || state.stage !== 'ready' || state.view.name !== 'chats') return;
  const generation = listGeneration;
  if (listTask?.generation === generation) return listTask.job;
  const input = new URLSearchParams({ folder: state.folder, q: state.query, limit: state.chatLimit });
  const local=deviceInbox.summary();
  if(local){input.set('deviceDate',local.date);input.set('deviceUnread',local.unread);}
  const job = (async () => {
    try {
      const result = await api('/api/chats?' + input);
      if (generation !== listGeneration) return;
      const notice=deviceInbox.rows.at(-1);
      if(notice){
        const service=result.chats.find(r=>r.id===servicePeer);
        if(service && !service.previewInfo?.draft && service.date<=notice.date){
          const body=spoilerPreview(notice.text,notice.entities).slice(0,160);
          Object.assign(service,{preview:body,previewService:null,previewInfo:{body}});
        }
      }
      if (!state.query) folderCache.set(result.folder, { chats: result.chats.slice(0, 32), more: result.more || result.chats.length > 32 });
      Object.assign(state, { folder: result.folder, folders: result.folders, chats: result.chats, chatMore: result.more,
        scanning: result.scanning, chatError: '' });
      listHoldUntil=result.retryAfterMs?Date.now()+result.retryAfterMs:0;
      nextListRefresh = listHoldUntil || Date.now() + (result.scanning ? 600 : 12000);
    } catch (error) {
      if (generation !== listGeneration) return;
      state.chatError = error.message;
      state.scanning = false;
      if(error.status===429)listHoldUntil=Date.now()+(error.retryAfterMs || 60000);
      nextListRefresh = Math.max(listHoldUntil, Date.now()+(error.status===429?0:12000));
      if (error.status === 401) void boot();
    } finally {
      if (generation === listGeneration) renderHud();
    }
  })();
  listTask = { generation, job };
  try { await job; } finally { if (listTask?.job === job) listTask = null; }
}

async function resolveChat(value, launchRequest) {
  if (state.busy) return;
  const generation = listGeneration;
  state.busy = true;
  try {
    const peer = await api('/api/chats/resolve', { username: value });
    if (generation === listGeneration) {
      state.busy=false;
      if(guestMessage>0 && launchRequest){
        const message=guestMessage;guestMessage=0;
        const topic=peer.forum && Number(query.get('topic'));
        const base='/api/chats/'+encodeURIComponent(peer.id);
        const thread=topic?(await api(base+'/topics?id='+topic)).topic:null;
        const context=await api(base+'/around?id='+message+(thread?'&topic='+thread.id:''));
        if(generation===listGeneration)openLinkedChat({peer,topic:thread,context});
      }else {openBot(peer.id,peer);return peer;}
    }
  } catch (error) {
    if (generation!==listGeneration) return;
    if (launchRequest && transientConnection(error) && launchRequest.view===state.view) {
      const delay=error.retryAfterMs || (error.status===429?60000:launchRequest.delay);
      launchRequest.delay=Math.min(30000,launchRequest.delay*2);
      setTimeout(()=>{
        if (generation===listGeneration && state.view===launchRequest.view && !state.notice && !state.busy) void resolveChat(value,launchRequest);
      },delay);
    }else showNotice(t(error.message), t('Поиск'));
  }
  finally { state.busy = false; renderHud(); }
}

function openCommunity(id) {
  const origin = state.view;
  void loadView(() => api('/api/communities/' + encodeURIComponent(id)), result => {
    if (state.view !== origin) return;
    if (origin.name === 'chats') state.lastChat = id;
    if (origin.name === 'community') Object.assign(origin, result);
    else forward({name: 'community', checked: Date.now(), ...result});
  }, 'Сообщество');
}

function openLinkedChat({peer,topic,context,profile,start}) {
  const switched=state.active!==peer.id || state.topic?.id!==topic?.id;
  if(switched){
    const fields=['active','peer','topic','originCommunity','view','stack','lastChat','messages','older','before','limit','more','revision',
      'savedTagNames','savedNamesAt','chatEpoch','unreadId','catchup','latestHistory','startAtUnread','clearUnreadOnOpen','readInbox','readOutbox','replySources','pinHead','sponsors',
      'sectionToggles','revealedSpoilers','revealedArticleMedia','pollChoices','pollAccess','draft','profile'];
    const origin=Object.fromEntries(fields.map(key=>[key,state[key]]));
    origin.replySources=new Map(state.replySources);
    linkedOrigins.push(origin);
    if(linkedOrigins.length>4)linkedOrigins.shift();
    openBot(peer.id,peer,topic);
  }
  if(context) {
    forward({name:'historyWindow',fromLink:switched?'origin':'chat',...context});
    glasses.revealMessage(context.target);
  } else if(profile) {
    state.profile=profile;forward({name:'profile',page:0});
  } else if(start!=null) {
    forward({name:'linkedStart',start,requestId:deliveryId()});
  }
  if(switched && (context || profile || start!=null))state.stack=[{name:'linkedOrigin'}];
}

function restoreLinkedOrigin(){
  const origin=linkedOrigins.pop();
  if(!origin){state.view=rootView();state.active=null;state.peer=null;void refreshList();renderHud();return;}
  typing.stop();clearTimeout(activityTimer);clearAudioNotes();
  Object.assign(state,origin,{generation:state.generation+1,loadingOlder:false,activity:null});
  state.botCommands=botMenus.get(origin.active)?.commands || [];
  if(state.pinHead)state.pinHead.expires=0;
  retryAfter=0;renderHud();void refresh({force:true});
}

function chatParents() {
  if(linkedOrigins.length)return [{name:'linkedOrigin'}];
  return state.originCommunity ? [rootView(), state.originCommunity] : [rootView()];
}

function openBot(username, resolved, topic) {
  const previousTopic = state.topic;
  state.topic = topic;
  if (state.chatDirectory) {
    const peer = resolved ?? state.chats.find(c => c.id === username);
    if (!peer) return;
    if (peer.kind === 'community') { openCommunity(peer.id); return; }
    if (!topic) state.originCommunity = state.view.name === 'community' ? state.view : null;
    state.peer = peer;
    state.lastChat = peer.id;
  } else if (!state.bots.some(bot => bot.username === username)) return;
  if (username !== state.active || previousTopic?.id !== topic?.id) {
    clearTimeout(activityTimer);state.activity=null;typing.stop();
    state.revealedSpoilers=new Set();state.revealedArticleMedia=new Set();state.sectionToggles=new Set();state.pollChoices=new Map();state.pollAccess=new Map();
    clearAudioNotes();
    Object.assign(state, { savedTagNames:null,savedNamesAt:0,sponsors:null,pinHead:null, active: username, messages: [], older: [], before: 0, generation: state.generation + 1, revision: null, limit: 40, more: false });
  }
  state.commandsError = false;
  state.botCommands = botMenus.get(username)?.commands || [];
  if (state.peer?.kind === 'bot') void loadBotMenu();
  if(state.peer?.kind==='saved')void refreshTagNames().catch(()=>{});
  retryAfter = 0;
  if (state.peer?.forum && !topic) {
    state.stack = chatParents(); state.view = { name:'topics' }; renderHud();
    void fetchTopics();
    return;
  }
  showFeed(true);
  renderHud();
  void refresh({ force: true });
  void refreshPinned();
  void refreshSponsors();
}

async function refreshSponsors(){
  if(!state.chatDirectory || !['channel','bot'].includes(state.peer?.kind) || state.view.name!=='feed')return;
  const batch=state.sponsors ??= {peer:state.active,items:[],shown:0,expires:0};
  if(batch.pending || Date.now()<Math.max(batch.expires,batch.retry || 0))return;
  batch.pending=true;
  try {
    const data=await api(sponsorPath(batch));
    if(state.sponsors!==batch)return;
    const shown=new Set(batch.items.slice(0,batch.shown).map(ad=>ad.id));
    batch.expires=data.expires;
    batch.items=data.items.map(ad=>({...ad,peer:batch.peer}));
    const firstNew=batch.items.findIndex(ad=>!shown.has(ad.id));
    batch.shown=firstNew<0?batch.items.length:firstNew;
    renderHud();
  }catch(error){
    batch.retry=Date.now()+(error.status===429?60000:15000);
    if(batch.items.length){batch.items=[];batch.shown=0;renderHud();}
  }finally{batch.pending=false;}
}

function sponsorFrom(ref) {
  if(ref?.peer!==state.active)return null;
  const batch=ref.post?state.videoSponsors:state.sponsors;
  return batch?.expires>Date.now() && batch.items.find(ad=>ad.id===ref.id && ad.post===ref.post);
}

async function clickSponsor(ref,confirmed=false){
  const ad=sponsorFrom(ref);
  if(!ad){showNotice(t('Сообщение недоступно'));return;}
  const target=ref.kind==='text'?adEntity(ad,ref.entity):adTarget(ad.url);
  const opensPlayer=ref.kind==='media' && ad.sound;
  if(!opensPlayer && !target){showNotice(t('Ссылка недоступна'));return;}
  if(!opensPlayer && !target.trusted && !confirmed){
    forward({name:'sponsorConfirm',ref,host:target.host,url:target.url});return;
  }
  if(confirmed)back();
  const generation=state.generation;
  let url;
  await loadView(()=>api(sponsorPath(ref),{...ref,action:'click'}),result=>{
    if(result.player)forward({name:'sponsorPlayer',ad});
    else if(adTarget(result.url)?.url===target?.url)url=target.url;
  },t('Реклама'));
  if(url && generation===state.generation)await perform('link',{url});
}

function reportSponsor(ref){
  const current=sponsorFrom(ref);
  if(!current?.canReport)return;
  void loadView(()=>api(sponsorPath(ref),{id:ref.id,action:'report',option:ref.option}),result=>{
    if(result.options){
      const panel={name:'sponsorReport',ref,title:result.title,options:result.options};
      if(state.view.name==='sponsorReport'){state.view=panel;renderHud();}else forward(panel);
      return;
    }
    if(result.hidden || result.reported){
      for(const batch of [state.sponsors,state.videoSponsors,...linkedOrigins.map(o=>o.sponsors)].filter(Boolean)){
        if(batch.clock){
          if(result.hidden)batch.clock.hideAll();
          else batch.clock.remove(ref.id);
          // The video clock indexes the original ordered list throughout a fullscreen session.
          continue;
        }
        const shown=new Set(batch.items.slice(0,batch.shown).map(ad=>ad.id));
        batch.items=result.hidden?[]:batch.items.filter(ad=>ad.id!==ref.id);
        batch.shown=batch.items.filter(ad=>shown.has(ad.id)).length;
      }
      while(state.view.name.startsWith('sponsor') && state.stack.length)back();
      showNotice(t(result.hidden?'Реклама скрыта':'Жалоба отправлена'));
    }
  },t('Реклама'));
}

async function loadBotMenu(force = false) {
  const id = state.active, generation = state.generation;
  if (!['group','bot'].includes(state.peer?.kind) || (!force && Date.now() - (botMenus.get(id)?.at || 0) < 60000)) return;
  if(botMenuTask?.generation===generation && botMenuTask.id===id)return;
  const request=botMenuTask={id,generation};
  try {
    const { commands = [],identityBadge } = await api(chatPath(id) + '/profile');
    if (generation !== state.generation || id !== state.active) return;
    botMenus.set(id, { commands, at: Date.now() });
    state.botCommands = commands;
    state.peer.identityBadge=identityBadge;
    state.commandsError = false;
  } catch {
    if(generation===state.generation && id===state.active){
      state.commandsError=true;
      botMenus.set(id,{commands:state.botCommands || [],at:Date.now()});
    }
  } finally {if(botMenuTask===request)botMenuTask=null;}
  if (generation === state.generation) renderHud();
}

async function refresh({ force = false } = {}) {
  if (!state.active || (state.chatDirectory && ['chats','topics'].includes(state.view.name)) || state.stage !== 'ready' || (!force && Date.now() < retryAfter)) return false;
  const { active, generation, limit,chatEpoch } = state;
  const scope = `${generation}:${chatEpoch}:${limit}`;
  if (refreshTask?.scope === scope) {
    if (!force) return refreshTask.job;
    await refreshTask.job;
    if (generation !== state.generation || chatEpoch !== state.chatEpoch || limit !== state.limit) return false;
    if (refreshTask?.scope === scope) return refreshTask.job;
  }
  const input = new URLSearchParams({ limit });
  if (state.topic) input.set('topic',state.topic.id);
  if (force) input.set('force', '1');
  else if (state.revision) input.set('after', state.revision);
  const job = (async () => {
    try {
      const result = await api(chatPath(active) + '/history?' + input);
      if (generation !== state.generation || limit !== state.limit || chatEpoch!==state.chatEpoch) return false;
      if (!result) return true;
      const bot = state.bots.find(entry => entry.username === active);
      if (bot) bot.name = result.name;
      let first=state.startAtUnread;
      if(first && state.chatDirectory && result.unread>0 && Number.isInteger(result.readInbox) && result.more && result.messages[0]?.id>result.readInbox) {
        const page=await api(scoped('unread?after='+result.readInbox));
        if(generation!==state.generation || chatEpoch!==state.chatEpoch)return false;
        first=state.startAtUnread;
        if(first && page.messages.length)state.catchup={messages:page.messages,next:page.next};
      }
      state.startAtUnread=false;
      if(first)state.clearUnreadOnOpen=(result.unreadMark ?? state.peer?.unreadMark) ? {retryAt:0} : null;
      if(state.botReplyAfter==null)state.botReplyAfter=result.readInbox ?? result.messages.at(-1)?.id ?? 0;
      const keyboardKey=draftKey(), previousKeyboard=state.replyKeyboards.get(keyboardKey);
      const keyboardState=Object.hasOwn(result,'replyKeyboard')
        ? {keyboard:result.replyKeyboard,last:result.messages.at(-1)?.id}
        : replyKeyboardSnapshot(result,previousKeyboard);
      if(keyboardState.keyboard)state.replyKeyboards.set(keyboardKey,keyboardState);
      else state.replyKeyboards.delete(keyboardKey);
      state.latestHistory=result;
      state.readInbox=Math.max(state.readInbox || 0,result.readInbox || 0);
      // Keep a contiguous reading window when its first visible message falls out of the latest batch.
      const feed=state.view.name==='feed'?state.view:state.stack.findLast(view=>view.name==='feed');
      const place=feed?.mediaPlace;
      const key=active+':'+(state.topic?.id || 0)+':'+chatEpoch;
      if(state.chatDirectory && feed && !state.catchup && result.more && state.messages.length){
        const at=place?.key===key && (state.view!==feed || glasses.visibleMessagePosition(place.id))
          ? place.id : glasses.readingAnchor(key);
        if(at!=null && result.messages[0]?.id>at && state.messages.some(m=>m.id===at)){
          state.catchup={messages:state.messages.slice(),next:state.messages.at(-1).id,moreBefore:state.more};
        }
      }
      if(state.catchup && (!state.catchup.next || state.catchup.messages.at(-1)?.id >= result.messages[0]?.id)) {
        state.older=state.catchup.messages.filter(m=>m.id<result.messages[0]?.id);
        state.before=state.older[0]?.id ?? result.before;
        state.more=state.catchup.moreBefore ?? true;state.catchup=null;
      }
      if(state.catchup) {
        state.messages=state.catchup.messages;state.before=state.messages[0]?.id;state.more=state.catchup.moreBefore ?? true;
      }else if (state.chatDirectory && state.older.length) {
        const oldest = result.messages[0]?.id ?? Infinity;
        const retained = new Map([...state.older, ...state.messages].filter(m => m.id < oldest).map(m => [m.id, m]));
        state.older = [...retained.values()].sort((a, b) => a.id - b.id);
        state.messages = [...state.older, ...result.messages];
      } else {
        Object.assign(state, { messages: result.messages, before: result.before, more: result.more });
      }
      if(first && result.unread>0 && Number.isInteger(result.readInbox)) {
        state.unreadId=state.messages.find(m=>!m.out && m.id>result.readInbox)?.id;
      }
      state.revision = result.revision;
      state.readOutbox=result.readOutbox;
      const thread=state.topic || state.peer;
      if(thread && Number.isSafeInteger(result.unreadPollVotes))thread.unreadPollVotes=result.unreadPollVotes;
      if(thread && result.mentions!==undefined)Object.assign(thread,{mentions:result.mentions,unreadReactions:result.unreadReactions});
      const keyboard=activeReplyKeyboard(state);
      if(keyboard?.persistent && previousKeyboard?.keyboard?.id!==keyboard.id &&
          state.view.name==='feed' && !state.notice && !state.busy && !state.catchup &&
          !state.unreadId && !glasses.readingAnchor(key))forward({name:'reply'});
      else renderHud();
      return true;
    } catch (error) {
      if (generation !== state.generation || limit !== state.limit || chatEpoch!==state.chatEpoch) return false;
      retryAfter = Date.now() + 8000;
      if (error.status === 401) void boot();
      else if (force || !state.revision) showNotice(t(error.message), t('Ошибка синхронизации'));
      return false;
    }
  })();
  refreshTask = { scope, job };
  try { return await job; }
  finally { if (refreshTask?.job === job) refreshTask = null; }
}

async function loadNewer() {
  const pageState=state.catchup;
  if(!pageState?.next || pageState.loading || state.view.name!=='feed')return;
  pageState.loading=true;
  try {
    const page=await api(scoped('unread?after='+pageState.next));
    if(state.catchup!==pageState)return;
    const newest=pageState.messages.at(-1)?.id || 0;
    pageState.messages.push(...page.messages.filter(m=>m.id>newest));
    pageState.next=page.next && page.next>newest?page.next:null;
    state.messages=pageState.messages;
    const latest=state.latestHistory;
    if(latest && (!pageState.next || pageState.messages.at(-1)?.id>=latest.messages[0]?.id)) {
      state.older=pageState.messages.filter(m=>m.id<latest.messages[0]?.id);
      state.messages=[...state.older,...latest.messages,...pageState.messages.filter(m=>m.id>latest.messages.at(-1)?.id)];
      state.before=state.messages[0]?.id;
      state.more=pageState.moreBefore ?? true;
      state.catchup=null;
    }
    renderHud();
  }catch(e){if(state.catchup===pageState)showNotice(t(e.message),t('История чата'));}
  finally{pageState.loading=false;}
}

async function loadOlder() {
  if (state.view.name !== 'feed' || state.loadingOlder || !state.more) return;
  const { generation, limit, chatEpoch, before, catchup } = state;
  state.loadingOlder = true;
  if (state.chatDirectory) {
    try {
      const result = await api(scoped('older?before=' + before));
      if (generation !== state.generation || chatEpoch !== state.chatEpoch || before !== state.before || catchup!==state.catchup) return;
      const byId = new Map([...result.messages, ...state.messages].map(m => [m.id, m]));
      state.messages = [...byId.values()].sort((a,b) => a.id - b.id);
      state.older = [...result.messages, ...state.older];
      if(state.catchup){
        state.catchup.messages=state.messages;
        state.catchup.moreBefore=result.more;
      }
      state.before = result.before;
      state.more = result.more;
      renderHud();
    } catch (error) {
      if(generation===state.generation && chatEpoch===state.chatEpoch && before===state.before && catchup===state.catchup)
        showNotice(t(error.message),t('История чата'));
    }
    finally { state.loadingOlder = false; }
    return;
  }
  state.limit = Math.min(200, limit + 40);
  try {
    if (!await refresh({ force: true }) && generation === state.generation) {
      state.limit = limit;
    }
  } finally {
    state.loadingOlder = false;
  }
}

function showFeed(opened=false) {
  replyJump?.abort();
  if(state.view.name==='catchUp')state.view.request?.abort();
  state.replySources.clear();
  if(!opened && state.catchup){
    const head=state.latestHistory;
    Object.assign(state,{messages:head?.messages || [],older:[],before:head?.before || 0,more:!!head?.more});
    if(!head)state.revision=null;
  }
  state.startAtUnread=opened;
  state.unreadId=null;state.catchup=null;state.latestHistory=null;
  if(opened){state.botReplyAfter=null;state.messages=[];state.older=[];state.revision=null;state.readInbox=0;state.nextReadAttempt=0;state.clearUnreadOnOpen=null;}
  const forum=state.view.name==='topics' ? state.view : state.stack.findLast(v=>v.name==='topics');
  state.stack = state.topic ? [...chatParents(),forum || {name:'topics'}] : chatParents();
  state.view = { name: 'feed' };
  state.chatEpoch += 1;
  state.draft = '';
}

function goToLatest() {
  replyJump?.abort();
  const head=state.latestHistory, detached=!!state.catchup;
  if(state.view.name!=='feed'){
    const index=state.stack.findLastIndex(view=>view.name==='feed');
    if(index>=0)state.view=state.stack.splice(index)[0];
    else showFeed();
  }
  if(detached && head){
    state.messages=head.messages;
    state.older=[];
    state.before=head.before;
    state.more=head.more;
  }
  state.catchup=null;
  state.latestHistory=head;
  delete state.view.mediaPlace;
  delete state.view.replyTrail;
  delete state.view.replyHighlight;
  renderHud();
  glasses.scrollToLatest();
  void refresh({force:!head});
}

async function jumpToReplyMessage(id,fromReply){
  const origin=state.view;
  if(!Number.isSafeInteger(id) || id<=0 || !['feed','historyWindow'].includes(origin.name))return;
  const returning=fromReply==null;
  const reply=fromReply && (origin.messages || state.messages).find(m=>m.id===fromReply);
  if(!returning && reply?.replyId!==id)return;
  const passage=reply?.quoteText ? {text:reply.quoteText,offset:reply.quoteOffset} : null;
  const {generation,chatEpoch}=state;
  replyJump?.abort();
  const request=replyJump=new AbortController();
  const current=()=>!request.signal.aborted && state.view===origin && state.generation===generation && state.chatEpoch===chatEpoch && !state.notice;
  try{
    let target=state.messages.find(m=>m.id===id);
    if(!target){
      let page=state.latestHistory;
      if(!page?.messages.some(m=>m.id===id)){
        page=await api(scoped('around?id='+id+'&timeline=1'),undefined,{signal:request.signal});
        if(!current())return;
      }
      target=page.messages.find(m=>m.id===id);
      if(!target)throw Object.assign(new Error(t('Сообщение недоступно')),{status:404});
      Object.assign(state,historyAtReply(state,page));
    }
    // A quote opened from search or pins also lands in the scrollable chat.
    if(origin.name==='historyWindow'){
      const index=state.stack.findLastIndex(v=>v.name==='feed');
      state.view=index<0 ? {name:'feed'} : state.stack.splice(index)[0];
    }
    const feed=state.view,trail=feed.replyTrail ??= [];
    state.startAtUnread=false;
    if(returning)trail.pop();
    else if(id!==fromReply && trail.at(-1)!==fromReply)trail.push(fromReply);
    delete feed.mediaPlace;
    const highlight=feed.replyHighlight={id,passage};
    renderHud();
    glasses.revealMessage(id,historyPassageOffset(target,passage,state.transcripts));
    if(returning)glasses.focusChatControl(id+':original');
    setTimeout(()=>{
      if(feed.replyHighlight!==highlight)return;
      delete feed.replyHighlight;
      if(state.view===feed)renderHud();
    },2000);
  }catch(error){
    if(!current())return;
    if(error.status===404){
      if(returning)origin.replyTrail?.pop();
      else state.replySources.set(id,{source:null,at:Date.now(),language:language()});
    }
    showNotice(t(error.status===404?'Сообщение недоступно':error.message),t('Переписка'));
  }finally{if(replyJump===request)replyJump=null;}
}

// Telegram can ask for a short pause before it will issue a Mini App URL.
// Only opening the app is safe to repeat here. Other bot buttons may submit an action.
async function requestMiniApp(path,payload){
  const origin=state.view,{generation,chatEpoch}=state;
  const current=()=>state.view===origin && state.generation===generation && state.chatEpoch===chatEpoch;
  try{
    return await api(path,payload);
  }catch(error){
    const wait=error.retryAfterMs;
    if(error.status!==429 || !(wait>0 && wait<=5000))throw error;
    if(!current())return null;
    origin.waitingForMiniApp=true;
    renderHud();
    try{
      await new Promise(resolve=>setTimeout(resolve,wait));
      if(!current())return null;
      return await api(path,payload);
    }finally{delete origin.waitingForMiniApp;}
  }
}

async function perform(operation, payload, miniApp=false) {
  if (!state.active || state.busy) return;
  const { generation } = state;
  const replyPanel=operation==='press' && state.view.name==='reply' ? state.view : null;
  const keyboard=replyPanel && activeReplyKeyboard(state);
  const chosen=keyboard?.id===payload.messageId && keyboard?.buttons.flat().find(button=>
    button.row===payload.row && button.column===payload.column && button.id===payload.id);
  if(replyPanel && !chosen)return;
  const recording=operation==='voice'?state.voice:null;
  const upload=operation==='attachment' || operation==='album' ? attachment : null;
  const review=upload || operation==='sticker' || operation==='gif' ? state.view : null;
  if(operation==='voice' && (!recording || state.view.name!=='voice' || recording.path!==scoped('voice')))return;
  const submittedDraft = operation === 'send' && state.view.name === 'editor' && state.view.target === 'message'
    ? {key:draftKey(), text:state.draft,cloud:state.view.cloud?.version===state.view.baseVersion?state.view.cloud:null,path:scoped('draft')} : null;
  let commandKey;
  if (operation === 'send') {
    const previous = submittedDraft && drafts.get(submittedDraft.key);
    const deliveryMode=JSON.stringify([!!payload.silent,payload.scheduleDate || 0]);
    const emojiIdentity=JSON.stringify(payload.customEmoji || []);
    const mentionIdentity=JSON.stringify(payload.mentions || []);
    if (!submittedDraft) commandKey = JSON.stringify([draftKey(), payload.text, payload.replyId,payload.quote,deliveryMode,emojiIdentity,mentionIdentity]);
    const pending = submittedDraft
      ? previous?.draft === submittedDraft.text && previous.reply?.id === payload.replyId && sameQuote(previous.reply?.quote,payload.quote) &&
        (previous.deliveryMode || '[false,0]')===deliveryMode && (previous.emojiIdentity || '[]')===emojiIdentity && (previous.mentionIdentity || '[]')===mentionIdentity && previous.requestId
      : pendingCommands.get(commandKey);
    payload.requestId = pending || deliveryId();
    if (submittedDraft) {
      drafts.set(submittedDraft.key,{draft:state.draft,cursor:state.cursor,version:state.view.baseVersion,reply:state.view.reply,
        deliveryMode,emojiIdentity,mentionIdentity,customEmoji:state.view.customEmoji,mentions:state.view.mentions,scheduleDate:payload.scheduleDate,requestId:payload.requestId});
      updateTabDrafts();
    } else {
      pendingCommands.set(commandKey,payload.requestId);
    }
  }
  if(chosen?.kind==='reply'){
    commandKey=JSON.stringify(['keyboard',draftKey(),keyboard.id,payload.id]);
    payload.requestId=pendingCommands.get(commandKey) || deliveryId();
    pendingCommands.set(commandKey,payload.requestId);
  }
  const latest = state.messages.at(-1)?.id;
  state.busy = true;
  renderHud();
  try {
    const path=recording?scoped('voice?requestId='+recording.requestId+(recording.reply?'&reply='+recording.reply.id:'')):scoped(operation);
    const origin=state.view;
    const result=miniApp?await requestMiniApp(path,payload):await api(path,payload);
    if(miniApp && (!result || state.view!==origin))return;
    if (commandKey && pendingCommands.get(commandKey) === payload.requestId) pendingCommands.delete(commandKey);
    if (submittedDraft && drafts.get(submittedDraft.key)?.requestId === payload.requestId) {
      drafts.delete(submittedDraft.key);updateTabDrafts();
    }
    if(submittedDraft?.cloud?.editable && (submittedDraft.cloud.text || submittedDraft.cloud.replyId)) {
      void api(submittedDraft.path,{text:'',replyId:null,version:submittedDraft.cloud.version}).catch(()=>{});
    }
    if (generation !== state.generation || recording && (state.voice!==recording || recording.path!==scoped('voice'))) return;
    if(replyPanel && state.view!==replyPanel)return;
    if(review){
      if((!upload || attachment===upload) && state.view===review){
        if(upload)attachment=null;
        showFeed();
        await refresh({force:true});
      }
      return;
    }
    if (typeof result.copiedText === 'string') {
      state.clipboard = result.copiedText;
      const feedback = Symbol();
      state.copyFeedback = feedback;
      setTimeout(() => { if (state.copyFeedback === feedback) { state.copyFeedback = null; renderHud(); } }, 2200);
      return;
    }
    if (result.linkedChat) { openLinkedChat(result.linkedChat);return; }
    if (result.web) { openWeb(result.web, miniApp); return; }
    if(result.scheduled){
      showFeed();
      forward({name:'scheduled',messages:[],loading:true});
      void refreshScheduled(state.view,true);
      return;
    }
    if(replyPanel){
      if(keyboard.singleUse && activeReplyKeyboard(state)?.id===keyboard.id)back();
      await refresh({force:true});
      return;
    }
    if (operation === 'voice') { state.voice = null; voiceBlob = null; }
    if (operation === 'voice' || operation === 'send') showFeed();
    const synced = await refresh({ force: true });
    if (generation !== state.generation) return;
    if (synced && state.messages.at(-1)?.id !== latest) showFeed();
    if (result.notice || result.url) showNotice([result.notice, result.url].filter(Boolean).join('\n'), t('Ответ бота'));
  } catch (error) {
    if (generation !== state.generation || recording && (state.voice!==recording || recording.path!==scoped('voice'))) return;
    if (error.status === 401) void boot();
    else {
      if(replyPanel && state.view!==replyPanel || review && state.view!==review || upload && attachment!==upload)return;
      const uncertain=review && (!error.status || error.status>=500 || error.status===408);
      if(uncertain)review.uncertain=true;
      if(error.status!==429)await refresh({ force: true });
      if(generation!==state.generation || replyPanel && state.view!==replyPanel || review && state.view!==review || upload && attachment!==upload)return;
      const retryHint=upload?'Ответ Telegram не получен. Повтори отправку с теми же файлами и подписью.':operation==='gif'?'Ответ Telegram не получен. Можно повторить отправку этой GIF.':'Ответ Telegram не получен. Можно повторить отправку этого стикера.';
      showNotice(t(uncertain?retryHint:error.message), t('Не удалось выполнить'));
    }
  } finally {
    state.busy = false;
    renderHud();
  }
}

function send(text,replyId,delivery={}) {
  if(state.topic?.closed){showNotice(t(state.topic.unavailable?'Тема больше недоступна.':'Тема закрыта'),t('Тема'));return;}
  const value = text.trim();
  const customEmoji=state.view.name==='editor' ? trimmedRanges(state.draft,state.view.customEmoji) : [];
  const mentions=state.view.name==='editor'?trimmedRanges(state.draft,state.view.mentions):[];
  const quote=replyId && state.view.reply?.id===replyId && state.view.reply.quote;
  if (value) void perform('send', { text: value, replyId,...(quote && {quote}),...delivery,...(customEmoji.length && {customEmoji}),...(mentions.length && {mentions}) });
}

async function savePersonalPhrase(remove=false){
  const view=state.view;
  if(view.target!=='personalPhrase' || state.busy || (remove && !view.originalPhrase))return;
  state.busy=true;renderHud();
  try{
    await phrases.update(view.originalPhrase,remove?null:state.draft);
    if(state.view===view){Object.assign(state,view.returnDraft);state.view=state.stack.pop();state.view.phrasePage=0;}
  }catch(error){if(state.view===view)showNotice(t(error.message),t('Мои фразы'));}
  finally{state.busy=false;renderHud();}
}

async function submitDraft() {
  const value = state.draft.trim();
  if(state.busy)return;
  if(state.view.target==='mentionSearch'){
    const query=state.draft.trim(),editor=state.view,picker=state.stack.at(-1);
    if(picker?.name!=='mentionPicker')return;
    await loadView(()=>api(scoped('mention-candidates?q='+encodeURIComponent(query))),page=>{
      if(state.view!==editor)return;
      Object.assign(state,editor.returnDraft);state.view=state.stack.pop();
      Object.assign(picker,page,{query});
    },t('Найти участника'));return;
  }
  if(state.view.target==='digestName'){
    const editor=state.view;
    if(!value || [...value].length>48)return;
    await digestRequest(editor.rename?{action:'rename',listId:editor.listId,name:value}:{action:'create',name:value,id:editor.chatId},data=>{
      Object.assign(state,editor.returnDraft);state.view=state.stack.pop();
      if(state.view.name==='digests' && !editor.rename){
        forward({name:'digest',config:data,checked:Date.now(),rows:data.chats.map(chat=>({...chat,unavailable:true}))});
      }
    });
    return;
  }
  if(state.view.target==='personalPhrase'){await savePersonalPhrase();return;}
  if(state.view.target==='webText'){
    const view=state.view;
    if(view.field.closed || state.draft.length>view.field.limit)return;
    await loadView(()=>webAct('commitField',{token:view.field.token,text:state.draft}),result=>{
      if(state.view!==view || !result)return;
      if(!result.applied){showNotice(webFieldIssue(result),t('Ввод на странице'));return;}
      Object.assign(state,view.returnDraft);
      state.view=state.stack.pop();
    },t('Ввод на странице'));
    return;
  }
  if(['tagQuery','tagName'].includes(state.view.target)){
    const editor=state.view,filter=state.stack.at(-1);
    if(!filter || filter.name!=='savedFilter')return;
    if(editor.target==='tagQuery'){filter.text=value;back();return;}
    await loadView(async()=>{
      await api(scoped('saved-tags'),{action:'rename',key:editor.tag.key,title:value,previousTitle:editor.tag.title});
      return api(tagCatalogPath(filter.source));
    },result=>{
      if(state.view!==editor)return;
      filter.options=result.options;state.savedNamesAt=0;back();void refreshTagNames().catch(()=>{});
    },'Метки');return;
  }
  if(state.view.target==='albumCaption'){
    const target=state.stack.at(-1);
    if(target?.name==='attachment')target.caption=value;
    back();return;
  }
  if(state.view.target==='editSent'){
    const editor=state.view,{edit,steps}=editor,path=scoped('edit'),source=scoped('edit?id='+edit.id),text=state.draft;
    await loadView(async()=>{
      try{return await api(path,{id:edit.id,version:edit.version,text,steps});}
      catch(error){
        if(error.status!==409 || state.view!==editor)throw error;
        return {latest:await api(source)};
      }
    },({message,latest})=>{
      if(state.view!==editor)return;
      if(latest){
        forward({name:'editConflict',latest,merge:edit.kind===latest.kind && rebaseEdit(edit.text,latest.text,steps),
          localExcerpt:editExcerpt(edit.text,text),remoteExcerpt:editExcerpt(edit.text,latest.text)});
        return;
      }
      for(const rows of [state.messages,state.older,state.catchup?.messages,state.latestHistory?.messages,...state.stack.map(v=>v.messages)]){
        const match=rows?.find(m=>m.id===message.id);
        if(match)Object.assign(match,message);
      }
      state.draft='';
      state.view=state.stack.pop();
      if(state.view.name==='messageActions')state.view=state.stack.pop() || {name:'feed'};
      void refresh({force:true});
    },'Правка сообщения');
    return;
  }
  if (!value) return;
  if(state.view.target==='topicSearch'){
    const parent=state.stack.at(-1);
    if(!topicViews.has(parent?.name))return;
    state.draft='';state.view=state.stack.pop();
    filterTopics(value);return;
  }
  if (state.view.target==='historySearch') { await messageResults('search',value); return; }
  if(state.view.target==='forwardSearch') {
    back();await loadRecipients(state.view,value,32);return;
  }
  if (state.view.target === 'search') { state.draft = ''; resetList(state.folder, value); return; }
  if (state.view.target !== 'bot') {
    send(value,state.view.reply?.id);
    return;
  }
  const username = value.replace(/^@/, '').toLowerCase();
  const generation = state.generation;
  state.busy = true;
  renderHud();
  try {
    const result = await api('/api/bots', { username });
    if (state.stage !== 'ready' || state.generation !== generation) return;
    applySession(result);
    state.draft = '';
    openBot(username);
  } catch (error) {
    if (state.generation !== generation) return;
    if (error.status === 401) void boot();
    else showNotice(t(error.message), t('Не удалось добавить бота'));
  } finally {
    state.busy = false;
    renderHud();
  }
}

function changeDraft(value, start, end, emojiId,mention) {
  const view = state.view.name === 'editor' ? state.view : state.stack.findLast(v => v.name === 'editor');
  if (!view) return;
  start ??= view.selection?.start ?? state.cursor;
  end ??= view.selection?.end ?? start;
  const nameLimit=view.target==='tagName'?12:view.target==='digestName'?48:null;
  if(nameLimit!==null){
    const remaining=nameLimit-[...(state.draft.slice(0,start)+state.draft.slice(end))].length;
    const accepted=[...value].slice(0,Math.max(0,remaining)).join('');
    if(value && !accepted)return;
    value=accepted;
  }
  delete view.selection;
  const max = view.target === 'bot' ? 33 : ['search','mentionSearch'].includes(view.target) ? 80 : ['historySearch','topicSearch','tagQuery'].includes(view.target)?160:view.target==='albumCaption'?1024:4096;
  const next = editRange(state.draft,start,end,value,max);
  const newEmoji=editedEmoji(view.customEmoji,start,end,next.cursor-start,next.cursor-start===value.length?emojiId:null);
  const mentions=editedRanges(view.mentions,start,end,next.cursor-start);
  if(mention && next.cursor-start===value.length){
    mentions.push(mention);mentions.sort((a,b)=>a.offset-b.offset);
  }
  if (next.draft === state.draft && sameRanges(newEmoji,view.customEmoji) && sameRanges(mentions,view.mentions))return;
  if(view.dictationReview?.text===state.draft){
    view.dictationReview={text:next.draft,words:editedRanges(view.dictationReview.words,start,end,next.cursor-start)};
  }else delete view.dictationReview;
  view.undo = [...(view.undo || []).slice(-15), {draft:state.draft,cursor:state.cursor,customEmoji:view.customEmoji,mentions:view.mentions,stepCount:view.steps?.length}];
  if(view.target==='editSent')view.steps.push({start,end,insert:next.draft.slice(start,next.cursor)});
  view.customEmoji=newEmoji;view.mentions=mentions;
  Object.assign(state,next);
  if (view.target === 'message') {
    if(next.draft.trim())noteTyping('typing');else typing.stop();
    view.dirty=true;view.userTyped=true;
    drafts.set(draftKey(),{...next,customEmoji:newEmoji,mentions,version:view.baseVersion,reply:view.reply});
    updateTabDrafts();
  }
}

function acceptWord(word, prefixStart) {
  const view = state.view;
  const cursor = view.selection?.start ?? state.cursor;
  if (prefixStart !== undefined) {
    const hasSpace = state.draft[cursor] === ' ';
    const tail = hasSpace || cursor === state.draft.length ? ' ' : '';
    changeDraft(word + tail, prefixStart, cursor + Number(hasSpace));
  } else {
    changeDraft(view.selection ? word : insertWord(state.draft, cursor, word));
  }
  view.pattern = '';
  view.upper = false;
  view.section = 'keys';
  delete view.spelling;
}

function cloudReply(cloud) {
  if(!cloud.replyId)return undefined;
  return {id:cloud.replyId,text:cloud.quote?.preview ?? t('Сообщение из Telegram'),
    ...(cloud.quote && {quote:{text:cloud.quote.text,offset:cloud.quote.offset}})};
}

function openMentions(){
  const editor=state.view;
  if(!editor.canMention || state.topic?.closed)return;
  void loadView(async()=>{
    await editor.reading;
    if(state.view!==editor)return;
    const slot=mentionSlot(state.draft,state.cursor,editor.selection);
    const query=slot.query.slice(0,80);
    const page=await api(scoped('mention-candidates?q='+encodeURIComponent(query)));
    return {name:'mentionPicker',scope:draftKey(),query,slot,...page};
  },picker=>{if(picker && state.view===editor)forward(picker);},t('Упомянуть'));
}

function sameDraft(cloud,text,editor) {
  return cloud.editable && cloud.text===text && cloud.replyId===(editor.reply?.id || null) &&
    sameQuote(cloud.quote,editor.reply?.quote) && sameRanges(cloud.customEmoji,editor.customEmoji) &&
    sameRanges(cloud.mentions,editor.mentions);
}

function applyCloudDraft(editor,cloud) {
  Object.assign(state,{draft:cloud.text,cursor:cloud.text.length});
  Object.assign(editor,{baseVersion:cloud.version,cloud,customEmoji:cloud.customEmoji || [],mentions:cloud.mentions || [],
    reply:cloudReply(cloud),dirty:false,undo:[],pattern:''});
  delete editor.selection;
  delete editor.spelling;
  delete editor.dictationReview;
  if(editor.section==='dictationReview')editor.section='compose';
}

function openMessageEditor(reply,quote,initialCloud) {
  const key=draftKey(),local=drafts.get(key),generation=state.generation;
  Object.assign(state,local?{draft:local.draft,cursor:local.cursor}:{draft:'',cursor:0});
  forward({name:'editor',target:'message',alphabet:language(),
    reply:reply?{id:reply.id,text:quote?.preview ?? messagePreview(reply),
      ...(reply.inputPlaceholder && {placeholder:reply.inputPlaceholder}),
      ...(quote && {quote:{text:quote.text,offset:quote.offset}})}:local?.reply,
    canMention:state.chatDirectory && state.peer?.kind==='group' && state.peer.canSend && !state.topic?.closed,
    dirty:!!local || !!reply,mentions:local?.mentions || [],customEmoji:local?.customEmoji || [],baseVersion:local?.version,deliveryDate:local?.scheduleDate,
    section:local?.scheduleDate?'deliveryTime':undefined});
  const view=state.view;
  if(!state.chatDirectory)return;
  void loadBotMenu();
  const path=scoped('draft');
  view.draftPath=path;view.draftKey=key;view.draftChecked=Date.now();
  view.reading=(initialCloud ? Promise.resolve(initialCloud) : api(path)).then(remote=>{
    if(generation!==state.generation)return;
    view.cloud=remote;
    const pending=drafts.get(key) || local;
    const differs=pending ? !sameDraft(remote,pending.draft,pending) : state.view!==view;
    view.baseVersion??=differs && remote.version!=='empty'?'empty':remote.version;
    if(!local && !view.userTyped && state.view===view && remote.editable) {
      state.draft=remote.text;state.cursor=remote.text.length;view.customEmoji=remote.customEmoji || [];view.mentions=remote.mentions || [];
      if(!view.reply && remote.replyId)view.reply=cloudReply(remote);
    }
    if(state.view===view)renderHud();
  }).catch(()=>{});
}

async function refreshEditorDraft(changed) {
  const editor=state.view;
  if(!editor.draftPath || state.busy || state.notice)return;
  const now=Date.now();
  if(changed)editor.draftChanged=true;
  if(now<editor.draftChecked+(editor.draftChanged?4000:30000) || now<(editor.draftRetryAt || 0))return;
  editor.draftChecked=now;
  editor.draftChanged=false;
  await editor.reading;
  if(state.view!==editor || state.busy)return;
  const previous=editor.cloud;
  try {
    const cloud=await api(editor.draftPath);
    if(state.view!==editor || state.busy || editor.cloud!==previous || editor.draftKey!==draftKey())return;
    const beforeBase=editor.baseVersion;
    editor.cloud=cloud;
    // A selection or a partially spelled word belongs to the visible text.
    const composing=editor.dirty || editor.selection || editor.pattern || editor.spelling!==undefined || editor.group!==undefined;
    if(sameDraft(cloud,state.draft,editor))editor.baseVersion=cloud.version;
    else if(cloud.editable && !composing)applyCloudDraft(editor,cloud);
    else editor.baseVersion??='empty';
    if(previous?.version!==cloud.version || beforeBase!==editor.baseVersion)renderHud();
  } catch(error) {
    editor.draftRetryAt=Date.now()+(error.retryAfterMs || 10000);
    editor.draftChanged=true;
  }
}

async function reviewEditorDraft(editor) {
  const active=()=>state.view===editor && editor.draftKey===draftKey();
  await loadView(async()=>{
    try{return await api(editor.draftPath);}
    catch(error){if(active())throw error;}
  },cloud=>{
    if(!cloud || !active())return;
    editor.cloud=cloud;
    forward({name:'reviewCloudDraft',cloud,local:state.draft,localReply:editor.reply,
      differs:!sameDraft(cloud,state.draft,editor)});
  },'Черновик');
}

async function syncEditorDraft(view,explicit=false) {
  if(!view.draftPath)return;
  const generation=state.generation;
  const saved=drafts.get(view.draftKey);
  const text=saved?.draft ?? state.draft;
  const customEmoji=saved?.customEmoji ?? view.customEmoji,mentions=saved?.mentions ?? view.mentions;
  const replyId=view.reply?.id || null;
  const quote=view.reply?.quote;
  await view.reading;
  if(generation!==state.generation)return;
  try {
    if(!view.cloud || !view.baseVersion)throw Error('Черновик остался в этом приложении. Telegram пока недоступен.');
    const cloud=await api(view.draftPath,{text,replyId,quote,version:view.baseVersion,customEmoji,mentions});
    if(generation!==state.generation)return;
    view.cloud=cloud;view.baseVersion=cloud.version;
    if(drafts.get(view.draftKey)===saved && saved?.draft===text) {
      if(saved.requestId)saved.version=cloud.version;
      else drafts.delete(view.draftKey);
      updateTabDrafts();
    }
    if(state.view===view && state.draft===text && sameRanges(view.customEmoji,customEmoji) && sameRanges(view.mentions,mentions) &&
        (view.reply?.id || null)===replyId && sameQuote(view.reply?.quote,quote)){view.dirty=false;renderHud();}
    if(explicit && state.view===view)showNotice(t('Черновик доступен на твоих устройствах.'),t('Сохранено в Telegram'));
  }catch(error){
    if(generation!==state.generation || state.view!==view)return;
    if(error.status===409){
      view.draftChecked=0;view.draftChanged=true;
      if(explicit)await reviewEditorDraft(view);
    }else if(explicit)showNotice(t(error.message),t('Черновик'));
  }
}

async function startVoice(dictation = false, range = null, reply = null) {
  let device;
  if(dictation && !guestMode){
    try { device=deviceDeepgram(state.account?.id); }
    catch { return showNotice(t('Не удалось прочитать личные настройки на телефоне.'),t('Диктовка')); }
  }
  if(dictation && (device?.active?device.mode:state.deepgramMode)==='off')return showNotice(t('Диктовка отключена. Включи распознавание речи на телефоне в разделе «Голос и ИИ».'),t('Диктовка'));
  const editor=state.view.name==='editor'?state.view:state.stack.findLast(v=>v.name==='editor');
  const personal=dictation && editor?.target==='personalPhrase';
  const field=dictation && editor?.target==='webText';
  const chatDraft=dictation && state.chatDirectory && ['message','quickReply'].includes(editor?.target);
  if(state.voice || state.busy || (dictation && (!editor?.dictation || editor.field?.closed)))return;
  if(chatDraft && (!state.peer?.canSend || state.topic?.closed))return;
  if(!dictation && (!state.peer?.canVoice || state.topic?.closed))return;
  const keyboard=(editor?.alphabet==='symbols'?editor.lastAlphabet:editor?.alphabet) || language();
  const speechPath=range?.fragment?'dictate?fragment=1':'dictate';
  const current = { personal, dictation, range, keyboard, language:dictationLanguage(state.speechPreference,keyboard),
    recipient:field ? editor.field.label || state.web?.host || t('Ввод на странице') :
      editor?.target==='digestName' ? t('Название подборки') : dictation && !chatDraft && !personal ? t('Ввести текст') : undefined,
    ...(dictation && {editor,generation:state.generation}),
    path:dictation ? (chatDraft ? scoped(speechPath) : '/api/'+speechPath) : scoped('voice'),
    deviceDictation:!!device?.active,owner:String(state.account?.id ?? ''),
    ...(!dictation && {requestId:deliveryId(),reply}),peer:state.active,recording:true,working:true,seconds:0 };
  state.voice = current;
  state.busy = true;
  forward({ name: 'voice' });
  try {
    await glasses.microphone.start();
    traceDevice('microphone','started');
    if(state.voice===current && current.recording && !dictation)noteTyping('voice');
  }
  catch (error) {
    if (state.voice === current && current.recording) { await cancelVoice(); showNotice(t(error.message), t('Микрофон')); }
  } finally { if(state.voice===current && current.recording){current.working=false;state.busy=false;renderHud();} }
}

async function recognizeDictation(current) {
  if(state.voice!==current || !current?.data || current.request)return;
  current.request=new AbortController();
  delete current.error;
  delete current.inputIssue;
  delete current.unrecognizedLanguage;
  current.working=state.busy=true;
  renderHud();
  try {
    const options={speechLanguage:current.language,signal:current.request.signal};
    const device = guestMode ? null : deviceDeepgram(state.account?.id);
    if(current.owner!==String(state.account?.id ?? '') || current.deviceDictation!==Boolean(device?.active) ||
        (device?.active && device.mode==='off'))throw Error(t('Настройки диктовки изменились. Запиши фразу ещё раз.'));
    traceDevice('dictation',current.deviceDictation?'direct-deepgram':'app-server');
    const result=current.deviceDictation
      ? await dictateOnDevice(current.data,{key:device.key,
        language:current.language,signal:options.signal,fragment:current.range?.fragment})
      : await api(current.path,current.data,options);
    traceDevice('dictation',result.noSpeech?'no-speech':'received');
    if(state.voice!==current)return;
    if(state.generation!==current.generation || state.active!==current.peer || !state.stack.includes(current.editor)){
      state.voice=null;state.busy=false;renderHud();return;
    }
    if(result.noSpeech){
      if(guestMode){
        current.inputIssue='Речь не обнаружена';
        current.unrecognizedLanguage=current.language;
        return;
      }
      state.voice=null;state.busy=false;
      returnToEditor();
      showNotice(t('Речь не обнаружена'),t('Диктовка'));
      return;
    }
    const {start,end}=current.range ?? {start:state.cursor,end:state.cursor};
    const insert=dictatedInsert(state.draft,start,end,result.text,current.range?.fragment?current.keyboard:undefined);
    changeDraft(insert,start,end);
    const editor=current.editor;
    editor.recognizedDraft=state.draft;
    if(['message','quickReply'].includes(editor.target)){
      // dictatedInsert may prepend a space or change initial case when replacing a selection.
      const textStart=start+(insert.startsWith(' ') ? 1 : 0);
      const insertedEnd=Math.min(start+insert.length,state.cursor);
      const words=editor.dictationReview?.text===state.draft
        ? editor.dictationReview.words.filter(r=>r.offset+r.length<=start || r.offset>=insertedEnd) : [];
      for(const hint of Array.isArray(result.reviewWords)?result.reviewWords:[]){
        const offset=textStart+hint.offset;
        if(Number.isSafeInteger(hint.offset) && hint.offset>=0 && Number.isSafeInteger(hint.length) && hint.length>0 &&
          offset+hint.length<=insertedEnd && state.draft.slice(offset,offset+hint.length)===result.text.slice(hint.offset,hint.offset+hint.length)){
          words.push({offset,length:hint.length});
        }
      }
      editor.dictationReview={text:state.draft,words:words.sort((a,b)=>a.offset-b.offset).slice(0,3)};
      editor.section='dictationReview';
    }
    state.voice=null;state.busy=false;
    returnToEditor();
  } catch(error) {
    if(state.voice===current)current.error=error.status ? error.message : 'Не удалось подключиться к серверу.';
  } finally {
    current.request=null;
    if(state.voice===current){current.working=false;state.busy=false;renderHud();}
  }
}

async function recordDictationAgain(){
  const current=state.voice;
  if(!current?.dictation || !current.inputIssue || current.working)return;
  await cancelVoice();
  if(state.generation===current.generation && (state.view===current.editor || state.stack.includes(current.editor)))await startVoice(true,current.range);
}

async function stopVoice(interrupted=false) {
  const current = state.voice;
  if (!current?.recording) return;
  current.recording = false;typing.stop();
  current.working=state.busy=true;
  renderHud();
  try {
    const data = await glasses.microphone.stop();
    traceDevice('microphone',interrupted?'interrupted':'stopped');
    if (state.voice !== current) return;
    if (!data || data.size < 16000) {
      if(guestMode && current.dictation){
        current.inputIssue=data?.size?'Запись короче половины секунды. Дождись начала записи и повтори фразу.':'Микрофон не передал звук. Проверь подключение и разрешение на запись.';
        return;
      }
      await cancelVoice();
      showNotice(t('Звук с очков не поступил или запись короче половины секунды.'), t('Микрофон'));
      return;
    }
    if (current.dictation) {
      current.seconds=Math.round(data.size/32000);
      if(guestMode){
        const bytes=new Uint8Array(await data.arrayBuffer());
        if(state.voice!==current)return;
        if(!bytes.some(byte=>byte!==0)){
          current.inputIssue='Микрофон передал тишину. Проверь выбранный микрофон и запиши фразу ещё раз.';
          return;
        }
      }
      current.data=data;
      if (!interrupted) await recognizeDictation(current);
      return;
    }
    voiceBlob = data;
    current.seconds = Math.max(1, Math.round(data.size / 32000));
  } catch (error) {
    if (state.voice === current) { await cancelVoice(); showNotice(t(error.message), t('Диктовка')); }
  } finally { if(state.voice===current){current.working=false;state.busy=false;renderHud();} }
}

async function cancelVoice() {
  if (!state.voice) return;
  typing.stop();
  state.voice.request?.abort();
  if(state.voice.working)state.busy=false;
  if(state.view.name==='speechLanguage' && state.stack.at(-1)?.name==='voice')state.view=state.stack.pop();
  state.voice = null;
  voiceBlob = null;
  if (state.view.name === 'voice') state.view = state.stack.pop() || rootView();
  await glasses.microphone.stop();
  renderHud();
}

function returnToEditor() {
  while (state.view.name !== 'editor' && state.stack.length) state.view = state.stack.pop();
  delete state.view.group;
  renderHud();
}

async function loadView(job, apply, title) {
  if (state.busy) return;
  const generation = state.generation;
  state.busy=true; renderHud();
  try { const result=await job(); if(generation===state.generation) apply(result); }
  catch(error){ if(generation===state.generation) showNotice(t(error.message),t(title)); }
  finally {state.busy=false;renderHud();}
}

async function refreshGifs(){
  const view=state.view,now=Date.now(),revision=gifRevision,instance=serverInstance;
  if(state.busy || view.pending || view.uncertain || now<view.retryAt)return;
  if(view.revision===revision && view.instance===instance && now-view.checked<60000)return;
  view.pending=true;
  try{
    const {gifs}=await api('/api/gifs');
    if(state.view!==view || state.busy || view.uncertain)return;
    const selected=view.gifs[view.index]?.id;
    const found=gifs.findIndex(g=>g.id===selected);
    const index=found>=0?found:Math.max(0,Math.min(view.index,gifs.length-1));
    Object.assign(view,{gifs,index,checked:now,revision,instance});
    if(selected!==gifs[index]?.id)view.requestId=deliveryId();
    renderHud();
  }catch(error){
    view.retryAt=Date.now()+(error.retryAfterMs || 10000);
  }finally{view.pending=false;}
}

async function refreshStickers(){
  const view=state.view;
  const picker=view.name==='stickers'?view:state.stack.at(-1);
  if(picker?.name!=='stickers' || state.busy || Date.now()<picker.retryAt)return;
  if(picker.instance===serverInstance && picker.revision===stickerRevision && Date.now()-picker.checked<60000)return;
  const {section,library}=picker,revision=stickerRevision,instance=serverInstance;
  try{
    const latest=await api('/api/stickers');
    const builtin=section==='recent' || section==='favorites';
    const exists=!builtin && latest.packs.some(p=>p.id===section);
    const pack=exists?await api('/api/stickers?pack='+encodeURIComponent(section)):null;
    if(state.view!==view || state.busy || picker.section!==section || picker.library!==library)return;
    Object.assign(picker,{library:latest,section:builtin || exists?section:'recent',packStickers:pack?.stickers,
      checked:Date.now(),revision,instance});
    if(view.name==='stickerConfirm')view.favorite=latest.favoriteIds.includes(view.sticker.id);
    renderHud();
  }catch(error){picker.retryAt=Date.now()+(error.retryAfterMs || 10000);}
}

async function refreshScheduled(view,explicit=false,force=false){
  if((view.pending && !force) || state.view!==view)return;
  const ticket=Symbol();
  view.pending=ticket;view.checked=Date.now();
  try{
    const {messages}=await api(scoped('scheduled'));
    if(view.pending===ticket){view.messages=messages;view.error=false;}
  }catch(error){
    if(view.pending===ticket){
      view.error=true;
      if(explicit && state.view===view)showNotice(t(error.message),t('Отложенные'));
    }
  }finally{
    if(view.pending===ticket){
      view.pending=null;view.loading=false;
      if(state.view===view)renderHud();
    }
  }
}

function applyScheduled(action,date){
  const {message}=state.view;
  void loadView(()=>api(scoped('scheduled'),{id:message.id,version:message.version,action,date}),()=>{
    while(state.stack.length && state.view.name!=='scheduled')state.view=state.stack.pop();
    if(state.view.name==='scheduled'){
      state.view.messages=state.view.messages.filter(m=>m.id!==message.id);
      state.view.loading=true;
      void refreshScheduled(state.view,true,true);
    }
  },'Отложенные');
}

function topicPage(path,cursor,unreadOnly,query) {
  const qs=new URLSearchParams(Object.entries(cursor || {}).map(([key,value])=>['offset_'+key,value]));
  if(query)qs.set('q',query);
  else if(unreadOnly)qs.set('unread','1');
  return api(path+'/topics?'+qs);
}
function filterTopics(query){
  Object.assign(state.view,{query,topics:[],next:null,focusTopic:null,pending:null,checked:0,retryAt:0,scanning:false,error:''});
  void fetchTopics();
}
async function fetchTopics(more=false) {
  const view=state.view;
  if(!topicViews.has(view.name) || view.pending)return;
  const generation=state.generation,path=chatPath(view.target?.id),previous=view.topics || [];
  const job=Symbol();
  const current=()=>state.view===view && state.generation===generation && view.pending===job;
  view.pending=job;renderHud();
  try{
    const list=new Map((more?previous:[]).map(t=>[t.id,t])),seen=new Set();
    const needed=more?list.size+1:Math.max(1,previous.length);
    let page=await topicPage(path,more?view.next:null,view.unreadOnly,view.query);
    while(current()){
      for(const topic of page.topics){
        if(view.name==='forwardTopics' && topic.closed)list.delete(topic.id);
        else list.set(topic.id,topic);
      }
      // An entire page of closed topics can precede a writable destination.
      if(!page.next || list.size>=needed || seen.has(page.next.topic) || page.scanning)break;
      seen.add(page.next.topic);
      page=await topicPage(path,page.next,view.unreadOnly,view.query);
    }
    if(!current())return;
    Object.assign(view,{topics:[...list.values()],next:page.next});
    view.scanning=!!page.scanning;
    view.retryAt=page.retryAfterMs?Date.now()+page.retryAfterMs:0;
    view.error='';view.checked=Date.now();
  }catch(error){
    if(current()){
      view.error=t(error.message);view.retryAt=Date.now()+(error.retryAfterMs || (error.status===429?60000:8000));
      if(error.status===401)void boot();
    }
  }finally{
    if(view.pending===job){delete view.pending;if(state.view===view)renderHud();}
  }
}

function applyCurrentTopic(topic, fresh) {
  if (state.topic !== topic) return;
  if (fresh) Object.assign(topic, fresh, {unavailable:false});
  else Object.assign(topic, {closed:true, canManage:false, unavailable:true});
  renderHud();
}

function openAlbum(item,rows=state.view.messages || state.messages) {
  forward({...item, members:albumMembers(rows,item.albumId)});
  void refreshAlbum(state.view,true);
}

function stopGalleryRequest(view){
  if(view.name!=='sharedMedia')return;
  const list=view.lists[view.mode];
  list.request?.abort();
  list.request=null;
  list.advance=false;
}

function openGallery(mode){
  if(!['photos','gifs'].includes(mode))return;
  let view=state.view;
  if(view.name==='sharedMedia'){
    if(view.mode!==mode){
      stopGalleryRequest(view);
      view.mode=mode;
      view.lists[mode]??=createGalleryList(mode);
    }
  }else{
    forward({name:'sharedMedia',mode,lists:{[mode]:createGalleryList(mode)}});
    view=state.view;
  }
  const list=view.lists[mode];
  activateGalleryTab(list,mode);
  if(!list.messages.length || list.error)void loadGallery(view);
  renderHud();
}

async function loadGallery(view){
  const mode=view.mode,list=view.lists[mode];
  if(list.request || list.next===null || Date.now()<(list.retryAt || 0))return;
  const request=new AbortController(),generation=state.generation,path=scoped('find?mode='+mode);
  const current=()=>state.view===view && view.mode===mode && generation===state.generation && list.request===request;
  list.request=request;
  list.error=false;
  renderHud();
  try{
    do{
      const result=await api(path+'&before='+list.next,undefined,{signal:request.signal});
      if(!current())return;
      // A filtered page can advance Telegram's cursor without adding a visible tile.
      if(appendGalleryPage(list,result))break;
    }while(list.next!==null && (!list.messages.length || nearGalleryEnd(list)));
  }catch(error){
    if(current()){
      list.error=true;
      list.advance=false;
      list.retryAt=Date.now()+(error.retryAfterMs || (error.status===429?60000:0));
    }
  }finally{
    if(list.request===request){
      list.request=null;
      if(state.view===view && view.mode===mode && generation===state.generation)renderHud();
    }
  }
}

async function refreshAlbum(view, changed) {
  const now=Date.now();
  if(view.pending || now<(view.retryAt || 0) || now-(view.checkedAt || 0)<(changed?5000:30000))return;
  view.pending=true;view.checkedAt=now;
  const selected=view.id;
  const anchors=[selected,...view.members.map(m=>m.id).filter(id=>id!==selected)];
  try{
    let messages=[];
    for(const id of anchors){
      if(view!==state.view)return;
      try{
        const data=await api(scoped('album?id='+id+'&group='+encodeURIComponent(view.albumId)));
        if(!Array.isArray(data.messages))return;
        messages=albumMembers(data.messages,view.albumId);break;
      }catch(error){if(error.status!==404)throw error;}
    }
    if(view!==state.view)return;
    if(view.name==='albumSelection'){
      view.selected=new Set(messages.filter(m=>canForwardMessage(m) && view.selected.has(m.id)).map(m=>m.id));
    }else if(!messages.some(m=>m.id===view.id) && messages.length){
      const index=Math.max(0,view.members.findIndex(m=>m.id===view.id));
      Object.assign(view,{id:messages[Math.min(index,messages.length-1)].id,resumeTime:0,sound:false,playerPath:null});
    }
    view.members=messages;renderHud();
  }catch(error){
    view.retryAt=now+(error.status===429?60000:8000);
  }finally{view.pending=false;}
}

async function refreshCurrentTopic(changed) {
  const topic=state.topic;
  if(!topic || state.busy || !['feed','reply','editor','commands','topicStatus','messageActions','voice','pickAttachment','attachment','stickers','stickerConfirm','savedGifs'].includes(state.view.name))return;
  const now=Date.now();
  if(now<(topic.retryAt || 0) || now-(topic.checkedAt || 0)<(changed?5000:30000))return;
  const check=Symbol();topic.check=check;topic.checkedAt=now;
  try{
    const {topic:fresh}=await api(chatPath()+'/topics?id='+topic.id);
    if(topic.check===check && fresh!==undefined)applyCurrentTopic(topic,fresh);
  }catch(error){
    if(error.status===401)throw error;
    topic.retryAt=now+(error.status===429?60000:8000);
  }
}

function tagCatalogPath(source){return scoped('saved-tags'+(source?'?source='+encodeURIComponent(source.id):''));}
async function refreshTagNames(){
  if(state.peer?.kind!=='saved' || Date.now()-(state.savedNamesAt || 0)<60000)return;
  const owner=state.peer.id,generation=state.generation;state.savedNamesAt=Date.now();
  const result=await api(tagCatalogPath());
  if(state.generation===generation && state.peer?.id===owner){state.savedTagNames=new Map(result.options.map(o=>[o.key,o]));renderHud();}
}

function openTagFilter(source,key){
  const origin=state.view;
  void loadView(()=>api(tagCatalogPath(source)),result=>{
    if(origin!==state.view)return;
    const filter={name:'savedFilter',...result,source,text:'',previous:key?[key]:[],checked:Date.now()};
    forward(filter);
  },'Метки');
}
function findTagged(filter){
  const names=filter.previous.map(k=>{const tag=filter.options.find(t=>t.key===k);return tag?.title || tag?.emoji || k;});
  const view={name:'messageResults',mode:'savedSearch',source:filter.source,text:filter.text,tags:[...filter.previous],query:[...names,filter.text].filter(Boolean).join(' · ')};
  return readSavedPage(view);
}
function savedSourcePath(view,cursor){
  if(view.name==='savedSources')return scoped('saved-sources?'+new URLSearchParams(cursor?.unpinned?{unpinned:'1'}:cursor || {}));
  const params=new URLSearchParams({before:String(cursor || 0)});
  if(view.source)params.set('source',view.source.id);
  if(view.text)params.set('q',view.text);
  for(const tag of view.tags || [])params.append('tag',tag);
  return scoped('saved-history?'+params);
}

async function readSavedPage(view,more=false){
  const previous=state.view;
  await loadView(()=>api(savedSourcePath(view,more?view.next:null)),result=>{
    if(state.view!==previous)return;
    const key=view.name==='savedSources'?'sources':'messages';
    const rows=new Map([...(more?view[key]:[]),...result[key]].map(row=>[row.id,row]));
    Object.assign(view,{[key]:[...rows.values()],next:result.next,checked:Date.now()});
    if(!more)forward(view);
  },'Избранное');
}

async function refreshSaved(view,changed){
  if(state.busy || view.refreshing || Date.now()-view.checked<(changed?12000:60000))return;
  const key=view.name==='savedSources'?'sources':'messages',original=view[key],generation=state.generation;
  view.refreshing=true;view.checked=Date.now();
  try{
    const rows=new Map(),seen=new Set();let next=null;
    do{
      const page=await api(savedSourcePath(view,next));
      if(state.view!==view || view[key]!==original || state.generation!==generation || state.busy)return;
      for(const row of page[key])rows.set(row.id,row);
      const previous=JSON.stringify(next);seen.add(previous);next=page.next;
    }while(next && rows.size<original.length && !seen.has(JSON.stringify(next)));
    view[key]=[...rows.values()];view.next=next;
    if(view.selected){
      for(const id of view.selected.keys()){
        if(rows.has(id))view.selected.set(id,rows.get(id));
        else view.selected.delete(id);
      }
    }
    renderHud();
  }finally{view.refreshing=false;}
}

async function readPostSummary(id,showSummary=false){
  const view=state.view,epoch=state.chatEpoch,account=state.generation,locale=language();
  if(!['feed','historyWindow'].includes(view.name) || !state.chatDirectory || state.peer?.kind!=='channel' || state.peer.protectedContent)return;
  const source=()=>(view.name==='historyWindow'?view.messages:state.messages).find(message=>message.id===id);
  const message=source();
  if(!message?.canSummarize)return;
  const cached=view.postBrief;
  function display(focus=true){
    renderHud();
    if(focus)glasses.focusChatControl(id+':post-summary');
  }
  if(postSummaryMatches(cached,message,locale)){
    if(cached.request)return;
    if(cached.text){cached.expanded=showSummary || !cached.expanded;display();return;}
  }
  cached?.request?.abort();
  const request=new AbortController();
  const brief={id,sourceText:message.text,editDate:message.editDate ?? null,language:locale,request};
  view.postBrief=brief;
  renderHud();
  const current=()=>!request.signal.aborted && state.view===view && view.postBrief===brief && epoch===state.chatEpoch &&
    account===state.generation && postSummaryMatches(brief,source(),language());
  try{
    const result=await api(scoped('post-summary'),{id,editDate:brief.editDate,language:locale},{signal:request.signal});
    if(!current())return;
    if(result?.id!==id || result.editDate!==brief.editDate || !result.text?.trim())throw Error(t('Обнови публикацию и попробуй ещё раз.'));
    brief.text=result.text;brief.expanded=true;
  }catch(error){
    if(current())showNotice(t(error.message),t('AI-резюме Telegram'));
  }finally{
    delete brief.request;
    if(current() && !state.notice)display(!!glasses.visibleMessagePosition(id));
    else if(state.view===view && view.postBrief===brief)renderHud();
  }
}

function syncDigestViews(catalog){
  for(const view of [...state.stack,state.view]){
    if(['digests','digestChoose'].includes(view.name))view.catalog=catalog;
    if(!['digest','digestManage'].includes(view.name))continue;
    const list=catalog.lists.find(l=>l.listId===view.config.listId);
    if(!list)continue;
    view.config={...list,canSchedule:catalog.canSchedule};
    if(view.name==='digest')view.rows=list.chats.map(chat=>view.rows.find(r=>r.id===chat.id) || {...chat,unavailable:true});
  }
  if(state.profile?.id)state.profile.digestSelected=catalog.lists.some(l=>l.chats.some(chat=>chat.id===state.profile.id));
}

function digestRequest(body,apply){
  const origin=state.view;
  return loadView(()=>api('/api/digest',body),data=>{
    syncDigestViews(data);
    if(state.view===origin)apply?.(data);
  },'Дайджесты');
}

function openDigestList(id){
  const origin=state.view;
  void loadView(async()=>{
    const config=await api('/api/digest?listId='+encodeURIComponent(id));
    let rows=config.chats.map(chat=>({...chat,unavailable:true}));
    try{({rows}=await api('/api/digest',{action:'preview',listId:id}));}
    catch(error){if(error.status===401 || error.status===404)throw error;}
    return {config,rows};
  },data=>{if(state.view===origin)forward({name:'digest',...data,checked:Date.now()});},'Дайджесты');
}

function openCatchUp({quickChat,digestList}={}){
  const owner=state.account?.id;
  const periodKey=owner && storageKey+':period:'+owner+':'+(digestList?'list:'+digestList.id:'chat');
  let saved=sessionSummarySettings.get(periodKey);
  if(periodKey && saved===undefined){
    try{saved=JSON.parse(localStorage.getItem(periodKey));}catch{/* Storage can be unavailable. */}
  }
  // Earlier versions stored only the number of minutes.
  const storedMinutes=typeof saved==='number'?saved:saved?.minutes;
  const lastMinutes=validCatchUpMinutes(storedMinutes)?storedMinutes:undefined;
  const detail=summaryDetails.includes(saved?.detail)?saved.detail:defaultSummaryDetail;
  const minutes=lastMinutes ?? (digestList?1440:60);
  forward({name:'catchUp',screen:'review',minutes,lastMinutes,detail,periodKey,quickChat,digestList},{replace:state.view.name==='dialogActions'});
  void readCatchUp();
}

async function readCatchUp(confirm=false){
  const view=state.view;
  if(view.name!=='catchUp' || view.loading || !validCatchUpMinutes(view.minutes))return;
  const review=view.result;
  if(confirm && (view.screen!=='review' || review?.status!=='confirm' || !review.confirmation))return;
  const request=new AbortController(),epoch=state.chatEpoch,account=state.generation,locale=language();
  const zone=confirm?view.zone:Intl.DateTimeFormat().resolvedOptions().timeZone;
  Object.assign(view,{request,locale,zone,page:0,focus:undefined,result:null,error:null,summaryAttempt:null,retryAt:0,needsReview:false,loading:true,screen:confirm?'result':'review'});
  renderHud();
  const current=()=>state.view===view && view.request===request && !request.signal.aborted &&
    state.chatEpoch===epoch && state.generation===account && language()===locale;
  try{
    const input={minutes:view.minutes,detail:view.detail ?? defaultSummaryDetail,language:locale,zone};
    if(confirm){
      const attestation=guestMode?guestAttestation:view.digestList?digestAttestation:review.channel?channelCatchUpAttestation:catchUpAttestation;
      Object.assign(input,{confirmation:review.confirmation,attestation});
      if(view.periodKey){
        view.lastMinutes=view.minutes;
        const settings={minutes:view.minutes,detail:input.detail};
        try{
          localStorage.setItem(view.periodKey,JSON.stringify(settings));
          sessionSummarySettings.delete(view.periodKey);
        }catch{sessionSummarySettings.set(view.periodKey,settings);}
      }
    }
    const {quickChat,digestList}=view;
    let path;
    if(digestList){
      path='/api/digest';
      Object.assign(input,{action:'report',listId:digestList.id});
    }else path=quickChat?scoped('catch-up',quickChat.chat.id,quickChat.topic ?? null):scoped('catch-up');
    const onProgress=confirm?progress=>{
      if(!current() || !Number.isInteger(progress?.attempt) || !Number.isInteger(progress.total) ||
        progress.attempt<1 || progress.attempt>progress.total || progress.attempt===view.summaryAttempt?.attempt)return;
      view.summaryAttempt=progress;
      renderHud();
    }:undefined;
    if(localPreview && confirm && !digestList)traceDevice('summary','openrouter-confirmed');
    const result=await api(path,input,{signal:request.signal,onProgress});
    if(localPreview && confirm && !digestList && result.status==='ready')traceDevice('summary','received');
    if(current()){
      if(quickChat && !quickChat.topic && result.status==='topic'){
        forward({name:'digestTopics',target:quickChat.chat},{replace:true});void fetchTopics();return;
      }
      view.result=result;
      if(result.retryAfter)view.retryAt=Date.now()+result.retryAfter*1000;
      if(result.status==='confirm')view.screen='review';
      else if(view.digestList || ['empty','noText'].includes(result.status))view.screen='result';
    }
  }catch(error){
    if(current()){
      if(error.status===403)view.result={status:'restricted',reason:error.message};
      else view.error=error instanceof TypeError?'Не удалось подключиться к серверу. Проверь соединение и повтори.':error.message;
      if(error.retryAfterMs)view.retryAt=Date.now()+error.retryAfterMs;
    }
  }finally{
    if(current()){view.loading=false;delete view.request;renderHud();}
  }
}

function resetCatchUpLanguage(){
  for(const view of [state.view,...state.stack]){
    if(view.name!=='catchUp' || !view.locale || view.locale===language())continue;
    view.request?.abort();
    Object.assign(view,{request:null,locale:language(),screen:'review',page:0,loading:false,result:null,error:null,needsReview:true});
  }
  if(state.view.name==='catchUp' && state.view.needsReview)void readCatchUp();
}

async function readReactionAuthors(view,more=false) {
  const initial=view.items;
  const reactions=new Map();
  const include=row=>reactions.set(row.id+'/'+row.key,row);
  if(more)initial.forEach(include);
  const request=Symbol();
  view.request=request;
  let next=more?view.next:null,pages=more?view.pages:0;
  const seen=new Set(more?view.offsets:[]);
  try{
    const base=scoped('reaction?view=authors&id='+view.id);
    do{
      seen.add(next);
      const page=await api(next?base+'&offset='+encodeURIComponent(next):base);
      if(state.view!==view || view.request!==request)return;
      page.items.forEach(include);
      pages++;
      next=reactions.size>=page.total || seen.has(page.next)?null:page.next;
    }while(next && !more && pages<view.pages);
    const items=[...reactions.values()];
    if(more){
      const known=new Set(initial.map(person=>person.id));
      view.focus=items.find(person=>!known.has(person.id))?.id || items.at(-1)?.id;
    }
    Object.assign(view,{items,next,pages,offsets:[...seen],error:'',retryAt:0,checked:Date.now()});
  }catch(error){
    if(state.view!==view || view.request!==request)return;
    if(error.status===403 || error.status===404){
      Object.assign(view,{items:[],next:null,pages:1,unavailable:true,error:error.message});
      updateHistoryMessage(view.id,{canSeeReactors:false});
    }else{
      view.error=error.message;view.retryAt=Date.now()+(error.retryAfterMs || 5000);
    }
  }finally{if(view.request===request)view.loading=false;}
}

async function messageResults(mode, query='', previous=null) {
  const origin=state.view;
  const qs=new URLSearchParams({mode,q:query,before:String(previous?.next || 0)});
  const pinRevision=lastPinRevision,contentRevision=serverRevision;
  await loadView(()=>api(scoped('find?'+qs)),result=>{
    if(state.view!==origin || (previous && previous!==origin))return;
    if(previous) {
      const unique=new Map([...previous.messages,...result.messages].map(m=>[m.id,m]));
      Object.assign(previous,{messages:[...unique.values()],next:result.next});
    } else forward({name:'messageResults',mode,query,...result,checked:Date.now(),pinRevision,contentRevision});
  },'Переписка');
}

function loadPinnedList(view){
  if(!view){
    const origin=[...state.stack,state.view].findLast(v=>v.name==='feed' || v.name==='historyWindow');
    const id=origin?.fromPin && !origin.scrolledFromPin ? origin.target : origin?.pinListAnchorId || origin?.firstVisibleId || origin?.target;
    const anchor=id && {id,date:(origin?.messages || state.messages).find(m=>m.id===id)?.date};
    let returnChatControl=origin===state.view ? origin.pinListReturnControl : null;
    // The list button sits on the banner. Back resumes cycling a pin or reading the feed.
    if(returnChatControl==='pin:list')returnChatControl=origin.fromPin && !origin.scrolledFromPin ? 'pin:open' : null;
    forward({name:'messageResults',mode:'pins',query:'',messages:[],initialLoad:true,checked:0,anchor,returnChatControl});
    view=state.view;
  }else{
    if(view.rateLimited && Date.now()<view.retryAt){showNotice(view.loadError,t('Закреплённые'));return;}
    view.retryAt=0;view.loadError='';renderHud();
  }
  // A user can go back to the conversation while the first page is in flight.
  void refreshResultList(view).catch(error=>{if(error.status===401)void boot();});
}

async function refreshResultList(view) {
  if(view.refreshing || state.busy || Date.now()<(view.retryAt || 0))return;
  const revision=lastPinRevision, contentRevision=serverRevision;
  if(view.pinRevision===revision && Date.now()-view.checked<(view.contentRevision===contentRevision?60000:6000))return;
  const initial=view.messages, generation=state.generation;
  const oldest=initial.at(-1)?.id;
  const openingPins=view.mode==='pins' && (view.initialLoad || !initial.length);
  const anchor=openingPins ? view.anchor : null;
  view.refreshing=true;
  try{
    const rows=new Map(), seen=new Set();
    let cursor=0, result;
    do {
      result=await api(scoped('find?mode='+view.mode+'&before='+cursor));
      if(state.view!==view || generation!==state.generation || view.messages!==initial || state.busy)return;
      for(const m of result.messages)rows.set(m.id,m);
      seen.add(cursor);cursor=result.next;
    }while(cursor && !seen.has(cursor) && (rows.size<initial.length || cursor>oldest || (anchor && cursor>=anchor.id)));
    const messages=[...rows.values()];
    if(openingPins)view.focusId=nearestPinnedId(messages,anchor);
    Object.assign(view,{messages,next:cursor,checked:Date.now(),pinRevision:revision,contentRevision,initialLoad:false,loadError:''});
    if(view.selected)for(const id of view.selected.keys()){
      if(rows.has(id))view.selected.set(id,rows.get(id));else view.selected.delete(id);
    }
    renderHud();
    if(view.mode==='pins' && view.next)void refreshPinned();
  }catch(error){
    if(state.view!==view || generation!==state.generation)return;
    view.rateLimited=error.status===429;
    view.retryAt=Date.now()+(error.retryAfterMs || (view.rateLimited ? 60000 : 8000));
    if(view.initialLoad){
      view.loadError=view.rateLimited?error.message:t('Не удалось загрузить закрепы.');
      renderHud();
    }
    if(error.status===401)throw error;
  }finally{view.refreshing=false;}
}

async function loadRecipients(view,query='',limit=32,folder=view.folder || 'all',messages=view.messages) {
  const params=new URLSearchParams({folder,q:query,limit:String(limit),recipients:'1'});
  await loadView(()=>api('/api/chats?'+params),result=>{
    if(state.view!==view)return;
    const picker={name:'forwardPicker',messages,query,limit,folder:result.folder,folders:result.folders,
      chats:result.chats,more:result.more,focusId:view.folder===result.folder && view.query===query?view.focusId:null};
    if(view.name==='forwardPicker')Object.assign(view,picker);else forward(picker);
  },'Получатели');
}

function chooseRecipient(target,topic) {
  const messages=[...state.view.messages].sort((a,b)=>a.id-b.id);
  forward({name:'forwardSettings',messages,target,topic,requestId:crypto.randomUUID(),
    hideAuthor:false,hideCaption:false,silent:false});
}

let enqueueWeb;
function openWeb(frame, miniApp) {
  if (!frame?.id || frame.closed) throw Error(t('Мини-приложение закрылось при запуске.'));
  miniApp ||= frame.mini === true;
  const returnLabel={chats:'К чатам',profile:'В профиль'}[state.view.name] || 'Вернуться в чат';
  state.web={...frame,focused:miniApp,returnLabel};
  enqueueWeb = webInput((action, input) => executeWeb(frame.id, action, input));
  forward({name:'web'});
  if (miniApp) void webAct('next');
}
function webAct(action, input) {
  if (!['zoom','appearance'].includes(action) || !state.web || !enqueueWeb) return enqueueWeb?.(action, input);
  const web=state.web;
  web.pendingLayout=(web.pendingLayout || 0)+1;
  renderHud();
  return enqueueWeb(action,input).finally(()=>{
    web.pendingLayout--;
    if(state.web===web)renderHud();
  });
}
function webFieldIssue(result){
  if(result.issue==='closed')return t('Страница закрылась. Правку можно скопировать.');
  return t(result.issue==='long'?'Текст слишком длинный для этого поля.':'Поле на странице изменилось. Открой его ещё раз.');
}
async function openWebField(){
  const web=state.web,origin=state.view;
  if(origin.name!=='web' || !web?.fieldKey)return;
  await loadView(()=>webAct('beginField',{token:web.fieldKey}),field=>{
    if(state.view!==origin || state.web!==web || !field)return;
    if(field.issue){showNotice(webFieldIssue(field),t('Ввод на странице'));return;}
    const returnDraft={draft:state.draft,cursor:state.cursor};
    state.draft=field.text;state.cursor=field.selection?.start ?? field.cursor;
    forward({name:'editor',target:'webText',field,selection:field.selection,returnDraft,alphabet:language(),lastFieldCheck:Date.now()});
  },t('Ввод на странице'));
}
async function executeWeb(id, action, input) {
  if (state.web?.id !== id) return;
  try {
    const result=await api('/api/browser',{id,action,...input});
    if(state.web?.id!==id) return;
    if(result.closed)return closeWebPage();
    if(action==='fieldActive')return;
    const {fieldResult,...frame}=result;
    Object.assign(state.web,frame);
    if((result.popup || !['frame','zoom','appearance'].includes(action)) && state.view.name==='webMenu') state.view=state.stack.pop();
    renderHud();
    return fieldResult;
  } catch(error) {
    if(state.web?.id!==id)return;
    if(error.status===409)return closeWebPage();
    if(['beginField','commitField','cancelField','fieldActive'].includes(action))throw error;
    if(state.web?.id===id){leaveWeb();showNotice(t(error.message),t('Браузер'));}
  }
}
function currentWebEditor(){
  if(!state.web)return;
  if(state.view.name==='editor' && state.view.target==='webText')return state.view;
  return state.stack.findLast(view=>view.name==='editor' && view.target==='webText');
}
function closeWebPage(){
  const view=currentWebEditor();
  if(view){
    state.web.closed=true;
    view.field.closed=true;
    const issue={issue:'closed'};
    if(state.view===view)showNotice(webFieldIssue(issue),t('Ввод на странице'));
    return issue;
  }
  leaveWeb();
}
function leaveWeb(){
  if(state.view.name==='editor' && state.view.target==='webText'){
    Object.assign(state,state.view.returnDraft);
    state.view=state.stack.pop() || rootView();
  }
  enqueueWeb=null;
  state.web=null;
  while(['web','webMenu'].includes(state.view.name)) state.view=state.stack.pop() || rootView();
  renderHud();
  if (state.view.name==='chats') void refreshList();
  if (guestMode && state.view.name==='feed') void refresh({force:true});
}

let audioRequest, audioUrl, lastTranscriptKey;
const phoneAudio=$('#note-player'),phoneVideo=$('#phone-video');
let player=phoneAudio;
const playedRequests=new Map();

function messageWithAudio(id,key) {
  for(const rows of [state.view.messages,...state.stack.slice().reverse().map(v=>v.messages),state.messages,state.older]){
    const message=rows?.find(m=>m.id===id && m.audio?.key===key);
    if(message)return message;
  }
}

async function reportAudioPlayback(message){
  if(message.out || !message.audio?.unread)return;
  const {id,audio}=message, path=scoped('audio/'+id+'/'+audio.key+'/played');
  const previous=playedRequests.get(path);
  if(previous && previous.retryAt>Date.now())return;
  const operation={retryAt:Infinity,attempt:(previous?.attempt || 0)+1};playedRequests.set(path,operation);
  try{
    const result=await api(path,{});
    if(playedRequests.get(path)!==operation || !result.played)return;
    state.playedNotes.add(id+':'+audio.key);
    for(const rows of [state.view.messages,...state.stack.map(v=>v.messages),state.messages,state.older]){
      const m=rows?.find(m=>m.id===id && m.audio?.key===audio.key);
      if(m)m.audio={...m.audio,unread:false};
    }
    renderHud();
  }catch(error){
    if(transientConnection(error)){
      const delay=Math.max(5000*operation.attempt,error.retryAfterMs || 0);
      operation.retryAt=Date.now()+delay;
      if(operation.attempt<3)operation.timer=setTimeout(()=>{
        if(playedRequests.get(path)===operation)void reportAudioPlayback(message);
      },delay);
    }
  }
}

function currentPlayback(){
  return audioUrl && player.currentSrc===audioUrl ? state.notePlayback : null;
}

function openSeek(target){
  let position, label, waveform;
  if(target.path){
    if(target.path!==state.view.playerPath)return;
    position=glasses.mediaPosition(target.path);
    label=state.peer?.name;
  }else{
    const playback=currentPlayback();
    const source=messageWithAudio(target.id,target.key);
    if(!source || playback?.id!==target.id || playback.key!==target.key)return;
    position={time:player.currentTime,duration:player.duration};
    label=source.sender || state.peer?.name;
    waveform=source.audio.waveform;
  }
  const duration=position?.duration;
  if(!Number.isFinite(duration) || duration<=0){showNotice(t('Запись ещё загружается.'),t('Перемотка'));return;}
  state.view.seek={...target,label,waveform,at:Math.min(duration,Math.floor(position.time)),duration,
    step:duration<30?1:duration<=300?5:15};
  renderHud();
}

function finishSeek(apply){
  const seek=state.view.seek;
  if(!seek)return;
  if(apply && seek.path)glasses.seekMedia(seek.path,seek.at);
  if(apply && !seek.path){
    const p=currentPlayback();
    if(p?.id===seek.id && p.key===seek.key && Number.isFinite(player.duration)){
      player.currentTime=Math.min(player.duration,seek.at);
    }
  }
  delete state.view.seek;
  renderHud();
  if(!seek.path)glasses.focusChatControl(seek.id+':seek');
}

function syncPlayback(){
  const p=currentPlayback();if(!p)return;
  const seconds=Math.floor(player.currentTime);
  // A quick pause in WebKit can precede its first reported played range.
  const started=player.played.length>0 || p.status==='playing' || p.status==='paused';
  const status=player.ended?'ended':player.paused?(started?'paused':'ready'):'playing';
  if(!player.seeking && player.played.length && player.currentTime>0 && (status==='ended' || status==='playing')){
    const message=messageWithAudio(p.id,p.key);
    if(message)void reportAudioPlayback(message);
  }
  if(p.seconds===seconds && p.status===status && p.rate===player.playbackRate)return;
  p.seconds=seconds;p.status=status;p.rate=player.playbackRate;
  $('#playback-status').textContent=status==='playing' ? t(player===phoneVideo?'Видео воспроизводится на телефоне.':'Воспроизводится через аудиовыход телефона.') :
    status==='paused' ? t('Пауза') : '';
  renderHud();
}
function closePlayback(){
  if(state.view.seek && !state.view.seek.path)delete state.view.seek;
  audioRequest?.abort();audioRequest=null;
  const previousUrl=audioUrl;audioUrl=null;state.notePlayback=null;
  player.pause();player.removeAttribute('src');player.load();
  if(previousUrl)URL.revokeObjectURL(previousUrl);
  $('#phone-playback').hidden=true;
}
function clearAudioNotes(){
  closePlayback();
  for(const request of playedRequests.values())clearTimeout(request.timer);
  playedRequests.clear();state.playedNotes=new Set();
  for(const record of state.transcripts?.values() || [])record.controller?.abort();
  state.transcripts=new Map();
  lastTranscriptKey=null;
}
$('#stop-playback').onclick=()=>{closePlayback();renderHud();};
for(const element of [phoneAudio,phoneVideo]){
  element.onplaying=element.ontimeupdate=element.onpause=element.onended=element.onratechange=()=>{
    if(element===player)syncPlayback();
  };
  element.onerror=()=>{
    if(element===player && audioUrl && element.src===audioUrl && element.error && element.error.code!==1){
      closePlayback();showNotice(t('Телефон не может воспроизвести этот формат.'),t('Запись'));
    }
  };
}
function openDocument(id,key){
  if(!state.chatDirectory || !['feed','historyWindow'].includes(state.view.name))return;
  const source=(state.view.name==='historyWindow'?state.view.messages:[...state.older,...state.messages]).find(m=>m.id===id);
  const file=source?.attachment;
  if(source?.expiring || source?.mediaSpoiler || !file?.reader || file.reader.key!==key)return;
  const path=scoped('media/'+id+'/'+key+'?document=1'),authorization='Bearer '+token;
  forward({name:'document',id,generation:state.generation,title:file.name || (file.reader.kind==='pdf'?'PDF':t('Текстовый файл')),
    kind:file.reader.kind,status:'loading',page:1,count:0,zoom:1,x:0,y:0,axis:'y',tools:false});
  openedDocument=documentSession(state.view,file,signal=>fetchAPI(path,{signal,headers:{Authorization:authorization},cache:'no-store'}),renderHud);
  void openedDocument.load();
}

async function audioAction(action,id,expectedKey){
  const source=(state.view.name==='historyWindow'?state.view.messages:state.messages).find(m=>m.id===id);
  const transcribing=action==='readAudio';
  const note=transcribing ? source?.audio : phonePlaybackMedia(source,state.revealedSpoilers?.has(id));
  if(!note || expectedKey!=null && expectedKey!==note.key || !state.chatDirectory)return;
  const generation=state.generation;
  if(transcribing){
    const url=scoped('audio/'+id+'/'+note.key+'/transcribe?pending=1');
    const key=id+':'+note.key;
    const old=state.transcripts.get(key);
    if(old?.loading)return;
    lastTranscriptKey=key;
    if(old?.text || old?.noSpeech){
      old.expanded=!old.expanded;renderHud();
      if(old.expanded)glasses.revealTranscript(id);
      else glasses.revealMessage(id);
      return;
    }
    const controller=new AbortController(),origin=state.view;
    const place=glasses.visibleMessagePosition(id);
    const record={loading:true,controller};
    const stillHere=()=>{
      const current=glasses.visibleMessagePosition(id);
      return lastTranscriptKey===key && state.view===origin && !!place && !!current &&
        place.offset===current.offset && place.selected===current.selected;
    };
    const onTranscriptProgress=partial=>{
      if(controller.signal.aborted || generation!==state.generation || state.transcripts.get(key)!==record ||
          !partial || record.partial===partial || state.view!==origin)return;
      const first=!record.partial;
      if(first ? !stillHere() : !glasses.visibleMessagePosition(id))return;
      record.partial=partial;
      renderHud();
      if(first)glasses.revealTranscript(id);
    };
    state.transcripts.set(key,record);renderHud();
    try {
      const result=await api(url,{}, {signal:controller.signal,onProgress:onTranscriptProgress});
      if(controller.signal.aborted || generation!==state.generation || state.transcripts.get(key)!==record)return;
      if(result?.pending){state.transcripts.set(key,{pending:true,partial:record.partial});renderHud();return;}
      const text=typeof result?.text==='string' ? result.text.trim() : '';
      const noSpeech=result?.noSpeech===true;
      if(!text && !noSpeech)throw Error('Сервис распознавания временно недоступен.');
      const reveal=!record.partial && stillHere();
      state.transcripts.set(key,{text,noSpeech,provider:result.provider,expanded:!!record.partial || reveal});renderHud();
      if(reveal)glasses.revealTranscript(id);
    } catch(e){
      if(!controller.signal.aborted && generation===state.generation && state.transcripts.get(key)===record){
        state.transcripts.set(key,{partial:record.partial,error:e instanceof TypeError?'Не удалось подключиться к серверу.':e.message});renderHud();
      }
    }
    return;
  }
  const same=state.notePlayback?.id===id && state.notePlayback.key===note.key;
  if(same && state.notePlayback.status==='loading')return;
  if(same && !player.paused){player.pause();syncPlayback();return;}
  if(!same || !audioUrl){
    closePlayback();const controller=new AbortController();audioRequest=controller;
    const video=note.kind==='round' || note.kind==='video';
    player=video?phoneVideo:phoneAudio;phoneVideo.hidden=!video;phoneAudio.hidden=video;
    const label=source.attachment?.name || t(({round:'Видеокружок',voice:'Голосовое',video:'Видео',audio:'Аудио'})[note.kind]);
    state.notePlayback={id,key:note.key,status:'loading',seconds:0,rate:player.defaultPlaybackRate};renderHud();
    $('#playback-title').textContent=[label,state.peer?.name].filter(Boolean).join(' · ');
    $('#playback-status').textContent=t('Загружаем файл…');$('#phone-playback').hidden=false;
    const url=note.kind==='voice' ? scoped('audio/'+id+'/'+note.key+'/listen') :
      scoped('media/'+id+'/'+note.key+'?play=1'+(source.mediaSpoiler?'&reveal=1':''));
    try {
      const result=await fetchAPI(url,{headers:{Authorization:'Bearer '+token},signal:controller.signal,cache:'no-store'});
      if(!result.ok)throw Error((await result.json().catch(()=>({}))).error || 'Медиафайл больше недоступен.');
      const data=await result.blob();
      if(controller.signal.aborted || generation!==state.generation)return;
      audioUrl=URL.createObjectURL(data);player.src=audioUrl;state.notePlayback.status='ready';renderHud();
    } catch(e){
      if(!controller.signal.aborted){closePlayback();showNotice(t(e instanceof TypeError?'Не удалось подключиться к серверу.':e.message),t('Запись'));}
      return;
    }
  }
  const playingRequest=audioRequest;
  try{await player.play();}
  catch(error){if(playingRequest===audioRequest && generation===state.generation){
    if(error.name==='AbortError')return;
    if(error.name==='NotSupportedError' || player.error){closePlayback();showNotice(t('Телефон не может воспроизвести этот формат.'),t('Запись'));return;}
    $('#playback-status').textContent=t('Нажми ▶ в проигрывателе на телефоне.');
    showNotice(t('Нажми ▶ в проигрывателе на телефоне.'),t('Прослушивание'));}}
}

function updateHistoryMessage(id, change) {
  for (const rows of [state.messages,state.older,state.view.messages,...state.stack.map(v=>v.messages)]) {
    const message=Array.isArray(rows) && rows.find(m=>m.id===id);
    if(message)Object.assign(message,change);
  }
}

// Acknowledgements belong to the tapped message even when its picker has been closed.
const reactionWrites=new Map();
function reactionWriteKey(id){
  const message=(state.view.messages || []).find(m=>m.id===id) || state.messages.find(m=>m.id===id);
  const group=(state.view.name==='reactionPicker' && state.view.id===id && state.view.albumId) || (albumKind(message) && message.albumId);
  return JSON.stringify([state.account?.id,scoped('reaction'),group?'album:'+group:id]);
}

async function loadReactionPicker(view){
  if(view.request || state.view!==view)return;
  const controller=new AbortController(),path=scoped('reaction?id='+view.id+'&view=picker');
  view.request=controller;
  view.error=null;
  renderHud();
  try{
    await reactionWrites.get(reactionWriteKey(view.id));
    if(state.view!==view || controller.signal.aborted)return;
    const data=await api(path,undefined,{signal:controller.signal});
    if(state.view===view)Object.assign(view,{options:data.options,previous:data.previous,canBrowseCustom:!!data.canBrowseCustom,packRestriction:data.packRestriction});
  }catch(error){
    if(state.view===view && !controller.signal.aborted)view.error=error.message;
  }finally{
    view.request=null;
    if(state.view===view)renderHud();
  }
}

function changeReaction(id,key,selected,picker){
  const origin=state.view,identity=reactionWriteKey(id);
  if(reactionWrites.has(identity))return;
  const readPath=scoped('reaction?id='+id),writePath=scoped('reaction'),generation=state.generation;
  const sameChat=()=>state.generation===generation && state.active && writePath===scoped('reaction');
  if(picker){picker.sending=true;renderHud();}
  const write=async()=>{
    try{
      const {previous}=picker || await api(readPath);
      if(!sameChat())return;
      const result=await api(writePath,{id,key,selected,previous,...(picker && {fromPicker:true})});
      if(!sameChat())return;
      updateHistoryMessage(result.id ?? id,{reactions:result.summary});
      if(picker && state.view===picker && !state.notice){
        back();
        if(state.view.name==='messageActions')back();
      }
    }catch(error){
      if(!sameChat() || state.view!==origin)return;
      showNotice(t(error.message),t('Реакции'));
      // A send timeout can also mean Telegram accepted the change. Read back before another choice.
      if(picker)void loadReactionPicker(picker);
    }finally{
      reactionWrites.delete(identity);
      if(picker)picker.sending=false;
      if(sameChat())renderHud();
    }
  };
  reactionWrites.set(identity,write());
}

async function reviewDeletion(view,send,scope){
  if(view.name!=='deleteSelection' || state.busy)return;
  if(send && (!view.messages.length || (view.status && (view.status!=='checked' || scope!==view.forEveryone))))return;
  const lookup=scoped('visible?ids='+view.ids.join(','));
  await loadView(async()=>{
    if(send){
      try{await api(scoped('delete'),{ids:view.messages.map(m=>m.id),forEveryone:scope},{signal:AbortSignal.timeout(20000)});}
      catch(error){
        if(error.status===403 && state.view===view){view.forEveryone=scope;view.status='denied';}
        if(error.status===429 || (error.status!==409 && !transientConnection(error)))throw error;
      }
    }
    if(state.view!==view)return;
    view.forEveryone=scope;view.status='checking';renderHud();
    try{
      const {messages}=await api(lookup,undefined,{signal:AbortSignal.timeout(15000)});
      if(!Array.isArray(messages) || messages.some(m=>!view.ids.includes(m.id)))throw Error();
      return messages;
    }catch(error){
      if(error.status===401){view.status='unknown';throw error;}
      return null;
    }
  },messages=>{
    if(state.view!==view)return;
    if(!messages){view.status='unknown';return;}
    view.status='checked';view.messages=messages;
    const absent=new Set(view.ids.filter(id=>!messages.some(m=>m.id===id)));
    if(!absent.size)return;
    for(const owner of [state,state.latestHistory,state.catchup,...state.stack]){
      if(Array.isArray(owner?.messages))owner.messages=owner.messages.filter(m=>!absent.has(m.id));
      if(owner?.selected instanceof Map)for(const id of absent)owner.selected.delete(id);
    }
    state.older=state.older.filter(m=>!absent.has(m.id));
    for(const id of absent)state.replySources.delete(id);
    if(state.pinHead)state.pinHead.expires=0;
  },t('Проверка удаления'));
}

function onGlasses({ action, value, disabled, token }) {
  if(quickTour && !state.notice){
    if(action==='tourControl' || action==='back'){
      quickTour=moveQuickTour(quickTour,action==='back'?'back':value);
      if(!quickTour)rememberQuickTour(state.account.id);
      renderHud();
    }
    return;
  }
  if(action==='quickTour'){
    if(!quickTour && state.stage==='ready' && state.chatDirectory && !state.notice && !state.voice && !state.busy){
      if(state.view.name==='commands')state.view.menuFocus={action};
      quickTour=startQuickTour(true);renderHud();
    }
    return;
  }
  if(state.view.name==='profile' && ['galleryTab','profileShared','profilePhotos','profileMessage','notifications','commonGroups','polls','digestChoose','mainApp','community'].includes(action))
    state.view.focus={action,value};
  if(action==='closeApp'){
    if(homePanel){homePanel=null;renderHud();}
    void glasses.requestExit(localSimulator).catch(()=>showNotice(t('Не удалось закрыть приложение. Попробуй ещё раз.')));
    return;
  }
  if(action==='homeActions'){
    homePanel={stage:state.stage,view:state.view,focus:value};renderHud();return;
  }
  if(homePanel){
    const panel=homePanel;
    if(action==='dismissHome' || action==='back'){homePanel=null;renderHud();return;}
    if(action==='homeFolders'){homePanel=null;renderHud();glasses.focusFolderTabs();return;}
    if(action==='digest'){homePanel=null;renderHud();}
    if(action==='myProfile'){
      void loadView(async()=>{
        const peer=await api('/api/chats/resolve',{username:'me'});
        const profile=await api('/api/chats/'+encodeURIComponent(peer.id)+'/profile');
        return {peer,profile};
      },({peer,profile})=>{
        if(homePanel!==panel)return;
        homePanel=null;
        if(panel.focus.action==='open')state.lastChat=panel.focus.value;
        openLinkedChat({peer,profile});
      },'Мой профиль');
      return;
    }
  }
  if(action==='reconnect' && !disabled && state.stage==='loading'){void boot();return;}
  if (action === 'cancelVoice') { void cancelVoice(); return; }
  if (action === 'discardRecording') {
    if (state.voice && (!state.busy || state.voice.working)) void cancelVoice();
    return;
  }
  if (action === 'interruptVoice') {
    if (state.voice?.recording) void stopVoice(true);
    return;
  }
  if (action === 'voiceTime') {
    const voice = state.voice;
    if (!voice?.recording) return;
    const changedSecond = value.seconds !== voice.seconds;
    voice.seconds = value.seconds;
    voice.waveform = value.waveform;
    if (!voice.dictation && changedSecond) noteTyping('voice');
    renderHud();
    return;
  }
  if (disabled || state.stage !== 'ready') return;
  if (state.busy && !state.notice) {
    if(action==='back' && state.view.name==='reply')back();
    return;
  }
  if(!state.notice && state.view.name==='commands' && action!=='back')state.view.menuFocus={action,value};
  if(!state.notice && state.view.name==='web' && state.web?.popup && !['webPopup','back'].includes(action))return;
  switch (action) {
    case 'nextSponsor':{
      const batch=state.sponsors;
      if(state.view.name==='feed' && batch?.items[batch.shown] && batch.expires>Date.now()){
        const ad=batch.items[batch.shown++];renderHud();glasses.revealMessage('ad:'+ad.id);
      }
      return;
    }
    case 'sponsorOptions':{
      const ad=sponsorFrom(value);
      if(ad && state.view.name!=='sponsorDetails'){
        forward({name:'sponsorDetails',ad});glasses.revealMessage('ad:'+ad.id);
      }
      return;
    }
    case 'sponsorInfo':{
      const ad=sponsorFrom(value);if(ad)showNotice([ad.sponsorInfo,ad.additionalInfo].filter(Boolean).join('\n\n'),t('О рекламодателе'));
      return;
    }
    case 'sponsorReport':reportSponsor(value);return;
    case 'sponsorClick':void clickSponsor(value);return;
    case 'confirmSponsor':if(state.view.name==='sponsorConfirm')void clickSponsor(state.view.ref,true);return;
    case 'sponsorPlayer':{
      const ad=sponsorFrom(value);if(ad?.visual?.kind==='video')forward({name:'sponsorPlayer',ad});return;
    }
    case 'hideVideoAd':if(state.videoSponsors?.clock.dismiss())renderHud();return;
    case 'playerSound':
      if(state.view.playerPath===value && glasses.setMediaSound(value,!state.view.sound)){state.view.sound=!state.view.sound;renderHud();}
      return;
    case 'scheduled':
      forward({name:'scheduled',messages:[],loading:true});void refreshScheduled(state.view,true);return;
    case 'topicStatus':{
      const topic=state.topic;
      if(topic?.canManage)forward({name:'topicStatus',id:topic.id,previousName:topic.name,closed:!topic.closed});
      return;
    }
    case 'changeTopicStatus':{
      const topic=state.topic,view=state.view;
      if(view.name!=='topicStatus' || !topic?.canManage || topic.id!==view.id || topic.name!==view.previousName || topic.closed===view.closed)return;
      delete topic.check;topic.checkedAt=0;
      void loadView(()=>api(chatPath()+'/topics',{id:view.id,previousName:view.previousName,closed:view.closed}),result=>{
        if(state.view!==view)return;
        applyCurrentTopic(topic,result.topic);back();
      },t('Тема'));
      return;
    }
    case 'refreshScheduled':void refreshScheduled(state.view,true);return;
    case 'scheduledDetails':forward({name:'scheduledDetails',message:value.message});return;
    case 'readScheduled':showNotice(state.view.message.text,t('Отложенные'));return;
    case 'confirmScheduled':forward({name:'confirmScheduled',operation:value,message:state.view.message});return;
    case 'changeScheduled':applyScheduled(value);return;
    case 'silentSend':send(state.draft,state.view.reply?.id,{silent:true});return;
    case 'pickDelivery':{
      if(state.view.name==='scheduledDetails'){
        const {message}=state.view;
        const current=message.date>Math.floor(Date.now()/1000)+30 && message.date!==2147483646;
        forward({name:'moveScheduled',message,deliveryDate:current?message.date:timePreset('hour')});
      }else{
        state.view.deliveryDate=value==='custom' && state.view.deliveryDate || timePreset(value);
        state.view.section='deliveryTime';renderHud();
      }
      return;
    }
    case 'shiftDay':
    case 'shiftTime':
      state.view.deliveryDate=adjustTime(state.view.deliveryDate,action==='shiftDay'?'day':'minute',value);break;
    case 'confirmDelivery':
      if(state.view.name==='moveScheduled')applyScheduled('move',state.view.deliveryDate);
      else send(state.draft,state.view.reply?.id,{scheduleDate:state.view.deliveryDate});
      return;
    case 'digest':
      void digestRequest(undefined,catalog=>forward({name:'digests',catalog}));return;
    case 'digestChoose':{
      const chatId=value,chatName=state.view.row?.name || state.profile?.name || '';
      void digestRequest(undefined,catalog=>forward({name:'digestChoose',catalog,chatId,chatName}));return;
    }
    case 'digestMembership':
      void digestRequest({action:'select',id:state.view.chatId,listId:value.id,selected:!value.selected});return;
    case 'digestOpen':openDigestList(value.id);return;
    case 'digestNew':case 'digestRename':{
      const origin=state.view,rename=action==='digestRename';
      const returnDraft={draft:state.draft,cursor:state.cursor};
      state.draft=rename?digestName(origin.config):'';state.cursor=state.draft.length;
      forward({name:'editor',target:'digestName',alphabet:language(),returnDraft,rename,listId:origin.config?.listId,chatId:origin.chatId});return;
    }
    case 'digestManage':forward({name:'digestManage',config:state.view.config});return;
    case 'digestDelete':forward({name:'digestDelete',config:state.view.config});return;
    case 'digestDeleteConfirm':
      void digestRequest({action:'delete',listId:state.view.config.listId},()=>{
        const at=state.stack.findLastIndex(v=>v.name==='digests');
        if(at>=0)state.view=state.stack.splice(at)[0];else back();
      });return;
    case 'digestRun':{
      const list=state.view.config;
      if(list.chats.length)openCatchUp({digestList:{id:list.listId,name:digestName(list)}});
      return;
    }
    case 'digestReportChats':{
      const {result,digestList}=state.view;
      if(result?.rows){
        state.view.focus='byChat';
        forward({name:'digestReportChats',rows:result.rows,listId:digestList.id,title:digestList.name,review:result.status==='confirm',ready:result.status==='ready'});
      }
      return;
    }
    case 'digestReportChat':forward({name:'digestReportChat',row:value,review:state.view.review,ready:state.view.ready});return;
    case 'notifications':
      void loadView(()=>api(scoped('notifications')),settings=>forward({name:'notifications',settings,checked:Date.now()}),'Уведомления');return;
    case 'setNotifications':{
      const until=value==='forever'?2147483647:value?Math.floor(Date.now()/1000)+value:0;
      const expected=state.view.settings.local;
      void loadView(()=>api(scoped('notifications'),{until,expected}),settings=>{
        state.view.settings=settings;
        state.view.checked=Date.now();
        if(!state.topic && state.peer)state.peer.muted=settings.muted;
        folderCache.clear();
      },'Уведомления');return;
    }
    case 'digestEntry':forward({name:'digestEntry',row:value,listId:state.view.config.listId});return;
    case 'digestChat':
      if (String(value) === String(state.account?.id)) { void resolveChat('me'); return; }
      void loadView(()=>api('/api/chats/'+value+'/profile'),peer=>openBot(value,peer),'Чаты');return;
    case 'digestRemove':
      void digestRequest({action:'select',listId:state.view.listId,id:value,selected:false},()=>back());return;
    case 'digestSchedule':{
      const config=state.view.config,local=new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      forward({...config,name:'digestSchedule',canSchedule:config.canSchedule && !!config.chats.length,zone:config.zone || local,local});return;
    }
    case 'quietHours':{
      const local=new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      void loadView(()=>api('/api/assistant/quiet-hours'),settings=>
        forward({name:'quietHours',...settings,local,zone:settings.zone || local}),'Тихие часы');return;
    }
    case 'quietSwitch':state.view.enabled=value;break;
    case 'quietSave':{
      const {bot,enabled,start,end,zone}=state.view;
      void loadView(()=>api('/api/assistant/quiet-hours',{bot,enabled,start,end,zone}),()=>back(),'Тихие часы');return;
    }
    case 'digestTimeEdit':{
      const field=value || 'time';
      forward({name:'digestTimeEdit',field,time:state.view[field],zone:state.view.zone});return;
    }
    case 'digestAdjust':{
      const [h,m]=state.view.time.split(':').map(Number),minutes=(h*60+m+value+1440)%1440;
      state.view.time=[Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,'0')).join(':');break;
    }
    case 'digestTimeDone':{const {time,field}=state.view;back();state.view[field]=time;break;}
    case 'digestZoneEdit':{
      const {zone,local}=state.view;
      const zones=Intl.supportedValuesOf?.('timeZone') || [local,'UTC'];
      forward({name:'digestZoneGroup',local,chosen:zone,zones,groups:[...new Set(zones.map(z=>z.split('/')[0]))]});return;
    }
    case 'digestZoneGroup':
      forward({name:'digestZoneEdit',zones:state.view.zones.filter(z=>z.split('/')[0]===value),chosen:state.view.chosen,start:0});return;
    case 'digestZonePage':state.view.start+=value;break;
    case 'digestZoneDone':{
      if(state.view.name==='digestZoneEdit')back();
      back();state.view.zone=value;break;
    }
    case 'digestSwitch':state.view.enabled=value;break;
    case 'digestSave':{
      const {listId,time,zone,enabled}=state.view;
      void digestRequest({action:'schedule',listId,time,zone,enabled,language:language()},()=>back());return;
    }
    case 'articleSpoiler': {
      const set=state.revealedArticleMedia??=new Set();
      if(set.has(value))set.delete(value);else set.add(value);
      if(state.view.name==='media')back();
      break;
    }
    case 'articleSection':
    case 'spoiler': {
      const set=action==='articleSection'?(state.sectionToggles??=new Set()):(state.revealedSpoilers??=new Set());
      if(set.has(value))set.delete(value);else set.add(value);
      break;
    }
    case 'galleryTab': openGallery(value);return;
    case 'galleryMove': {
      const view=state.view;
      if(view.name!=='sharedMedia')return;
      if(moveGallery(view.lists[view.mode],value))void loadGallery(view);
      break;
    }
    case 'galleryOpen': {
      const view=state.view;
      if(view.name!=='sharedMedia')return;
      const list=view.lists[view.mode];
      if(!focusGalleryTile(list,value))return;
      const m=list.messages[list.positions.get(value)];
      if(m.albumId && ['photo','video'].includes(m.visual.kind)){
        if(m.mediaSpoiler)state.revealedSpoilers.add(m.id);
        openAlbum({name:'albumMedia',id:m.id,albumId:m.albumId,sourceMessage:m.id},list.messages);return;
      }
      const params=new URLSearchParams();
      if(state.topic)params.set('topic',state.topic.id);
      if(m.mediaSpoiler)params.set('reveal','1');
      const clip=['round','video'].includes(m.visual.kind);
      const path='/api/chats/'+state.active+'/media/'+m.id+'/'+m.visual.key+(params.size?'?'+params:'');
      forward({name:'media',image:{...m.visual,path,playing:clip,animated:clip || m.visual.animated},sourceMessage:m.id});return;
    }
    case 'historySearch': onGlasses({action:'editor',value:'historySearch'});return;
    case 'pins':if(!state.busy)loadPinnedList();return;
    case 'retryPins':
      if(state.view.mode==='pins' && state.view.initialLoad && state.view.loadError)loadPinnedList(state.view);
      return;
    case 'pollVotes': case 'polls': case 'recent': case 'mentions': case 'reactions': void messageResults(action);return;
    case 'pollCheck':{
      void loadView(()=>api(scoped('poll?id='+value)),result=>{
        state.pollAccess??=new Map();state.pollAccess.set(result.poll.id,result.eligible);
        updateHistoryMessage(value,{poll:result.poll});
      },'Опрос');return;
    }
    case 'pollOption':case 'pollSubmit':case 'pollRetract':case 'pollConfirmRetract':{
      const id=action==='pollOption'?value.id:value;
      const rows=[...(state.view.messages || []),...state.stack.flatMap(v=>v.messages || []),...state.messages,...state.older];
      const poll=rows.find(msg=>msg.id===id)?.poll;
      if(!poll || poll.closed)return;
      const current=poll.choices.filter(opt=>opt.chosen).map(opt=>opt.key);
      if(action==='pollRetract'){forward({name:'pollRetract',id,pollId:poll.id,question:poll.question,previous:current});return;}
      const previous=action==='pollConfirmRetract'?state.view.previous:current;
      const choices=state.pollChoices??=new Map();
      const pending=(choices.get(poll.id) || []).filter(k=>poll.choices.some(opt=>opt.key===k));
      if(action==='pollOption' && poll.multiple){
        choices.set(poll.id,pending.includes(value.key)?pending.filter(k=>k!==value.key):[...pending,value.key]);break;
      }
      const options=action==='pollConfirmRetract'?[]:action==='pollSubmit'?pending:[value.key];
      void loadView(()=>api(scoped('poll'),{id,pollId:action==='pollConfirmRetract'?state.view.pollId:poll.id,options,previous}),result=>{
        choices.delete(poll.id);updateHistoryMessage(id,{poll:result.poll});
        if(state.view.name==='pollRetract')back();
      },'Опрос');return;
    }
    case 'reactionAuthors': {
      forward({name:'reactionAuthors',id:value,items:[],pages:1,loading:true,checked:Date.now()});
      const view=state.view;
      void loadView(()=>readReactionAuthors(view),()=>{},'Кто отреагировал');return;
    }
    case 'retryReactors':
    case 'moreReactors': {
      const view=state.view;
      if(view.name==='reactionAuthors' && !view.unavailable)void loadView(()=>readReactionAuthors(view,!!view.next && action==='moreReactors'),()=>{},'Кто отреагировал');
      return;
    }
    case 'reactorProfile': {
      const view=state.view,person=view.items.find(row=>row.id===value);
      if(!person?.available){showNotice(t('Профиль недоступен.'),t('Профиль'));return;}
      view.focus=value;
      void loadView(()=>api('/api/chats/'+encodeURIComponent(value)+'/profile'),profile=>{
        if(state.view===view)openLinkedChat({peer:profile.kind==='saved'?{...profile,name:t('Избранное')}:profile,profile});
      },'Профиль');return;
    }
    case 'reactionPicker': {
      const historyWindow=state.view.name==='historyWindow'?state.view:state.stack.findLast(v=>v.name==='historyWindow');
      const rows=historyWindow?.messages || state.messages;
      const original=rows.find(m=>m.id===value) || state.view.messages?.find(m=>m.id===value);
      if(!original)return;
      const kind=albumKind(original);
      const names=(kind==='file' || kind==='music') && rows.filter(m=>m.albumId===original.albumId && albumKind(m)===kind)
        .map(m=>m.attachment?.name).filter(Boolean);
      const preview=names?.length>1 ? names.slice(0,2).join(' · ')+(names.length>2?'  +'+(names.length-2):'') : messagePreview(original);
      forward({name:'reactionPicker',id:value,path:scoped('reaction'),album:!!kind,albumId:kind && original.albumId,preview,options:[]});
      void loadReactionPicker(state.view);return;
    }
    case 'retryReactionPicker':
      if(state.view.name==='reactionPicker' && state.view.id===value)void loadReactionPicker(state.view);
      return;
    case 'chooseReaction': {
      const view=state.view,choice=view.name==='reactionPicker' && view.options.find(r=>r.key===value.key);
      if(choice && !view.sending && !view.request && !view.error)changeReaction(view.id,choice.key,!choice.chosen,view);
      return;
    }
    case 'toggleReaction':changeReaction(value.id,value.key,value.selected);return;
    case 'savedFilter':openTagFilter(value);return;
    case 'filterOneTag':openTagFilter(null,value);return;
    case 'savedTagPicker':{
      const origin=state.view,m=[...(origin.messages || []),...state.messages].find(m=>m.id===value);
      void loadView(()=>api(scoped('saved-tags?id='+value)),result=>{
        if(state.view===origin)forward({name:'savedTagPicker',...result,preview:messagePreview(m)});
      },'Метки');return;
    }
    case 'toggleTag':{
      const picker=state.view;
      if(!picker.premium || picker.legacy)return;
      const selected=!picker.previous.includes(value.key);
      void loadView(async()=>{
        const update=await api(scoped('saved-tags'),{action:'toggle',id:picker.id,key:value.key,selected,previous:picker.previous});
        updateHistoryMessage(picker.id,{reactions:update.summary,asTags:update.asTags});
        return api(scoped('saved-tags?id='+picker.id));
      },result=>{if(state.view===picker)Object.assign(picker,result);state.savedNamesAt=0;void refreshTagNames().catch(()=>{});},'Метки');return;
    }
    case 'selectTag':{
      const view=state.view;
      view.previous=view.previous.includes(value.key)?view.previous.filter(k=>k!==value.key):[...view.previous,value.key];break;
    }
    case 'findTagged':void findTagged(state.view);return;
    case 'editTagQuery':case 'renameTag':{
      const view=state.view,tag=action==='renameTag'?view.options.find(t=>t.key===view.previous[0]):null;
      if(action==='renameTag' && !tag)return;
      state.draft=tag?tag.title:view.text;state.cursor=state.draft.length;
      forward({name:'editor',target:tag?'tagName':'tagQuery',alphabet:language(),tag});return;
    }
    case 'savedSources':void readSavedPage({name:'savedSources'});return;
    case 'doneTags':back();return;
    case 'savedFeed':while(state.stack.length && state.view.name!=='feed')back();return;
    case 'savedSource':void readSavedPage({name:'messageResults',mode:'savedSource',source:value,query:value.name});return;
    case 'moreSavedSources':void readSavedPage(state.view,true);return;
    case 'moreResults':if(['savedSource','savedSearch'].includes(state.view.mode)){void readSavedPage(state.view,true);return;}void messageResults(state.view.mode,state.view.query,state.view);return;
    case 'startSelecting':state.view.selected=new Map();break;
    case 'toggleMessage': {
      const {messages,selected}=state.view;
      if(selected.has(value.id))selected.delete(value.id);
      else if(selected.size===100)showNotice(t('За один раз можно выбрать до 100 сообщений.'));
      else selected.set(value.id,messages.find(m=>m.id===value.id));
      break;
    }
    case 'mentionProfile':{
      const origin=state.view;
      void loadView(async()=>{
        if(value.user)return api(scoped('mention?id='+value.id+'&user='+value.user));
        const {linkedChat}=await api(scoped('link'),{url:'https://t.me/'+value.username+'?profile'});
        if(!linkedChat?.profile)throw new Error(t('Профиль недоступен.'));
        return linkedChat;
      },destination=>{
        if(state.view!==origin)return;
        openLinkedChat(destination);
        state.view.fromMention=value.key;
      },t('Профиль'));return;
    }
    case 'forwardOrigin':{
      const view=state.view;
      const query=new URLSearchParams({id:String(value.id),mode:value.mode});
      void loadView(()=>api(scoped('forward-origin?'+query)),destination=>{
        if(state.view!==view)return;
        openLinkedChat(destination);
        if(value.mode==='author')state.view.fromForward=value.id+':from';
      },t('Пересланное сообщение'));
      return;
    }
    case 'messageContext':{
      const messages=state.view.name==='historyWindow'?state.view.messages:state.messages;
      const message=messages.find(m=>m.id===value);
      if(message)forward({name:'messageActions',messages:[message],source:value,hasItems:glasses.hasMessageItems(value),closed:state.topic?.closed});
      return;
    }
    case 'messageItems':{
      if(state.view.name==='messageActions'){
        if(state.view.source!==value)return;
        back();
      }
      glasses.focusMessageItems(value);return;
    }
    case 'copyMessageLink':{
      const origin=state.view;
      void loadView(()=>api(scoped('message-link?id='+value)),({link,guestTarget})=>{
        if(guestMode && guestTarget){
          const demo=new URL(location.href);
          demo.hash='';
          demo.search=new URLSearchParams({guest:'1',preview:'1',chat:guestTarget.chat,message:guestTarget.message,...(guestTarget.topic && {topic:guestTarget.topic})});
          link=demo.href;
        }
        if(origin!==state.view || !link)return;
        state.clipboard=link;
        back();showNotice(t('Ссылка доступна для вставки на очках.'),t('Скопировано в буфер очков'));
      },'Telegram');return;
    }
    case 'copyMessage':{
      const message=state.view.messages?.find(m=>m.id===(value?.card ?? value));
      if(!message || message.protectedContent || state.peer?.protectedContent)return;
      const content=value?.card ? attachmentCard(message.attachment)?.copy :
        state.revealedSpoilers?.has(value)?message.text:spoilerPreview(message.text,message.entities);
      if(!content)return;
      state.clipboard=content;
      back();showNotice(t('Текст доступен для вставки на очках.'),t('Скопировано в буфер очков'));return;
    }
    case 'selectFromMessage':{
      const message=state.view.messages?.find(m=>m.id===value);
      if(!message)return;
      const window=state.stack.findLast(v=>v.name==='historyWindow');
      const messages=[...(window?.messages || state.messages)].sort((a,b)=>b.id-a.id);
      back();forward({name:'messageResults',mode:'recent',messages,selected:new Map([[value,message]]),
        next:messages.at(-1)?.id || null});return;
    }
    case 'singleActions':case 'selectedActions': {
      const messages=action==='singleActions'?[value]:[...state.view.selected.values()];
      if(messages.length)forward({name:'messageActions',messages,closed:state.topic?.closed,explicitSelection:action==='selectedActions'});
      return;
    }
    case 'editSent':{
      const origin=state.view;
      void loadView(()=>api(scoped('edit?id='+value)),edit=>{
        if(state.view!==origin)return;
        state.draft=edit.text;state.cursor=edit.text.length;
        forward({name:'editor',target:'editSent',edit,steps:[],alphabet:language()});
      },'Правка сообщения');return;
    }
    case 'resolveEdit':{
      const {latest,merge}=state.view,editor=state.stack.at(-1);
      if(state.view.name!=='editConflict' || editor?.target!=='editSent' || editor.edit.id!==latest.id)return;
      const combined=value==='merge';
      if(combined && !merge)return;
      if(!combined)state.clipboard=state.draft;
      state.view=state.stack.pop();
      editor.edit=latest;editor.steps=combined?merge.steps:[];
      editor.undo=combined?[{draft:latest.text,cursor:latest.text.length,stepCount:0}]:[];
      delete editor.selection;
      state.draft=combined?merge.text:latest.text;
      const last=editor.steps.at(-1);
      state.cursor=last?last.start+last.insert.length:state.draft.length;
      break;
    }
    case 'quickReply': {
      if (state.busy || !state.peer?.canSend || state.topic?.closed) return;
      const msg = state.view.messages?.find(m => m.id === value)
        || [...state.messages, ...state.older].find(m => m.id === value);
      if (!msg) return;
      const transcript = msg.audio && state.transcripts?.get(msg.id+':'+msg.audio.key);
      state.draft = ''; state.cursor = 0;
      forward({name: 'editor', target: 'quickReply', alphabet: language(), section: 'phrases', openedWithPhrases:true,
        reply: {id: msg.id, text: transcript?.expanded && transcript.text || messagePreview(msg)}});
      return;
    }
    case 'dismissBotReply':
      if(pendingBotReply(state)?.id===value)state.dismissedBotReplies.set(draftKey(),value);
      break;
    case 'botReply': {
      const source=pendingBotReply(state), origin=state.view, epoch=state.chatEpoch;
      if(!source || source.id!==value || state.busy)return;
      void loadView(()=>api(scoped('draft')),cloud=>{
        const current=pendingBotReply(state);
        if(state.view!==origin || state.chatEpoch!==epoch || current?.id!==source.id)return;
        const local=drafts.get(draftKey());
        const separateLocal=local && (local.draft || local.reply) && local.reply?.id!==current.id;
        const separateCloud=(cloud.text || cloud.replyId) && cloud.replyId!==current.id;
        if(separateLocal || !cloud.editable || separateCloud){
          // Keep the existing local and cloud draft at its original reply destination.
          state.draft='';state.cursor=0;
          forward({name:'editor',target:'quickReply',alphabet:language(),
            reply:{id:current.id,text:messagePreview(current),placeholder:current.inputPlaceholder}});
        }else {
          const savedReply=local?.reply || cloudReply(cloud);
          openMessageEditor(current,savedReply?.quote && {...savedReply.quote,preview:savedReply.text},cloud);
        }
      },t('Ответить боту'));
      return;
    }
    case 'replyMessage': {
      openMessageEditor(value);return;
    }
    case 'selectQuote': {
      const message=state.view.messages?.find(m=>m.id===value);
      if(!message?.text || !state.peer?.canSend || state.topic?.closed)return;
      forward({name:'quoteStart',message,...quoteWords(message,state.revealedSpoilers?.has(value))});return;
    }
    case 'quoteWord': {
      const view=state.view;
      if(view.name==='quoteStart'){
        view.wordCursor=value.start;
        forward({...view,name:'quoteEnd',anchor:value});return;
      }
      if(view.name!=='quoteEnd')return;
      const offset=Math.min(view.anchor.start,value.start),end=Math.max(view.anchor.end,value.end);
      openMessageEditor(view.message,{offset,text:view.message.text.slice(offset,end),preview:view.display.slice(offset,end)});
      return;
    }
    case 'saveCloudDraft':void syncEditorDraft(state.view,true);return;
    case 'reviewCloudDraft':void reviewEditorDraft(state.view);return;
    case 'useCloudDraft': {
      const {cloud}=state.view;
      if(!cloud.editable)return;
      const restore=state.view.differs;
      back();const editor=state.view;
      const previous={draft:state.draft,cursor:state.cursor,reply:editor.reply,customEmoji:editor.customEmoji,mentions:editor.mentions};
      applyCloudDraft(editor,cloud);
      if(restore)editor.undo=[previous];
      drafts.delete(draftKey());updateTabDrafts();break;
    }
    case 'keepLocalDraft': {
      const {cloud}=state.view;
      if(!cloud.editable)return;
      back();state.view.cloud=cloud;state.view.baseVersion=cloud.version;
      void syncEditorDraft(state.view,true);return;
    }
    case 'forwardAlbum': {
      const view=state.view;
      const message=(view.members || view.messages || []).find(m=>m.id===value);
      if(!message?.albumId || state.peer?.protectedContent || !canForwardMessage(message))return;
      void loadView(()=>api(scoped('album?id='+value+'&group='+encodeURIComponent(message.albumId))),result=>{
        if(state.view!==view)return;
        const members=albumMembers(result.messages,message.albumId);
        if(!members.some(m=>m.id===value && canForwardMessage(m)))throw Error(t('Пересылка недоступна'));
        forward({name:'albumSelection',albumId:message.albumId,id:value,members,checkedAt:Date.now(),selected:new Set(members.filter(canForwardMessage).map(m=>m.id))});
      },'Переслать альбом');return;
    }
    case 'albumToggle':case 'albumSelectAll':case 'albumSelectOne':case 'albumRecipients':{
      const view=state.view;
      if(view.name!=='albumSelection' || state.busy)return;
      const allowed=view.members.filter(canForwardMessage);
      if(action==='albumRecipients'){
        const messages=allowed.filter(m=>view.selected.has(m.id));
        if(messages.length)void loadRecipients(view,'',32,'all',messages);
        return;
      }
      if(action==='albumSelectAll'){
        view.selected=new Set(view.selected.size===allowed.length?[]:allowed.map(m=>m.id));
      }else if(allowed.some(m=>m.id===value)){
        if(action==='albumSelectOne')view.selected=new Set([value]);
        else if(!view.selected.delete(value))view.selected.add(value);
      }
      break;
    }
    case 'forwardPicker':void loadRecipients(state.view);return;
    case 'forwardSaved': {
      const view=state.view;
      if(view.name!=='forwardPicker')return;
      void loadView(()=>api('/api/chats/resolve',{username:'me'}),target=>{
        if(state.view===view && target.kind==='saved')chooseRecipient({...target,name:t('Избранное')});
      },'Избранное');return;
    }
    case 'clearForwardSearch':void loadRecipients(state.view);return;
    case 'forwardSearch':onGlasses({action:'editor',value:'forwardSearch'});return;
    case 'moreForwardChats':void loadRecipients(state.view,state.view.query,Math.min(100000,state.view.limit+32));return;
    case 'chooseForwardChat': {
      const view=state.view,target=view.chats?.find(chat=>chat.id===value);
      if(view.name!=='forwardPicker' || !target?.canSend)return;
      view.focusId=target.id;
      if(target.forum){forward({name:'forwardTopics',messages:view.messages,target});void fetchTopics();}
      else chooseRecipient(target.kind==='saved'?{...target,name:t('Избранное')}:target);
      return;
    }
    case 'chooseForwardTopic':{
      const view=state.view,topic=view.topics?.find(t=>t.id===value?.id);
      if(view.name==='forwardTopics' && topic && !topic.closed)chooseRecipient(view.target,topic);
      return;
    }
    case 'forwardStep': {
      const v=state.view;
      if(v.name==='forwardSettings')v.previewIndex=Math.max(0,Math.min(v.messages.length-1,(v.previewIndex || 0)+value));
      break;
    }
    case 'forwardOption': {
      const v=state.view;if(v.uncertain)return;
      v[value]=!v[value];
      if(value==='hideAuthor' && !v.hideAuthor)v.hideCaption=false;
      if(value==='hideCaption' && v.hideCaption)v.hideAuthor=true;
      break;
    }
    case 'applyForward': {
      const view=state.view;
      if(view.name!=='forwardSettings')return;
      const {messages,target,topic,requestId,hideAuthor,hideCaption,silent}=view;
      void loadView(async()=>{
        try{
          return await api(scoped('forward'),{version:2,ids:messages.map(m=>m.id),to:target.id,toTopic:topic?.id,requestId,hideAuthor,hideCaption,silent});
        }catch(error){
          if(!error.status || error.status>=500 || error.status===408){
            view.uncertain=true;
            throw new Error(t('Подтверждение не получено. Повтори пересылку с теми же настройками.'));
          }
          throw error;
        }
      },result=>{
        if(state.view!==view)return;
        const origin=state.stack.findLastIndex(v=>v.name==='historyWindow' || v.name==='feed');
        if(origin>=0)state.view=state.stack.splice(origin)[0];else showFeed();
        forward({name:'forwardResult',target,topic,count:result?.count || messages.length,firstMessageId:result?.firstMessageId});
      },'Пересылка');return;
    }
    case 'openForwardResult': {
      const view=state.view;
      if(view.name!=='forwardResult')return;
      const {target,topic,firstMessageId}=view;
      void loadView(async()=>{
        if(!Number.isSafeInteger(firstMessageId) || firstMessageId<1)return null;
        const params=new URLSearchParams({id:String(firstMessageId)});
        if(topic)params.set('topic',String(topic.id));
        try{return await api(chatPath(target.id)+'/around?'+params);}
        catch(error){if(error.status!==404)throw error;return null;}
      },context=>{
        if(state.view!==view)return;
        const switched=state.active!==target.id || state.topic?.id!==topic?.id;
        back();
        openLinkedChat({peer:target,topic,context});
        if(!context){
          if(switched)state.stack=[{name:'linkedOrigin'}];
          state.startAtUnread=false;
          goToLatest();
        }
      },'Пересылка');return;
    }
    case 'confirmDelete':{
      const messages=state.view.messages;
      forward({name:'deleteSelection',messages,ids:messages.map(m=>m.id),topicName:state.topic?.name});return;
    }
    case 'applyDelete':void reviewDeletion(state.view,true,value);return;
    case 'checkDelete':void reviewDeletion(state.view,false,state.view.forEveryone);return;
    case 'postSummaryFromMenu':back();void readPostSummary(value,true);return;
    case 'postSummary':void readPostSummary(value);return;
    case 'quickDigest':{
      if(state.view.name!=='dialogActions')return;
      const chat=state.view.row;
      if(chat.forum){
        forward({name:'digestTopics',target:chat},{replace:true});void fetchTopics();
      }else openCatchUp({quickChat:{chat}});
      return;
    }
    case 'quickDigestTopic':{
      const view=state.view,topic=view.topics?.find(row=>row.id===value?.id);
      if(view.name==='digestTopics' && topic)openCatchUp({quickChat:{chat:view.target,topic}});
      return;
    }
    case 'catchUp':openCatchUp();return;
    case 'catchUpCustom':{
      const {minutes,quickChat,digestList}=state.view;
      forward({name:'catchUp',screen:'custom',minutes,quickChat,digestList});return;
    }
    case 'catchUpAdjust':{
      if(state.view.screen==='custom'){state.view.minutes=adjustCatchUpMinutes(state.view.minutes,value);renderHud();}
      return;
    }
    case 'catchUpSelect':{
      const view=state.view,minutes=view.screen==='custom'?view.minutes:value;
      if(!['range','custom'].includes(view.screen) || !validCatchUpMinutes(minutes))return;
      // Both editors belong to the same launch. Back from the summary returns to its origin.
      const index=state.stack.findLastIndex(v=>v.name==='catchUp' && ['review','result'].includes(v.screen));
      if(index<0)return;
      state.view=state.stack.splice(index)[0];
      state.view.minutes=minutes;
      void readCatchUp();return;
    }
    case 'catchUpConfirm':void readCatchUp(true);return;
    case 'catchUpOpenChat':{
      const view=state.view;
      if(view.name!=='catchUp' || view.screen!=='result' || view.result?.status!=='ready' || view.digestList)return;
      if(view.quickChat){
        const {chat,topic}=view.quickChat;
        openBot(chat.id,chat,topic);
      }else goToLatest();
      return;
    }
    case 'catchUpRetry':void readCatchUp();return;
    case 'catchUpSetDetail':{
      if(state.view.screen!=='style' || !summaryDetails.includes(value))return;
      const origin=state.stack.at(-1);
      if(origin?.name!=='catchUp')return;
      if(origin.detail===value){back();return;}
      state.view=state.stack.pop();
      state.view.detail=value;
      void readCatchUp();return;
    }
    case 'catchUpStyle':
    case 'catchUpPicker':{
      const view=state.view;
      if(view.name!=='catchUp' || !['review','result'].includes(view.screen))return;
      if(view.loading){
        view.request?.abort();
        Object.assign(view,{request:null,screen:'review',loading:false,needsReview:true});
      }
      const screen=action==='catchUpStyle'?'style':'range';
      view.focus=screen;
      forward({name:'catchUp',screen,minutes:view.minutes,detail:view.detail,digestList:view.digestList,quickChat:view.quickChat});return;
    }
    case 'catchUpPage':state.view.page=value;renderHud();return;
    case 'openHistoryMessage': {
      const origin=state.view;
      if(value.fromReply){void jumpToReplyMessage(value.id,value.fromReply);return;}
      if(value.fromPin)glasses.focusChatControl('pin:open');
      const fromList=origin.name==='messageResults' && origin.mode==='pins';
      if(fromList)origin.focusId=value.id;
      void loadView(()=>Promise.all([
        api(scoped('around?id='+value.id)).catch(error=>{
          if((fromList || value.fromPin || value.fromPinEvent) && error.status===404)return null;
          throw error;
        }),
        value.fromPin ? fetchPinBanner(value.id) : null,
      ]),([result,pinHead])=>{
        if(state.view!==origin)return;
        if(value.fromPinEvent && (!result || result.target!==value.id || !result.messages.some(m=>m.id===value.id))){
          const rows=origin.messages || state.messages;
          const event=rows.find(m=>m.id===value.fromPinEvent);
          if(event && pinnedEventTarget(event)===value.id){
            state.replySources.set(value.id,{source:null,at:Date.now(),language:language()});
          }
          showNotice(t('Сообщение недоступно'),t('Закреплённое сообщение'));return;
        }
        if((fromList || value.fromPin) && !result?.messages.some(m=>m.id===value.id && m.pinned)){
          if(fromList){
            origin.messages=origin.messages.filter(m=>m.id!==value.id);
            origin.selected?.delete(value.id);origin.checked=0;
          }
          state.pinHead=null;
          origin.viewportPin=null;
          if(origin.fromPin)origin.pinHead=null;
          void refreshPinned();
          showNotice(t('Этого сообщения больше нет среди закреплённых.'),t('Закреплённые'));
          return;
        }
        const window={name:'historyWindow',fromPinEvent:value.fromPinEvent,fromPin:value.fromPin,pinHead,...result};
        if(value.fromPin && origin.fromPin){state.view=window;renderHud();}
        else forward(window);
        glasses.revealMessage(result.target);
        if(value.fromPin)glasses.focusChatControl('pin:open');
      },'Переписка');return;
    }
    case 'readArticle': {
      const partial=(state.view.name==='historyWindow'?state.view.messages:state.messages).find(m=>m.id===value)?.text || '';
      void loadView(()=>api(scoped('article?id='+value)),message=>{
        let common=0;
        while(common<partial.length && partial[common]===message.text[common])common++;
        const position=visibleArticle(message,state.sectionToggles).offset(common);
        forward({name:'historyWindow',article:true,messages:[message],target:value});glasses.revealMessage(value,position);
      },'Переписка');return;
    }
    case 'pinDialog': {
      const m=state.view.messages.find(m=>m.id===value);
      if(m)forward({name:'pinDialog',pin:!m.pinned,id:m.id});return;
    }
    case 'applyPin': {
      const {pin,id}=state.view;
      void loadView(()=>api(scoped('pin'),{id,pin,onlyMe:value}),()=>{
        if(state.pinHead)state.pinHead.expires=0;
        back();const m=state.view.messages?.find(m=>m.id===id);if(m)m.pinned=pin;
        if(state.view.pinHead)state.view.pinHead.expires=0;
        for(const result of state.stack.filter(v=>v.name==='messageResults')) {
          if(result.mode==='pins')result.checked=0;
          if(result.mode==='pins' && !pin){result.messages=result.messages.filter(m=>m.id!==id);result.selected?.delete(id);}
          else {const row=result.messages.find(m=>m.id===id);if(row)row.pinned=pin;}
        }
        void refreshPinned();
      },'Закрепление');return;
    }
    case 'audioSeek':openSeek(value);return;
    case 'videoSeek':openSeek({path:value});return;
    case 'seekStep':{
      const seek=state.view.seek;
      if(seek && (value===1 || value===-1)){
        seek.at=Math.max(0,Math.min(seek.duration,seek.at+seek.step*value));
        renderHud();
      }
      return;
    }
    case 'seekApply':finishSeek(true);return;
    case 'audioSpeed': {
      const playback=currentPlayback();
      if(playback?.id===value){
        const next=[1,1.5,2].find(rate=>rate>player.playbackRate) || 1;
        player.defaultPlaybackRate=player.playbackRate=next;syncPlayback();
      }
      return;
    }
    case 'listenAudio': case 'readAudio': void audioAction(action,value,token);return;
    case 'openDocument':openDocument(value,token);return;
    case 'documentScroll':case 'documentTools':case 'documentPage':case 'documentZoom':case 'documentAxis':case 'documentPaper':case 'documentClose':
      if(!openedDocument || openedDocument.view!==state.view)return;
      if(action==='documentClose'){state.view.tools=false;back();return;}
      if(action==='documentScroll'){openedDocument.scroll(value);return;}
      if(state.view.status!=='ready' && !(state.view.status==='error' && state.view.count>1))return;
      if(action==='documentPage'){void openedDocument.page(state.view.page+value);return;}
      if(action==='documentZoom'){openedDocument.zoom();return;}
      if(action==='documentPaper'){state.view.original=!state.view.original;state.view.tools=false;}
      else if(action==='documentAxis'){state.view.axis=state.view.axis==='x'?'y':'x';state.view.tools=false;}
      else state.view.tools=!state.view.tools;
      break;
    case 'assistant': void openAssistant().catch(e=>showNotice(t(e.message),t('Личный ассистент')));return;
    case 'saved': void resolveChat('me'); return;
    case 'pickAttachment':
      if(!state.topic?.closed && mayChooseAttachments(state.peer))forward({name:'pickAttachment'});
      return;
    case 'attachmentReply':{
      const source=state.view.name==='messageActions' && state.view.messages.length===1 && state.view.messages[0];
      if(source && source.id===value && !source.service && !state.topic?.closed && mayChooseAttachments(state.peer)){
        const text=messagePreview(source).replace(/\s+/gu,' ').trim();
        forward({name:'pickAttachment',reply:{id:source.id,text}});
      }
      return;
    }
    case 'attachmentStep':{
      const view=state.view,index=view.index+value;
      if(!attachment || view.name!=='attachment' || !view.parts[index])return;
      view.index=index;void previewAttachment(attachment,index);break;
    }
    case 'attachmentMode':
      if(state.view.name!=='attachment' || !state.view.chooseMode || state.view.uncertain || state.busy)return;
      if(value && state.view.spoiler){showNotice(t('Чтобы отправить оригинал файлом, сначала отключи спойлер.'),t('Вложение'));return;}
      state.view.asFile=value;break;
    case 'attachmentSpoiler':
      if(state.view.name==='attachment' && !state.view.uncertain && !state.view.asFile && !state.busy)state.view.spoiler=!state.view.spoiler;
      break;
    case 'attachmentCaptionPosition':
      if(state.view.name==='attachment' && state.view.caption?.trim() && !state.view.asFile && !state.view.uncertain && !state.busy)
        state.view.captionAbove=!state.view.captionAbove;
      break;
    case 'sendAttachment':{
      if(state.view.name!=='attachment' || state.busy || !attachment || attachment.id!==state.active || attachment.topic!==state.topic?.id)return;
      if(state.topic?.closed || !maySendAttachments(state.peer,attachment.files,state.view.asFile)){showNotice(t('В этот чат нельзя отправить такое вложение.'),t('Вложение'));return;}
      const form=new FormData();
      for(const file of attachment.files)form.append('photo',file);
      if(attachment.reply)form.set('replyId',String(attachment.reply.id));
      if(state.view.asFile)form.set('asFile','1');
      if(!state.view.asFile && state.view.captionAbove && state.view.caption?.trim())form.set('captionAbove','1');
      form.set('caption',state.view.caption || '');form.set('spoiler',state.view.spoiler?'1':'0');form.set('requestId',attachment.requestId);
      void perform(attachment.files.length===1?'attachment':'album',form);return;
    }
    case 'albumStep':
      if(state.view.name==='albumMedia' && state.view.members.some(m=>m.id===value))
        Object.assign(state.view,{id:value,resumeTime:0,sound:false,playerPath:null});
      break;
    case 'filePhotoSize':{
      const image=state.view.name==='media' && state.view.image;
      if(image?.kind!=='filePhoto' || image.path!==value.path || image.decoded)return;
      state.view.image={...image,width:value.width,height:value.height,decoded:true};
      if(state.view.zoomRequested){delete state.view.zoomRequested;forward(openPhotoZoom(state.view.image));return;}
      break;
    }
    case 'zoomPhoto':
      if(value.kind==='filePhoto' && !value.decoded){state.view.zoomRequested=true;return;}
      forward(openPhotoZoom(value));return;
    case 'photoLocate': state.view.locating=true;break;
    case 'photoRegion':
      if(state.view.name!=='photoZoom' || !state.view.locating)return;
      Object.assign(state.view,{x:value.x,y:value.y,locating:false,tools:false});break;
    case 'photoTextMode':
      if(state.view.name!=='photoZoom' || !state.view.tools || state.view.locating)return;
      state.view.inverted=!state.view.inverted;state.view.tools=false;break;
    case 'photoFit':state.view.tools=false;back();return;
    case 'photoPan': panPhoto(state.view,value);break;
    case 'photoTools': state.view.tools=!state.view.tools;break;
    case 'photoLevel': {
      changePhotoZoom(state.view,value);
      state.view.tools=false;break;
    }
    case 'photoAxis': state.view.axis=state.view.axis==='x'?'y':'x';state.view.tools=false;break;
    case 'toggleMedia': glasses.toggleMedia(value);return;
    case 'linkedStart':
      if(state.view.name==='linkedStart')void loadView(()=>api(scoped('start-bot'),{start:state.view.start,requestId:state.view.requestId}),()=>{
        showFeed();void refresh({force:true});
      },'Запустить бота');
      return;
    case 'profileMessage':
      if(state.view.name==='profile' && state.profile?.id===state.active && state.profile.canSend && !state.topic?.closed)openMessageEditor();
      return;
    case 'profileShared':
      if(state.view.name==='profile' && state.profile?.id===state.active && Object.hasOwn(sharedSections,value))void messageResults(value);
      return;
    case 'commonGroups': case 'commonGroupsMore':{
      const origin=state.view,more=action==='commonGroupsMore';
      if(state.profile?.id!==state.active || state.profile.kind!=='user' || (more?origin.name!=='commonGroups' || !origin.next:origin.name!=='profile'))return;
      void loadView(()=>api(chatPath()+'/common-groups?cursor='+(more?origin.next:'0')),page=>{
        if(origin!==state.view)return;
        if(!more){forward({name:'commonGroups',...page});return;}
        const chats=new Map(origin.chats.map(c=>[c.id,c]));
        const first=page.chats.find(c=>!chats.has(c.id));
        for(const c of page.chats)chats.set(c.id,c);
        Object.assign(origin,{chats:[...chats.values()],next:page.next,focus:first?.id});
      },'Общие группы');return;
    }
    case 'openCommonGroup':{
      if(state.view.name!=='commonGroups')return;
      const peer=state.view.chats.find(c=>c.id===value);
      if(peer){state.view.focus=value;openLinkedChat({peer});}
      return;
    }
    case 'profilePhotos':{
      const origin=state.view;
      void loadView(()=>api(chatPath()+'/profile-photos'),data=>{
        if(state.view!==origin)return;
        if(!data.photos.length){showNotice(t('Фотографий профиля пока нет.'),t('Фото профиля'));return;}
        forward({name:'profilePhotos',...data,index:0,peerId:state.peer.id,title:state.profile.name});
      },'Фото профиля');return;
    }
    case 'profilePhotoStep':{
      const view=state.view;
      if(view.name!=='profilePhotos')return;
      if(value===1 && view.index+1===view.photos.length && view.next){
        const cursor=view.next;
        void loadView(()=>api(chatPath()+'/profile-photos?cursor='+encodeURIComponent(cursor)),data=>{
          if(state.view!==view)return;
          const known=new Set(view.photos.map(p=>p.id));
          for(const p of data.photos)if(!known.has(p.id)){known.add(p.id);view.photos.push(p);}
          view.next=data.next;view.index=Math.min(view.index+1,view.photos.length-1);
        },'Фото профиля');return;
      }
      view.index=Math.max(0,Math.min(view.index+value,view.photos.length-1));break;
    }
    case 'profile': void loadView(()=>api(chatPath()+'/profile'),p=>{
      if(p.id===state.peer?.id && p.kind!=='saved')state.peer.identityBadge=p.identityBadge;
      state.profile=p; forward({name:'profile',page:0});
    },'Профиль'); return;
    case 'profilePage': state.view.page=value; break;
    case 'topic': state.view.focusTopic=value.id;openBot(state.active,state.peer,value); return;
    case 'topicSearch':onGlasses({action:'editor',value:'topicSearch'});return;
    case 'clearTopicSearch':filterTopics('');return;
    case 'toggleUnreadTopics': {
      const view=state.view;
      if(view.name!=='topics')return;
      view.unreadOnly=!view.unreadOnly;filterTopics('');return;
    }
    case 'retryTopics': void fetchTopics();return;
    case 'moreTopics': void fetchTopics(true); return;
    case 'savedGifs':{
      if(!state.peer?.canGif || state.topic?.closed)return;
      const origin=state.view;
      void loadView(()=>api('/api/gifs'),({gifs})=>{
        if(state.view===origin)forward({name:'savedGifs',gifs,index:0,requestId:deliveryId(),checked:Date.now(),revision:gifRevision,instance:serverInstance});
      },t('Сохранённые GIF'));return;
    }
    case 'gifStep':{
      const view=state.view;
      if(view.name!=='savedGifs' || state.busy || view.uncertain || ![-1,1].includes(value) || view.gifs.length<2)return;
      view.index=(view.index+value+view.gifs.length)%view.gifs.length;
      view.requestId=deliveryId();
      break;
    }
    case 'sendGif':{
      const view=state.view;
      if(view.name==='savedGifs' && view.gifs[view.index]?.id===value && state.peer?.canGif && !state.topic?.closed)
        void perform('gif',{id:value,requestId:view.requestId});
      return;
    }
    case 'saveMessageGif':{
      const view=state.view,message=view.name==='messageActions' && view.messages.length===1 && view.messages[0];
      if(message?.id!==value || message.visual?.kind!=='gif')return;
      void loadView(()=>api(scoped('save-gif'),{messageId:value,id:message.visual.key}),()=>{
        if(state.view===view){back();showNotice(t('GIF сохранена'),t('Сохранённые GIF'));}
      },t('Сохранённые GIF'));return;
    }
    case 'stickers':{
      const origin=state.view;
      if(state.topic?.closed || !(state.peer?.canSticker ?? state.peer?.canSend))return;
      let reply;
      if(origin.name==='messageActions'){
        const source=origin.messages.length===1 && origin.messages[0];
        if(!source || source.service || source.id!==value)return;
        reply={id:source.id,text:messagePreview(source).replace(/\s+/gu,' ').trim()};
      }
      void loadView(()=>api('/api/stickers'),library=>{
        if(state.view!==origin)return;
        const section=library.recentIds.length || !library.favoriteIds.length?'recent':'favorites';
        forward({name:'stickers',section,library,reply,page:0,checked:Date.now(),revision:stickerRevision,instance:serverInstance});
      },t('Стикеры'));return;
    }
    case 'stickerSection':{
      const view=state.view;
      if(view.name!=='stickers' || view.section===value || state.busy)return;
      const builtin=['recent','favorites'].includes(value);
      if(!builtin && !view.library.packs.some(p=>p.id===value))return;
      void loadView(()=>api('/api/stickers'+(builtin?'':'?pack='+encodeURIComponent(value))),result=>{
        if(state.view!==view)return;
        if(builtin)view.library=result;
        Object.assign(view,{section:value,packStickers:builtin?null:result.stickers,page:0,focus:'tab'});
      },t('Стикеры'));return;
    }
    case 'stickerPage':
      if(state.view.name==='stickers')Object.assign(state.view,{page:value,focus:null});
      break;
    case 'pickSticker':{
      const view=state.view;
      if(view.name!=='stickers' || state.busy)return;
      const sticker=(view.packStickers || view.library.stickers).find(s=>s.id===value);
      if(!sticker)return;
      view.focus=value;
      forward({name:'stickerConfirm',sticker,reply:view.reply,requestId:deliveryId(),favorite:view.library.favoriteIds.includes(value)});return;
    }
    case 'stickerFavorite':{
      const view=state.view,picker=state.stack.at(-1);
      if(view.name!=='stickerConfirm' || picker?.name!=='stickers' || typeof value!=='boolean')return;
      void loadView(()=>api('/api/stickers/favorite',{id:view.sticker.id,favorite:value}),library=>{
        picker.library=library;view.favorite=library.favoriteIds.includes(view.sticker.id);
      },t('Стикеры'));return;
    }
    case 'sendSticker':
      if(state.view.name==='stickerConfirm' && state.view.sticker.id===value && !state.topic?.closed && (state.peer?.canSticker ?? state.peer?.canSend))
        void perform('sticker',{id:value,requestId:state.view.requestId,replyId:state.view.reply?.id});
      return;
    case 'businessReplies':{
      const origin=state.view;
      void loadView(()=>api(scoped('business-replies')),result=>{
        if(state.view!==origin)return;
        if(origin.name==='businessReplies')Object.assign(origin,result,{checked:Date.now()});
        else forward({name:'businessReplies',...result,checked:Date.now()});
      },'Шаблоны Telegram');return;
    }
    case 'businessReview':{
      const origin=state.view;
      void loadView(()=>api(scoped('business-replies?id='+value)),result=>{
        if(state.view===origin)forward({...result,nameOfReply:result.name,name:'businessReview',requestId:deliveryId()});
      },'Шаблоны Telegram');return;
    }
    case 'businessRead':showNotice(value,t('Шаблоны Telegram'));return;
    case 'businessInsert':{
      if(state.view.name!=='businessReview' || state.view.insert!==value)return;
      while(state.stack.length && state.view.name!=='editor')back();
      if(state.view.name==='editor'){state.view.section=state.view.inputSection || 'compose';changeDraft(value);}
      break;
    }
    case 'businessSend':{
      const view=state.view;
      if(view.name!=='businessReview')return;
      void loadView(()=>api(scoped('business-replies'),{id:view.id,version:view.version,requestId:view.requestId}),()=>{
        if(state.view===view){showFeed();void refresh({force:true});}
      },'Шаблоны Telegram');return;
    }
    case 'emojiPacks':{
      const origin=state.view;
      const target=origin.name==='reactionPicker'?'reaction':origin.name==='savedTagPicker'?'tag':'message';
      if(target==='reaction' && (!origin.canBrowseCustom || origin.sending || origin.request))return;
      void loadView(()=>api(scoped('emoji-packs')),result=>{
        if(state.view===origin)forward({name:'emojiPacks',section:'installed',...result,target,picker:target==='reaction'?origin:undefined});
      },'Наборы эмодзи');return;
    }
    case 'emojiPackSection':{
      const origin=state.view;
      if(origin.name!=='emojiPacks' || !['installed','featured'].includes(value))return;
      void loadView(()=>api(scoped('emoji-packs?section='+value)),result=>{
        if(state.view===origin)Object.assign(origin,{section:value,packs:result.packs,focusPack:undefined});
      },'Наборы эмодзи');return;
    }
    case 'emojiPack':{
      const origin=state.view;
      if(origin.name!=='emojiPacks')return;
      void loadView(()=>api(scoped('emoji-packs?id='+encodeURIComponent(value.id)+'&section='+origin.section)),result=>{
        if(state.view!==origin)return;
        origin.focusPack=value.id;
        forward({...result,name:'emojiPack',title:result.name,index:result.items.length?1:0,start:0,target:origin.target,picker:origin.picker});
      },'Наборы эмодзи');return;
    }
    case 'emojiPackMove':
      if(state.view.name!=='emojiPack' || !Number.isInteger(value))return;
      focusPackEmoji(state.view,state.view.index+value);break;
    case 'lockedEmoji':
    case 'blockedPackReaction':{
      const pack=state.view;
      if(pack.name!=='emojiPack')return;
      const at=pack.items.findIndex(emoji=>emoji.id===value.id);
      if(at<0)return;
      focusPackEmoji(pack,at+1);
      if(action==='lockedEmoji')showNotice(t('Для этого эмодзи нужен Telegram Premium.'),t('Эмодзи'));
      else showNotice(t(pack.picker?.packRestriction==='limit'?'Достигнут лимит разных реакций. Выбери реакцию, которая уже есть под сообщением.':'Для этой реакции нужен Telegram Premium.'),t('Реакции'));
      return;
    }
    case 'pickCustomEmoji':{
      const pack=state.view,target=pack.target;
      if(pack.name!=='emojiPack' || !pack.items.some(item=>item.id===value.id))return;
      if(target==='reaction'){
        const picker=pack.picker,index=state.stack.indexOf(picker);
        if(index<0 || !picker.canBrowseCustom || picker.path!==scoped('reaction'))return;
        const key='custom:'+value.id;
        state.view=state.stack.splice(index)[0];
        changeReaction(picker.id,key,!picker.previous.includes(key),picker);return;
      }
      if(target==='tag'){
        const tagView=state.stack.findLast(v=>v.name==='savedTagPicker');
        if(!tagView)return;
        const key='custom:'+value.id,tag={key,emoji:value.emoji,title:'',count:0};
        while(state.stack.length && state.view!==tagView)back();
        onGlasses({action:'toggleTag',value:tag});return;
      }
      while(state.stack.length && state.view.name!=='editor')back();
      changeDraft(value.emoji,undefined,undefined,value.id);break;
    }
    case 'insertEmoji': back();changeDraft(value);break;
    case 'editWords': forward({name:'editWords'});return;
    case 'reviewWord': {
      const review=state.view.dictationReview;
      if(state.view.section!=='dictationReview' || review?.text!==state.draft || state.draft.slice(value.start,value.end)!==value.word ||
        !review.words.some(r=>r.offset===value.start && r.length===value.end-value.start))return;
      forward({name:'word',start:value.start,end:value.end});return;
    }
    case 'extendWords':
      forward({name:'editWords',anchor:{start:state.view.start,end:state.view.end}});return;
    case 'word': {
      const anchor=state.view.anchor;
      if(!anchor){forward({name:'word',...value});return;}
      const first=state.stack.pop();
      state.view={...first,start:Math.min(anchor.start,value.start),end:Math.max(anchor.end,value.end),multiple:anchor.start!==value.start};
      break;
    }
    case 'dictateWord': void startVoice(true,{start:state.view.start,end:state.view.end,fragment:true});return;
    case 'replaceWord': {
      const { start, end } = state.view;
      returnToEditor();
      state.view.section = 'keys';
      state.view.selection = { start, end, fragment:true };
      if (/^[0-9]+$/.test(state.draft.slice(start,end)) && state.view.alphabet !== 'symbols') {
        state.view.lastAlphabet = state.view.alphabet;
        state.view.alphabet = 'symbols';
      }
      state.cursor = start;
      break;
    }
    case 'deleteWord': {
      const {start,end}=state.view;
      changeDraft('',start,end+(state.draft[end]===' '?1:0));returnToEditor();return;
    }
    case 'cursorWord': state.cursor=state.view[value];returnToEditor();return;
    case 'dictate': void startVoice(true,state.view.selection?{...state.view.selection}:null);return;
    case 'speechLanguage':{
      if(state.view.name!=='editor' && !(state.view.name==='voice' && state.voice?.data && !state.voice.working))return;
      const editor=state.view;
      const keyboard=state.voice?.keyboard || (editor.alphabet==='symbols'?editor.lastAlphabet:editor.alphabet) || language();
      forward({name:'speechLanguage',keyboard});return;
    }
    case 'setSpeechLanguage':{
      if(state.view.name!=='speechLanguage')return;
      state.speechPreference=speechPreference(value);
      try {localStorage.setItem(speechKey,state.speechPreference);}catch{}
      if(state.voice){
        state.voice.language=dictationLanguage(state.speechPreference,state.voice.keyboard);
        if(state.voice.unrecognizedLanguage)state.voice.inputIssue=state.voice.unrecognizedLanguage===state.voice.language?'Речь не обнаружена':null;
      }
      back();return;
    }
    case 'recordDictationAgain':void recordDictationAgain();return;
    case 'recognizeDictation':if(state.voice?.data && !state.voice.working)void recognizeDictation(state.voice);return;
    case 'mainApp': void perform('mainapp',{},true);return;
    case 'directoryApp': {
      const view = state.view;
      const origin = view.name === 'dialogActions' ? state.stack.at(-1) : view;
      const row = view.name === 'dialogActions' ? view.row : state.chats.find(chat=>chat.id===value);
      if (origin?.name !== 'chats' || row?.id !== value || row.kind !== 'bot' || !row.mainApp) return;
      state.lastChat = value;
      origin.appFocus = value;
      view.openingApp = value;
      void loadView(async () => {
        try {return await requestMiniApp(chatPath(value)+'/mainapp',{});}
        finally {delete view.openingApp;}
      }, result=>{
        if(!result || state.view!==view)return;
        if (view !== origin) state.view = state.stack.pop();
        openWeb(result.web, true);
      }, 'Открыть приложение');
      return;
    }
    case 'webMenu': if(state.web && state.view.name==='web') forward({name:'webMenu'});return;
    case 'webMode':
      if (state.view.name==='webMenu') back();
      state.web.focused = !state.web.focused;
      renderHud();
      if (state.web.focused) void webAct('next');
      return;
    case 'webPopup': if(state.web?.popup?.token===value.token)void webAct('popup',value);return;
    case 'webChoice': if(state.web?.choice?.token===value.token)void webAct('choice',value);return;
    case 'webAct': void webAct(value,token ? {token} : undefined);return;
    case 'webTap': void webAct('tap',value);return;
    case 'closeWeb': void webAct('close');return;
    case 'folderTabs': glasses.focusFolderTabs(); return;
    case 'folder':
      if(state.view.name==='forwardPicker'){
        if(value!==state.view.folder)void loadRecipients(state.view,'',32,value);
      } else resetList(value);
      return;
    case 'clearSearch': resetList(state.folder); return;
    case 'resolve': void resolveChat(value); return;
    case 'retryChats': void refreshList(); return;
    case 'moreChats': state.chatLimit += 32; listGeneration++; void refreshList(); return;
    case 'voiceReply': {
      const source=state.view.name==='messageActions' && state.view.messages.find(m=>m.id===value);
      if(source && !source.service)void startVoice(false,null,{id:source.id,text:messagePreview(source)});
      return;
    }
    case 'record': {
      if(value==null){void startVoice();return;}
      const prompt=pendingBotReply(state);
      if(prompt?.id===value)void startVoice(false,null,{id:prompt.id,text:messagePreview(prompt)});
      return;
    }
    case 'stopVoice': void stopVoice(); return;
    case 'sendVoice': if (voiceBlob && state.voice?.peer === state.active) void perform('voice', voiceBlob); return;
    case 'dialogContext':{
      const row=state.chats.find(chat=>chat.id===value);
      if(state.view.name!=='chats' || !row)return;
      state.lastChat=row.id;
      delete state.view.appFocus;
      if (row.kind === 'community') { openCommunity(row.id); return; }
      forward({name:'dialogActions',row,localKeys:row.id===servicePeer?deviceInbox.rows.map(r=>r.key):undefined});
      return;
    }
    case 'dialogRead':case 'dialogUnread':case 'dialogArchive':case 'dialogUnarchive':{
      if(state.view.name!=='dialogActions')return;
      const {row,localKeys}=state.view;
      const operation={dialogRead:'read',dialogUnread:'unread',dialogArchive:'archive',dialogUnarchive:'unarchive'}[action];
      const localOnly=operation==='read' && localKeys?.length && !row.topMessage;
      void loadView(()=>localOnly?Promise.resolve():api('/api/chats/'+encodeURIComponent(row.id)+'/organize',{action:operation,maxId:row.topMessage}),()=>{
        if(operation==='read' && localKeys)deviceInbox.read(localKeys);
        listGeneration++;folderCache.clear();back();
      },'Чаты');
      return;
    }
    case 'community': openCommunity(value); return;
    case 'communityMember': if (state.view.name === 'community' && value.readable) openBot(value.id, value); return;
    case 'communityAbout': showNotice(state.view.about || t('Описание не указано.'), state.view.community.name); return;
    case 'open': openBot(value); return;
    case 'view':
      if(value.name==='albumMedia'){openAlbum(value);return;}
      forward(value);
      if (value.name === 'commands') void loadBotMenu(true);
      return;
    case 'loadOlder': void loadOlder(); return;
    case 'back':
      if(state.notice || state.view.name!=='feed' || state.view.seek || !state.view.replyTrail?.length){back();return;}
      void jumpToReplyMessage(state.view.replyTrail.at(-1));return;
    case 'backToReply':
      if(state.view.name==='feed' && state.view.replyTrail?.length)void jumpToReplyMessage(state.view.replyTrail.at(-1));
      return;
    case 'latest': goToLatest();break;
    case 'loadNewer': void loadNewer();return;
    case 'bots': linkedOrigins.length=0; state.stack = []; state.view = rootView(); if (state.chatDirectory) void refreshList(); break;
    case 'botsPage': state.view.page = value; break;
    case 'sendBotCommand':
      if(state.view.name==='commands' && state.peer?.canSend && !state.topic?.closed &&
          state.botCommands?.some(cmd=>commandText(cmd)===value))send(value);
      return;
    case 'send': send(value); return;
    case 'press': {
      const { messageId, button: { id, row, column, article, kind } } = value;
      void perform('press', { messageId, id, row, column, article },kind==='mini');
      return;
    }
    case 'link': if(state.chatDirectory) void perform('link',{url:value}); else showNotice(value,t('Ссылка')); return;
    case 'phoneOnly': showNotice(t('Эту кнопку можно открыть в Telegram на телефоне.')); return;
    case 'dismiss': if(state.notice?.deviceKey)deviceInbox.dismiss(state.notice.deviceKey);state.notice = null; break;
    case 'noticePage': state.notice.page = value; break;
    case 'editor':
      if(value==='albumCaption' && (state.view.name!=='attachment' || state.view.uncertain || state.busy))return;
      if(value==='message'){openMessageEditor();return;}
      if(value==='webText'){void openWebField();return;}
      state.draft=value==='albumCaption'?state.view.caption || '':value==='topicSearch'?state.view.query || '':'';
      state.cursor=state.draft.length;
      forward({ name: 'editor', target: value, alphabet: value === 'bot' ? 'en' : language() });
      return;
    case 'commandPage':state.view.commandPage=value;break;
    case 'completeCommand':{
      const prefix=commandPrefix(state.draft,state.cursor);
      if(state.view.name!=='editor' || state.view.target!=='message' || state.topic?.closed || !state.peer?.canSend ||
          !matchingCommands(state.botCommands || [],prefix).some(cmd=>commandText(cmd)===value))return;
      // Reuse an existing separator so arguments and entity offsets survive completion.
      const end=state.cursor;
      const separator=state.draft[end]===' ' ? 1 : 0;
      changeDraft(value+(!state.draft[end] || separator?' ':''),0,end+separator);
      if(state.view.section==='botCommands')state.view.section=state.view.inputSection || 'compose';
      delete state.view.group;break;
    }
    case 'openMentions':openMentions();return;
    case 'searchMentions':{
      const returnDraft={draft:state.draft,cursor:state.cursor};
      state.draft=state.view.query;state.cursor=state.draft.length;
      forward({name:'editor',target:'mentionSearch',returnDraft,alphabet:language()});return;
    }
    case 'moreMentions':{
      const picker=state.view;
      if(picker.next==null)return;
      void loadView(()=>api(scoped('mention-candidates?'+new URLSearchParams({q:picker.query,offset:picker.next}))),page=>{
        if(state.view!==picker)return;
        const seen=new Set(picker.choices.map(p=>p.id));
        picker.choices.push(...page.choices.filter(p=>!seen.has(p.id)));picker.next=page.next;
      },t('Упомянуть'));return;
    }
    case 'insertMention':{
      const picker=state.view,editor=state.stack.at(-1);
      if(!editor?.canMention || picker.scope!==draftKey() || !picker.choices.some(p=>p===value))return;
      const insert=memberInsertion(state.draft,picker.slot,value);
      if(state.draft.length+insert.value.length-(insert.end-insert.start)>4096){
        showNotice(t('Для упоминания не хватает места.'),t('Упомянуть'));return;
      }
      state.view=state.stack.pop();
      changeDraft(insert.value,insert.start,insert.end,null,insert.range);break;
    }
    case 'alphabet':
      if(state.view.alphabet!=='symbols')state.view.lastAlphabet=state.view.alphabet;
      state.view.alphabet = value; state.view.section = 'keys'; delete state.view.group; break;
    case 'case': state.view.upper=!state.view.upper;break;
    case 'section':
      if(state.view.name==='editor' && (!state.view.section || ['compose','keys'].includes(state.view.section))){
        state.view.inputSection=state.view.section || 'compose';
        state.view.openedWithPhrases=false;
      }
      if(value==='botCommands')state.view.commandPage=0;
      if(value==='phraseMatches')state.view.phrasePage=0;
      state.view.section = value;
      delete state.view.group;
      delete state.view.spelling;
      state.view.pattern = '';
      break;
    case 'wordGroup':
      if ((state.view.pattern || '').length < 32) state.view.pattern = (state.view.pattern || '') + String(value);
      break;
    case 'unpattern': state.view.pattern = state.view.pattern.slice(0, -1); break;
    case 'beginSpelling': state.view.spelling = ''; break;
    case 'endSpelling': delete state.view.spelling; break;
    case 'unspell': state.view.spelling = Array.from(state.view.spelling).slice(0, -1).join(''); break;
    case 'spellLetter': {
      const view = state.view;
      const prefix = draftWordPrefix(state.draft, state.cursor, view.alphabet, view);
      view.spelling += view.upper && !prefix && !view.spelling ? value.toUpperCase() : value;
      if (Array.from(view.spelling).length === view.pattern.length) {
        acceptWord(prefix + view.spelling, prefix ? state.cursor - prefix.length : undefined);
      }
      break;
    }
    case 'insertWord': acceptWord(value); break;
    case 'managePhrases':state.view.managePhrases=!state.view.managePhrases;break;
    case 'phrasePage':state.view.phrasePage=value;break;
    case 'dictatePhrase':
    case 'editPhrase':{
      const original=value && phrases.rows.find(r=>r.id===value.id);
      if(value && original?.text!==value.text){renderHud();return;}
      const returnDraft={draft:state.draft,cursor:state.cursor};
      const seed=original?.text ?? (action==='editPhrase' && state.draft.length<=phraseLength?state.draft:'');
      Object.assign(state,{draft:seed,cursor:seed.length});
      forward({name:'editor',target:'personalPhrase',alphabet:state.view.alphabet,lastAlphabet:state.view.lastAlphabet,originalPhrase:original,returnDraft});
      if(action==='dictatePhrase')void startVoice(true);
      return;
    }
    case 'confirmPhraseRemoval':void savePersonalPhrase(true);return;
    case 'completePhrase':
    case 'usePhrase':{
      const view=state.view;
      if(view.name!=='editor' || !phrases.rows.some(r=>r.id===value.id && r.text===value.text)){renderHud();return;}
      const match=matchingPhrases(view,state.draft,state.cursor,phrases.rows).find(s=>s.id===value.id);
      if(action==='completePhrase' && (!match || match.start!==value.start || match.end!==value.end)){renderHud();return;}
      if(match){
        changeDraft(match.text,match.start,match.end);
        view.section=view.target==='quickReply'?'reviewReply':action==='completePhrase'?'keys':view.inputSection || 'compose';break;
      }
      value=value.text;
    }
      // Both built-in and personal replies go through the ordinary draft review.
    case 'quickPhrase':
      if (state.view.target === 'quickReply') {
        changeDraft(value, 0, state.draft.length);
        state.view.section = 'reviewReply';
      } else {
        const {start,end}=state.view.selection || {start:state.cursor,end:state.cursor};
        const insert=dictatedInsert(state.draft,start,end,value);
        const limit=state.view.target==='albumCaption'?1024:4096;
        if(state.draft.length-(end-start)+insert.length>limit){
          showNotice(t('Для фразы не хватает места. Сократи черновик и попробуй ещё раз.'),t('Быстрые ответы'));return;
        }
        changeDraft(insert,start,end);
        state.view.section = state.view.inputSection || 'compose';
      }
      break;
    case 'copyEdit': state.clipboard=state.draft;showNotice(t('Текст доступен для вставки на очках.'),t('Скопировано в буфер очков'));return;
    case 'paste': if (state.clipboard) changeDraft(state.clipboard); break;
    case 'completeWord': {
      const prefix = draftWordPrefix(state.draft, state.cursor, state.view.alphabet, state.view);
      if (prefix && value.end === state.cursor && value.start === state.cursor - prefix.length) {
        acceptWord(value.word, value.start);
      }
      break;
    }
    case 'cursorStep':
      state.cursor=state.view.selection ? (value<0?state.view.selection.start:state.view.selection.end) : boundary(state.draft,state.cursor,value);
      delete state.view.selection;break;
    case 'cursorEdge':
      delete state.view.selection;
      state.cursor=value==='start'?0:state.draft.length;
      break;
    case 'selectDraft':
      if(!state.draft)break;
      state.view.selection={start:0,end:state.draft.length};
      state.cursor=0;
      state.view.section=state.view.inputSection || 'compose';
      break;
    case 'undo': {
      delete state.view.selection;
      const old=state.view.undo?.pop();if(!old)break;
      delete state.view.dictationReview;
      if(state.view.steps)state.view.steps.length=old.stepCount;
      state.draft=old.draft;state.cursor=old.cursor;state.view.customEmoji=old.customEmoji || [];state.view.mentions=old.mentions || [];
      if(state.view.target==='message') {
        state.view.dirty=true;state.view.userTyped=true;
        if(Object.hasOwn(old,'reply'))state.view.reply=old.reply;
        drafts.set(draftKey(),{...old,version:state.view.baseVersion,reply:state.view.reply});updateTabDrafts();
      }
      break;
    }
    case 'group': state.view.group = value; break;
    case 'letter': changeDraft(value);delete state.view.group;state.view.upper=false;break;
    case 'char':
      changeDraft(value);
      if(value==='/' && state.view.target==='message' && !state.topic?.closed && state.peer?.canSend &&
          commandPrefix(state.draft,state.cursor)==='/' && state.botCommands?.length){
        state.view.inputSection=state.view.section==='keys'?'keys':'compose';
        state.view.section='botCommands';state.view.commandPage=0;delete state.view.group;
      }
      if(value==='@' && state.view.canMention && mentionSlot(state.draft,state.cursor).start<state.cursor){
        openMentions();return;
      }
      break;
    case 'erase':
    case 'erasePreviousWord': {
      if (state.view.name !== 'editor') return;
      const index=state.cursor ?? state.draft.length;
      if (state.view.selection) changeDraft('');
      else if (index > 0) {
        const start=action==='erasePreviousWord' ? previousWordStart(state.draft,index) : boundary(state.draft,index,-1);
        changeDraft('',start,index);
      }
      break;
    }
    case 'submit': void submitDraft(); return;
  }
  renderHud();
}

const glasses = createGlasses(preview, onGlasses, connection => {
  if(connection==='simulatorExitRequested'){
    $('#reopen-display').hidden=false;
    return;
  }
  const target = $('#device-status');
  const closed=connection==='closed';
  $('#reopen-display').hidden=!closed;
  preview.closest('.preview').hidden=closed || !(guestMode || query.has('preview'));
  target.closest('.device-row').classList.toggle('connected', connection === 'connected');
  if(closed)deviceStatus='Экран очков закрыт';
  else if(connection==='connected')deviceStatus='Интерфейс G2 готов';
  else if(connection==='preview')deviceStatus=preview.closest('.preview').hidden?'Ожидаем Even G2':'Предпросмотр в браузере';
  else if(localSimulator && !preview.closest('.preview').hidden)deviceStatus='Симулятор G2 не подключился. Доступен экран предпросмотра.';
  else deviceStatus='Ошибка подключения G2';
  target.textContent=t(deviceStatus);
}, async (id, kind, source) => {
  let path = String(id).startsWith('sticker/') ? '/api/stickers/'+id.split('/')[1]+'/thumb'
    : (kind === 'community' ? '/api/communities/' : '/api/chats/') + id + '/avatar';
  if(source){
    const params=new URLSearchParams({message:source.messageId});
    if(source.topicId)params.set('topic',source.topicId);
    path='/api/chats/'+source.chatId+'/avatar?'+params;
  }
  const result = await fetchAPI(path, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
  if (!result.ok || result.status === 204) return null;
  return result.blob();
}, async media => {
  const response=await fetchAPI(media.path,{headers:{Authorization:'Bearer '+token},signal:media.signal,cache:'no-store'});
  if(response.status===204)return null;
  if(!response.ok){
    const retryAfter=response.headers.get('Retry-After');
    const wait=retryAfter && (/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-Date.now());
    throw Object.assign(new Error('Недоступно'),{status:response.status,retryAfterMs:Math.max(0,wait || 0)});
  }
  return {blob:await response.blob(),textColor:response.headers.get('X-Even-Text-Color')==='1'};
},frames=>exposure.present(frames),pinViewportChanged,guestMode,guestMode || query.has('preview'));

$('#reopen-display').addEventListener('click',async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try{await glasses.reopenDisplay(localSimulator);}
  catch{deviceStatus='Не удалось открыть экран G2.';$('#device-status').textContent=t(deviceStatus);}
  finally{button.disabled=false;}
});

function boot() {
  if(bootJob)return bootJob;
  clearTimeout(bootTimer);
  bootJob=connectSession().finally(()=>{bootJob=null;});
  return bootJob;
}
async function connectSession() {
  $('#reconnect').hidden = true;
  $('#auth-error').hidden = true;
  try {
    const result = await api('/api/session', { ...(launch && { launch }), ...(!guestMode && { persistLogin: true }) });
    launch = null;
    bootDelay=1000;state.connectionError=false;
    adoptSessionToken(result.token);
    applySession(result);
    if(result.persistenceWarning){
      $('#auth-error').textContent=t(result.persistenceWarning);
      $('#auth-error').hidden=false;
    }
  } catch (error) {
    state.connectionError=true;
    $('#auth-error').textContent = error.status ? t(error.message) : t('Не удалось подключиться к серверу. Проверь соединение и повтори.');
    $('#auth-error').hidden = false;
    $('#reconnect').hidden = false;
    if (state.stage==='loading' && transientConnection(error)){
      const delay=error.retryAfterMs || (error.status===429?60000:bootDelay);
      bootTimer=setTimeout(boot,delay);
      bootDelay=Math.min(30000,bootDelay*2);
    }
    renderHud();
  }
}

async function authenticate(operation, body, form) {
  const errorBox = $('#auth-error');
  errorBox.hidden = true;
  const controls = form ? [...form.elements] : [$('#logout'), ...document.querySelectorAll('.reset-auth')];
  for (const control of controls) control.disabled = true;
  try {
    if (operation === 'start') Object.assign(body, { persistLogin: true, remember: 'on' });
    const result = await api(`/api/auth/${operation}`, body);
    form?.reset();
    adoptSessionToken(result.token);
    applySession(result);
    if (result.persistenceWarning) {
      errorBox.textContent = t(result.persistenceWarning);
      errorBox.hidden = false;
    }
    if (result.stage === 'code') forms.code.elements.code.focus();
    if (result.stage === 'password') forms.password.elements.password.focus();
  } catch (error) {
    if (error.status === 401) { void boot(); return; }
    if (devicePackage && operation==='start' && localApi) applySession((await localApi).visibleState());
    errorBox.textContent = t(error.message);
    errorBox.hidden = false;
    if (operation === 'password') form?.reset();
  } finally {
    for (const control of controls) control.disabled = false;
  }
}

const fileInput=$('#media-import input');
let chooserTarget;
fileInput.addEventListener('click',()=>{chooserTarget={view:state.view,generation:state.generation};});
fileInput.addEventListener('change',()=>{
  const files=Array.from(fileInput.files || []),target=chooserTarget;
  fileInput.value='';chooserTarget=null;
  if(!files.length || !['feed','pickAttachment'].includes(state.view.name) || state.busy || state.notice ||
    target && (target.view!==state.view || target.generation!==state.generation))return;
  if(files.length>10){showNotice(t('Можно выбрать до 10 вложений.'),t('Альбом'));return;}
  if(files.some(f=>!f.size || f.size>16*1024*1024)){showNotice(t('Выбери файл до 16 МБ.'),t('Вложение'));return;}
  const total=files.reduce((n,f)=>n+f.size,0);
  if(total>48*1024*1024){showNotice(t('Альбом должен быть меньше 48 МБ.'),t('Альбом'));return;}
  const supports=asFile=>files.every(f=>supportsAttachment(f,asFile,files.length));
  if(!supports(false) && !supports(true)){showNotice(t('Выбери фотографии JPEG, PNG или WebP, видео MP4 или отдельный GIF.'),t('Вложение'));return;}
  const media=maySendAttachments(state.peer,files,false),original=maySendAttachments(state.peer,files,true);
  if(state.topic?.closed || (!media && !original)){showNotice(t('В этот чат нельзя отправить такое вложение.'),t('Вложение'));return;}
  const parts=files.map(file=>({name:file.name,size:file.size,type:file.type}));
  const reply=state.view.name==='pickAttachment'?state.view.reply:undefined;
  const upload={files,parts,reply,id:state.active,topic:state.topic?.id,requestId:deliveryId()};
  attachment=upload;
  const view={name:'attachment',parts,reply,index:0,chooseMode:media && original,asFile:!media};
  if(state.view.name==='pickAttachment'){state.view=view;renderHud();}
  else forward(view);
  void previewAttachment(upload,0);
});

async function previewAttachment(upload,index){
  const file=upload.files[index],part=upload.parts[index];
  if(part.previewed || !supportsAttachment(file,true,1))return;
  part.previewed=true;
  const url=URL.createObjectURL(file);
  try{
    const image=new Image();image.src=url;await image.decode();
    if(attachment!==upload)return;
    const size=Math.min(image.naturalWidth,image.naturalHeight);
    if(!size)return;
    const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
    canvas.getContext('2d').drawImage(image,(image.naturalWidth-size)/2,(image.naturalHeight-size)/2,size,size,0,0,64,64);
    part.thumbnail=canvas;renderHud();
  }catch{ /* A document can still be sent when the phone cannot preview it. */ }
  finally{URL.revokeObjectURL(url);}
}
for (const [operation, form] of Object.entries(forms)) {
  form.addEventListener('submit', event => {
    event.preventDefault();
    void authenticate(operation, Object.fromEntries(new FormData(form)), form);
  });
}
for (const control of document.querySelectorAll('.reset-auth')) {
  control.addEventListener('click', () => void authenticate('reset', {}));
}
if(localPreview){
  void import('./local-preview-ui.js').then(({bindLocalPreview})=>bindLocalPreview({
    auth:forms.start,errorBox:$('#auth-error'),api:localApi,applySession,
  }));
}
$('#try-guest').onclick=()=>location.assign(guestLocation(true));
$('#logout').addEventListener('click', async event=>{
  if(!guestMode){void authenticate('logout',{});return;}
  const button=event.currentTarget;
  button.disabled=true;
  try{
    const result=await api('/api/leave',{});
    try{sessionStorage.setItem(storageKey,result.token);localStorage.setItem(storageKey,result.token);}catch{ /* Storage is optional. */ }
    location.replace(guestLocation(false));
  }catch(error){
    if(error.status===401){location.replace(guestLocation(false));return;}
    $('#auth-error').hidden=false;$('#auth-error').textContent=t(error.message);
  }finally{button.disabled=false;}
});
$('#guest-reset').onclick=async()=>{
  try{await api('/api/reset',{});location.reload();}catch(error){$('#auth-error').hidden=false;$('#auth-error').textContent=error.message;}
};
function openGuestView(open){
  if(state.voice || state.busy)return;
  state.notice=null;homePanel=null;quickTour=null;
  open();
  const screen=$('#glass-preview');
  screen.focus({preventScroll:true});
  screen.scrollIntoView({block:'center'});
}
for(const button of document.querySelectorAll('[data-guest-chat]'))button.onclick=()=>openGuestView(()=>void resolveChat(button.dataset.guestChat));
for(const button of document.querySelectorAll('[data-guest-picker]'))button.onclick=()=>openGuestView(async()=>{
  const peer=await resolveChat('studio_north');
  if(peer && state.active===peer.id && state.view.name==='feed')onGlasses({action:button.dataset.guestPicker});
});
$('#guest-projects').onclick=()=>openGuestView(()=>openDigestList('main'));
function chooseLanguage(value){
  languagePreference = supportedLocale(value) || 'auto';
  if (previewLanguage) {
    previewLanguage = null;
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    history.replaceState(history.state, '', url);
  }
  try { localStorage.setItem(languageKey, languagePreference); } catch { /* Session preference remains usable. */ }
  applyLanguage(); resetCatchUpLanguage(); localizePhone(); showAssistant(assistant); renderConnection();
}
window.addEventListener('languagechange', () => {
  if (languagePreference === 'auto' && !previewLanguage) {
    applyLanguage(); resetCatchUpLanguage(); localizePhone(); showAssistant(assistant); renderConnection();
  }
});
$('#reconnect').addEventListener('click', () => void boot());
let checking = false;
let serverRevision,stickerRevision,gifRevision;
let serverInstance;
let nextPresenceCheck = 0;
let lastPinRevision;
const viewportPinPages=new WeakMap();

function pinViewportChanged(key,firstId,userScrolled,readingId,focusedControl){
  const view=state.view;
  const windowed=view.name==='historyWindow';
  if(!state.chatDirectory || (view.name!=='feed' && !windowed))return;
  const scope=state.active+':'+(state.topic?.id || 0)+':'+state.chatEpoch;
  if(key!==(windowed?scope+':around:'+view.target:scope))return;
  view.pinListAnchorId=readingId;
  view.pinListReturnControl=focusedControl;
  if(view.firstVisibleId===firstId)return;
  if(view.fromPin && view.firstVisibleId && userScrolled)view.scrolledFromPin=true;
  view.firstVisibleId=firstId;
  // Layout and painting must finish before presenting a different banner.
  if(!windowed || view.scrolledFromPin)queueMicrotask(()=>syncViewportPin(view));
}

function syncViewportPin(view){
  if(state.view!==view || (view.name!=='feed' && !view.scrolledFromPin))return;
  const head=state.pinHead,first=view.firstVisibleId;
  if(!head?.message || !first)return;
  let cache=viewportPinPages.get(head);
  if(!cache || cache.checked!==head.checked){
    cache={checked:head.checked,pages:[]};
    viewportPinPages.set(head,cache);
  }
  const result=pinAboveViewport(head,first,cache.pages);
  if(result){
    const pin=result===head?null:result,old=view.viewportPin;
    if(pin?.message!==old?.message || pin?.position!==old?.position || pin?.count!==old?.count || pin?.approximate!==old?.approximate){
      view.viewportPin=pin;
      renderHud();
    }
    return;
  }
  if(cache.pending || Date.now()<cache.retryAt)return;
  const rows=view.messages || state.messages;
  const index=rows.findIndex(m=>m.id>=first);
  const upper=index<0?first:rows[Math.min(index+8,rows.length-1)].id;
  // Include a few newer rows so small scrolls in either direction use the same pin page.
  const before=upper>=head.message.id ? 0 : upper+1;
  cache.pending=true;
  // Sparse topic pages can end before yielding an eligible row. Ask for the exact predecessor once.
  const request=cache.pages.some(page=>page.before===before) ? fetchPinBanner(first).then(pin=>{
    const previous=pin.message?.id<first ? pin.message : null;
    return {before:first,messages:previous?[previous]:[],next:previous?.id,position:pin.position};
  }) : api(scoped('find?mode=pins&before='+before)).then(page=>({...page,before}));
  void request.then(page=>{
    cache.pages.unshift(page);
    if(cache.pages.length>4)cache.pages.pop();
  }).catch(error=>{
    cache.retryAt=Date.now()+(error.retryAfterMs || (error.status===429?60000:8000));
  }).finally(()=>{
    cache.pending=false;
    if(state.pinHead===head && cache===viewportPinPages.get(head))syncViewportPin(state.view);
  });
}

async function fetchPinBanner(before) {
  const revision=lastPinRevision,instance=serverInstance,contentRevision=serverRevision;
  const result=await api(scoped(before?'pin?before='+before:'pin'));
  const checked=Date.now();
  return {...result,revision,instance,contentRevision,checked,expires:checked+60000};
}
async function refreshPinned() {
  const view=state.view,pinWindow=view.name==='historyWindow' && view.fromPin,trail=pinWindow && !view.scrolledFromPin;
  const pagedList=view.name==='messageResults' && view.mode==='pins' && view.next;
  if(!state.chatDirectory || !state.active || (!pinWindow && !pagedList && view.name!=='feed'))return;
  const owner=trail?view:state;
  const head=owner.pinHead ??= {expires:0, pending:false, message:null, count:0};
  const now=Date.now();
  if(head.pending || now<head.retryAt)return;
  if(head.revision===lastPinRevision && head.instance===serverInstance && now<head.expires &&
      (head.contentRevision===serverRevision || now-head.checked<6000)){syncViewportPin(view);return;}
  head.pending=true;
  try {
    const result=await fetchPinBanner(trail?view.target:0);
    if(owner.pinHead!==head)return;
    Object.assign(head,result);
    if(view===state.view){syncViewportPin(view);renderHud();}
  } catch(error) {
    head.retryAt=Date.now()+(error.retryAfterMs || (error.status===429 ? 60000 : 12000));head.expires=0;
  } finally {
    head.pending=false;
  }
}
let nextQuoteRetry = 0;
async function refreshReplyPreviews() {
  const view=state.view, windowed=view.name==='historyWindow';
  if (!state.chatDirectory || state.notice || (!windowed && view.name!=='feed') || Date.now()<nextQuoteRetry) return;
  const frame=glasses.readPosition();
  const scope=state.active+':'+(state.topic?.id || 0)+':'+state.chatEpoch;
  if (frame?.key!==(windowed?scope+':around:'+view.target:scope)) return;
  const rows=windowed?view.messages:state.messages;
  const byId=new Map(rows.map(m=>[m.id,m])), ids=new Set();
  for(const visible of frame.ids) {
    const message=byId.get(visible);
    const id=message?.replyId, cached=state.replySources.get(id);
    if (id && (id!==state.topic?.id || pinnedEventTarget(message)) && !byId.has(id) && (!cached || cached.language!==language() || Date.now()-cached.at>60000)) ids.add(id);
  }
  if (!ids.size) return;
  const generation=state.generation,epoch=state.chatEpoch;
  try {
    const {messages}=await api(scoped('visible?ids='+[...ids].join(',')));
    if (generation!==state.generation || epoch!==state.chatEpoch || state.view!==view) return;
    const sources=new Map(messages.map(m=>[m.id,{
      out:m.out, sender:m.sender, expiring:m.expiring, preview:(m.expiring?t('Вложение'):messagePreview(m)).replace(/\s+/gu,' ').trim().slice(0,220),
    }]));
    for(const id of ids) {
      state.replySources.delete(id);
      state.replySources.set(id,{source:sources.get(id) || null,at:Date.now(),language:language()});
    }
    while(state.replySources.size>100)state.replySources.delete(state.replySources.keys().next().value);
    renderHud();
  } catch(error) {
    nextQuoteRetry=Date.now()+(error.status===429?60000:8000);
    if(error.status===401)throw error;
  }
}
let historyCheck = {key:'', at:0, revision:null, retryAt:0};

async function refreshReadingWindow() {
  const view = state.view;
  const windowed = view.name === 'historyWindow';
  if (!state.chatDirectory || state.notice || (!windowed && view.name !== 'feed')) return;
  if (!windowed && !state.catchup && !state.older.length) return;
  const position = glasses.readPosition();
  const key = state.active + ':' + (state.topic?.id || 0) + ':' + state.chatEpoch + (windowed ? ':around:' + view.target : '');
  if (position?.key !== key) return;

  const rows = windowed ? view.messages : state.messages;
  const visible = new Set(position.ids);
  const head = windowed ? null : new Set(state.latestHistory?.messages.map(m => m.id));
  const originals = new Map(rows.filter(m => visible.has(m.id) && !head?.has(m.id)).map(m => [m.id,m]));
  if (!originals.size) return;
  const ids = [...originals.keys()];
  const scope = key + '/' + ids.join(',');
  const now = Date.now();
  if (now < historyCheck.retryAt || (scope === historyCheck.key && now-historyCheck.at <
      (historyCheck.revision === serverRevision ? 30000 : 4500))) return;
  const check = historyCheck = {key:scope,at:now,revision:serverRevision,retryAt:0};
  const generation = state.generation, epoch = state.chatEpoch;
  const originalText = new Map([...originals].map(([id,row]) => [id,JSON.stringify(row)]));
  const articleURL = view.article && scoped('article?id=' + view.target);
  try {
    const {messages} = await api(scoped('visible?ids=' + ids.join(',')));
    const replacements = new Map(messages.map(m => [m.id,m]));
    if (generation !== state.generation || epoch !== state.chatEpoch || view !== state.view) return;
    if (articleURL && replacements.get(view.target)?.article) {
      replacements.set(view.target,await api(articleURL));
      if (generation !== state.generation || epoch !== state.chatEpoch || view !== state.view) return;
    }
    for (const [id,row] of originals) {
      if (JSON.stringify(row) !== originalText.get(id)) originals.delete(id);
    }
    const merged = reconcileMessages(windowed ? view.messages : state.messages, originals, replacements);
    if (windowed && merged !== view.messages) { view.messages = merged; renderHud(); }
    else if (!windowed && merged !== state.messages) {
      state.messages = merged;
      state.older = reconcileMessages(state.older, originals, replacements);
      if (state.catchup) state.catchup.messages = reconcileMessages(state.catchup.messages, originals, replacements);
      renderHud();
    }
  } catch (error) {
    if (check === historyCheck) check.retryAt = Date.now() + (error.status === 429 ? 60000 : 8000);
    if (error.status === 401) throw error;
  }
}
async function readDisplayedPoll(){
  const view=state.view;
  if(state.notice || !state.chatDirectory || !['feed','historyWindow'].includes(view.name) || Date.now()<(view.voteRetryAt || 0))return;
  const scope=state.active+':'+(state.topic?.id || 0)+':'+state.chatEpoch;
  const frame=glasses.readPosition(),windowed=view.name==='historyWindow';
  if(!frame || frame.key!==(windowed?scope+':around:'+view.target:scope))return;
  const rows=windowed?view.messages:state.messages;
  const receipt=frame.pollVotes?.find(r=>rows.some(m=>m.id===r.id && m.poll?.unreadVotes===r.version));
  if(!receipt)return;
  const original=rows.find(m=>m.id===receipt.id);
  const epoch=state.chatEpoch,generation=state.generation;
  try{
    const result=await api(scoped('poll?view=read'),receipt);
    if(state.chatEpoch!==epoch || state.generation!==generation)return;
    // The count belongs to the chat even if the reader has already closed this window.
    if(Number.isSafeInteger(result.unreadPollVotes)){
      (state.topic || state.peer).unreadPollVotes=result.unreadPollVotes;
      folderCache.clear();nextListRefresh=0;
    }
    for(const list of [state.view,...state.stack]){
      if(list.name==='messageResults' && list.mode==='pollVotes')list.checked=0;
    }
    const current=windowed?view.messages:state.messages;
    if(current.includes(original) && original.poll.unreadVotes===receipt.version){
      original.poll=result.poll || {...original.poll,unreadVotes:undefined};
    }
    if(state.view===view)renderHud();
  }catch(error){
    view.voteRetryAt=Date.now()+(error.retryAfterMs || (error.status===429?60000:8000));
    if(error.status===401)throw error;
  }
}
async function syncVisible() {
  if (checking || state.stage !== 'ready') return;
  checking = true;
  try {
    if(state.chatDirectory && !document.hidden && Date.now()>=nextAssistantCheck)void checkAssistant().catch(()=>{});
    if(state.view.name==='feed' && !state.notice && state.chatDirectory) {
      const position=glasses.readPosition();
      if(state.active===servicePeer && position?.key===state.active+':0:'+state.chatEpoch && position.local?.length && deviceInbox.read(position.local)){
        folderCache.clear();nextListRefresh=0;
      }
      if(position?.key===state.active+':'+(state.topic?.id || 0)+':'+state.chatEpoch) {
        const {active,generation,chatEpoch}=state;
        const sameChat=()=>state.active===active && state.generation===generation && state.chatEpoch===chatEpoch;
        const mark=state.clearUnreadOnOpen;
        if(position.ready && mark && Date.now()>=mark.retryAt){
          try{
            await api(chatPath(active)+'/organize',{action:'clearMark'});
            folderCache.clear();nextListRefresh=0;
            if(!sameChat())return;
            state.clearUnreadOnOpen=null;
            state.peer.unreadMark=false;
          }catch(error){
            if(!sameChat())return;
            if(transientConnection(error))mark.retryAt=Date.now()+(error.retryAfterMs || 8000);
            else state.clearUnreadOnOpen=null;
          }
        }
        if(state.peer?.kind!=='saved' && position.id>(state.readInbox || 0) && Date.now()>=(state.nextReadAttempt || 0)){
          try{
            const result=await api(scoped('read'),{maxId:position.id});
            if(sameChat())state.readInbox=Math.max(state.readInbox || 0,result.readInbox);
          }catch(error){
            if(sameChat())state.nextReadAttempt=Date.now()+(error.retryAfterMs || (error.status===429?60000:8000));
          }
        }
      }
    }
    await readDisplayedPoll();
    let changed = false;
    if (state.liveChanges) {
      const generation=state.generation,active=state.active,topic=state.topic?.id || 0;
      const scope=state.chatDirectory && ['feed','editor'].includes(state.view.name) && active;
      const started=performance.now();
      const update=await api('/api/changes'+(scope?'?peer='+encodeURIComponent(active)+'&topic='+topic:''));
      if(generation===state.generation && update.noticeRevision>0 &&
          (update.instance!==deviceCursor.instance || update.noticeRevision>deviceCursor.revision)){
        const after=update.instance===deviceCursor.instance?deviceCursor.revision:0;
        const result=await api('/api/service-notices?after='+after);
        if(generation!==state.generation)return;
        deviceCursor={instance:result.instance,revision:result.revision};
        if(deviceInbox.merge(result.items).length){folderCache.clear();nextListRefresh=0;renderHud();}
      }
      if(scope && generation===state.generation && state.active===active && (state.topic?.id || 0)===topic)
        updateActivity(update.activity,performance.now()-started);
      const restarted=serverInstance && serverInstance!==update.instance;
      if(restarted || lastPinRevision!==update.pinRevision){
        if(state.pinHead)state.pinHead.expires=0;
        lastPinRevision=update.pinRevision;
      }
      changed = restarted || serverRevision !== update.revision;
      stickerRevision=update.stickerRevision;
      gifRevision=update.gifRevision;
      serverInstance=update.instance;
      serverRevision = update.revision;
      if(restarted && state.web && ['web','webMenu'].includes(state.view.name)){
        leaveWeb();showNotice(t('Сервер восстановил подключение. Можно снова открыть приложение в чате.'),t('Мини-приложение закрыто'));
        return;
      }
    }
    if (['web','webMenu'].includes(state.view.name)) { await webAct('frame'); return; }
    const fieldEditor=currentWebEditor();
    if(fieldEditor){
      if(!fieldEditor.field.closed && glasses.displayActive() && Date.now()-fieldEditor.lastFieldCheck>=30000){
        fieldEditor.lastFieldCheck=Date.now();
        await webAct('fieldActive');
      }
      return;
    }
    // These screens can be launched from the directory while a different peer is still cached.
    if(state.view.name==='dialogActions' || state.view.name==='catchUp')return;
    // Picking a topic has no message history to refresh until a result is opened.
    if([state.view,...state.stack].some(view=>view.name==='editor' && view.target==='topicSearch'))return;
    if(state.view.name==='editor' && state.view.target==='message')await refreshEditorDraft(changed);
    await refreshCurrentTopic(changed);
    if(['stickers','stickerConfirm'].includes(state.view.name))await refreshStickers();
    if(state.view.name==='savedGifs')await refreshGifs();
    if(state.view.name==='albumMedia' || state.view.name==='albumSelection')await refreshAlbum(state.view,changed);
    if(state.peer?.kind==='saved' && state.view.name==='feed')await refreshTagNames();
    if (state.view.name === 'digest') {
      const current=state.view;
      if(Date.now()-current.checked>=(changed?6000:20000)){
        current.checked=Date.now();
        const [config,data]=await Promise.all([api('/api/digest?listId='+encodeURIComponent(current.config.listId)),api('/api/digest',{action:'preview',listId:current.config.listId})]);
        if(state.view===current){Object.assign(current,{config,rows:data.rows});renderHud();}
      }
    } else if(state.view.name==='businessReplies'){
      const view=state.view;
      if(!state.busy && Date.now()-view.checked>=(changed?12000:60000)){
        view.checked=Date.now();const catalog=await api(scoped('business-replies'));
        if(state.view===view && !state.busy){Object.assign(view,catalog);renderHud();}
      }
    } else if(state.view.name==='reactionAuthors'){
      const view=state.view;
      if(!state.busy && !view.unavailable && Date.now()>=(view.retryAt || 0) && Date.now()-view.checked>=(changed?6000:30000)){
        view.checked=Date.now();await readReactionAuthors(view);
        if(state.view===view)renderHud();
      }
    } else if(state.view.name==='savedFilter'){
      const view=state.view;
      if(!state.busy && Date.now()-view.checked>=(changed?12000:60000)){
        view.checked=Date.now();const result=await api(tagCatalogPath(view.source));
        if(state.view===view && !state.busy){Object.assign(view,{options:result.options,premium:result.premium});renderHud();}
      }
    } else if(state.view.name==='savedSources' || state.view.name==='messageResults' && ['savedSource','savedSearch'].includes(state.view.mode)){
      await refreshSaved(state.view,changed);
    } else if(state.view.name==='messageResults' && ['pins','pollVotes'].includes(state.view.mode)){
      await refreshResultList(state.view);
      if(state.view.name==='messageResults' && state.view.mode==='pins' && state.view.next)await refreshPinned();
    } else if(state.view.name==='scheduled'){
      if(changed || Date.now()-(state.view.checked || 0)>=20000)await refreshScheduled(state.view);
    } else if (state.view.name === 'notifications') {
      const view=state.view,previous=view.settings;
      if(Date.now()-view.checked>=(changed?5000:30000)){
        view.checked=Date.now();
        const settings=await api(scoped('notifications'));
        if(state.view===view && view.settings===previous && !state.busy){view.settings=settings;renderHud();}
      }
    } else if (state.view.name === 'community') {
      const view = state.view;
      if (Date.now() - view.checked >= (changed ? 15000 : 60000)) {
        view.checked = Date.now();
        const data = await api('/api/communities/' + encodeURIComponent(view.community.id));
        if (state.view === view) { Object.assign(view, data); renderHud(); }
      }
    } else if (state.view.name === 'chats') {
      if (Date.now()>=listHoldUntil && (changed || Date.now() >= nextListRefresh)) await refreshList();
    } else if (topicViews.has(state.view.name)) {
      const view=state.view;
      if(Date.now()>=(view.retryAt || 0) && Date.now()-(view.checked || 0)>=(view.scanning?600:changed?1800:12000))
        await fetchTopics();
    } else {
      if (state.peer?.kind==='user' && ['profile','feed'].includes(state.view.name) && Date.now()>=nextPresenceCheck) {
        const peer=state.peer;
        nextPresenceCheck=Date.now()+5000;
        const {presence}=await api(chatPath()+'/presence');
        if (state.peer===peer) {
          peer.presence=presence;
          if(state.view.name==='profile' && state.profile.id===peer.id) state.profile.presence=presence;
          renderHud();
        }
      }
      await refresh();
      await refreshReadingWindow();
      await refreshReplyPreviews();
      await refreshPinned();
      await refreshSponsors();
      if ((state.view.name==='commands' || state.view.name==='editor' && state.view.target==='message'
          && commandPrefix(state.draft,state.cursor)) && Date.now()-(botMenus.get(state.active)?.at || 0)>=(changed?6000:60000))
        await loadBotMenu(true);
    }
  } catch (error) {
    if (error.status === 401) await boot();
  } finally { checking = false; }
}
setInterval(syncVisible, 1800);
setInterval(samplePlayer,250);
window.addEventListener('online', syncVisible);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void syncVisible(); });
renderConnection();
void boot();
