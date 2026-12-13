import {Api,utils} from 'teleproto';
import {Buffer} from 'teleproto/platform/buffer/index';
import {Raw} from 'teleproto/events';
import {communityId,getCommunityDetails,getJoinedCommunityRows,groupCommunityRows} from '../communities.mjs';
import {organizeDialog} from '../dialog-actions.mjs';
import {changeNotifications,notificationState} from '../chat-notifications.mjs';
import {mentionCandidates} from '../mentions.mjs';
import {describeService} from '../service-messages.mjs';
import {publishTyping,TypingActivity,typingUpdates} from '../typing.mjs';
import {DeviceTelegram} from './device-telegram.js';
import {catchUpAttestation,channelCatchUpAttestation} from './catch-up-ranges.js';
import {catchUpOptions,catchUpWindow,summarizeWindow,summaryCoverage} from './preview-summary.js';
import {spoilerPreview} from './rich-text.js';
import {deviceDictationRelay,deviceGuestRelay} from './device-dictation-relay.js';
import {hostedDeviceSummary,openRouterMode} from './device-summary-relay.js';
import {apiURL} from '../endpoint.mjs';
import {telegramAppCredentials,telegramAppConfigPath} from '../device-telegram-config.mjs';
import {attachmentDetails,audioNote,visualMedia} from './telegram-media.js';
import {deviceGif,deviceMedia,deviceProfilePhoto,deviceSticker} from './device-media.js';
import {createDeviceBrowser} from './device-browser.js';
import {deviceDigests,digestInputPeer} from './device-digests.js';
import {deviceMarkup,devicePress,deviceRandomId,deviceSendLibraryDocument,deviceSendText,deviceVersion} from './device-messages.js';
import {deviceTopic,deviceTopicPage,setDeviceTopicClosed} from './device-topics.js';
import {deviceRecordingTranscript} from './device-recording.js';
import {deviceDeepgram} from './provider-settings.js';
import {sendDeviceVoice} from './device-voice.js';
import {uploadDeviceAttachments} from './device-upload.js';
import {replyKeyboardSnapshot} from './bot-reply.js';
import {telegramChatLink} from './telegram-links.js';
import {belongsToChat,describeButton,editKind,forwardDestination,reactionSummary} from './telegram-message-parts.js';
import {chatInfo,presenceOf,telegramBadge} from './telegram-chat-info.js';
import {getProfile,groupsInCommon} from './telegram-profiles.js';
import {listProfilePhotos,loadProfilePhoto} from './telegram-profile-photos.js';
import {createSavedOperations} from './telegram-saved.js';
import {createSavedTagOperations,tagReaction} from './telegram-saved-tags.js';
import {createBusinessOperations} from './telegram-business.js';
import {createSponsoredOperations} from './telegram-sponsored.js';
import {readRichMessage} from './telegram-rich-message.js';
import {summarizeTelegramPost} from './telegram-post-summary.js';
import {createDraftOperations,plainDraft} from './telegram-drafts.js';
import {createEditOperations} from './telegram-edit.js';
import {createScheduledOperations} from './telegram-scheduled.js';
import {createSelectionOperations} from './telegram-selection.js';
import {createTelegramReactions} from './telegram-reactions.js';
import {emojiAlternatives,emojiEntity,emojiPacks} from './telegram-emoji.js';
import {createTelegramQuery} from './telegram-query.js';
import {describePoll as pollSummary} from './telegram-poll-model.js';
import {createPollOperations} from './telegram-polls.js';
import {getStickers,setFavoriteSticker,withSticker} from './telegram-sticker-library.js';
import {savedGifs,saveMessageGif,withGif} from './telegram-gif-library.js';
import {telegramTranscript} from './telegram-transcript.js';
import {byActivity,folderBadge,selectFolder,telegramFolders} from './telegram-folders.js';
import {messageUpdates,stickerUpdates} from './telegram-updates.js';
import {ServiceInbox,servicePeer,serviceSignature,withServiceRow} from './telegram-service-inbox.js';

