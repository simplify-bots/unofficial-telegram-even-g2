import {adLinesOnScreen,adRef} from './sponsored.js';
import {visibleInboxId,visibleMessageIds,visiblePollVotes} from './read-position.js';
import {messageBubble} from './album.js';
import {pinnedListFocus} from './pin-navigation.js';
import {language,t} from './i18n.js';
import { toneWebFrame } from './web-display.js';
import { visibleMedia } from './media.js';
import {galleryColumns} from './shared-media.js';
import { chatFocusStep, fixedChatTargets, focusTargets, heldMessage, homeFocusIndex, initialChatTarget, messageItems, paintAlbumSelection, scrollForTarget, selectableChatHit, visibleChatText } from './display.js';
import { browserGuestMicrophone } from './guest-microphone.js';
import { glassesMicrophone } from './microphone.js';
import { bindPreviewPanel } from './preview-panel.js';
import {
  CreateStartUpPageContainer, ImageContainerProperty, ImageRawDataUpdate, ImageRawDataUpdateResult,
  OsEventTypeList, RebuildPageContainer, TextContainerProperty, waitForEvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import { chatHeight, displayHeight, displayWidth, framePixels, layoutChat, layoutCatchUp, layoutProfileBio, paintChat, paintChatSheet, paintDirectory, paintEmojiPack, paintForum, paintGallery, paintMenu, paintProfile, paintPeople, paintStickers, paintWeb, paintMedia } from './display.js';

const tileWidth = displayWidth / 2;
const tileHeight = displayHeight / 2;
const tiles = Array.from({ length: 4 }, (_, index) => ({
  containerID: index + 2,
  containerName: `display${index}`,
  xPosition: index % 2 * tileWidth,
  yPosition: Math.floor(index / 2) * tileHeight,
  width: tileWidth,
  height: tileHeight,
  zOrderIndex: index + 2,
}));

const shortcuts = {
  home: { itemID: 23, itemName: 'Действия', action: 'homeActions' },
  folder: { itemID: 1, itemName: 'Сменить папку', action: 'folderTabs' },
  saved: { itemID: 2, itemName: 'Избранное', action: 'saved' },
  search: { itemID: 3, itemName: 'Найти чат', action: 'editor', value: 'search' },
  latest: { itemID: 4, itemName: 'К последним', action: 'latest' },
  profile: { itemID: 5, itemName: 'Профиль', action: 'profile' },
  view: { itemID: 6, itemName: 'Вид страницы', action: 'webAct', value: 'appearance' },
  close: { itemID: 7, itemName: 'Вернуться в чат', action: 'closeWeb' },
  browser: { itemID: 8, itemName: 'Управление', action: 'webMenu' },
  zoom: { itemID: 10, itemName: 'Масштаб', action: 'webAct', value: 'zoom' },
  back: { itemID: 9, itemName: 'Назад', action: 'back' },
  assistant: { itemID: 11, itemName: 'Личный ассистент', action: 'assistant' },
  digest: { itemID: 12, itemName: 'Дайджесты', action: 'digest' },
  pins: { itemID: 13, itemName:'Закреплённые', action:'pins' },
  voiceReview: { itemID: 14, itemName:'К записи', action:'dismissVoiceMenu' },
  discardRecording: { itemID: 15, itemName:'Отменить запись', action:'discardRecording' },
  quickTour: { itemID:20, itemName:'Обучение', action:'quickTour' },
  skipTour: { itemID:21, itemName:'Пропустить', action:'tourControl', value:'skip' },
  tourChatMenu: { itemID:22, itemName:'Меню чата', action:'tourControl', value:'menu' },
};
const isMessageInput = control => control?.action === 'botReply' ||
  (control?.action === 'editor' && control.value === 'message');
function chatMenuControl(chat) {
  const control=chat?.commands;
  return !chat?.voiceDraft && control?.action==='view' && control.value?.name==='commands' && !control.disabled ? control : null;
}
function shortcutItems(model) {
  if(model?.tour)return [shortcuts.tourChatMenu,shortcuts.back,shortcuts.skipTour];
  if (model?.dictation || model?.chat?.voiceDraft || model?.actions?.some(a=>a.action==='stopVoice' || a.action==='sendVoice')) {
    return [shortcuts.voiceReview, shortcuts.discardRecording];
  }
  if (model?.directory) {
    if(model.directory.back)return [
      ...(model.directory.query?[]:[shortcuts.folder]),
      {...shortcuts.search,action:'forwardSearch'}, {...shortcuts.saved,action:'forwardSaved'}, shortcuts.back
    ];
    if (model.directory.query) return [shortcuts.saved, shortcuts.back];
    const menu = [shortcuts.folder, shortcuts.search, shortcuts.saved, shortcuts.digest,shortcuts.quickTour];
    if (model.directory.assistant) menu.push(shortcuts.assistant);
    return menu;
  }
  if (model?.webPopup || model?.webChoice) return [shortcuts.back];
  if (model?.web) return [shortcuts.zoom, shortcuts.view, shortcuts.browser,
    {...shortcuts.close,itemName:model.web.returnLabel || shortcuts.close.itemName}];
  if(model?.recipientTopics || model?.topicFilter){
    const search={...shortcuts.search,itemName:'Найти тему',value:'topicSearch'};
    return model.recipientTopics?[search,shortcuts.back]:[search,shortcuts.profile,shortcuts.back];
  }
  if (model?.forum) return [shortcuts.profile, shortcuts.back];
  if (model?.chat) {
    const {composer,voice,pinBanner,savedSources}=model.chat;
    const menu=[];
    const chatMenu=chatMenuControl(model.chat);
    if(chatMenu)menu.push({...chatMenu,itemID:19,itemName:'Меню чата',chatKey:model.chat.key});
    if(isMessageInput(composer) && !composer.disabled){
      menu.push({...composer,itemID:16,itemName:composer.action==='botReply'?'Ответить боту':'Написать',chatKey:model.chat.key});
    }
    if(voice?.action==='record' && !voice.disabled){
      menu.push({...voice,itemID:17,itemName:'Записать голос',chatKey:model.chat.key});
    }
    if(pinBanner?.open && !pinBanner.open.disabled){
      menu.push({...pinBanner.open,itemID:18,itemName:'К закрепу',chatKey:model.chat.key});
    }
    const profile = savedSources ? {...shortcuts.profile, itemName:'Мой профиль'} : shortcuts.profile;
    return [...menu,shortcuts.latest,...(pinBanner?[shortcuts.pins]:[]),profile,shortcuts.saved,...(chatMenu?[shortcuts.quickTour]:[])];
  }
  return model?.actions?.length ? [shortcuts.back] : [];
}
export function pageShortcuts(model) {
  const items = shortcutItems(model);
  if (model?.rootPage) items.push(shortcuts.home);
  return items.map(item=>({...item,itemName:t(item.itemName)}));
}
const menuSignature=menu=>JSON.stringify(menu.map(a=>[a.itemID,a.itemName]));
function makePage(menu, PageType) {
  return new PageType({
    containerTotalNum: 5,
    textObject: [new TextContainerProperty({
      containerID: 1, containerName: 'input',
      xPosition: 0, yPosition: 0, width: displayWidth, height: displayHeight,
      content: ' ', isEventCapture: 1, zOrderIndex: 1,
    })],
    imageObject: tiles.map(tile => new ImageContainerProperty(tile)),
    menuObject: { menuItems: menu.map(({ itemID, itemName }) => ({ itemID, itemName })) },
  });
}

function canvas(width, height) {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

function tilePixels(values, tile) {
  const pixels = new Uint8Array(tileWidth * tileHeight);
  for (let row = 0; row < tileHeight; row++) {
    const start = (row + tile.yPosition) * displayWidth + tile.xPosition;
    pixels.set(values.subarray(start, start + tileWidth), row * tileWidth);
  }
  return pixels;
}

async function tileImage(context, pixels) {
  const image = context.createImageData(tileWidth, tileHeight);
  for (const [index, value] of pixels.entries()) {
    const at = index * 4;
    image.data[at] = value;
    image.data[at + 1] = value;
    image.data[at + 2] = value;
    image.data[at + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  const blob = await new Promise(resolve => context.canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Не удалось подготовить кадр G2.');
  return new Uint8Array(await blob.arrayBuffer());
}

export function createGlasses(preview, onAction, onConnection, loadAvatar, loadMedia, onExposure=()=>{}, onViewport=()=>{},guest=false,browserRecording=guest) {
  const image = canvas(displayWidth, displayHeight);
  const holdButton=preview.closest('.preview').querySelector('[data-g2=hold]');
  image.setAttribute('aria-hidden', 'true');
  preview.append(image);
  const controls = document.createElement('div');
  controls.className = 'screen-reader-controls';
  controls.setAttribute('aria-label', t('Действия на экране очков'));
  const stage=preview.closest('.preview-stage') || preview;
  stage.after(controls);
  const transcript=document.createElement('section');
  transcript.className='screen-reader-content';
  stage.after(transcript);
  let lastLayout,lastTop,lastText;
  let labelsSignature;
  const context = image.getContext('2d', { alpha: false, willReadFrequently: true });
  const tileContext = canvas(tileWidth, tileHeight).getContext('2d', { alpha: false });
  const sentTiles = new Map();
  let previewVisible=false,previewFullyVisible=false;
  const visibility=new IntersectionObserver(([entry])=>{
    previewVisible=entry.isIntersecting;previewFullyVisible=entry.intersectionRatio>=.999;
    if(!bridge && previewFullyVisible && !document.hidden)onExposure(frame?.exposures);
  },{threshold:[0,.999]});
  document.addEventListener('visibilitychange',()=>{
    if(!bridge && previewFullyVisible && !document.hidden)onExposure(frame?.exposures);
  });
  visibility.observe(image);
  let bridge;
  let displayState='active';
  let displayEpoch=0;
  let registeredMenu;
  let openMenuFrame;
  let pendingMenuItem;
  let pendingChatTap;
  let model;
  let signature;
  let frame;
  let displayedFrame;
  let drawing = false;
  let paintRequested = false;
  let hits = [];
  let pointer;
  let menuIndex = 0;
  let pinnedViewportId;
  let lastFocusedEmoji;
  const popupScroll={top:0,max:0,reading:true};
  let folderNavigation = false;
  let beforeTour;
  const chat = { key: null, layout: null, top: 0, selected: null, mediaPlace:null };
  const readingPlaces=new Map();

  const avatars = new Map();
  const browserMic=browserRecording?browserGuestMicrophone(audioPcm=>microphone.receive({audioPcm})):null;
  const microphone = glassesMicrophone(() => bridge || browserMic, (seconds, waveform) => onAction({
    action: 'voiceTime', value: { seconds, waveform },
  }), () => onAction({ action: 'stopVoice' }));
  const cancelVoice = () => onAction({ action: 'cancelVoice' });
  const interruptVoice = () => onAction({ action: 'interruptVoice' });
  window.addEventListener('pagehide', event => event.persisted ? interruptVoice() : cancelVoice());
  document.addEventListener('visibilitychange', () => { if (document.hidden) interruptVoice(); });

  function avatar(chat) {
    const key = [chat.source?.chatId, chat.id, chat.photo].join(':');
    if (avatars.has(key)) return avatars.get(key);
    avatars.set(key, null);
    if (avatars.size > 80) avatars.delete(avatars.keys().next().value);
    loadAvatar(chat.id, chat.kind, chat.source).then(async blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        if (avatars.has(key)) { avatars.set(key, image); paintSoon(); }
      } finally { URL.revokeObjectURL(url); }
    }).catch(() => { avatars.delete(key); });
    return null;
  }

  let webImage, webEncoded, webLoading, webImageLayout, webInverted = false;
  const webLayout=web=>[web.id,web.zoom,web.contentHeight,web.contrast,!!web.adapted].join(':');
  function webWaiting() {
    const web=model.web;
    return !!(web.loading || web.pendingLayout || !webImage || webImageLayout!==webLayout(web));
  }
  async function decodeWeb(encoded,layout) {
    const job={encoded,layout};
    webLoading = job;
    const image = new Image();
    image.src = 'data:' + (model.web.imageType || 'image/jpeg') + ';base64,' + encoded;
    try {
      await image.decode();
      if (model?.web?.image !== encoded || webLayout(model.web)!==layout) return;
      if (model.web.contrast) {
        const surface = canvas(image.naturalWidth, image.naturalHeight);
        const ctx = surface.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(0, 0, surface.width, surface.height);
        webInverted = toneWebFrame(pixels, model.web.mediaRects || [], webInverted, model.web.adapted);
        ctx.putImageData(pixels, 0, 0);
        webImage = surface;
      } else webImage = image;
      webEncoded = encoded;
      webImageLayout = layout;
      paintSoon();
    } finally { if (webLoading === job) webLoading = null; }
  }

  const reader = visibleMedia(loadMedia,paintSoon);
  void document.fonts.load('500 32px "G2 Emoji"', '😀').then(paintSoon).catch(()=>{});
  const viewportHeight = () => chat.layout?.viewport ?? chatHeight;
  const maxScroll = () => Math.max(0, (chat.layout?.height ?? 0) - viewportHeight());
  const clampScroll = value => Math.min(maxScroll(), Math.max(0, Math.round(value)));
  const contentOrigin = layout => layout.contentTop + Math.max(0,layout.viewport-layout.height);
  const mediaTop = (bubble,id) => bubble.controls.find(c=>(c.albumTile || c.fileRow) && c.ownerId===id)?.y ??
    (bubble.message.visual ? bubble.y+bubble.headerSpace+bubble.mediaOffset+6 : bubble.y);

  function articleImage(bubble,origin) {
    const matches=bubble?.controls.filter(c=>c.assetIndex!=null && c.image.key===origin.key) || [];
    return matches.find(c=>c.assetIndex===origin.index) || (matches.length===1 ? matches[0] : null);
  }

  function exitSelection() {
    chat.selected = null;
  }

  function focusedTapKey(){
    if(!model?.chat || !chat.selected)return null;
    const banner=model.chat.pinBanner;
    if(banner && (chat.selected==='pin:open' || chat.selected==='pin:list'))
      return JSON.stringify([model.chat.key,chat.selected,banner.open.value.id]);
    const hit=hits.find(c=>c.key===chat.selected);
    if(hit?.mediaTarget && hit.key==='media:'+model.chat.pinnedPhotoId && selectableChatHit(hit))
      return JSON.stringify([model.chat.key,chatTapTarget(hit)]);
    if(hit && ['readAudio','listenAudio'].includes(hit.action.action) && selectableChatHit(hit))
      return JSON.stringify([model.chat.key,hit.key,hit.action.token,hit.action.label]);
    return null;
  }

  function focusChatControl(key) {
    if(!model?.chat)return false;
    const target=focusTargets(chat.layout,model,chat.top).find(c=>c.key===key);
    if(!target)return false;
    chat.mediaPlace=null;
    chat.selected=target.key;
    chat.top=scrollForTarget(target,chat.top,viewportHeight(),chat.layout.height);
    paintSoon();
    return true;
  }

  function focusChatBar() {
    const fixed=fixedChatTargets(chat.layout,model,chat.top);
    const target=fixed.find(c=>c.key==='compose') || fixed.find(c=>c.footer) || fixed[0];
    return !!target && focusChatControl(target.key);
  }

  function hold() {
    if(model?.tour)return holdTour(model.actions[menuIndex]);
    if(model?.editor)return holdEditorKey(menuIndex);
    if(!model?.chat)return contextMessage();
    if(model.chat.voiceDraft)return false;
    if(chat.selected && contextMessage())return true;
    return focusChatBar();
  }

  function holdEditorKey(index) {
    const key=model?.editor && model.actions[index];
    if (!key?.holdAction || key.disabled) return false;
    menuIndex=index;
    onAction({action:key.holdAction});
    return true;
  }

  function holdTour(control){
    const key=model?.tour?.hold;
    if(!key || control?.action!=='tourControl')return false;
    if(key==='message' ? !['message0','message1','message2'].includes(control.value) : control.value!==key)return false;
    onAction(key==='select'?{...control,value:'bar'}:control);return true;
  }

  function alignMedia(place) {
    const layout=chat.layout;
    const source=messageBubble(layout,place.id);
    // If the sender deleted the photo, continue with the next surviving message.
    const bubble=source || layout.bubbles.find(b=>(b.message.firstId ?? b.message.id)>place.id) || layout.bubbles.at(-1);
    if(!source)chat.mediaPlace=null;
    if(!bubble)return;
    const image=source && place.articleOrigin && articleImage(source,place.articleOrigin);
    if(source && place.articleOrigin && !image){
      // Keep the last page of a shortened article readable if its image was removed.
      const lastPage=Math.max(source.y,source.bottom-layout.viewport);
      const formerTop=source.y+place.offset-(place.position-layout.contentTop);
      chat.top=clampScroll(contentOrigin(layout)-layout.contentTop+Math.min(formerTop,lastPage));
      return;
    }
    const y=image?.y ?? (source?mediaTop(source,place.id):bubble.y);
    chat.top=clampScroll(contentOrigin(layout)+y-(source?place.position:layout.contentTop));
  }

  function setChat(next) {
    const previous = chat.layout;
    const reset = chat.key !== next.key;
    // One Back gesture leaves the whole sequence of pinned messages.
    const replacesPin=model?.chat?.pinTrail && next.pinTrail;
    if(reset && !replacesPin && chat.key && previous?.bubbles.length){
      const first=previous.bubbles.find(b=>b.bottom>=chat.top);
      if(first){
        readingPlaces.delete(chat.key);
        readingPlaces.set(chat.key,{id:first.message.id,offset:chat.top-first.y});
        if(readingPlaces.size>12)readingPlaces.delete(readingPlaces.keys().next().value);
      }
    }
    const anchored = !reset && previous?.bubbles.length;
    const nearLatest = !chat.selected && chat.top >= maxScroll() - 2;
    const anchor = anchored && previous.bubbles.find(bubble => bubble.bottom > chat.top);
    const anchorOffset = anchor ? chat.top - anchor.y : 0;
    chat.key = next.key;
    chat.layout = layoutChat(context, next.messages, next.pinBanner,next.botAd);
    if (reset) {exitSelection();chat.mediaPlace=null;chat.userScrolled=false;}

    const matching = anchor && messageBubble(chat.layout,anchor.message.id);
    const firstId=b=>b?.message.firstId ?? b?.message.id;
    const prepended = anchored && firstId(previous.bubbles[0]) > firstId(chat.layout.bubbles[0]);
    const firstUnread=(reset || !previous?.bubbles.length) && next.unreadId && messageBubble(chat.layout,next.unreadId);
    const saved=reset && readingPlaces.get(next.key);
    const remembered=saved && messageBubble(chat.layout,saved.id);
    if(chat.mediaPlace)alignMedia(chat.mediaPlace);
    else if(remembered)chat.top=clampScroll(remembered.y+saved.offset);
    else if(firstUnread)chat.top=clampScroll(firstUnread.y-26);
    else if (reset || (nearLatest && !prepended && !next.newer && !model?.chat?.newer)) chat.top = maxScroll();
    else chat.top = clampScroll(matching ? matching.y + anchorOffset : chat.top);
  }

  function paint() {
    if(holdButton){
      const focused=model.actions?.[menuIndex];
      holdButton.disabled=model.editor ? !focused?.holdAction || focused.disabled :
        model.tour ? !model.tour.hold : model.chat ? !!model.chat.voiceDraft : !model.directory || !!model.directory.back;
    }
    context.fillStyle = '#000';
    context.fillRect(0, 0, displayWidth, displayHeight);
    reader.begin();
    if (model.chat) {
      hits = paintChat(context, model, chat.layout, chat.top, chat.selected, reader, avatar);
      if (chat.selected && !hits.some(hit => hit.key===chat.selected &&
          (selectableChatHit(hit) || hit.fullyVisible && hit.action.progress))) {
        const target = focusTargets(chat.layout, model, chat.top).find(c => c.key === chat.selected);
        if (target) {
          const top = scrollForTarget(target, chat.top, viewportHeight(), chat.layout.height);
          if (top !== chat.top) { chat.top = top; paintSoon(); }
        } else exitSelection();
      }
    } else if (model.sheet) hits = paintChatSheet(context, model, menuIndex, chat.layout, chat.top, reader, avatar);
    else if (model.web) {
      const {image}=model.web, layout=webLayout(model.web);
      if (image && (webEncoded!==image || webImageLayout!==layout) && (webLoading?.encoded!==image || webLoading?.layout!==layout))
        void decodeWeb(image,layout);
      hits = paintWeb(context,model,webWaiting()?null:webImage,menuIndex,popupScroll);
    } else if (model.image) {
      hits = paintMedia(context, model, menuIndex, reader);
      if(model.image.kind==='filePhoto' && !model.image.decoded && !model.photoZoom){
        const {path}=model.image,element=reader.get(model.image).element;
        if(element?.naturalWidth)queueMicrotask(()=>onAction({action:'filePhotoSize',value:{path,width:element.naturalWidth,height:element.naturalHeight}}));
      }
    } else if (model.albumSelection) hits=paintAlbumSelection(context,model,menuIndex,reader);
    else if (model.gallery) hits=paintGallery(context,model,menuIndex,reader);
    else if (model.emojiGrid) hits=paintEmojiPack(context,model,menuIndex,reader);
    else if (model.profile) hits = paintProfile(context, model, menuIndex, avatar);
    else if (model.people) hits=paintPeople(context,model,menuIndex,avatar,reader);
    else if (model.stickerGrid) hits = paintStickers(context,model,menuIndex,avatar,reader);
    else if (model.directory) hits = paintDirectory(context, model, menuIndex, avatar,reader);
    else if (model.forum) {
      if(model.pinnedList && model.actions[menuIndex]?.detail)pinnedViewportId=model.actions[menuIndex].detail.id;
      hits = paintForum(context, model, menuIndex, avatar, reader, pinnedViewportId);
    }
    else hits = paintMenu(context,model,menuIndex,reader,avatar,lastFocusedEmoji);

    if(model.keepImage)reader.get(model.keepImage);
    reader.end();
    // Match the current screen and omit the conversation underneath a modal or menu.
    const layout=model.chat?chat.layout:null;
    if(layout!==lastLayout || chat.top!==lastTop || !layout){
      lastLayout=layout;lastTop=chat.top;
      const content=layout ? (layout.bubbles.length?visibleChatText(layout,chat.top):[model.chat.empty]) :
        model.tour ? [model.subtitle,model.tour.step && model.tour.step+' / '+model.tour.total,model.body,
          ...(model.tour.scene==='read'?model.tour.messages:[]),model.tour.scene==='actions' && model.tour.reaction] :
        model.sheet?.chatActions ? [model.sheet.title,model.sheet.chatActions.parent] :
        model.webChoice ? [model.webChoice.label || t('Выбор на странице')] :
        model.webPopup ? [model.webPopup.message] : model.composer ? [model.composer.recipient,model.composer.draft,model.composer.hint] :
        model.seekPanel ? [model.subtitle,model.body,t('Свайпом выбери момент')] :
        model.deletePanel ? [model.subtitle,model.deletePanel.details,model.deletePanel.scope,...model.deletePanel.previews] :
        model.forwardPreview ? [model.subtitle,model.forwardPreview.position,model.forwardPreview.author,model.forwardPreview.text] :
        model.editConflict ? [t('Версия Telegram'),model.editConflict.remote || t('Пустая подпись'),
          t('Моя правка'),model.editConflict.local || t('Пустая подпись'),model.editConflict.hint] :
        model.stickerCollection ? [model.actions.find(a=>a.action==='stickerSection' && a.checked)?.label,
          !model.actions.some(a=>a.sticker) && model.stickerCollection.empty] :
        model.gallery ? [model.actions.some(a=>a.tile)?model.gallery.status:model.gallery.empty] :
        model.emojiGrid ? [model.emojiGrid.total?model.emojiGrid.index+' / '+model.emojiGrid.total:t('Нет эмодзи')] :
        model.savedGifs ? [model.body] :
        model.actions?.some(a=>a.action==='sendSticker') ? [model.body,model.stickerReply] :
        model.uploadPanel ? [model.subtitle,model.uploadPanel.reply,model.body,model.uploadPanel.detail,model.uploadPanel.caption,model.uploadPanel.asFile && t('Без сжатия')] :
        model.dictation ? [model.dictation.recipient,model.dictation.label,model.dictation.duration,model.dictation.error] :
        model.notificationPanel ? [model.notificationPanel.name,model.notificationPanel.status] :
        model.pinnedList ? [model.subtitle,model.actions.length===2 && model.emptyLabel,...hits.filter(h=>h.action.detail).map(h=>h.action.label)] :
        model.readerPage ? [model.body,model.readerPage.count && model.readerPage.page+' / '+model.readerPage.count,
          ...(model.readerPage.tools?[]:model.readerPage.rows || []),model.readerPage.hint] :
        model.photoZoom ? [model.photoLocator ? model.actions[menuIndex]?.label : model.body] :
        model.profile ? [model.profile.name,model.sub,model.body] : model.albumSelection ? [model.empty || model.subtitle] :
        model.catchUp ? [model.subtitle,model.catchUp.duration,model.catchUp.interval,model.catchUp.coverage,model.catchUp.scopeLabel,model.catchUp.chatNames,
          model.catchUp.statement,model.catchUp.providerHint,
          model.catchUp.stats,model.catchUp.status,...(model.catchUp.paragraphs || []),model.catchUp.notes,
          model.catchUp.position && t('Часть выжимки')+' · '+model.catchUp.position] :
        model.digestDirectory ? [model.subtitle,...hits.filter(h=>h.action.detail).map(h=>h.action.label+' · '+h.action.detail.preview)] :
        model.digestDetails ? [model.body] : model.topicFilter || model.recipientTopics ? [model.emptyLabel || model.subtitle] : model.people ? [model.actions.length===1?model.people.empty:model.subtitle] : model.notice ? [model.body] : [];
      const voiceDraft=model.chat?.voiceDraft;
      if(voiceDraft)content.push(voiceDraft.status+' '+voiceDraft.duration);
      const values=content.filter(Boolean),signature=JSON.stringify([model.title,values]);
      if(lastText!==signature){
        lastText=signature;
        transcript.hidden=!values.length;
        transcript.setAttribute('aria-label',model.title || t('Экран G2'));
        transcript.replaceChildren(...values.map(value=>{const p=document.createElement('p');p.textContent=value;return p;}));
      }
    }
    // The close icon and the surrounding backdrop can activate the same sheet action.
    if(model.web && !model.webSheet && !model.webPopup)
      preview.setAttribute('aria-busy',String(webWaiting() || webEncoded!==model.web.image));
    else preview.removeAttribute('aria-busy');
    const seenActions=new Set();
    const accessible=hits.filter(({action})=>{
      if(!action.label || (action.disabled && !action.token && !action.progress) || seenActions.has(action))return false;
      seenActions.add(action);
      return true;
    });
    const labels = JSON.stringify(accessible.map(h=>[h.action.action,h.action.label,h.action.value,h.action.description,h.action.token,h.action.disabled,h.action.progress,h.action.checked,h.action.holdHint]));
    if (labels !== labelsSignature) {
      labelsSignature = labels;
      const focused=controls.contains(document.activeElement)?document.activeElement.dataset.focusKey:null;
      controls.replaceChildren(...accessible.map(hit => {
        const button = document.createElement('button');
        button.type = 'button';
        if(hit.action.action==='digestMembership' || hit.action.action==='photoTextMode' || hit.action.action==='albumToggle' || hit.action.action==='attachmentMode' || hit.action.action==='attachmentSpoiler' || hit.action.action==='stickerSection' || hit.action.action==='catchUpSetDetail')button.setAttribute('aria-pressed',String(hit.action.checked));
        if(hit.action.action==='catchUpSetDetail')button.setAttribute('aria-description',hit.action.hint);
        if(hit.action.holdHint)button.setAttribute('aria-description',hit.action.holdHint);
        button.disabled=!!hit.action.disabled;
        if(hit.action.action==='webChoice' && hit.action.value.command==='pick')button.setAttribute('aria-pressed',String(hit.action.checked));
        if(hit.action.progress)button.setAttribute('aria-busy','true');
        button.textContent = hit.action.description || hit.action.label;
        button.dataset.focusKey=hit.key || JSON.stringify([hit.action.action,hit.action.value]);
        button.onclick = () => { if (!scrollGridKey() && Number.isInteger(hit.index)) menuIndex=hit.index; onAction(hit.action); };
        return button;
      }));
      if(focused){
        const same=[...controls.children].find(button=>button.dataset.focusKey===focused);
        const selected=controls.children[accessible.findIndex(hit=>hit.index===menuIndex)];
        const profileArrow=model.profile && model.actions?.[menuIndex]?.action==='profilePage' ? selected : null;
        const target=model.catchUp ? (selected ?? same) : (same ?? profileArrow);
        target?.focus({preventScroll:true});
      }
    }
    const current = accessible.findIndex(hit => {
      if(model.chat)return !!chat.selected && hit.key===chat.selected;
      if(model.web && !model.webPopup && !model.webSheet)return model.web.focused && (model.web.focusedButton ?
        hit.action.value===model.web.focusedButton : hit.action.value==='enter' || hit.action.value==='webText');
      return hit.index===menuIndex;
    });
    const activeControl = current < 0 ? null : controls.children[current];
    const previousControl = controls.querySelector('[aria-current]');
    if (previousControl !== activeControl) {
      previousControl?.removeAttribute('aria-current');
      activeControl?.setAttribute('aria-current', 'true');
    }
    frame = framePixels(context);
    frame.focusedTap=focusedTapKey();
    if(pendingChatTap!==frame.focusedTap)pendingChatTap=null;
    const selectedHit=model.chat && accessible[current];
    frame.selectedMessage=selectedHit?.ownerId ?? selectedHit?.messageId;
    frame.exposures=[...(model.chat?adLinesOnScreen(chat.layout,chat.top):[]),...hits.flatMap(h=>h.exposure?[h.exposure]:[])];
    frame.read=model.chat?{key:model.chat.key,ready:!!model.chat.revision,pollVotes:visiblePollVotes(chat.layout.bubbles,chat.top,viewportHeight()),id:visibleInboxId(chat.layout.bubbles,chat.top,viewportHeight()),ids:visibleMessageIds(chat.layout.bubbles,chat.top,viewportHeight())}:null;
    if(frame.read?.ids.length){
      const ids=frame.read.ids;
      const readingId=frame.selectedMessage ?? (ids.length===1 || chat.top>=maxScroll()-2 ? ids.at(-1) : heldMessage(chat.layout,chat.top,null));
      onViewport(frame.read.key,ids[0],chat.userScrolled,ids.includes(readingId)?readingId:ids[0],chat.selected);
    }
    chat.userScrolled=false;
    if(frame.read)frame.read.local=chat.layout.bubbles.filter(b=>(b.message.deviceNotice || b.message.deviceReceipt) && b.y+b.height>chat.top && b.y+b.height<=chat.top+viewportHeight()).map(b=>b.message.deviceNotice || b.message.deviceReceipt);
    frame.mediaPath=model.image?.path;
    frame.menu = pageShortcuts(model);
    frame.menuKey = menuSignature(frame.menu);
    refreshPreviewPanel(frame);
    // Animation can replace pixels while the same controls are still on the display.
    frame.controls = JSON.stringify([model.chat?.key, model.title, chat.selected, menuIndex,
      model.web?.id,model.web?.focusedButton,model.web?.editing,
      accessible.map(hit => [hit.key, hit.index, hit.x, hit.y, hit.w, hit.h, hit.action.action, hit.action.value,
        ...(model.web || hit.action.token!=null?[hit.action.label,hit.action.token,hit.action.disabled]:[])])]);
    context.putImageData(frame.image, 0, 0);
    if(!bridge && previewFullyVisible && !document.hidden)onExposure(frame.exposures);
    if (bridge) void flush();
  }

  function paintSoon() {
    if (paintRequested) return;
    paintRequested = true;
    const schedule = bridge ? queueMicrotask : requestAnimationFrame;
    schedule(() => {
      paintRequested = false;
      if (model && (bridge || !preview.closest('.preview').hidden)) paint();
    });
  }

  async function flush() {
    if (drawing || !bridge || displayState!=='active') return;
    drawing = true;
    const epoch=displayEpoch;
    try {
      while (displayState==='active' && frame && displayedFrame !== frame) {
        const current = frame;
        if (current.menuKey !== registeredMenu) {
          if (!await bridge.rebuildPageContainer(makePage(current.menu, RebuildPageContainer))) throw Error('Не удалось обновить меню G2.');
          if(epoch!==displayEpoch)return;
          registeredMenu = current.menuKey;
          sentTiles.clear();
        }
        for (const tile of tiles) {
          const pixels = tilePixels(current.values, tile);
          const last = sentTiles.get(tile.containerID);
          if (last && pixels.every((value, index) => value === last[index])) continue;
          const imageData = await tileImage(tileContext, pixels);
          if(epoch!==displayEpoch || displayState!=='active')return;
          const result = await bridge.updateImageRawData(new ImageRawDataUpdate({
            containerID: tile.containerID, containerName: tile.containerName, imageData,
          }));
          if(epoch!==displayEpoch)return;
          if (!ImageRawDataUpdateResult.isSuccess(result)) {
            throw new Error(`Не удалось обновить дисплей G2: ${result}`);
          }
          sentTiles.set(tile.containerID, pixels);
        }
        displayedFrame = current;
        if(displayState==='active')onExposure(current.exposures);
        onConnection('connected');
        if(pendingChatTap && current.focusedTap===pendingChatTap && frame.focusedTap===pendingChatTap && !paintRequested){
          pendingChatTap=null;
          click();
        }
      }
    } catch (error) {
      console.warn(error.message);
      onConnection('error');
    } finally {
      drawing = false;
      if(epoch!==displayEpoch && displayState==='active')paintSoon();
    }
  }

  function scroll(delta) {
    if (!model?.chat) return;
    chat.mediaPlace=null;
    const previous = chat.top;
    if(delta>0 && previous>=maxScroll() && model.chat.nextSponsor){onAction({action:'nextSponsor'});return;}
    chat.top = clampScroll(previous + delta);
    if (chat.top !== previous) {chat.userScrolled=true;paintSoon();}
    if(delta>0 && chat.top>=maxScroll()-20 && model.chat.newer)onAction({action:'loadNewer'});
    if (delta < 0 && chat.top <= 32 && model.chat.more) onAction({ action: 'loadOlder' });
  }

  function focusFolderTabs() {
    if (!model?.directory || model.directory.query || !model.directory.folders.length) return;
    folderNavigation = true;
    menuIndex = 2;
    paintSoon();
  }

  function switchFolder(direction) {
    const { folders, folder } = model.directory;
    const current = folders.findIndex(f => f.id === folder);
    const next = folders[current + direction];
    if (!next || current < 0) return false;
    onAction({ action: 'folder', value: next.id });
    return true;
  }

  function leaveFolderTabs() {
    folderNavigation = false;
    const first = model.actions.findIndex(a => a.chat);
    menuIndex = first >= 0 ? first : model.actions.length > 3 ? 3 : 1;
    paintSoon();
  }

  function move(direction) {
    if (!model) return;
    if(model.tour?.section==='read' && !model.tour.detail && model.actions[menuIndex]?.value==='select' &&
        model.tour.offset+direction>=0 && model.tour.offset+direction<=1){
      onAction({action:'tourControl',value:direction<0?'older':'newer'});return;
    }
    if(model.gallery){onAction({action:'galleryMove',value:direction});return;}
    if(model.emojiGrid){onAction({action:'emojiPackMove',value:direction});return;}
    if(model.readerPage && !model.readerPage.tools){onAction({action:'documentScroll',value:direction});return;}
    if (model.seekPanel) { onAction({action:'seekStep',value:direction});return; }
    if (model.photoZoom && !model.tools) { onAction({action:'photoPan',value:direction});return; }
    if (model.directory && folderNavigation) {
      if (!switchFolder(direction) && direction < 0) { folderNavigation = false; menuIndex = 1; paintSoon(); }
      return;
    }
    if (model.webPopup && (popupScroll.reading || menuIndex===0)) {
      const offset=Math.max(0,Math.min(popupScroll.max,popupScroll.top+direction*48));
      if(offset!==popupScroll.top){popupScroll.top=offset;paintSoon();return;}
      popupScroll.reading=false;
    }
    if (model.web && !model.webPopup && !model.webSheet) { onAction({action:'webAct',value:model.web.focused ? (direction<0?'prev':'next') : (direction<0?'up':'down')}); return; }
    if (model.chat) {
      if (chat.selected) {
        const next=chatFocusStep(chat.layout,model,chat.top,chat.selected,direction);
        if (next) {
          const top=scrollForTarget(next, chat.top, viewportHeight(), chat.layout.height);
          if(top!==chat.top)chat.userScrolled=true;
          chat.top=top;
          chat.selected = next.key;
        } else if (direction < 0 && model.chat.more) onAction({ action: 'loadOlder' });
        else if(direction>0 && model.chat.newer)onAction({action:'loadNewer'});
        else if(direction>0)focusChatBar();
        paintSoon();
      } else scroll(54 * direction);
      return;
    }
    if (!model.actions.length) return;
    if (model.standardEmoji && model.actions[menuIndex]?.action === 'insertEmoji') lastFocusedEmoji = model.actions[menuIndex].value;
    let nextIndex = menuIndex + direction;
    while (model.actions[nextIndex]?.disabled) nextIndex += direction;
    if (!model.actions[nextIndex] && (model.wrapKeyboard || model.sheet?.wrapFocus || model.tour || model.pinnedList)) {
      nextIndex = direction>0 ? model.actions.findIndex(a=>!a.disabled) : model.actions.findLastIndex(a=>!a.disabled);
    }
    if (model.actions[nextIndex]) menuIndex = nextIndex;
    if (menuIndex === 2 && model.directory && !model.directory.query) focusFolderTabs();
    paintSoon();
  }

  function returnedMediaHit() {
    const place=chat.mediaPlace;
    if(!place)return null;
    const key=place.articleOrigin ? articleImage(messageBubble(chat.layout,place.id),place.articleOrigin)?.key : 'media:'+place.id;
    return hits.find(hit=>hit.key===key && selectableChatHit(hit));
  }

  function click() {
    if (!model) return;
    if (model.seekPanel) { onAction({action:'seekApply'});return; }
    if (model.directory && folderNavigation) { leaveFolderTabs(); return; }
    if (model.web && !model.webPopup && !model.webSheet) {
      if(webWaiting()){onAction({action:'webMenu'});return;}
      const focused=model.web.focused && model.web.focusedButton;
      if(focused){
        const button=model.nativeRows.flat().find(a=>a.value===focused);
        if(button && !button.disabled)onAction(button);
        return;
      }
      onAction(model.web.editing ? {action:'editor',value:'webText'} : model.web.focused ? {action:'webAct',value:'enter'} : {action:'webMode'});
      return;
    }
    if (!model.chat) {
      const action = model.actions[menuIndex];
      if (action && !action.disabled) onAction(action);
      return;
    }
    // Keyboard and preview controls can follow a scroll before the next animation frame.
    if(!bridge && (lastLayout!==chat.layout || lastTop!==chat.top))paint();
    if (chat.selected) {
      const hit=hits.find(control=>control.key===chat.selected);
      if(!hit || !selectableChatHit(hit))return;
      const revealPinnedPhoto=hit.action.action==='spoiler' && hit.key==='media:'+model.chat.pinnedPhotoId;
      if(!revealPinnedPhoto && !hit.gifPlayback && hit.key!=='pin:open' && !['listenAudio','readAudio','audioSpeed'].includes(hit.action.action))exitSelection();
      onAction(hit.action);
    } else {
      chat.selected=(returnedMediaHit() || initialChatTarget(chat.layout,chat.top,hits,model.chat.pinTrail,model.chat.pinnedPhotoId))?.key ?? null;
    }
    chat.mediaPlace=null;
    paintSoon();
  }

  function back() {
    if(model?.sheet?.home){onAction({action:'dismissHome'});return;}
    if(model?.rootPage){
      onAction({action:'closeApp'});
      return;
    }
    if (model?.directory && !model.directory.query && folderNavigation) {
      leaveFolderTabs();
      return;
    }
    if (model?.web) { onAction({action:model.webSheet || model.webPopup?'back':'webMenu'}); return; }
    if(model?.chat?.pinTrail && chat.selected==='pin:open'){onAction({action:'back'});return;}
    if (model?.chat && chat.selected && !model.chat.voiceDraft) {
      const owner=!chat.selected.startsWith('message:') && heldMessage(chat.layout,chat.top,chat.selected);
      const bubble=owner && messageBubble(chat.layout,owner);
      if(bubble && focusChatControl('message:'+bubble.message.id))return;
      exitSelection();
      paintSoon();
    } else onAction({ action: 'back' });
  }

  function directoryRow(point){
    if(!model?.directory || model.directory.back)return null;
    if(!point)return folderNavigation ? null : model.actions[menuIndex]?.chat;
    return hitAt(point)?.action.chat;
  }

  function contextMessage(point) {
    const row=directoryRow(point);
    if(row){onAction({action:'dialogContext',value:row.id});return true;}
    if(!model?.chat || model.chat.voiceDraft)return false;
    const selected=chat.selected || (!point && returnedMediaHit()?.key);
    const id=heldMessage(chat.layout,chat.top,selected,point);
    if(!id)return false;
    exitSelection();
    const ad=chat.layout.bubbles.find(b=>b.message.id===id)?.message.sponsored;
    onAction(ad?{action:'sponsorOptions',value:adRef(ad)}:{action:'messageContext',value:id});return true;
  }

  function displayPoint(event) {
    const bounds=image.getBoundingClientRect();
    return {x:(event.clientX-bounds.left)*displayWidth/bounds.width,y:(event.clientY-bounds.top)*displayHeight/bounds.height};
  }

  function hitAt({x,y}) {
    const contains = rect => x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
    const hit=model?.directory ? hits.findLast(contains) : hits.find(contains);
    if(hit?.fileRow)return hits.find(h=>h.action.action==='mentionProfile' && contains(h)) || hit;
    return hit?.mediaTarget ? hits.find(h=>h.gifPlayback && h.messageId===hit.messageId && contains(h)) || hit : hit;
  }

  function pointedControl(event) {
    return hitAt(displayPoint(event));
  }

  function chatTapTarget(hit) {
    // A Telegram edit can replace a tile or change a button in the same keyboard slot.
    return hit && !hit.action.disabled ? JSON.stringify([hit.key,hit.action.action,hit.action.value,hit.action.token]) : null;
  }

  preview.addEventListener('keydown', event => {
    if(model?.chat && !model.chat.voiceDraft && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey){
      const edge=event.key==='ArrowRight' && isMessageInput(model.chat.composer)?'compose':event.key==='ArrowLeft'?'pin:open':null;
      if(edge && focusChatControl(edge)){event.preventDefault();return;}
    }
    if(model?.albumId && ['ArrowLeft','ArrowRight'].includes(event.key)){
      event.preventDefault();
      const item=model.actions.find(a=>a.step===(event.key==='ArrowLeft'?-1:1));
      if(item)onAction(item);
      return;
    }
    if (model?.directory && !model.directory.query && ['ArrowLeft','ArrowRight'].includes(event.key)) {
      event.preventDefault(); focusFolderTabs(); switchFolder(event.key === 'ArrowLeft' ? -1 : 1); return;
    }
    if(event.key==='ContextMenu' || event.key==='F10' && event.shiftKey){
      if(model?.editor && event.repeat){event.preventDefault();return;}
      if(model?.tour || model?.editor ? hold() : contextMessage())event.preventDefault();
      return;
    }
    const inputs = { ArrowUp: () => move(-1), ArrowDown: () => move(1), Enter: click, Escape: back };
    if(model?.editor && !event.altKey && !event.isComposing){
      const modifier=event.ctrlKey || event.metaKey;
      const shortcut=modifier && !event.shiftKey && ({a:'selectDraft',z:'undo'})[event.key.toLowerCase()];
      if(shortcut){event.preventDefault();onAction({action:shortcut});return;}
      if(!modifier && !event.shiftKey){
        const edge=({Home:'start',End:'end'})[event.key];
        const step=({ArrowLeft:-1,ArrowRight:1})[event.key];
        if(edge || step){event.preventDefault();onAction(edge?{action:'cursorEdge',value:edge}:{action:'cursorStep',value:step});return;}
      }
    }
    if (model?.editor && !event.ctrlKey && !event.metaKey && !event.altKey && (event.key.length === 1 || event.key === 'Backspace')) {
      event.preventDefault(); onAction(event.key === 'Backspace' ? { action: 'erase' } : { action: 'char', value: event.key }); return;
    }
    if (!Object.hasOwn(inputs, event.key)) return;
    event.preventDefault();
    inputs[event.key]();
  });

  preview.addEventListener('paste', event => {
    if (!model?.editor) return;
    event.preventDefault();
    onAction({ action: 'char', value: event.clipboardData.getData('text/plain') });
  });

  preview.addEventListener('wheel', event => {
    if (model?.directory && !model.directory.query && Math.abs(event.deltaX) > Math.max(8, Math.abs(event.deltaY))) {
      event.preventDefault(); focusFolderTabs();
      if (performance.now() >= wheelReady) { switchFolder(Math.sign(event.deltaX)); wheelReady = performance.now() + 230; }
      return;
    }
    if (!model || !event.deltaY) return;
    event.preventDefault();
    if (!model.chat) {
      move(Math.sign(event.deltaY));
      return;
    }
    exitSelection();
    const scale = event.deltaMode === 1 ? 22 : event.deltaMode === 2 ? viewportHeight() : 1;
    scroll(event.deltaY * scale);
    paintSoon();
  }, { passive: false });

  function scrollGridKey(){
    if(model?.emojiGrid)return 'emoji:'+model.emojiGrid.id;
    return model?.gallery?.mode;
  }
  let wheelReady = 0,holdTimer;
  preview.addEventListener('contextmenu',event=>{
    const hit=pointedControl(event);
    if(model?.editor && (pointer?.editorControls || hit?.action.holdAction)){
      event.preventDefault();
      // A touchscreen can also raise contextmenu for the hold already timed below.
      if(event.button===2 && !pointer && event.pointerType==='mouse')holdEditorKey(hit?.index);
      return;
    }
    if(model?.tour?holdTour(hit?.action):contextMessage(displayPoint(event)))event.preventDefault();
  });
  preview.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    preview.focus({ preventScroll: true });
    preview.setPointerCapture(event.pointerId);
    const hit=pointedControl(event);
    const editorControls=model?.editor && hit?.action.holdAction ? frame?.controls : undefined;
    pointer = {start:event.clientY,startX:event.clientX,last:event.clientY,moved:false,id:event.pointerId,
      chat: model?.chat?.key,grid:scrollGridKey(),editorControls,
      target: model?.chat || scrollGridKey() || model?.sheet?.keyboardRows || editorControls ? chatTapTarget(hit) : null};
    clearTimeout(holdTimer);
    if(model?.tour){
      const current=model.tour,control=pointedControl(event)?.action;
      holdTimer=setTimeout(()=>{
        if(pointer?.id===event.pointerId && !pointer.moved && model?.tour===current)pointer.held=holdTour(control);
      },520);
    }else if(editorControls && !hit.action.disabled){
      const point=displayPoint(event);
      holdTimer=setTimeout(()=>{
        if(pointer?.id===event.pointerId && !pointer.moved && model?.editor && frame?.controls===editorControls)
          pointer.held=holdEditorKey(hitAt(point)?.index);
      },520);
    }else if(model?.directory){
      const point=displayPoint(event),id=directoryRow(point)?.id;
      if(id)holdTimer=setTimeout(()=>{
        if(pointer?.id===event.pointerId && !pointer.moved && directoryRow(point)?.id===id)
          pointer.held=contextMessage(point);
      },520);
    }else if(model?.chat){
      const point=displayPoint(event),key=model.chat.key,id=heldMessage(chat.layout,chat.top,chat.selected,point);
      holdTimer=setTimeout(()=>{
        if(pointer?.id===event.pointerId && !pointer.moved && id && model?.chat?.key===key && heldMessage(chat.layout,chat.top,chat.selected,point)===id){
          pointer.held=contextMessage(point);
        }
      },520);
    }
  });

  preview.addEventListener('pointermove', event => {
    if(pointer?.id===event.pointerId && model?.tour && !pointer.held){
      const dy=event.clientY-pointer.start;
      if(Math.abs(dy)>8){pointer.moved=true;clearTimeout(holdTimer);}
      if(Math.abs(event.clientY-pointer.last)>26){
        move(event.clientY<pointer.last?1:-1);pointer.last=event.clientY;
      }
      return;
    }
    if(pointer?.id===event.pointerId && pointer.grid && pointer.grid===scrollGridKey()){
      const dy=event.clientY-pointer.start;
      if(!pointer.moved && Math.abs(dy)<6)return;
      pointer.moved=true;
      const rowDistance=image.getBoundingClientRect().height*0.25;
      if(rowDistance>0){
        const rows=Math.trunc((pointer.last-event.clientY)/rowDistance);
        if(rows){
          pointer.last-=rows*rowDistance;
          move(rows*(model.emojiGrid?.columns ?? galleryColumns));
        }
      }
      return;
    }
    if (pointer?.id===event.pointerId && model?.webPopup && Math.abs(event.clientY-pointer.start)>6) {
      pointer.moved=true;
      popupScroll.top=Math.max(0,Math.min(popupScroll.max,popupScroll.top+(pointer.last-event.clientY)*displayHeight/image.getBoundingClientRect().height));
      pointer.last=event.clientY;paintSoon();return;
    }
    if(pointer?.id===event.pointerId && (model?.directory || pointer.editorControls) &&
      Math.hypot(event.clientX-pointer.startX,event.clientY-pointer.start)>6){
      pointer.moved=true;clearTimeout(holdTimer);
    }
    if (pointer?.id !== event.pointerId || !model?.chat) {
      const hit = pointedControl(event);
      preview.style.cursor = hit ? (hit.action.disabled ? 'default' : 'pointer') : model?.chat ? 'grab' : '';
      return;
    }
    if(pointer.held)return;
    if(Math.abs(event.clientX-pointer.startX)>6)clearTimeout(holdTimer);
    if (!pointer.moved && Math.abs(event.clientY - pointer.start) < 6) return;
    clearTimeout(holdTimer);
    pointer.moved = true;
    preview.style.cursor = 'grabbing';
    exitSelection();
    const scale = displayHeight / image.getBoundingClientRect().height;
    scroll((pointer.last - event.clientY) * scale);
    pointer.last = event.clientY;
    paintSoon();
  });

  preview.addEventListener('pointerup', event => {
    if (pointer?.id !== event.pointerId) return;
    clearTimeout(holdTimer);
    const pressed=pointer;
    if(pressed.chat!==model?.chat?.key || pressed.grid!==scrollGridKey() ||
        pressed.editorControls && (!model?.editor || pressed.editorControls!==frame?.controls)){pointer=null;return;}
    const dx = event.clientX - pointer.startX;
    const dy = event.clientY - pointer.start;
    if(model?.albumId && Math.abs(dx)>32 && Math.abs(dx)>1.5*Math.abs(dy)){
      pointer=null;
      const item=model.actions.find(a=>a.step===(dx<0?1:-1));
      if(item)onAction(item);
      return;
    }
    if (model?.directory && !model.directory.query && Math.abs(dx) > 32 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
      pointer = null; focusFolderTabs(); switchFolder(dx < 0 ? 1 : -1); return;
    }
    const wasDrag = pointer.moved || pointer.held;
    pointer = null;
    const hit = pointedControl(event);
    preview.style.cursor = hit && !hit.action.disabled ? 'pointer' : model?.chat ? 'grab' : '';
    if (wasDrag) return;
    if((model?.chat || scrollGridKey() || model?.sheet?.keyboardRows || pressed.target) && (!pressed.target || pressed.target!==chatTapTarget(hit)))return;
    if (hit?.action.action==='webTap') {
      if(!model?.web || model.webSheet || model.webPopup || webWaiting() || webEncoded!==model.web.image)return;
    } else if (paintRequested) return;
    if (!hit || hit.action.disabled) return;
    if (model?.directory) folderNavigation = hit.action.action === 'folder';
    if (folderNavigation) menuIndex = 2;
    if (!scrollGridKey() && Number.isInteger(hit.index)) menuIndex = hit.index;
    if(!model?.tour)exitSelection();
    if (hit.action.action === 'webTap') {
      const bounds = image.getBoundingClientRect();
      const y=(event.clientY-bounds.top)*displayHeight/bounds.height;
      onAction({action:'webTap',value:{x:(event.clientX-bounds.left)*displayWidth/bounds.width,y:(y-hit.y)*226/hit.h}});
    } else onAction(hit.action);
    paintSoon();
  });

  preview.addEventListener('pointercancel', () => {
    clearTimeout(holdTimer);
    pointer = null;
    preview.style.cursor = '';
  });

  const tools = {up:()=>move(-1),down:()=>move(1),click,hold,back,
    chatMenu:()=>{const control=chatMenuControl(model?.chat);if(control)onAction(control);}};
  const refreshPreviewPanel=bindPreviewPanel({preview,image,guest,actions:tools,getFrame:()=>frame,activate:activateMenuItem,interruptVoice});

  let holdStarted=-Infinity,lastRelease=-Infinity;
  function activateMenuItem(id,shown) {
    const previous=shown?.menu.find(item=>item.itemID===id);
    // A new pin can arrive while the OS covers the banner. Open the one the user saw.
    if(previous?.value?.fromPin && previous.action==='openHistoryMessage'){
      if(previous.chatKey===model?.chat?.key && !model.chat.voiceDraft)onAction(previous);
      return;
    }
    const chosen=pageShortcuts(model).find(item=>item.itemID===id);
    if(!chosen || chosen.action==='dismissVoiceMenu')return;
    if(chosen.chatKey!=null){
      if(!previous || previous.chatKey!==chosen.chatKey || previous.action!==chosen.action ||
          JSON.stringify(previous.value)!==JSON.stringify(chosen.value))return;
    }
    if (chosen.action==='homeActions') {
      const {action,value}=model.actions[menuIndex] || {};
      onAction({...chosen,value:{index:menuIndex,action,value,folderNavigation}});
    } else onAction(chosen);
  }

  function restoreDisplay() {
    const menuPage=openMenuFrame,item=pendingMenuItem;
    openMenuFrame=null;pendingMenuItem=null;
    displayEpoch++;
    displayState='active';
    registeredMenu=null;
    sentTiles.clear();
    displayedFrame=null;
    paintSoon();
    if(item!=null)activateMenuItem(item,menuPage);
  }

  function receive(event) {
    if (event.audioEvent) { microphone.receive(event.audioEvent); return; }
    if (event.menuItemClickEvent) {
      const id=event.menuItemClickEvent.itemID;
      // Start the action after the OS has returned input focus to the page.
      if(displayState==='menu')pendingMenuItem=id;
      else if(displayState==='active')activateMenuItem(id,displayedFrame);
      return;
    }
    const input = event.textEvent ?? event.sysEvent;
    if (!input) return;
    const type = input.eventType;
    pendingChatTap=null;
    if (type===OsEventTypeList.FOREGROUND_ENTER_EVENT) {
      if (displayState==='closed') {
        restoreDisplay();
        onConnection('connected');
      }
      else if (displayState==='active') {
        // The system menu covers the app. Its own buttons now own input and visibility.
        openMenuFrame=displayedFrame ?? frame;
        pendingMenuItem=null;
        displayEpoch++;
        displayState='menu';
        interruptVoice();
      }
      return;
    }
    if (type===OsEventTypeList.FOREGROUND_EXIT_EVENT) {
      if (displayState==='menu' || displayState==='exitPrompt') restoreDisplay();
      return;
    }
    if (type===OsEventTypeList.SYSTEM_EXIT_EVENT || type===OsEventTypeList.ABNORMAL_EXIT_EVENT) {
      openMenuFrame=null;pendingMenuItem=null;
      displayEpoch++;
      displayState='closed';
      cancelVoice();
      onConnection('closed');
      return;
    }
    if (displayState==='closed') return;
    const tap=type===OsEventTypeList.CLICK_EVENT || (type===undefined && (event.textEvent || event.sysEvent?.eventSource));
    const controlsVisible=displayedFrame && displayedFrame.controls===frame?.controls && !paintRequested;
    if (displayState==='menu' || displayState==='exitPrompt') {
      // A touch routed back to our page also confirms that the overlay has gone.
      const gesture=tap || [OsEventTypeList.SCROLL_TOP_EVENT,OsEventTypeList.SCROLL_BOTTOM_EVENT,
        OsEventTypeList.DOUBLE_CLICK_EVENT,OsEventTypeList.LONG_PRESS_EVENT].includes(type);
      if (!gesture) return;
      const consumed=displayState==='exitPrompt' || pendingMenuItem!=null;
      restoreDisplay();
      if(consumed)return;
    }
    if(type===OsEventTypeList.LONG_PRESS_EVENT){
      const sameMessage=displayedFrame?.selectedMessage && displayedFrame.read?.key===model?.chat?.key && chat.selected &&
        heldMessage(chat.layout,chat.top,chat.selected)===displayedFrame.selectedMessage;
      if((controlsVisible || sameMessage) && hold())holdStarted=performance.now();
      return;
    }
    if(type===OsEventTypeList.LONG_PRESS_RELEASE_EVENT){
      if(Number.isFinite(holdStarted))lastRelease=performance.now();
      holdStarted=-Infinity;return;
    }
    if(tap && (performance.now()-holdStarted<350 || performance.now()-lastRelease<140))return;
    if (type===OsEventTypeList.SCROLL_TOP_EVENT) move(-1);
    else if (type===OsEventTypeList.SCROLL_BOTTOM_EVENT) move(1);
    else if (type===OsEventTypeList.DOUBLE_CLICK_EVENT) back();
    else if (tap && controlsVisible) click();
    else if(tap && (pendingChatTap=focusedTapKey())){
      // Apply one tap after the selected control and its action reach the display.
      paintSoon();
    }
  }

  async function connect() {
    try {
      const ready = await waitForEvenAppBridge();
      const menu = pageShortcuts(model);
      if (await ready.createStartUpPageContainer(makePage(menu, CreateStartUpPageContainer)) !== 0) throw new Error('Не удалось открыть экран G2.');
      registeredMenu = menuSignature(menu);
      bridge = ready;
      bridge.onEvenHubEvent(receive);
      paintSoon();
    } catch (error) {
      console.warn(error.message);
      onConnection('error');
    }
  }

  if (window.flutter_inappwebview?.callHandler) void connect();
  else window.addEventListener('flutterInAppWebViewPlatformReady', connect, { once: true });

  function revealBubble(bubble,textOffset,id) {
    if(!bubble)return;
    chat.mediaPlace=null;
    exitSelection();
    const line=textOffset!=null && bubble.styled ? bubble.styled.findLastIndex(l=>l.start<=textOffset+(bubble.message.textStart || 0)) : -1;
    const tile=bubble.controls.find(c=>(c.albumTile || c.fileRow) && c.ownerId===id);
    const captionLine=textOffset!=null && tile?.fileRow ? tile.fileRow.caption.findLastIndex(l=>l.start<=textOffset) : -1;
    const targetY=captionLine>=0 ? tile.y+tile.fileRow.headingHeight+Math.max(0,captionLine-1)*22
      : line>=0 ? bubble.y+(bubble.headerSpace || 0)+bubble.textOffset+bubble.lineOffsets[Math.max(0,line-1)] : tile?.y ?? bubble.y;
    chat.top=clampScroll(targetY-4);paintSoon();
  }

  return {
    microphone,
    async requestExit(simulator) {
      if(displayState!=='active')return;
      const epoch=++displayEpoch;
      displayState='exitPrompt';
      try{
        if (bridge) {
          // The SDK acknowledges the request before the user decides. The host owns the dialog.
          const accepted = await bridge.shutDownPageContainer(1);
          if (epoch!==displayEpoch) return;
          if (!accepted) restoreDisplay();
          // Simulator 0.9.5 clears the page without sending SYSTEM_EXIT_EVENT.
          else if (simulator) onConnection('simulatorExitRequested');
        } else if (window.confirm(t('Закрыть приложение?'))) {
          displayState='closed';
          onConnection('closed');
        } else restoreDisplay();
      }catch(error){
        if(epoch!==displayEpoch)return;
        restoreDisplay();
        throw error;
      }
    },
    async reopenDisplay(simulator) {
      if(displayState!=='closed' && !(simulator && displayState==='exitPrompt'))return;
      if(bridge){
        const menu=pageShortcuts(model);
        if(await bridge.createStartUpPageContainer(makePage(menu,CreateStartUpPageContainer))!==0)
          throw Error(t('Не удалось открыть экран G2.'));
        restoreDisplay();
        registeredMenu=menuSignature(menu);
      }else restoreDisplay();
      onConnection(bridge?'connected':'preview');
    },
    displayActive() { return bridge ? displayState==='active' : previewVisible && !document.hidden; },
    readPosition() {
      if(!model?.chat || document.hidden && !bridge)return null;
      if(bridge)return displayState==='active' ? displayedFrame?.read:null;
      return previewVisible ? frame?.read:null;
    },
    focusFolderTabs,
    readingAnchor(key) {
      if(chat.key!==key || !chat.layout || (!chat.selected && chat.top>=maxScroll()-2))return null;
      return visibleMessageIds(chat.layout.bubbles,chat.top,viewportHeight())[0] ?? null;
    },
    scrollToLatest() {
      if(!model?.chat)return;
      exitSelection();
      chat.mediaPlace=null;
      chat.top=maxScroll();
      paintSoon();
    },
    mediaPlace(id,articleOrigin) {
      if (!model?.chat) return null;
      const {layout,top,key}=chat, source=messageBubble(layout,id);
      if (!source) return null;
      const image=articleOrigin && articleImage(source,articleOrigin);
      const y=image?.y ?? mediaTop(source,id);
      return {key,id,position:contentOrigin(layout)+y-top,...(image && {articleOrigin,offset:y-source.y})};
    },
    restoreMediaPlace(place,viewedId) {
      if (!model?.chat || chat.key!==place.key) return;
      chat.mediaPlace=viewedId && viewedId!==place.id && messageBubble(chat.layout,viewedId)
        ? {...place,id:viewedId} : place;
      alignMedia(chat.mediaPlace);
      chat.selected=chat.mediaPlace && chat.mediaPlace.id===model.chat.pinnedPhotoId && !chat.mediaPlace.articleOrigin
        ? 'media:'+chat.mediaPlace.id : null;
      paintSoon();
    },
    focusChatControl,
    focusMessage(id) {
      const bubble=model?.chat && messageBubble(chat.layout,id);
      return !!bubble && focusChatControl('message:'+bubble.message.id);
    },
    hasMessageItems(id) {
      return !!model?.chat && messageItems(messageBubble(chat.layout,id)).length>0;
    },
    focusMessageItems(id) {
      if(!model?.chat)return false;
      const bubble=messageBubble(chat.layout,id),items=messageItems(bubble);
      const first=(bubble?.message.id!==id && items.find(item=>item.ownerId===id)) || items[0];
      return !!first && focusChatControl(first.key);
    },
    visibleMessagePosition(id) {
      const bubble=model?.chat && messageBubble(chat.layout,id);
      if(!bubble || bubble.bottom<=chat.top || bubble.y>=chat.top+viewportHeight())return null;
      return {offset:chat.top-bubble.y,selected:chat.selected};
    },
    revealMessage(id,textOffset=null) {
      if(!model?.chat)return;
      revealBubble(messageBubble(chat.layout,id),textOffset,id);
      if(id===model.chat.pinnedPhotoId && !model.chat.pinTrail)focusChatControl('media:'+id);
    },
    revealTranscript(id) {
      const bubble=model?.chat && messageBubble(chat.layout,id);
      if(bubble?.message.audio?.transcriptStart!=null)revealBubble(bubble,bubble.message.audio.transcriptStart,id);
    },
    clearAvatars() { avatars.clear(); reader.clear(); readingPlaces.clear();chat.key=null;chat.layout=null; },
    toggleMedia(id) { reader.toggle(id); },
    mediaPosition(path,foregroundOnly=false) {
      if(!path || model?.image?.path!==path)return null;
      if(foregroundOnly && (bridge ? displayState!=='active' || displayedFrame?.mediaPath!==path : !previewFullyVisible || document.hidden))return null;
      return reader.position(path);
    },
    seekMedia(path,seconds){return model?.keepImage?.path===path && reader.seek(path,seconds);},
    setMediaSound(path,enabled){return reader.sound(path,enabled);},
    present(next) {
      const calendar=next.directory || next.forum || next.sheet?.directory || next.sheet?.page?.directory;
      const nextSignature = language()+(calendar?new Date().toDateString():'')+JSON.stringify(next);
      if (signature === nextSignature) return;
      signature = nextSignature;
      if(next.profile)next=layoutProfileBio(context,next);
      if(next.catchUp?.summary)next=layoutCatchUp(context,next);
      if(next.tour && !model?.tour){
        beforeTour=next.tour.replay && model?{title:model.title,action:model.actions[menuIndex],folderNavigation}:null;
      }
      if (!next.web) { webImage = null; webEncoded = null; webInverted = false; }
      if (!next.directory || next.directory.query) folderNavigation = false;
      if(next.tour){
        if(model?.tour?.step!==next.tour.step || model?.tour?.detail!==next.tour.detail || model?.tour?.focus!==next.tour.focus)
          menuIndex=next.actions.findIndex(a=>a.value===next.tour.focus);
      }else if(next.rootPage && model?.sheet?.home){
        const focus=model.sheet.home;
        menuIndex=homeFocusIndex(next,focus);
        folderNavigation=!!next.directory && focus.folderNavigation;
      }
      else if (next.chat) {
        setChat(next.chat);
        const draft = next.chat.voiceDraft;
        const previous = model?.chat?.voiceDraft;
        if (draft && (!previous || previous.primary.action !== draft.primary.action
            || previous.primary.disabled && !draft.primary.disabled)) {
          chat.selected = draft.primary.disabled ? null : 'voiceDraftPrimary';
        } else if (!draft && previous) exitSelection();
      }
      else if(next.clockEditor?.day){
        if(!model?.clockEditor?.day)menuIndex=next.actions.at(-1).disabled?1:next.actions.length-1;
      }
      else if(next.readerPage){
        if(!model?.readerPage || next.readerPage.tools!==model.readerPage.tools)menuIndex=0;
        else menuIndex=Math.min(menuIndex,next.actions.length-1);
      }
      else if(next.seekPanel)menuIndex=1;
      else if(model?.seekPanel?.path && next.image?.path===model.seekPanel.path)
        menuIndex=Math.max(0,next.actions.findIndex(a=>a.action==='videoSeek'));
      else if(next.deletePanel){
        const current=model?.deletePanel && next.title===model.title && model.actions[menuIndex];
        const old=current?next.actions.findIndex(a=>a.action===current.action && a.value===current.value):-1;
        menuIndex=Math.max(0,old);
      }
      else if(next.forwardPreview){
        const old=model?.forwardPreview && model.actions[menuIndex];
        const prior=old?next.actions.findIndex(a=>!a.disabled && a.action===old.action && a.value===old.value):-1;
        menuIndex=prior>=0?prior:Math.max(0,next.actions.findIndex(a=>!a.disabled));
      }
      else if(next.uploadPanel){
        const old=model?.uploadPanel && model.actions[menuIndex];
        const same=old?next.actions.findIndex(a=>!a.disabled && a.action===old.action && a.value===old.value):
          model?.composer?next.actions.findIndex(a=>a.action==='editor'):-1;
        menuIndex=same>=0 && !!next.uploadPanel.picking===!!model?.uploadPanel?.picking?same:Math.max(0,next.actions.findIndex(a=>!a.disabled));
      }
      else if(next.photoLocator){
        if(!model?.photoLocator)menuIndex=next.photoLocator.selected;
      }
      else if(next.photoZoom){
        if(!model?.photoZoom || next.tools!==model.tools || model.photoLocator)menuIndex=Math.max(0,next.actions.findIndex(a=>!a.disabled));
      }
      else if(next.catchUp){
        const oldPanel=model?.catchUp,panel=next.catchUp;
        const old=oldPanel?.screen===panel.screen && (oldPanel.focus===panel.focus || panel.screen==='custom') && model.actions[menuIndex];
        const same=old?next.actions.findIndex(a=>!a.disabled && a.key===old.key):-1;
        const neighbor=old?.action==='catchUpAdjust'?next.actions.findIndex(a=>!a.disabled && a.action===old.action && a.value===-old.value):
          old?.action==='catchUpPage'?next.actions.findIndex(a=>a.action==='catchUpPage' && !a.disabled):-1;
        const preferred=next.actions.findIndex(a=>!a.disabled && a.key===panel.focus);
        // A second tap while a digest is being prepared must not activate Back or Change range.
        menuIndex=same>=0?same:neighbor>=0?neighbor:panel.focus===null?-1:Math.max(0,preferred);
      }
      else if(next.albumSelection){
        const old=model?.albumSelection===next.albumSelection && model.actions[menuIndex];
        const at=old?next.actions.findIndex(a=>a.action===old.action && a.value===old.value && !a.disabled):-1;
        menuIndex=at>=0?at:next.actions.findLastIndex(a=>!a.disabled);
      }
      else if(next.albumId){
        const old=model?.albumId===next.albumId && model.actions[menuIndex];
        const same=old && next.actions.findIndex(a=>a.action===old.action && a.step===old.step);
        menuIndex=Number.isInteger(same) && same>=0 ? same : Math.max(0,next.actions.findIndex(a=>a.step===1 || a.action==='back'));
      }
      else if (next.sheet) {
        if(next.sheet.background)setChat(next.sheet.background);
        const sameMessage=next.sheet.messageIds===undefined || (model?.sheet?.messageIds===next.sheet.messageIds &&
          model.sheet.background.key===next.sheet.background.key);
        const old = sameMessage && model?.sheet && model.actions[menuIndex];
        if(next.sheet.keyboardRows){
          const prior=model?.sheet?.keyboardRows && old;
          const same=prior && next.actions.findIndex(a=>a.action===prior.action && a.slot===prior.slot &&
            a.value?.messageId===prior.value?.messageId && a.value?.button?.id===prior.value?.button?.id && a.label===prior.label);
          menuIndex=prior ? (same>=0?same:next.actions.length-1) : Math.max(0,next.actions.findIndex(a=>!a.disabled));
        }else if(next.sheet.chatActions){
          const sameChat=model?.sheet?.chatActions && model.sheet.background.key===next.sheet.background.key;
          const focus=sameChat?old:next.sheet.chatActions.focus;
          const found=focus?next.actions.findIndex(a=>!a.disabled && a.action===focus.action && a.value===focus.value):-1;
          menuIndex=found>=0?found:focus?.action==='sendBotCommand'?next.actions.length-1:0;
        }else menuIndex = Math.max(0, old ? next.actions.findIndex(a => a.action === old.action && a.value === old.value) : 0);
      }
      else if(next.profile){
        const current=model?.profile && model.profile.id===next.profile.id && model.actions[menuIndex];
        const previous=current || next.profileFocus;
        let match=previous ? next.actions.findIndex(a=>a.action===previous.action && a.value===previous.value) : -1;
        if(previous?.action==='profilePage'){
          match=next.actions.findIndex(a=>a.action==='profilePage' && a.step===previous.step);
          if(match<0)match=next.actions.findIndex(a=>a.action==='profilePage');
        }
        const preferred=next.actions.findIndex(a=>a.action===(next.profile.kind==='user'?'profileMessage':'mainApp'));
        menuIndex=match>=0?match:preferred>=0?preferred:Math.max(0,next.actions.findIndex(a=>a.action!=='back'));
      }
      else if(next.gallery)menuIndex=next.gallery.focus;
      else if(next.emojiGrid)menuIndex=next.emojiGrid.focus;
      else if(next.standardEmoji){
        if(!model?.standardEmoji)menuIndex=Math.max(0,next.actions.findIndex(a=>a.action==='insertEmoji'));
      }
      else if(next.savedGifs){
        const old=model?.savedGifs && !!model.image===!!next.image && model.actions[menuIndex];
        const focus=old?next.actions.findIndex(a=>a.action===old.action && (a.action!=='gifStep' || a.value===old.value)):-1;
        menuIndex=focus>=0?focus:Math.max(0,next.actions.findIndex(a=>a.action==='gifStep' && a.value===1 || a.action==='back'));
      }
      else if(next.stickerCollection){
        const current=next.stickerCollection,prior=model?.stickerCollection;
        const old=prior && prior.section===current.section && prior.page===current.page && model.actions[menuIndex];
        const preserved=old?next.actions.findIndex(a=>a.action===old.action && a.value===old.value):-1;
        const first=next.actions.findIndex(a=>a.sticker && (!current.focus || current.focus===a.value));
        const tab=next.actions.findIndex(a=>a.action==='stickerSection' && a.checked);
        menuIndex=preserved>=0?preserved:first>=0?first:Math.max(0,tab);
      }
      else if(next.stickerGrid){
        const old=model?.stickerGrid && model.title===next.title && model.page===next.page && model.actions[menuIndex];
        const same=old?next.actions.findIndex(a=>a.action===old.action && (a.emoji?.id || a.sticker?.id || a.value)===(old.emoji?.id || old.sticker?.id || old.value)):-1;
        menuIndex=same>=0?same:Math.max(0,next.actions.findIndex(a=>!a.disabled));
      }
      else if(next.tagPanel){
        const old=model?.tagPanel && model.title===next.title && model.actions[menuIndex];
        const at=old?next.actions.findIndex(a=>a.action===old.action && a.tag?.key===old.tag?.key):-1;
        menuIndex=at>=0?at:Math.max(0,next.actions.findIndex((a,i)=>i>0 && !a.disabled));
      }
      else if(next.people){
        const old=model?.people?.id===next.people.id && model.actions[menuIndex];
        const personId=old?.person?.id || next.people.focus;
        const at=personId?next.actions.findIndex(a=>a.person?.id===personId):-1;
        const loadingOnly=model?.people?.loading && model.actions.length===1;
        const sameControl=old && !loadingOnly?next.actions.findIndex(a=>a.action===old.action && !a.person):-1;
        menuIndex=at>0?at:sameControl>=0?sameControl:Math.min(next.people.search?2:1,next.actions.length-1);
      }
      else if(next.reactionGrid){
        const old=model?.reactionGrid && model.actions[menuIndex];
        const index=old?next.actions.findIndex(a=>a.action===old.action && a.value?.key===old.value?.key):-1;
        const first=next.actions.findIndex(a=>a.action==='chooseReaction');
        const fromPacks=model?.forum?.id?.startsWith?.('emoji-packs-') && next.actions[1]?.action==='emojiPacks';
        menuIndex=index>=0?index:fromPacks?1:first>=0?first:next.actions.length-1;
      }
      else if (next.composer) {
        const sameEditor=model?.composer?.target===next.composer.target && !!model?.composer;
        const same = sameEditor && model.composer.section === next.composer.section &&
          model.composer.group === next.composer.group && model.composer.alphabet === next.composer.alphabet;
        const previous = same && model.actions[menuIndex];
        const index = previous ? next.actions.findIndex(a => !a.disabled && a.action === previous.action &&
          JSON.stringify(a.value) === JSON.stringify(previous.value)) : -1;
        const closedGroup = next.composer.group === undefined && model?.composer?.section === next.composer.section
          && model.composer.alphabet === next.composer.alphabet ? model.composer.group : undefined;
        const groupIndex = closedGroup === undefined ? -1 : next.actions.findIndex(a => a.action === 'group' && a.value === closedGroup);
        const readyForReview = model?.composer?.section === 'words' && next.composer.section === 'keys';
        const chosenWordGroup = previous?.action === 'wordGroup' && next.composer.pattern !== model.composer.pattern;
        const openedDigits = next.composer.alphabet==='symbols' && next.composer.section==='keys' && model?.composer?.alphabet!=='symbols';
        const openedKeyboard=next.composer.section==='keys' && model?.composer?.section==='compose';
        const hidKeyboard=next.composer.section==='compose' && model?.composer?.section==='keys';
        const nextAction = openedDigits ? 'char' : readyForReview ? 'submit' : openedKeyboard ? (next.composer.alphabet==='symbols'?'char':'group') : undefined;
        const suggestedIndex = chosenWordGroup
          ? next.actions.findIndex(a => !a.disabled && (a.action === 'insertWord' || a.action === 'completeWord'))
          : hidKeyboard ? next.actions.findIndex(a=>a.action==='section' && a.value==='keys')
          : nextAction ? next.actions.findIndex(a => !a.disabled && a.action === nextAction) : -1;
        const entryAction=model?.dictation && next.composer.afterDictation?'submit':'dictate';
        const entryIndex=!sameEditor ? next.actions.findIndex(a=>a.action===entryAction && !a.disabled) : -1;
        menuIndex = [entryIndex, suggestedIndex, index, groupIndex, next.actions.findIndex(a=>!a.disabled)].find(i => i >= 0) ?? 0;
      }
      else if (next.wordPicker !== undefined) {
        if (model?.wordPicker !== next.wordPicker || model?.rangeAnchor !== next.rangeAnchor) {
          const words = next.actions.filter(a => a.action === 'word' || a.action === 'quoteWord');
          const nearest = words.findIndex(a => a.action==='quoteWord' || next.rangeAnchor ? a.value.start>=next.wordCursor : a.value.end>=next.wordCursor);
          menuIndex = nearest >= 0 ? nearest : Math.max(0, words.length - 1);
        }
      }
      else if (next.webPopup) {
        if (model?.webPopup?.token!==next.webPopup.token) {
          const buttons=next.webPopup.buttons;
          const neutral=buttons.findIndex(b=>b.type==='cancel' || b.type==='close');
          menuIndex=buttons[0].type==='destructive'?Math.max(0,neutral>=0?neutral:buttons.findIndex(b=>b.type!=='destructive')):0;
          Object.assign(popupScroll,{top:0,max:0,reading:true});
        }
      }
      else if(next.webChoice){
        const same=model?.webChoice && model.webChoice.token===next.webChoice.token && model.webChoice.offset===next.webChoice.offset;
        if(!same){
          const selected=next.actions.findIndex(a=>a.checked && !a.disabled);
          menuIndex=selected>=0?selected:Math.max(0,next.actions.findIndex(a=>!a.disabled));
        }
      }
      else if (next.webSheet) {
        const previous = model?.webSheet && model.web.id === next.web.id && model.actions[menuIndex];
        const index = previous ? next.actions.findIndex(a => !a.disabled && a.action === previous.action && a.value === previous.value) : -1;
        const main=next.actions.findIndex(a=>a.value==='main' && !a.disabled);
        menuIndex = index>=0 ? index : main>=0 ? main : Math.max(0,next.actions.findIndex(a=>!a.disabled));
      }
      else if(next.pinnedList){
        const previous=model?.pinnedList && model.forum.id===next.forum.id ? model.actions : null;
        if(!previous || !previous.some(a=>a.detail))pinnedViewportId=next.pinnedList.focusId;
        menuIndex=pinnedListFocus(next.actions,previous,menuIndex,pinnedViewportId);
      }
      else if (next.forum) {
        const old = !model?.pinnedList && model?.forum?.id === next.forum.id ? model?.actions[menuIndex] : null;
        const first=next.actions.findIndex(action => action.action === 'topic' || action.detail);
        const firstPage=first>=0 && old?.action==='back' && !model.actions.some(a=>a.action==='topic' || a.detail);
        let position = old ? next.actions.findIndex(action => action.action === old.action && action.value?.id === old.value?.id) : -1;
        if(firstPage)position=first;
        if(next.topicFilter && !old && next.topicFilter.focusId)position=next.actions.findIndex(a=>a.action==='topic' && a.value.id===next.topicFilter.focusId);
        if(!old && next.forum.focusPack)position=next.actions.findIndex(a=>a.action==='emojiPack' && a.value.id===next.forum.focusPack);
        if(position<0)position=first;
        menuIndex = position>=0 ? position : next.topicFilter?.active ? 2 : next.actions[1]?.action==='emojiPackSection' ? 1 : 0;
      }
      else if (next.directory) {
        if (folderNavigation) menuIndex = 2;
        else {
        const old = model?.directory && model.directory.folder === next.directory.folder && model.directory.query === next.directory.query;
        const selected = old ? model.actions[menuIndex] : null;
        let position = selected ? next.actions.findIndex(a => a.action === selected.action && a.value === selected.value) : -1;
        if (position < 0 && selected?.action === 'directoryApp') position = next.actions.findIndex(a=>a.chat && a.value===selected.value);
        if (position < 0 && !old && next.directory.focusApp && next.directory.focusApp===next.directory.focusId)
          position = next.actions.findIndex(a=>a.action==='directoryApp' && a.value===next.directory.focusApp);
        if (position < 0) position = next.actions.findIndex(a => a.chat && a.value === next.directory.focusId);
        if (position < 0 || (old && !model.actions.some(a => a.chat) && next.actions.some(a => a.chat))) position = next.actions.findIndex(a => a.chat);
        menuIndex = Math.max(0, position);
        }
      } else if (model?.title !== next.title || JSON.stringify(model?.actions) !== JSON.stringify(next.actions)) {
        menuIndex = Math.max(0, next.actions.findIndex(action => !action.disabled));
      }
      if(model?.tour && !next.tour){
        if(beforeTour && next.title===beforeTour.title){
          const old=beforeTour.action;
          const same=old?next.actions.findIndex(a=>a.action===old.action && a.value===old.value):-1;
          if(same>=0)menuIndex=same;
          folderNavigation=!!next.directory && beforeTour.folderNavigation;
        }
        beforeTour=null;
      }
      model = next;
      const chatMenuButton=preview.closest('.preview').querySelector('[data-g2=chatMenu]');
      if(chatMenuButton)chatMenuButton.hidden=!chatMenuControl(next.chat);
      controls.setAttribute('aria-label',t('Действия на экране очков'));
      preview.setAttribute('aria-label',[t('Экран G2'),next.title,next.identityDescription,next.subtitle,t('Стрелки, Enter и Escape')].filter(Boolean).join('. '));
      if(next.wrapKeyboard)preview.setAttribute('aria-description',t('Клавиатуру можно листать по кругу в обе стороны.'));
      else preview.removeAttribute('aria-description');
      paintSoon();
    },
  };
}