const storage={get:key=>localStorage.getItem(key),set:(key,value)=>value?localStorage.setItem(key,value):localStorage.removeItem(key)};
const json=(data,status=200)=>new Response(status===204?null:JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
const readBody=options=>options.body?JSON.parse(options.body):{};
const localError=(status,message)=>Object.assign(Error(message),{status});
const protectedMedia=message=>message.noforwards || message.ttlPeriod || message.media?.ttlSeconds || message.media?.spoiler;
const number=(value,fallback,max)=>Math.max(1,Math.min(max,Number(value)||fallback));
const supportsChat=entity=>entity instanceof Api.User || entity instanceof Api.Chat || entity instanceof Api.Channel;
const sourcePageSize=80;
const dialogSource=folder=>({folder,rows:new Map(),done:false,updated:0});
const recordingLimit=32*1024*1024;
const voiceTypes=new Map([['audio/ogg','audio/ogg'],['application/ogg','audio/ogg'],['audio/opus','audio/ogg'],
  ['audio/mp4','audio/mp4'],['audio/mpeg','audio/mpeg'],['audio/webm','audio/webm'],['audio/wav','audio/wav']]);
const textEntities=entities=>(entities || []).map(emojiEntity);
const encode=value=>new TextEncoder().encode(value);

export const openRouterKeyName=owner=>'even-openrouter-device-v1:'+owner;
const names={
  PHONE_NUMBER_INVALID:'Проверь номер телефона и международный код.',
  PHONE_CODE_INVALID:'Код неверный. Проверь последнее сообщение от Telegram.',
  PHONE_CODE_EXPIRED:'Код истёк. Запроси новый.',
  PASSWORD_HASH_INVALID:'Облачный пароль неверный.',
  API_ID_INVALID:'Telegram отклонил API ID или API Hash. Проверь данные приложения.',
  AUTH_KEY_UNREGISTERED:'Сессия Telegram недействительна. Войди заново.',
};

export async function requestDeviceTelegramCredentials(origin,request=fetch,signal) {
  const controller=new AbortController();
  const abort=()=>controller.abort();
  if(signal?.aborted)throw signal.reason;
  signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(abort,10000);
  try {
    const response=await request(apiURL(telegramAppConfigPath,origin),{
      credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal,
    });
    if(!response.ok)throw Error();
    return telegramAppCredentials((await response.json())?.credentials);
  } catch {
    if(signal?.aborted)throw signal.reason;
    throw localError(503,'Не удалось подключиться к серверу. Проверь соединение и повтори.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
  }
}

export async function fetchDeviceTelegramCredentials(origin,request=fetch) {
  return requestDeviceTelegramCredentials(origin,request).catch(()=>null);
}

export function createLocalPreviewApi({session=new DeviceTelegram(storage), readKey=owner=>localStorage.getItem(openRouterKeyName(owner)),
  appCredentials=null, loadCredentials, dictationRequest,browserRequest,digestStorage=storage, origin='', summary=summarizeWindow,
  hostedSummary,readDeepgram=owner=>typeof localStorage!=='undefined'?deviceDeepgram(owner):null,
  recordingTranscript=deviceRecordingTranscript,clock=()=>Math.floor(Date.now()/1000)}={}){
  const relay=dictationRequest ? (fragment,options)=>dictationRequest('/api/dictate'+(fragment?'?fragment=1':''),{...options,method:'POST',redirect:'error'})
    : deviceDictationRelay(origin);
  const peers=new Map(),reviews=new Map(),emoji=new Map();
  let stickers={documents:new Map()},gifs={};
  let folderSettings,sources=[dialogSource(0),dialogSource(1)],revision=1;
  let watch,dirtyAt=0,pinRevision=0,stickerRevision=0,gifRevision=0;
  let serviceInbox=new ServiceInbox(),activity=new TypingActivity(),communities=new Map();
  let transcription;
  const instance=crypto.randomUUID();
  const query=createTelegramQuery(displayMessage);
  const savedMessages=createSavedOperations(displayMessage);
  const savedTags=createSavedTagOperations(query.scopedMessage);
  const directory={entries:peers};
  const accountDirectory=client=>({authorized:()=>client,directory:()=>directory});
  const selection=createSelectionOperations(query.scopedBatch,async key=>new DataView(await crypto.subtle.digest('SHA-256',encode(key))).getBigInt64(0));
  const reactions=createTelegramReactions({emojiAlternatives,albumMessages:query.albumMessages,scopedMessage:query.scopedMessage});
  const edits=createEditOperations(query.scopedMessage,displayMessage,message=>deviceVersion(Buffer.concat([
    Buffer.from(message.message || ''),Buffer.from('\0'+String(message.editDate || 0)),
    ...(message.entities || []).map(entity=>entity.getBytes()),
    Buffer.from('\0'+String(message.media?.photo?.id || message.media?.document?.id || '')),
  ])));
  const scheduled=createScheduledOperations(parts=>deviceVersion(encode(JSON.stringify(parts))));
  const business=createBusinessOperations(parts=>deviceVersion(encode(JSON.stringify(parts))),deviceRandomId);
  const sponsors=createSponsoredOperations(query.scopedMessage,async bytes=>(await deviceVersion(bytes)).slice(0,24),
    (client,source,visual,signal,preview)=>deviceMedia(client,source,visual.key,new URLSearchParams(
      preview?{preview:preview==='grid'?'grid':'1'}:{}),signal));
  const drafts=createDraftOperations(query.scopedMessage,async (raw,topic)=>plainDraft(raw,topic,
    raw && !(raw instanceof Api.DraftMessageEmpty)?await deviceVersion(raw.getBytes()):'empty'));
  const polls=createPollOperations(pollSummary);
  const browser=createDeviceBrowser(origin,browserRequest);
  const digests=deviceDigests(digestStorage);
  const guestRelay=deviceGuestRelay(origin);
  const appSummary=hostedSummary || (args=>hostedDeviceSummary(guestRelay,args));
  const usesAppKey=owner=>typeof localStorage!=='undefined' && localStorage.getItem(openRouterMode(owner))==='app';
  async function runSummary(owner,args){
    const app=usesAppKey(owner),key=app?'':readKey(owner);
    if(!app && !key)throw localError(400,'Добавь ключ OpenRouter в разделе «Голос и ИИ».');
    const authorize=()=>usesAppKey(owner)===app && (app || readKey(owner)===key) && args.authorize();
    return app ? appSummary({...args,authorize}) : summary({...args,credentials:()=>({key}),authorize});
  }

  // Cold launches, restored sessions and guest mode do not need the public login configuration.
  async function loginCredentials(input,signal){
    if(!appCredentials && loadCredentials){
      const pair=await loadCredentials(signal);
      if(signal?.aborted)throw signal.reason;
      appCredentials=pair;
      loadCredentials=null;
      if(!pair)throw localError(400,'Для прямого входа по номеру или QR-коду введи API ID и API Hash своего приложения Telegram.');
    }
    return appCredentials || input;
  }
  function state(extra){
    if(session.stage==='ready' && !watch)watchUpdates(session.authorized(),session.account);
    return {stage:session.stage,account:session.account,needsCredentials:!appCredentials && !loadCredentials,chatDirectory:true,liveChanges:!!watch,
      remembered:session.stage==='ready',deviceScope:'device-preview',bots:[],...extra};
  }

  function watchUpdates(client,account){
    if(!client.addEventHandler)return;
    const filter=new Raw({types:[...messageUpdates,...typingUpdates,Api.UpdateServiceNotification]});
    const read=async update=>{
      if(session.account!==account)return;
      if(update instanceof Api.UpdateServiceNotification){
        if(!update.message)return;
        const key=await deviceVersion(encode(serviceSignature(update)));
        if(session.account===account && serviceInbox.remember(update,key))revision++;
        return;
      }
      if(typingUpdates.some(Type=>update instanceof Type)){activity.update(update,account.id);return;}
      const name=update.className;
      if(update.message?.peerId && update.message.fromId){
        const reply=update.message.replyTo;
        activity.sent(String(utils.getPeerId(update.message.peerId)),String(utils.getPeerId(update.message.fromId)),
          reply?.forumTopic?reply.replyToTopId || reply.replyToMsgId:null);
      }
      if(name==='UpdateUserStatus'){
        const entry=peers.get(String(update.userId));
        if(entry)entry.row.presence=presenceOf(update.status);
        return;
      }
      if(/^Update(DialogFilter|PinnedDialogs|DialogPinned|NotifySettings|Channel)$/.test(name) ||
        ['UpdateDialogFilters','UpdateDialogFilterOrder'].includes(name))folderSettings=null;
      if(stickerUpdates.some(Type=>update instanceof Type))stickerRevision++;
      if(update instanceof Api.UpdateSavedGifs)gifRevision++;
      if(['UpdatePinnedMessages','UpdatePinnedChannelMessages'].includes(name))pinRevision++;
      if(['UpdateFolderPeers','UpdateDialogUnreadMark','UpdateNotifySettings'].includes(name)){
        for(const peer of update.folderPeers?.map(item=>item.peer) || [update.peer?.peer || update.peer]){
          try{
            const entry=peers.get(String(utils.getPeerId(peer)));
            if(entry && name==='UpdateDialogUnreadMark' && !update.savedPeerId)entry.row.unreadMark=!!update.unread;
          }catch{/* Shared notification settings have no corresponding chat. */}
        }
      }
      dirtyAt=Date.now();revision++;
    };
    const handler=update=>void read(update).catch(()=>{});
    client.addEventHandler(handler,filter);
    watch=()=>client.removeEventHandler(handler,filter);
  }
  function entry(name,id,input,entity,dialog={},archived=false){
    const kind=name==='me'?'saved':entity instanceof Api.User?(entity.bot?'bot':'user')
      :entity instanceof Api.Channel && entity.broadcast?'channel':'group';
    const raw=dialog.dialog;
    const community=entity?.linkedCommunityId?communityId(entity.linkedCommunityId):undefined;
    const category=kind==='saved' || kind==='user' && entity?.contact?'contacts':
      {user:'nonContacts',bot:'bots',group:'groups',channel:'broadcasts'}[kind];
    const restrictions=[entity?.bannedRights,...(!entity?.adminRights && !entity?.creator?[entity?.defaultBannedRights]:[])]
      .filter(right=>right && (!right.untilDate || right.untilDate>clock()));
    const allowed=!entity?.deleted && !entity?.left && !entity?.deactivated && (kind!=='channel' || !!(entity.creator || entity.adminRights?.postMessages))
      && !restrictions.some(right=>right.sendMessages);
    const permits=(flag,media=false)=>allowed && !restrictions.some(right=>right[flag] || media && right.sendMedia);
    const row={id,name:kind==='saved'?'Избранное':(entity&&utils.getDisplayName(entity))||name,username:kind==='saved'?'me':entity?.username,
      kind,category,archived,pinned:kind==='saved' || !!dialog.pinned,muted:(raw?.notifySettings?.muteUntil || 0)>clock(),
      forum:!!(entity?.forum || entity?.botForumView),mainApp:!!(entity?.bot && entity.botHasMainApp),
      date:dialog.date || 0,unread:dialog.unreadCount || 0,unreadMark:!!raw?.unreadMark,mentions:raw?.unreadMentionsCount || 0,
      presence:kind==='user'?presenceOf(entity?.status):null,identityBadge:entity && kind!=='saved'?telegramBadge(entity):undefined,
      communityId:community,...(community && {lastMessageDate:dialog.message?.date || dialog.date || 0,
        inheritsCommunityMute:raw?.notifySettings?.muteUntil==null}),
      topMessage:raw?.topMessage,readInbox:raw?.readInboxMaxId,readOutbox:raw?.readOutboxMaxId,
      unreadReactions:raw?.unreadReactionsCount || 0,unreadPollVotes:raw?.unreadPollVotesCount || 0,
      preview:dialog.message?spoilerPreview(dialog.message.message || '',dialog.message.entities):'',
      protectedContent:!!entity?.noforwards,canSend:permits('sendPlain'),canVoice:permits('sendVoices',true),
      canPhoto:permits('sendPhotos',true),canFile:permits('sendDocs',true),canVideo:permits('sendVideos',true),
      canSticker:permits('sendStickers',true),canGif:permits('sendGifs',true),
      canEditPosts:!!(entity?.creator || entity?.adminRights?.editMessages),
      canDeleteOthers:!!(entity?.creator || entity?.adminRights?.deleteMessages),
      canPin:!entity?.deleted && !entity?.left && (kind==='channel'?!!(entity.creator || entity.adminRights?.editMessages):
        !!(entity?.creator || entity?.adminRights?.pinMessages || !restrictions.some(right=>right.pinMessages))),
      messageLinks:entity instanceof Api.Channel,photo:kind!=='saved' && entity?.photo?.photoId?String(entity.photo.photoId):null,
    };
    const previous=peers.get(id);
    const result=Object.assign(previous || {},{row,peer:input,input,id,entity});
    peers.set(id,result);
    return result;
  }

  async function saved(client){
    const account=session.account;
    if(peers.has(account.id))return peers.get(account.id);
    const [input,me]=await Promise.all([client.getInputEntity('me'),client.getMe?.()]);
    if(session.account!==account)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
    return entry('me',account.id,input,me);
  }

  function loadFolders(client,account){
    if(!folderSettings || folderSettings.expires<Date.now()){
      const request={expires:Date.now()+300000};
      request.result=Promise.all([client.getDialogFilters(),
        client.getJoinedCommunities?getJoinedCommunityRows(client).catch(()=>communities):communities])
        .then(([{filters,tagsEnabled},joined])=>{
          if(session.account===account)communities=joined;
          return {folders:telegramFolders(filters,account.id),showTags:!!(tagsEnabled && account.premium)};
        }).catch(error=>{
        if(folderSettings===request)folderSettings=null;
        throw error;
      });
      folderSettings=request;
    }
    return folderSettings.result;
  }

  function storeDialog(source,dialog,account,head=false){
    if(session.account!==account || !dialog.id || !dialog.inputEntity || !supportsChat(dialog.entity))return;
    const id=String(dialog.id);
    if(id===account.id)return;
    const other=sources[1-source.folder].rows;
    if(head)other.delete(id);
    else if(other.has(id))return;
    const row=entry(dialog.name,id,dialog.inputEntity,dialog.entity,dialog,source.folder===1).row;
    source.rows.set(id,row);
  }

  async function updateSource(client,source,account){
    if(source.pending)return source.pending;
    const {folder}=source;
    const refresh=source.updated && Date.now()-source.updated>(dirtyAt>source.updated?3500:15000);
    if(!refresh && source.done)return;
    const pending=(async()=>{
      if(refresh){
        const head=await client.getDialogs({folder,limit:40,ignoreMigrated:true});
        for(const row of source.rows.values())row.pinned=false;
        const tail=source.rows;
        source.rows=new Map();
        for(const dialog of head)storeDialog(source,dialog,account,true);
        const other=sources[1-folder].rows;
        for(const [id,row] of tail)if(!source.rows.has(id) && !other.has(id))source.rows.set(id,row);
      }
      if(!source.done){
        source.cursor??=client.iterDialogs({folder,ignoreMigrated:true})[Symbol.asyncIterator]();
        for(let i=0;i<sourcePageSize && session.account===account;i++){
          const next=await source.cursor.next();
          if(next.done){source.done=true;break;}
          const id=String(next.value.id);
          if(!source.rows.has(id))storeDialog(source,next.value,account);
        }
      }
      if(refresh || !source.updated)source.updated=Date.now();
    })();
    source.pending=pending;
    try {await pending;} finally {source.pending=null;}
  }

  async function dialogs(client,params){
    const account=session.account;
    const {folders,showTags}=await loadFolders(client,account);
    if(session.account!==account)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
    const own=await saved(client);
    const folder=folders.find(item=>item.id===params.get('folder')) || folders[0];
    const take=number(params.get('limit'),32,100000);
    const query=(params.get('q')||'').trim().replace(/^@/,'').toLowerCase().slice(0,80);
    const relevant=query || !['all','archive'].includes(folder.id)?sources:[sources[folder.id==='archive'?1:0]];
    const date=Number(params.get('deviceDate')),unread=Number(params.get('deviceUnread'));
    const notice=Number.isSafeInteger(date) && date>0 && date<clock()+86400 && Number.isInteger(unread) && unread>=0 && unread<=64?{date,unread}:null;
    if(notice && !peers.has(servicePeer))await recoverChat(client,new Api.PeerUser({userId:BigInt(servicePeer)})).catch(()=>{});
    const directoryRows=()=>withServiceRow(groupCommunityRows([own.row,...new Map(sources.flatMap(source=>[...source.rows])).values()],
      communities),peers.get(servicePeer),notice);
    const match=rows=>{
      if(params.get('recipients')==='1')rows=rows.filter(row=>row.canSend && row.id!==servicePeer);
      return query?rows.filter(row=>(row.name+' '+(row.username || '')).toLowerCase().includes(query)).sort(byActivity):
        selectFolder(rows,folder);
    };
    await Promise.all(sources.map(source=>updateSource(client,source,account)));
    if(session.account!==account)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
    const rows=directoryRows(),filtered=match(rows),chats=filtered.slice(0,take);
    const hasMore=relevant.some(source=>!source.done);
    const unreadIndexing=sources.some(source=>!source.done);
    const tags=new Map(showTags && !query?chats.map(row=>[row.id,[]]):[]);
    return {
      folder:folder.id,more:filtered.length>take || hasMore,scanning:unreadIndexing,
      folders:folders.map(item=>{
        const colored=showTags && Number.isInteger(item.color) && item.color>=0 && item.color<=6;
        if(colored && item.id!==folder.id && tags.size){
          for(const row of selectFolder(chats,item))tags.get(row.id).push(item.id);
        }
        return {id:item.id,title:item.title,...(colored && {color:item.color}),
          ...(item.titleEmoji?.length && {titleEmoji:item.titleEmoji,titleFrozen:item.titleFrozen}),
          ...folderBadge(rows,item),indexing:unreadIndexing};
      }),
      chats:chats.map(chat=>tags.get(chat.id)?.length?{...chat,folderTags:tags.get(chat.id)}:chat),
    };
  }

  async function resolve(client,value){
    const username=String(value||'').trim().replace(/^@/,'');
    if(username==='me')return (await saved(client)).row;
    if(!/^[a-z][a-z\d_]{3,31}$/i.test(username))throw localError(400,'Проверь публичное имя Telegram.');
    const entity=await client.getEntity(username);
    if(!supportsChat(entity))throw localError(400,'Этот тип чата пока недоступен при прямом входе.');
    return entry(username,String(utils.getPeerId(entity)),await client.getInputEntity(entity),entity).row;
  }

  function displayMessage(message){
    return displayRichMessage(message,readRichMessage(message.richMessage));
  }

  function displayRichMessage(message,article){
    const audio=audioNote(message);
    const visual=visualMedia(message,{reveal:true});
    const reply=message.replyTo;
    const samePeer=!reply?.replyToPeerId || utils.getPeerId(reply.replyToPeerId)===utils.getPeerId(message.peerId);
    const senderPhoto=message.sender?.photo?.photoId;
    const fwd=message.fwdFrom;
    const author=message.forward?.chat || message.forward?.sender;
    const origin=forwardDestination(fwd,'author');
    const serviceMeta=message.action?describeService(message):undefined;
    const entities=article?.entities || textEntities(message.entities);
    return {id:message.id,date:message.date,text:article?.text || message.message || '',entities,
      out:!!message.out,replyId:samePeer?reply?.replyToMsgId:undefined,protectedContent:!!message.noforwards,
      sender:message.sender&&!message.out?utils.getDisplayName(message.sender):'',...deviceMarkup(message),
      media:message.media instanceof Api.MessageMediaEmpty || message.media instanceof Api.MessageMediaWebPage?null:message.media?.className,
      mediaSpoiler:!!message.media?.spoiler,expiring:!!message.media?.ttlSeconds,
      attachment:attachmentDetails(message),poll:pollSummary(message),pinned:!!message.pinned,editDate:message.editDate ?? null,captionAbove:!!message.invertMedia,
      forwarded:!!fwd,...(fwd && {forwardName:fwd.fromName || (author && utils.getDisplayName(author)),forwardSignature:fwd.postAuthor,
        forwardPeer:origin?String(utils.getPeerId(origin.peer)):undefined,forwardAction:origin?(origin.post?'post':'profile'):undefined,
        savedOrigin:!!forwardDestination(fwd,'saved')}),
      serviceMeta,editKind:editKind(message),
      ...(message.post && message.summaryFromLanguage && !protectedMedia(message) && !article?.part && !article?.shortened &&
        !article?.assets.some(asset=>asset.spoiler) && !entities.some(entity=>entity.className==='MessageEntitySpoiler') && {canSummarize:true}),
      ...(article && {article:{part:article.part,shortened:article.shortened,sections:article.sections,
        assets:article.assets.map(({source,...metadata})=>metadata),
        rows:article.buttons.map(({at,items,parents,order},row)=>({at,parents,order,buttons:
          items.map((button,column)=>({...describeButton(button,row,column),article:true,hidden:!!button.hidden,assetIndex:button.assetIndex}))}))}}),
      reactions:reactionSummary(message),asTags:!!message.reactions?.reactionsAsTags,canReact:message instanceof Api.Message,
      canSeeReactors:!!(message.reactions?.canSeeList && !message.reactions.reactionsAsTags),
      ...(senderPhoto && message.fromId instanceof Api.PeerUser && {senderPortrait:{id:String(message.fromId.userId),photo:String(senderPhoto)}}),
      ...(audio && {audio}),...(visual && {visual}),...(message.groupedId && {albumId:String(message.groupedId),
        ...(message.fromId && {albumSender:String(utils.getPeerId(message.fromId))}),
        ...(reply?.forumTopic && {albumTopic:reply.replyToTopId || reply.replyToMsgId})}),
      ...(reply?.quoteText && {quoteText:reply.quoteText,quoteOffset:reply.quoteOffset,
        quoteAuthor:reply.replyFrom?.fromName,quoteEntities:textEntities(reply.quoteEntities)})};
  }

  function isChatMessage(message,chat){
    return (message instanceof Api.Message || message instanceof Api.MessageService) && !message.ttlPeriod && belongsToChat(message,chat);
  }

  async function scopedChat(client,id,params){
    const parent=peers.get(id);
    if(parent){parent.input??=parent.peer;parent.id??=id;}
    if(!parent || !params.has('topic'))return parent;
    const topic=Number(params.get('topic'));
    if(!parent.topics?.has(topic))await deviceTopic(client,parent,topic);
    const result=parent.topics?.get(topic);
    if(!result)throw localError(404,'Тема больше недоступна.');
    return result;
  }

  async function transcribeNote(client,chat,message,note,account,signal,nativeOnly=false){
    if(transcription)throw localError(409,'Предыдущая запись ещё обрабатывается.');
    const request=new AbortController();
    transcription=request;
    const stop=signal?AbortSignal.any([signal,request.signal]):request.signal;
    const canShare=!nativeOnly && message.out && !chat.row.protectedContent && !protectedMedia(message) && !message.fwdFrom &&
      !message.viaBotId && !message.viaBusinessBotId && !message.post &&
      (!message.fromId || String(message.fromId.userId)===account.id);
    try {
      const settings=canShare?readDeepgram(account.id):null;
      const personal=settings?.active && settings.key && settings.mode!=='off';
      if(!personal || settings.mode!=='always'){
        try {
          const result=await telegramTranscript(client,{peer:chat.input,row:chat.row},message.id,stop,{reportPending:true});
          if(session.account!==account)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
          return json({...result,provider:'telegram'});
        } catch(error) {
          stop.throwIfAborted();
          const code=error.errorMessage || '';
          if(code==='TRANSCRIPTION_FAILED' || code==='MSG_VOICE_MISSING')return json({noSpeech:true,provider:'telegram'});
          const limited=code==='PREMIUM_ACCOUNT_REQUIRED' || /^FLOOD_WAIT(?:_\d+)?$/.test(code);
          if(!limited || !personal || settings.mode!=='fallback' || account.premium){
            if(error.status)throw error;
            throw localError(422,limited?'Бесплатный лимит расшифровок Telegram исчерпан.':
              code==='MSG_VOICE_TOO_LONG'?'Запись слишком длинная для расшифровки Telegram.':
              'Не удалось получить расшифровку Telegram. Попробуй ещё раз.');
          }
        }
      }
      const type=note.kind==='round'?message.document.mimeType==='video/mp4' && 'video/mp4':voiceTypes.get(message.document.mimeType);
      if(!type)throw localError(404,'Запись больше недоступна.');
      const bytes=await downloadRecording(client,message,note,stop);
      const latest=readDeepgram(account.id);
      if(session.account!==account || !latest?.active || latest.key!==settings.key || latest.mode!==settings.mode)
        throw localError(409,'Настройки изменились. Повтори расшифровку.');
      const result=await recordingTranscript(bytes,type,{key:settings.key,signal:stop});
      if(session.account!==account)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
      return json({...result,provider:'deepgram'});
    } finally {
      if(transcription===request)transcription=null;
    }
  }

  async function downloadRecording(client,message,note,signal){
    const size=Number(message.document.size);
    if(!Number.isSafeInteger(size) || size<=0 || size>recordingLimit || note.duration>1200)
      throw localError(413,'Поддерживаются записи до 20 минут и 32 МБ.');
    const bytes=await client.downloadMedia(message,{signal,requestTimeout:15000});
    signal?.throwIfAborted();
    if(bytes?.length!==size)throw localError(404,'Запись больше недоступна.');
    return bytes;
  }

  async function chatMessage(client,chat,id,account,signal){
    const unavailable=()=>localError(404,'Запись больше недоступна.');
    if(!Number.isSafeInteger(id) || id<1 || id>2147483647)throw unavailable();
    const [message]=await client.getMessages(chat.input,{ids:[id]});
    signal?.throwIfAborted();
    if(session.account!==account)throw unavailable();
    if(message?.id!==id || !isChatMessage(message,chat))throw unavailable();
    return message;
  }

  async function recording(client,chat,{id,key,action,signal}){
    const unavailable=()=>localError(404,'Запись больше недоступна.');
    const account=session.account;
    const message=await chatMessage(client,chat,id,account,signal);
    const note=audioNote(message);
    if(note?.key!==key)throw unavailable();
    if(action==='transcribe' || action==='telegram-transcript')return note.noSound?json({noSpeech:true}):
      transcribeNote(client,chat,message,note,account,signal,action==='telegram-transcript');
    if(action==='played'){
      if(!message.out && message.mediaUnread){
        const peer=message.peerId;
        const request=peer instanceof Api.PeerChannel
          ? new Api.channels.ReadMessageContents({channel:utils.getInputChannel(chat.input),id:[id]})
          : new Api.messages.ReadMessageContents({id:[id]});
        await client.invoke(request);
      }
      return json({played:!message.out});
    }
    if(note.kind!=='voice')throw unavailable();
    const doc=message.document;
    const type=voiceTypes.get(doc.mimeType);
    if(!type)throw unavailable();
    const bytes=await downloadRecording(client,message,note,signal);
    if(session.account!==account)throw unavailable();
    return new Response(bytes,{headers:{'Content-Type':type,'Cache-Control':'no-store'}});
  }

  async function history(client,chat,params,older=false){
    const limit=number(params.get('limit'),40,100);
    const offsetId=older?Number(params.get('before'))||0:undefined;
    const fetchLimit=!older && chat.row.kind==='bot' && !chat.keyboard?Math.max(100,limit+1):limit+1;
    const batch=await client.getMessages(chat.input,{limit:fetchLimit,...(offsetId && {offsetId}),...(chat.topic && {replyTo:chat.topic})});
    const messages=batch.slice(0,limit).filter(message=>isChatMessage(message,chat)).map(displayMessage).reverse();
    if(!older){
      const prior=batch.slice(limit).find(message=>isChatMessage(message,chat) && !message.out &&
        (!message.replyMarkup?.selective || message.mentioned) &&
        [Api.ReplyKeyboardMarkup,Api.ReplyKeyboardHide,Api.ReplyKeyboardForceReply].some(Type=>message.replyMarkup instanceof Type));
      const window=prior?[displayMessage(prior),...messages]:messages;
      chat.keyboard=replyKeyboardSnapshot({messages:window,more:batch.length>=fetchLimit},chat.keyboard);
    }
    return {name:chat.row.name,messages,more:batch.length>limit,before:batch[Math.min(limit,batch.length)-1]?.id || 0,
      revision:String(revision),unread:chat.row.unread,readInbox:chat.row.readInbox,readOutbox:chat.row.readOutbox,replyKeyboard:chat.keyboard?.keyboard,
      mentions:chat.row.mentions,unreadReactions:chat.row.unreadReactions,unreadPollVotes:chat.row.unreadPollVotes};
  }

  async function openLink(client,chat,address,type='url',signal,botUser){
    const route=type==='url' && telegramChatLink(address);
    if(route){
      const target=route.username ? peers.get((await resolve(client,route.username)).id)
        : await recoverChat(client,new Api.PeerChannel({channelId:BigInt(route.channel)}));
      if(route.start!==null && target.row.kind!=='bot')throw localError(400,'Эта ссылка предназначена для бота.');
      return {linkedChat:await toDestination(client,target,route)};
    }
    return browser.open(client,chat,address,type,signal,botUser);
  }

  async function recoverChat(client,peer){
    const id=String(utils.getPeerId(peer));
    if(peers.has(id))return peers.get(id);
    const input=await client.getInputEntity(peer);
    const entity=await client.getEntity(input);
    if(!supportsChat(entity) || String(utils.getPeerId(entity))!==id)throw localError(404,'Диалог больше недоступен.');
    return entry(utils.getDisplayName(entity),id,input,entity);
  }

  async function toDestination(client,target,{post,thread,profile,start=null}){
    let topic,context;
    if(post && target.row.forum){
      if(!thread){
        const raw=await query.scopedMessage(client,target,post);
        thread=raw.action instanceof Api.MessageActionTopicCreate?raw.id:
          raw.replyTo?.forumTopic?raw.replyTo.replyToTopId || raw.replyTo.replyToMsgId:1;
      }
      topic=await deviceTopic(client,target,thread);
      if(!topic)throw localError(404,'Тема больше недоступна.');
    }
    if(thread && !topic)throw localError(400,'Эта ветка недоступна.');
    if(post && (!topic || topic.id!==post))context=await query.aroundMessage(client,topic?target.topics.get(topic.id):target,post);
    return {peer:target.row,topic,context,profile:profile?await getProfile(client,target,directory):null,start};
  }

  async function loadSummaryWindow(client,chat,minutes,anchor,signal,owner){
    const channel=chat.row.kind==='channel';
    const read=async offsetId=>{
      signal?.throwIfAborted();
      const page=await client.getMessages(chat.input,{limit:100,...(offsetId&&{offsetId}),...(chat.topic && {replyTo:chat.topic})});
      return {messages:page.map(message=>{
        const row={id:message.id,date:message.date,text:''};
        if(!isChatMessage(message,chat))return {...row,historyEvent:true};
        if(protectedMedia(message))return {...row,skipReason:'protected'};
        if(message.fwdFrom)return {...row,skipReason:'forwarded'};
        if(message.viaBotId || message.viaBusinessBotId)return {...row,skipReason:'viaBot'};
        if(message.richMessage)return {...row,skipReason:'richMessage'};
        const author=message.fromId?.userId ?? (message.out || chat.row.kind==='saved'?owner:
          chat.row.kind==='user'?chat.id:undefined);
        if(author)row.author=String(author);
        else if(channel && message.post && !message.fromId?.userId)row.publishedAsChannel=true;
        else return {...row,skipReason:'unknownAuthor'};
        row.text=spoilerPreview(message.message||'',message.entities).trim();
        if(!row.text.replaceAll('•••','').trim()){row.text='';row.skipReason='noText';}
        if(message.groupedId)row.albumId=String(message.groupedId);
        if(!message.replyTo?.replyToPeerId)row.replyId=message.replyTo?.replyToMsgId;
        return row;
      }),next:page.length===100?page.at(-1)?.id:null};
    };
    return catchUpWindow(minutes,read,anchor,signal);
  }

  async function catchUp(client,chat,input,signal){
    if(chat.row.forum && !chat.topic)return {status:'topic'};
    if(chat.row.protectedContent)return {status:'restricted',reason:'В этом чате включена защита контента Telegram. Выжимка недоступна.'};
    const options=catchUpOptions(input),owner=session.account.id;
    const channel=chat.row.kind==='channel';
    const scope=chat.id+':'+(chat.topic || 0);
    const binding=JSON.stringify([owner,scope,options,usesAppKey(owner)]);
    const submitted=input.confirmation!==undefined || input.attestation!==undefined;
    const review=reviews.get(scope);
    const expected=channel?channelCatchUpAttestation:catchUpAttestation;
    if(submitted && (!review || review.binding!==binding || review.key!==input.confirmation ||
        review.expires<clock() || input.attestation!==expected))throw localError(409,'Выбери период и подтверди анализ ещё раз.');
    if(submitted)reviews.delete(scope);
    const anchor=submitted?review.anchor:clock()-1;
    const window=await loadSummaryWindow(client,chat,options.minutes,anchor,signal,owner);
    signal?.throwIfAborted();
    if(session.account?.id!==owner)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
    const coverage={...summaryCoverage(window.rows),partial:window.partial};
    const period={...coverage,from:anchor-options.minutes*60,until:anchor,...(channel && {channel:true})};
    if(!coverage.included){reviews.delete(scope);return {...period,status:coverage.count?'noText':'empty'};}
    const bytes=new TextEncoder().encode(JSON.stringify(window.rows));
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join(',');
    if(!submitted || review.digest!==digest){
      const key=crypto.randomUUID();
      reviews.set(scope,{binding,anchor,digest,key,expires:clock()+600});
      return {...period,status:'confirm',confirmation:key,...(usesAppKey(owner) && {provider:'app'}),
        ...(submitted&&{changed:true})};
    }
    return await runSummary(owner,{window,...options,channel,viewer:owner,signal,
      authorize:()=>session.account?.id===owner && !signal?.aborted});
  }

  function clear(){
    browser.clear();
    watch?.();watch=null;
    transcription?.abort();transcription=null;
    dirtyAt=pinRevision=stickerRevision=gifRevision=0;
    serviceInbox=new ServiceInbox();activity=new TypingActivity();communities=new Map();
    stickers={documents:new Map()};gifs={};
    peers.clear();reviews.clear();emoji.clear();folderSettings=null;sources=[dialogSource(0),dialogSource(1)];
  }
  return {
    visibleState:state,
    signInWithQr: async (input,options) => session.signInWithQr(await loginCredentials(input,options?.signal),options),
    async request(path,options={}){
      try{
        options.signal?.throwIfAborted();
        const url=new URL(path,'file:///'),route=url.pathname,params=url.searchParams;
        if(route==='/api/session'){
          await session.bootstrap();
          return json(state());
        }
        if(route.startsWith('/api/auth/')){
          const op=route.slice('/api/auth/'.length),input=readBody(options);
          if(op==='start'){
            const {apiId,apiHash}=await loginCredentials(input,options.signal);
            return json(state(await session.requestCode({phone:input.phone,apiId,apiHash})));
          }
          if(op==='code'){await session.submitCode(input.code);return json(state());}
          if(op==='password'){await session.submitPassword(input.password);return json(state());}
          if(op==='logout')await session.logout();
          else if(op==='reset')await session.reset();
          else throw localError(404,'Действие недоступно.');
          clear();return json(state());
        }
        const client=session.authorized(),owner=session.account.id;
        if(route==='/api/browser' && options.method==='POST')return json(await browser.act(readBody(options),options.signal));
        if(route==='/api/chats')return json(await dialogs(client,params));
        if(route==='/api/chats/resolve')return json(await resolve(client,readBody(options).username));
        if(route==='/api/changes')return json({revision,instance,pinRevision,stickerRevision,gifRevision,
          noticeRevision:serviceInbox.revision,activity:activity.visible(params.get('peer'),Number(params.get('topic')),id=>peers.get(id)?.row.name)});
        if(route==='/api/assistant')return json({online:false});
        if(route==='/api/digest'){
          const account=session.account;
          const resolvePeer=async source=>{
            if(source.id===owner)return saved(client);
            const input=digestInputPeer(source.ref);
            const entity=await client.getEntity(input);
            if(session.account!==account || !supportsChat(entity) || String(utils.getPeerId(entity))!==source.id)
              throw localError(409,'Диалог больше недоступен.');
            const previous=peers.get(source.id);
            if(previous && previous.row.protectedContent===!!entity.noforwards)return previous;
            return entry(source.title,source.id,input,entity,{},previous?.row.archived);
          };
          return json(await digests({account,input:options.method==='POST'?readBody(options):null,requested:params.get('listId'),
            find:id=>peers.get(id),resolve:resolvePeer,loadWindow:(chat,minutes,anchor,signal)=>loadSummaryWindow(client,chat,minutes,anchor,signal,owner),
            summary:args=>runSummary(owner,args),clock,provider:usesAppKey(owner)?'app':'device',signal:options.signal,
            isActive:()=>session.account===account}));
        }
        if(route==='/api/service-notices')return json({items:serviceInbox.since(Number(params.get('after')) || 0),instance,revision:serviceInbox.revision});
        const community=/^\/api\/communities\/(-?\d+)(\/avatar)?$/.exec(route);
        if(community){
          const account=session.account;
          await loadFolders(client,account);
          const entry=communities.get(community[1]);
          if(!entry || session.account!==account)throw localError(404,'Сообщество недоступно.');
          if(!community[2])return json(await getCommunityDetails(client,entry,peers,chatInfo));
          if(!entry.entity.photo)return json(null,204);
          const bytes=await client.downloadProfilePhoto(entry.entity,{isBig:false,signal:options.signal,requestTimeout:15000});
          return bytes?.length && session.account===account?new Response(bytes,{headers:{'Content-Type':'image/jpeg','Cache-Control':'no-store'}}):json(null,204);
        }
        if(route==='/api/stickers' && options.method!=='POST')return json(await getStickers(client,stickers,params.get('pack')));
        if(route==='/api/stickers/favorite' && options.method==='POST'){
          const {id,favorite}=readBody(options);
          return json(await setFavoriteSticker(client,stickers,id,favorite));
        }
        const sticker=/^\/api\/stickers\/(\d+)\/(thumb|content)$/.exec(route);
        if(sticker && options.method!=='POST')
          return await withSticker(client,stickers,sticker[1],doc=>deviceSticker(client,doc,doc,options.signal,sticker[2]==='thumb'));
        if(route==='/api/gifs' && options.method!=='POST')return json({gifs:await savedGifs(client,gifs)});
        const gif=/^\/api\/gifs\/(\d+)\/content$/.exec(route);
        if(gif && options.method!=='POST')return await withGif(client,gifs,gif[1],doc=>deviceGif(client,doc,options.signal));
        const emojiId=/^\/api\/emoji\/([1-9]\d{0,18})$/.exec(route)?.[1];
        if(emojiId && (options.method || 'GET')==='GET'){
          const account=session.account;
          let doc=emoji.get(emojiId);
          if(!doc){
            const docs=await client.getCustomEmojiDocuments([BigInt(emojiId)]);
            options.signal?.throwIfAborted();
            if(session.account!==account)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
            doc=docs.find(item=>String(item.id)===emojiId);
            if(!doc)throw localError(404,'Этот эмодзи больше недоступен.');
            if(emoji.size>=256)emoji.delete(emoji.keys().next().value);
            emoji.set(emojiId,doc);
          }
          const asset=await deviceSticker(client,doc,doc,options.signal,params.get('preview')==='1');
          if(session.account!==account)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
          return asset;
        }
        if(route==='/api/providers'){
          if(options.method==='POST'){
            const data=readBody(options);
            if(data.action!=='settings' || data.source!=='app' || data.key!==undefined || !['deepgram','openrouter'].includes(data.service))
              throw localError(400,'Личные ключи сохраняются на этом устройстве.');
            if(data.service==='deepgram')localStorage.setItem('even-preview-deepgram-mode:'+owner,['off','fallback'].includes(data.mode)?data.mode:'always');
            else localStorage.setItem(openRouterMode(owner),'app');
          }
          return json({owner,deepgram:{source:'app',hasKey:false,revision:0,mode:localStorage.getItem('even-preview-deepgram-mode:'+owner)||'always'},
            openrouter:{source:usesAppKey(owner)?'app':'device',hasKey:false,revision:0},recordings:[]});
        }
        const asset=/^\/api\/chats\/(-?\d+)\/media\/(\d+)\/(\d+)$/.exec(route);
        const mediaChat=asset && await scopedChat(client,asset[1],params);
        if(mediaChat && (options.method || 'GET')==='GET'){
          const account=session.account;
          const id=Number(asset[2]),key=asset[3];
          let message=await chatMessage(client,mediaChat,id,account,options.signal);
          if(params.has('asset')){
            if(!/^\d{1,6}$/.test(params.get('asset')) || params.has('document') || params.has('play'))
              throw localError(400,'Вложение недоступно.');
            const index=Number(params.get('asset'));
            let part=readRichMessage(message.richMessage,Infinity)?.assets[index];
            if(part?.visual.key!==key && message.richMessage?.part){
              message=await client.getRichMessage(mediaChat.peer,id);
              part=message?.id===id && isChatMessage(message,mediaChat)?readRichMessage(message.richMessage,Infinity)?.assets[index]:null;
            }
            if(part?.visual.key!==key || (part.spoiler && params.get('reveal')!=='1'))
              throw localError(404,'Вложение недоступно.');
            message=part.source;
          }
          const result=await deviceMedia(client,message,key,params,options.signal);
          if(session.account!==account)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
          return result;
        }
        const note=/^\/api\/chats\/(-?\d+)\/audio\/(\d+)\/(\d+)\/(listen|played|transcribe|telegram-transcript)$/.exec(route);
        const recordingChat=note && await scopedChat(client,note[1],params);
        if(recordingChat){
          const [, , id, key, action]=note;
          const method=options.method || 'GET';
          if(method===(action==='listen'?'GET':'POST'))
            return await recording(client,recordingChat,{id:Number(id),key,action,signal:options.signal});
        }
        const match=/^\/api\/chats\/(-?\d+)\/([\w-]+)$/.exec(route);
        if(options.method==='POST' && (route==='/api/dictate' || match?.[2]==='dictate')){
          const language=new Headers(options.headers).get('X-Even-Speech-Language') || 'ru';
          return await relay(params.get('fragment')==='1',{headers:{'Content-Type':'application/octet-stream',
            'X-Even-Speech-Language':language},body:options.body,signal:options.signal});
        }
        const chat=match && await scopedChat(client,match[1],params);
        if(chat){
          const op=match[2];
          const account=session.account;
          const load=id=>chatMessage(client,chat,id,account,options.signal);
          if(op==='topics'){
            if(options.method==='POST')return json({topic:await setDeviceTopicClosed(client,chat,readBody(options))});
            if(params.has('id'))return json({topic:await deviceTopic(client,chat,Number(params.get('id')))});
            return json(await deviceTopicPage(client,chat,params));
          }
          if(op==='history' || op==='older')return json(await history(client,chat,params,op==='older'));
          if(op==='find')return json(await query.findInChat(client,chat,{mode:params.get('mode'),text:params.get('q'),
            before:Number(params.get('before') || 0)}));
          if(op==='around')return json(await query.aroundMessage(client,chat,Number(params.get('id')),{timeline:params.get('timeline')==='1'}));
          if(op==='album' || op==='attachment'){
            if(options.method==='POST'){
              const result=await uploadDeviceAttachments(client,chat,options.body,owner,op==='attachment',load,options.signal);
              revision++;return json(result);
            }
            if(op==='album')return json(await query.albumAround(client,chat,Number(params.get('id')),params.get('group')));
          }
          if(op==='message-link')return json(await query.messageLink(client,chat,Number(params.get('id'))));
          if(op==='visible'){
            const ids=[...new Set((params.get('ids') || '').split(',').map(Number))]
              .filter(id=>Number.isSafeInteger(id) && id>0 && id<=2147483647).slice(0,20);
            const messages=ids.length?await client.getMessages(chat.input,{ids}):[];
            return json({messages:messages.filter(message=>isChatMessage(message,chat)).map(displayMessage)});
          }
          if(op==='catch-up')return json(await catchUp(client,chat,readBody(options),options.signal));
          if(op==='article'){
            const id=Number(params.get('id'));
            if(!Number.isSafeInteger(id) || id<1)throw localError(400,'Выбери сообщение.');
            const message=await client.getRichMessage(chat.peer,id);
            if(message?.id!==id || !isChatMessage(message,chat) || !message.richMessage)throw localError(404,'Сообщение недоступно.');
            return json(displayRichMessage(message,readRichMessage(message.richMessage,Infinity)));
          }
          if(op==='post-summary' && options.method==='POST')
            return json(await summarizeTelegramPost(client,chat,readBody(options),query.scopedMessage,displayMessage));
          if(op==='sponsors'){
            const post=params.has('post')?Number(params.get('post')):null;
            if(post!==null && (!Number.isSafeInteger(post) || post<1 || post>2147483647))
              throw localError(400,'Некорректная публикация.');
            if(options.method==='POST')return json(await sponsors.sponsoredAction(client,chat,post,readBody(options)));
            if(!params.has('asset'))return json(await sponsors.sponsoredMessages(client,chat,post));
            const result=await sponsors.sponsoredAsset(client,chat,post,params.get('id'),params.get('asset'),params.get('preview')==='1',options.signal);
            if(session.account!==account)throw localError(404,'Вложение недоступно.');
            return result;
          }
          if(op==='business-replies'){
            if(options.method!=='POST')return json(await business.businessReplies(client,chat,params.has('id')?Number(params.get('id')):null));
            const result=await business.sendBusinessReply(client,chat,readBody(options));revision++;return json(result);
          }
          if(op==='profile')return json(await getProfile(client,chat,directory));
          if(op==='profile-photos'){
            if(!params.has('key'))return json(await listProfilePhotos(client,chat,params.get('cursor')));
            const image=await loadProfilePhoto(client,chat,params.get('key'),params.get('id'),options.signal,
              params.get('detail')==='1',deviceProfilePhoto);
            if(!image || session.account!==account)throw localError(404,'Фотография профиля больше недоступна.');
            return new Response(image.bytes,{headers:{'Content-Type':image.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
          }
          if(op==='common-groups')return json(await groupsInCommon(accountDirectory(client),chat,params.get('cursor') || '0'));
          if(op==='presence')return json({presence:chat.row.presence || null});
          if(op==='mention-candidates')
            return json(await mentionCandidates(accountDirectory(client),chat,params.get('q') || '',Number(params.get('offset'))));
          if(op==='mention'){
            const userId=params.get('user'),id=Number(params.get('id'));
            if(!/^[1-9]\d{0,18}$/.test(userId || ''))throw localError(400,'Профиль недоступен.');
            const message=await load(id);
            if(!message.entities?.some(entity=>entity instanceof Api.MessageEntityMentionName && String(entity.userId)===userId))
              throw localError(404,'Профиль недоступен.');
            let target=peers.get(userId);
            if(!target){
              const reference=new Api.InputPeerUserFromMessage({peer:chat.peer,msgId:id,userId:BigInt(userId)});
              const [entity]=await client.invoke(new Api.users.GetUsers({id:[utils.getInputUser(reference)]}));
              if(!(entity instanceof Api.User) || entity.deleted || String(entity.id)!==userId)throw localError(404,'Профиль недоступен.');
              target=entry(utils.getDisplayName(entity),userId,entity.min || !entity.accessHash?reference:utils.getInputPeer(entity),entity);
            }
            if(target.entity?.deleted)throw localError(404,'Профиль недоступен.');
            return json(await toDestination(client,target,{profile:true}));
          }
          if(op==='forward-origin'){
            const mode=params.get('mode'),message=await load(Number(params.get('id')));
            const source=forwardDestination(message.fwdFrom,mode);
            if(!source || (mode==='saved' && chat.row.kind!=='saved'))throw localError(404,'Источник пересылки недоступен.');
            const target=await recoverChat(client,source.peer);
            return json(await toDestination(client,target,{post:source.post,profile:!source.post}));
          }
          if(op==='saved-sources'){
            const cursor=params.has('peer')?{peer:params.get('peer'),date:Number(params.get('date')),id:Number(params.get('id'))}
              :params.get('unpinned')==='1'?{unpinned:true}:null;
            return json(await savedMessages.savedDialogs(client,chat,cursor));
          }
          if(op==='saved-history'){
            return json(await savedMessages.savedHistory(client,chat,{source:params.get('source'),before:Number(params.get('before') || 0),
              text:params.get('q') || '',reactions:params.getAll('tag').map(tagReaction)}));
          }
          if(op==='saved-tags'){
            if(options.method==='POST'){
              const result=await savedTags.changeSavedTag(client,chat,readBody(options));revision++;return json(result);
            }
            const id=params.has('id')?Number(params.get('id')):undefined;
            if(id!==undefined && (!Number.isSafeInteger(id) || id<=0))throw localError(400,'Выбери сообщение.');
            return json(await savedTags.savedTags(client,chat,{id,source:params.get('source')}));
          }
          if(op==='poll'){
            if(options.method!=='POST')return json(await polls.checkPoll(client,chat,Number(params.get('id'))));
            const input=readBody(options);
            const result=await (params.get('view')==='read'?polls.readPollVotes:polls.voteInPoll)(client,chat,input);
            revision++;return json(result);
          }
          if(op==='reaction'){
            if(options.method==='POST'){
              const result=await reactions.setReaction(client,chat,readBody(options));revision++;return json(result);
            }
            const id=Number(params.get('id'));
            if(params.get('view')==='authors')return json(await reactions.reactionAuthors(client,chat,id,params.get('offset')));
            return json(await reactions.reactionPicker(client,chat,id,{includeRecent:params.get('recent')==='1'}));
          }
          if(op==='emoji-packs')return json(await emojiPacks(client,params.get('id'),chat,params.get('section') || 'installed'));
          if(op==='edit'){
            if(options.method!=='POST')return json(await edits.openEdit(client,chat,Number(params.get('id'))));
            const result=await edits.saveEdit(client,chat,readBody(options));revision++;return json(result);
          }
          if(op==='scheduled'){
            if(options.method!=='POST')return json({messages:await scheduled.scheduledList(client,chat)});
            await scheduled.changeScheduled(client,chat,readBody(options));revision++;return json({ok:true});
          }
          if(op==='notifications'){
            if(options.method!=='POST')return json(await notificationState(client,chat));
            const result=await changeNotifications(client,chat,readBody(options));
            chat.row.muted=result.muted;revision++;return json(result);
          }
          if(op==='organize' && options.method==='POST'){
            const input=readBody(options);
            const job=(chat.organizing || Promise.resolve()).then(()=>organizeDialog(client,chat,input));
            chat.organizing=job.catch(()=>{});
            try{await job;}finally{sources=[dialogSource(0),dialogSource(1)];revision++;}
            return json({ok:true});
          }
          if((op==='forward' || op==='delete') && options.method==='POST'){
            const input=readBody(options);
            let result;
            if(op==='forward'){
              if(typeof input.to!=='string' || !/^-?\d{1,20}$/.test(input.to) ||
                 (input.toTopic!==undefined && (!Number.isSafeInteger(input.toTopic) || input.toTopic<1)))
                throw localError(400,'Выбери адресата и тему.');
              const target=await scopedChat(client,input.to,new URLSearchParams(input.toTopic?{topic:input.toTopic}:{}));
              if(!target)throw localError(404,'Диалог больше недоступен.');
              result=await selection.forwardSelected(client,chat,target,input);
            }else result=await selection.deleteSelected(client,chat,input);
            revision++;return json(result);
          }
          if(op==='avatar'){
            const subject=params.has('message')?(await load(Number(params.get('message')))).sender:chat.entity;
            if(!subject?.photo || (params.has('key') && String(subject.photo.photoId)!==params.get('key')))return json(null,204);
            const bytes=await client.downloadProfilePhoto(subject,{isBig:false,signal:options.signal,requestTimeout:15000});
            options.signal?.throwIfAborted();
            if(session.account!==account)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
            return bytes?.length?new Response(bytes,{headers:{'Content-Type':'image/jpeg','Cache-Control':'no-store'}}):json(null,204);
          }
          if(op==='draft'){
            if(options.method!=='POST')return json(await drafts.getDraft(client,chat));
            const result=await drafts.saveDraft(client,chat,readBody(options));revision++;return json(result);
          }
          if(op==='send' && options.method==='POST'){
            const result=await deviceSendText(client,chat,readBody(options),owner,load);
            revision++;return json(result);
          }
          if(op==='voice' && options.method==='POST'){
            const result=await sendDeviceVoice(client,chat,options.body,{
              replyId:params.has('reply')?Number(params.get('reply')):undefined,requestId:params.get('requestId') ?? undefined,
            },owner,load,options.signal);
            revision++;return json(result);
          }
          if(op==='press' && options.method==='POST'){
            const result=await devicePress(client,chat,readBody(options),owner,load,
              (url,type,botUser)=>openLink(client,chat,url,type,options.signal,botUser));
            revision++;return json(result);
          }
          if((op==='sticker' || op==='gif') && options.method==='POST'){
            const input=readBody(options);
            const withDocument=apply=>op==='gif'?withGif(client,gifs,input.id,apply):withSticker(client,stickers,input.id,apply);
            const result=await deviceSendLibraryDocument(client,chat,owner,op,input,load,withDocument);
            revision++;return json(result);
          }
          if(op==='save-gif' && options.method==='POST'){await saveMessageGif(client,chat,readBody(options));return json({});}
          if(op==='link' && options.method==='POST')return json(await openLink(client,chat,readBody(options).url,'url',options.signal));
          if(op==='start-bot' && options.method==='POST'){
            const {start,requestId}=readBody(options);
            if(chat.row.kind!=='bot' || !chat.row.canSend || !chat.entity?.bot || typeof start!=='string' ||
               !/^[\w-]{0,64}$/.test(start) || typeof requestId!=='string' || !/^[0-9a-f]{32}$/.test(requestId))
              throw localError(400,'Не удалось запустить бота по этой ссылке.');
            if(!start)await deviceSendText(client,chat,{text:'/start',requestId},owner,load);
            else{
              const randomId=await deviceRandomId([owner,chat.id,'start',start,requestId]);
              try{await client.invoke(new Api.messages.StartBot({bot:utils.getInputUser(chat.entity),peer:chat.peer,startParam:start,randomId}));}
              catch(error){if(error.errorMessage!=='RANDOM_ID_DUPLICATE')throw error;}
            }
            revision++;return json({});
          }
          if(op==='mainapp' && options.method==='POST'){
            if(!chat.row.mainApp)throw localError(404,'У этого бота больше нет основного мини-приложения.');
            return json(await openLink(client,chat,undefined,'main',options.signal));
          }
          if(op==='read' && options.method==='POST'){
            const {maxId}=readBody(options);
            if(!Number.isSafeInteger(maxId) || maxId<1 || maxId>2147483647)throw localError(400,'Некорректная позиция чтения.');
            if(chat.topic)await client.invoke(new Api.messages.ReadDiscussion({peer:chat.input,msgId:chat.topic,readMaxId:maxId}));
            else await client.markAsRead(chat.input,maxId);
            chat.row.readInbox=Math.max(chat.row.readInbox || 0,maxId);
            return json({readInbox:maxId});
          }
          if(op==='unread' && options.method!=='POST'){
            const after=Number(params.get('after'));
            if(!Number.isSafeInteger(after) || after<0)throw localError(400,'Некорректная позиция чтения.');
            const batch=await client.getMessages(chat.input,{reverse:true,minId:after,limit:41,...(chat.topic && {replyTo:chat.topic})});
            const filtered=batch.filter(message=>message.id>after && isChatMessage(message,chat)).sort((a,b)=>a.id-b.id);
            const messages=filtered.slice(0,40).map(displayMessage);
            return json({messages,next:filtered.length>40?messages.at(-1).id:null});
          }
          if(op==='typing' && options.method==='POST'){
            const {kind}=readBody(options);
            return json({accepted:await publishTyping(client,chat,kind)});
          }
          if(op==='pin'){
            if(options.method!=='POST')return json(await query.pinnedBanner(client,chat,Number(params.get('before') || 0)));
            const result=await query.pinMessage(client,chat,readBody(options));revision++;pinRevision++;return json(result);
          }
        }
        return json({error:'Эта функция пока не подключена в локальном предпросмотре.'},404);
      }catch(error){
        if(options.signal?.aborted)throw error;
        return json({error:names[error.errorMessage] || (error.errorMessage?'Telegram не смог выполнить запрос.':error.message || 'Запрос не выполнен.')},
          error.status || (error.errorMessage?502:400));
      }
    },
  };
}
