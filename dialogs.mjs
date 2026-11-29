import { Api, utils } from 'teleproto';
import {communityId, getJoinedCommunityRows, groupCommunityRows} from './communities.mjs';
import { serviceText, describeService } from './service-messages.mjs';
import { readForumBadgePage, rememberTopicInbox, rememberTopicOutbox, RepeatedTopicOffset, retryStaleTopicCount, topicInboxState, visibleUnreadTopicIds } from './forum-unread.mjs';
import {servicePeer,withServiceRow} from './service-inbox.mjs';
import { spoilerPreview } from './src/rich-text.js';
import {readRichMessage} from './rich-message.mjs';

const pageSize = 80;
const idOf = peer => utils.getPeerId(peer).toString();
const all = { id: 'all', title: 'Все чаты' };
const archive = { id: 'archive', title: 'Архив' };

export function folderInfo(filter, selfId) {
  if (filter instanceof Api.DialogFilterDefault) return all;
  const ids = peers => (peers || []).map(peer => peer instanceof Api.InputPeerSelf ? selfId : idOf(peer)).filter(Boolean);
  return {
    ...filter, id: String(filter.id), title: filter.title?.text || 'Папка',
    titleEmoji:(filter.title?.entities || []).filter(e=>e instanceof Api.MessageEntityCustomEmoji)
      .map(e=>({offset:e.offset,length:e.length,documentId:String(e.documentId)})),
    titleFrozen:!!filter.titleNoanimate,pins: ids(filter.pinnedPeers),
    includes: new Set(ids(filter.includePeers)),
    excludes: new Set(ids(filter.excludePeers)),
  };
}

export function mediaTitle(message) {
  if (message?.action) return serviceText(message);
  if(message?.richMessage){
    const article=readRichMessage(message.richMessage,180);
    return article && spoilerPreview(article.text,article.entities).split('\n').find(Boolean) || '';
  }
  if(message?.media instanceof Api.MessageMediaPoll){
    const q=message.media.poll?.question;
    return '▥ '+(spoilerPreview(q?.text,q?.entities) || 'Опрос');
  }
  if (message?.voice) return 'Голосовое сообщение';
  if (message?.gif) return 'GIF';
  if (message?.sticker) return 'Стикер';
  if (message?.videoNote) return 'Видеокружок';
  if (message?.video) return 'Видео';
  if (message?.audio) return 'Аудио';
  return { MessageMediaPhoto: 'Фото', MessageMediaDocument: 'Файл', MessageMediaPoll: 'Опрос',
    MessageMediaContact: 'Контакт', MessageMediaGeo: 'Местоположение', MessageMediaVenue:'Место',
    MessageMediaGeoLive:'Геопозиция в реальном времени' }[message?.media?.className] || '';
}

export function telegramBadge(entity) {
  if(entity.scam)return 'scam';
  if(entity.fake)return 'fake';
  if(entity.verified)return 'verified';
  return undefined;
}

export function currentProfilePhotoId(entry) {
  if (entry.row.kind === 'saved') return entry.entity.photo?.photoId?.toString() || null;
  return entry.row.photo;
}

export function chatInfo(entity) {
  if (entity instanceof Api.Community || entity instanceof Api.CommunityForbidden) {
    return {id: idOf(entity), name: entity.title, kind: 'community', canSend: false, canVoice: false,
      photo: entity.photo?.photoId?.toString() || null};
  }
  const self = Boolean(entity.self);
  const kind = self ? 'saved' : entity.bot ? 'bot' : entity instanceof Api.User ? 'user'
    : entity.broadcast ? 'channel' : 'group';
  const roleCanPost = entity.creator || entity.adminRights?.postMessages;
  const restrictions = [entity.bannedRights, ...(!entity.adminRights && !entity.creator ? [entity.defaultBannedRights] : [])]
    .filter(right => right && (!right.untilDate || right.untilDate > Date.now() / 1000));
  const allowed = !entity.deleted && !entity.left && !entity.deactivated && !/Forbidden/.test(entity.className)
    && (kind !== 'channel' || roleCanPost) && !restrictions.some(r => r.sendMessages);
  return { id: idOf(entity), name: self ? 'Избранное' : utils.getDisplayName(entity) || 'Удалённый аккаунт',
    ...(kind === 'bot' && entity.botHasMainApp && !entity.deleted && {mainApp:true}),
    communityId: entity.linkedCommunityId ? communityId(entity.linkedCommunityId) : undefined,
    username: entity.username || '', kind, forum: !!(entity.forum || entity.botForumView), canSend: !!allowed && !restrictions.some(r => r.sendPlain),
    canPhoto: !!allowed && !restrictions.some(r => r.sendPhotos || r.sendMedia),
    canFile: !!allowed && !restrictions.some(r => r.sendDocs || r.sendMedia),
    canVideo: !!allowed && !restrictions.some(r => r.sendVideos || r.sendMedia),
    canSticker: !!allowed && !restrictions.some(r => r.sendStickers || r.sendMedia),
    canGif: !!allowed && !restrictions.some(r => r.sendGifs || r.sendMedia),
    canVoice: !!allowed && !restrictions.some(r => r.sendVoices || r.sendMedia),
    canDeleteOthers: !!(entity.creator || entity.adminRights?.deleteMessages),
    canEditPosts: kind==='channel' && !!(entity.creator || entity.adminRights?.editMessages),
    messageLinks:entity instanceof Api.Channel, identityBadge:self?undefined:telegramBadge(entity),
    protectedContent: !!entity.noforwards,
    canPin: !entity.deleted && !entity.left && !entity.deactivated && !/Forbidden/.test(entity.className) &&
      (kind === 'channel' ? !!(entity.creator || entity.adminRights?.editMessages)
        : !!(entity.creator || entity.adminRights?.pinMessages || !restrictions.some(r=>r.pinMessages))),
    presence: kind === 'user' ? presenceOf(entity.status) : null,
    photo: !self && entity.photo?.photoId ? String(entity.photo.photoId) : null };
}

export function presenceOf(status) {
  if (!status) return null;
  switch(status.className) {
    case 'UserStatusOnline': return {kind:'online',until:status.expires};
    case 'UserStatusOffline': return {kind:'offline',at:status.wasOnline};
    case 'UserStatusRecently': return {kind:'recent'};
    case 'UserStatusLastWeek': return {kind:'week'};
    case 'UserStatusLastMonth': return {kind:'month'};
    default:return null;
  }
}

function summarize(dialog, defaults) {
  const entity = dialog.entity;
  const info = chatInfo(entity);
  const raw = dialog.dialog;
  const draft = raw.draft instanceof Api.DraftMessage ? raw.draft : null;
  const message = dialog.message;
  const sender = dialog.isGroup && !message?.out && message?.sender ? utils.getDisplayName(message.sender) : '';
  const previewService = !draft?.message && describeService(message) || undefined;
  const text = spoilerPreview(draft?.message || message?.message,draft?.message ? draft.entities : message?.entities);
  const previewInfo = previewService ? undefined : {draft:!!draft?.message,out:!!message?.out,sender,
    media:!text && !message?.richMessage && !(message?.media instanceof Api.MessageMediaPoll),body:(text || mediaTitle(message) || '').slice(0,160)};
  const preview = previewService ? serviceText(message) : (draft?.message ? 'Черновик · ' : message?.out ? 'Вы: ' : sender ? sender + ': ' : '') + previewInfo.body;
  const category = { saved: 'contacts', user: entity.contact ? 'contacts' : 'nonContacts', bot: 'bots', group: 'groups', channel: 'broadcasts' }[info.kind];
  const muteUntil = raw.notifySettings?.muteUntil ?? defaults[category] ?? 0;
  const receiptId=message?.out && !message.post && !message.action && message.id===raw.topMessage &&
    !(draft && draft.date>message.date) ? message.id : null;
  const reply=message?.replyTo;
  return { ...info, previewInfo, previewService, preview: preview.replace(/\s+/gu, ' ').slice(0, 160), date: Math.max(dialog.date || 0, draft?.date || 0),
    receiptId,...(info.forum && receiptId && {previewTopic:(reply?.forumTopic && (reply.replyToTopId || reply.replyToMsgId)) || 1}),
    ...(entity.date && {creationDate:entity.date}),
    ...(info.communityId && {lastMessageDate:message?.date || 0}),
    topMessage: raw.topMessage, readInbox: raw.readInboxMaxId, readOutbox: raw.readOutboxMaxId,
    unread: dialog.unreadCount || 0, unreadMark: !!raw.unreadMark, mentions: raw.unreadMentionsCount || 0,
    unreadReactions: raw.unreadReactionsCount || 0,
    ...(raw.unreadPollVotesCount && {unreadPollVotes:raw.unreadPollVotesCount}),
    inheritsCommunityMute: !!info.communityId && raw.notifySettings?.muteUntil == null,
    archived: raw.folderId === 1, pinned: !!dialog.pinned, muted: muteUntil > Date.now() / 1000, category };
}

// Web A filters forums by all topic read states, even in single-thread view.
function folderMentions(row) { return row.folderMentions ?? row.mentions; }
function unreadInFolder(row) { return (row.folderUnread ?? row.unread) || row.unreadMark || folderMentions(row); }

function applyForumBadge(entry) {
  const {row,forumBadge:scan}=entry;
  row.unreadPending=entry.showTopicCount && scan.count === null;
  if(scan.count === null)return;
  row.folderUnread=scan.folderUnread;
  row.folderMentions=scan.folderMentions;
  if(entry.showTopicCount){row.unread=scan.count;row.mentions=scan.mentions;}
}

function byActivity(a,b) {
  return Math.max(b.date || 0,b.creationDate || 0) - Math.max(a.date || 0,a.creationDate || 0);
}

export function selectFolder(rows, folder) {
  if (folder.id === 'all' || folder.id === 'archive') return rows.filter(row => !row.hiddenInMain && row.archived === (folder.id === 'archive'))
    .sort((a,b)=>Number(b.pinned)-Number(a.pinned) || (a.pinned ? 0 : byActivity(a,b)));
  const pins = new Map(folder.pins.map((id, i) => [id, i]));
  return rows.filter(row => {
    if (folder.excludes.has(row.id)) return false;
    if (pins.has(row.id) || folder.includes.has(row.id)) return true;
    if (folder.excludeArchived && row.archived) return false;
    return folder[row.category] && !(folder.excludeMuted && row.muted && !folderMentions(row))
      && !(folder.excludeRead && !unreadInFolder(row));
  }).map(row => ({ ...row, pinned: pins.has(row.id) })).sort((a, b) =>
    (pins.get(a.id) ?? Infinity) - (pins.get(b.id) ?? Infinity) || byActivity(a,b));
}

export function folderBadge(rows, folder) {
  return badgeForMembers(selectFolder(rows, folder), folder);
}

function badgeForMembers(members, folder) {
  const unread = members.filter(unreadInFolder);
  const notifying = unread.filter(row => !row.muted || folderMentions(row));
  const aggregate = folder.id === 'all' || folder.id === 'archive';
  const count = unread.reduce((total, row) => total + (aggregate && row.kind === 'community' ? row.unread : 1), 0);
  return { unread: count, muted: !!count && !notifying.length };
}

export class DialogDirectory {
  entries = new Map();
  folders = [];
  communities = new Map();
  sources = [];
  updated = 0;
  headChecked = 0;
  headDirty = false;
  topicRetryAt = 0;
  defaults = {};
  dirty = new Map();
  pending = Promise.resolve();
  listRetryAt = 0;
  nextPeerCheck = 0;

  constructor(client) { this.client = client; }

  async configure() {
    const { filters, tagsEnabled } = await this.client.getDialogFilters();
    const self = await this.client.getMe();
    const folders = filters.map(filter => folderInfo(filter, String(self.id)));
    if (!folders.some(folder => folder.id === 'all')) folders.unshift(all);
    folders.push(archive);
    const defaults = await Promise.all([Api.InputNotifyUsers, Api.InputNotifyChats, Api.InputNotifyBroadcasts].map(async Type =>
      (await this.client.invoke(new Api.account.GetNotifySettings({ peer: new Type() }))).muteUntil || 0));
    if (Date.now() >= (this.communityRetryAt || 0)) {
      try { this.communities = await getJoinedCommunityRows(this.client); }
      catch (error) { this.communityRetryAt = Date.now() + Math.max(30, Number(error.seconds) || 0) * 1000; }
    }
    this.defaults = { contacts: defaults[0], nonContacts: defaults[0], bots: defaults[0], groups: defaults[1], broadcasts: defaults[2] };
    this.folders=folders;
    this.showFolderTags = Boolean(tagsEnabled && self.premium);
    if (!this.sources.length) this.sources = [0, 1].map(folder => ({
      folder, ids: [], done: false, iterator: this.client.iterDialogs({ folder, ignoreMigrated: true })[Symbol.asyncIterator](),
    }));
    this.updated = Date.now();
  }

  invalidate(update) {
    if (!update) { this.headDirty = true; return; }
    if(update instanceof Api.UpdateDeleteMessages && update.messages?.length){
      // Private chats and basic groups share one message ID space. Channels have peer-local IDs.
      const removed=new Set(update.messages);
      for(const [id,entry] of this.entries){
        if((entry.entity instanceof Api.User || entry.entity instanceof Api.Chat) &&
          removed.has(entry.row.topMessage))this.dirty.set(id,entry.peer);
      }
    }
    if (/^Update(DialogFilter|PinnedDialogs|DialogPinned|NotifySettings)/.test(update.className)) this.updated = 0;
    const peers = update.folderPeers?.map(item => item.peer) ?? [update.message?.peerId || update.peer?.peer || update.peer
      || (update.channelId && new Api.PeerChannel({ channelId: update.channelId }))
      || (update.chatId && new Api.PeerChat({ chatId: update.chatId }))
      || (update.userId && new Api.PeerUser({ userId: update.userId }))];
    for (const peer of peers.filter(Boolean)) {
      try {
        const id = idOf(peer);
        if (this.communities.has(id)) this.updated = 0;
        const entry = this.entries.get(id);
        if (entry) {
          if(update instanceof Api.UpdateDialogUnreadMark && !update.savedPeerId)entry.row.unreadMark=!!update.unread;
          if (update instanceof Api.UpdateReadHistoryInbox && update.topMsgId) {
            rememberTopicInbox(entry, update.topMsgId, update.maxId);
          } else if(update instanceof Api.UpdateReadHistoryInbox || update instanceof Api.UpdateReadChannelInbox) {
            if (update.maxId > (entry.row.readInbox || 0)) {
              entry.row.readInbox = update.maxId;
              // A forum row may count unread topics; this event counts individual messages.
              if (!entry.row.forum && Number.isSafeInteger(update.stillUnreadCount) && update.stillUnreadCount >= 0) {
                entry.row.unread = update.stillUnreadCount;
              }
            }
          } else if(update instanceof Api.UpdateReadChannelDiscussionInbox) {
            rememberTopicInbox(entry,update.topMsgId,update.readMaxId);
          }
          if((update instanceof Api.UpdateReadHistoryOutbox || update instanceof Api.UpdateReadChannelOutbox) && update.maxId) {
            entry.row.readOutbox=Math.max(entry.row.readOutbox || 0,update.maxId);
          } else if(update instanceof Api.UpdateReadChannelDiscussionOutbox) {
            rememberTopicOutbox(entry,update.topMsgId,update.readMaxId);
          }
          this.dirty.set(id, entry.peer);
          if (/Read.*Inbox|ForumTopic|Delete.*Messages|^Update(New(Channel)?Message|Short(Chat)?Message)$/.test(update.className) ||
              update instanceof Api.UpdateChannelReadMessagesContents) delete entry.forumBadge;
        }
      } catch { /* Global notification settings have no individual chat. */ }
    }
    this.headDirty = true;
  }

  async refreshDirty() {
    const batch = [...this.dirty].slice(0, 100);
    if (!batch.length) return;
    batch.forEach(([id]) => this.dirty.delete(id));
    try {
      const result = await this.client.invoke(new Api.messages.GetPeerDialogs({ peers: batch.map(([, peer]) => new Api.InputDialogPeer({ peer })) }));
      const entities = new Map([...result.users, ...result.chats].map(e => [idOf(e), e]));
      const latest = new Map(result.messages.map(m => [idOf(m.peerId) + ':' + m.id, m]));
      const found=new Set();
      for (const raw of result.dialogs) {
        if (!(raw instanceof Api.Dialog)) continue;
        const id = idOf(raw.peer), entity = entities.get(id);
        found.add(id);
        if (!entity) continue;
        const message = latest.get(id + ':' + raw.topMessage);
        message?._finishInit?.(this.client, entities, this.entries.get(id)?.peer);
        this.indexDialog({ dialog: raw, entity, message, date: message?.date, pinned: raw.pinned,
          unreadCount: raw.unreadCount, unreadMentionsCount: raw.unreadMentionsCount, isGroup: entity instanceof Api.Chat || !!entity.megagroup,
          inputEntity: utils.getInputPeer(entity) });
      }
      for(const [id] of batch)if(!found.has(id))this.setListFolder(id,null);
    } catch (error) {
      for (const [id, peer] of batch) this.dirty.set(id, peer);
      throw error;
    }
  }

  // The Telegram head refresh covers the latest 40 chats. Recover missed read and archive
  // updates on older chats without opening their histories or creating read receipts.
  queueOlderPeers(now) {
    if (now < this.nextPeerCheck) return;
    this.nextPeerCheck = now + 30_000;
    const stale = [];
    for (const source of this.sources) {
      for (const id of source.ids) {
        const entry = this.entries.get(id);
        if (entry?.peer && entry.checkedAt <= now - 120_000 && !this.dirty.has(id)) stale.push(entry);
      }
    }
    stale.sort((a,b) => a.checkedAt - b.checkedAt);
    // Prioritize old unread indicators and reserve room for chats newly marked on another device.
    const batch = new Set(stale.filter(entry => unreadInFolder(entry.row)).slice(0, 16));
    for (const entry of stale) {
      if (batch.size >= 32) break;
      batch.add(entry);
    }
    for (const entry of batch) this.dirty.set(entry.row.id, entry.peer);
  }

  remember(dialog) {
    const row = summarize(dialog, this.defaults);
    const entry = this.entries.get(row.id) ?? {};
    if (entry.row?.readInbox > (row.readInbox || 0)) {
      row.readInbox = entry.row.readInbox;
      if (!row.forum) row.unread = entry.row.unread;
    }
    if(Number.isInteger(entry.row?.readOutbox))row.readOutbox=Math.max(row.readOutbox || 0,entry.row.readOutbox);
    if (row.previewTopic) row.topicOutbox = entry.readByTopic?.get(row.previewTopic);
    entry.showTopicCount = row.forum && !dialog.dialog.viewForumAsMessages;
    const badgeKey = row.forum ? [dialog.dialog.topMessage, row.unread, row.mentions, row.readInbox].join('/') : '';
    if (!badgeKey || entry.forumBadge?.key !== badgeKey) {
      entry.forumBadge = badgeKey ? {key: badgeKey, seen: new Map(), count: null} : null;
    }
    Object.assign(entry, { name: row.name, row, entity: dialog.entity, peer: dialog.inputEntity, checkedAt:Date.now(),
      peerMuteUntil: dialog.dialog.notifySettings?.muteUntil ?? null });
    if(entry.forumBadge)applyForumBadge(entry);
    this.entries.set(row.id, entry);
    return row.id;
  }

  setListFolder(id,folder){
    const entry=this.entries.get(id);
    if(entry)entry.indexed=true;
    for(const source of this.sources){
      const index=source.ids.indexOf(id);
      if(source.folder===folder && index<0)source.ids.push(id);
      else if(source.folder!==folder && index>=0)source.ids.splice(index,1);
    }
  }

  indexDialog(dialog){
    const id=this.remember(dialog);
    const hidden=dialog.entity.left || dialog.entity.migratedTo ||
      (id==='777000' && (!dialog.message || dialog.message.action instanceof Api.MessageActionHistoryClear));
    this.setListFolder(id,hidden?null:(dialog.dialog.folderId || 0));
    return hidden?null:id;
  }

  async readPage(source) {
    for (let i = 0; i < pageSize; i++) {
      const { value, done } = await source.iterator.next();
      if (done) { source.done = true; break; }
      // An iterator can hold an old page while a newer head or a peer update moves a chat.
      if(!this.entries.get(idOf(value.entity))?.indexed)this.indexDialog(value);
    }
  }

  async updateHead(source) {
    const dialogs = await this.client.getDialogs({ folder: source.folder, limit: 40, ignoreMigrated: true });
    const ids = dialogs.map(dialog => this.indexDialog(dialog)).filter(Boolean);
    const seen = new Set(ids);
    source.ids = [...ids, ...source.ids.filter(id => !seen.has(id))];
  }

  list(options) {
    const job = this.pending.then(async()=>{
      if (Date.now()>=this.listRetryAt) {
        try { return await this.getList(options,true); }
        catch (error) {
          if (!(error.seconds>0) || !Number.isFinite(error.seconds)) throw error;
          this.listRetryAt=Date.now()+error.seconds*1000;
        }
      }
      const retryAfterMs=Math.max(1,this.listRetryAt-Date.now());
      if (!this.folders.length || !this.sources.some(s=>s.ids.length || s.done)){
        throw Object.assign(new Error('FLOOD_WAIT'),{errorMessage:'FLOOD_WAIT',seconds:Math.ceil(retryAfterMs/1000)});
      }
      return {...await this.getList(options,false),retryAfterMs};
    });
    this.pending = job.catch(() => {});
    return job;
  }

  async getList({ folderId, limit, query, recipients,localService }, refresh=true) {
    if (refresh && (!this.folders.length || Date.now() - this.updated > 300_000)) await this.configure();
    const folder = this.folders.find(f => f.id === folderId) ?? this.folders[0];
    const sources = query || !['all', 'archive'].includes(folder.id) ? this.sources
      : [this.sources[folder.id === 'archive' ? 1 : 0]];
    if (refresh && Date.now() - this.headChecked > (this.headDirty ? 3500 : 20_000)) {
      this.headDirty=false;
      try { await Promise.all(this.sources.map(source => this.updateHead(source))); }
      catch(error){this.headDirty=true;throw error;}
      this.headChecked = Date.now();
    }
    if (refresh) {
      this.queueOlderPeers(Date.now());
      await this.refreshDirty();
    }
    if(refresh && localService && !recipients && !this.entries.has(servicePeer) && !(this.serviceRetry>Date.now())){
      try{
        const entity=await this.client.getEntity(BigInt(servicePeer));
        if(idOf(entity)===servicePeer){
          const row=chatInfo(entity);this.entries.set(row.id,{row,entity,name:row.name,peer:utils.getInputPeer(entity)});
        }
      }catch{this.serviceRetry=Date.now()+30000;}
    }
    const nowSeconds = Date.now() / 1000;
    for (const entry of this.entries.values()) {
      if (entry.peerMuteUntil !== undefined) {
        entry.row.muted = (entry.peerMuteUntil ?? this.defaults[entry.row.category] ?? 0) > nowSeconds;
      }
    }
    const directoryRows = () => {
      const ids = new Set(this.sources.flatMap(source => source.ids));
      const rows=groupCommunityRows([...ids].map(id => this.entries.get(id).row), this.communities);
      return withServiceRow(rows,this.entries.get(servicePeer),localService);
    };
    const select = () => {
      const rows = recipients
        ? [...new Set(this.sources.flatMap(source => source.ids))].map(id => this.entries.get(id).row).filter(row=>row.canSend && row.id!==servicePeer)
        : directoryRows();
      if (query) return rows.filter(row => (row.name + ' ' + (row.username || '')).toLowerCase().includes(query)).sort(byActivity);
      return selectFolder(rows, folder);
    };
    let rows = select();
    if (refresh && this.sources.some(s => !s.done)) {
      await Promise.all(this.sources.filter(s => !s.done).map(source => this.readPage(source)));
      rows = select();
    }
    const allIds = new Set(this.sources.flatMap(source => source.ids));
    // A forum can have unread topics even when the aggregate dialog count is zero.
    // Check visible rows first, then indexed peers so an unread-only folder can gain a row.
    const priority = new Set([...rows.slice(0, limit).map(row => row.id), ...allIds]);
    const now = Date.now();
    const pending = [];
    if (refresh && now >= this.topicRetryAt) {
      for (const id of priority) {
        const entry = this.entries.get(id);
        const scan = entry?.forumBadge;
        if (scan && !(scan.retryAt > now) && (scan.count === null || scan.expires <= now)) pending.push(entry);
      }
    }
    await Promise.all(pending.slice(0, 2).map(entry=>this.advanceForumBadge(entry)));
    if (pending.length) rows = select();
    const allRows = directoryRows();
    const indexing = this.sources.some(s => !s.done);
    const chats = rows.slice(0, limit);
    const tagsById = new Map();
    if (this.showFolderTags && !recipients && !query) {
      for (const chat of chats) tagsById.set(chat.id, []);
    }
    const folders = this.folders.map(f => {
      const members = selectFolder(allRows, f);
      const colored = this.showFolderTags && Number.isInteger(f.color) && f.color >= 0 && f.color <= 6;
      if (colored && f.id !== folder.id && tagsById.size) {
        for (const member of members) tagsById.get(member.id)?.push(f.id);
      }
      return {id:f.id, title:f.title, ...(colored && {color:f.color}),
        ...(f.titleEmoji?.length && {titleEmoji:f.titleEmoji,titleFrozen:f.titleFrozen}),
        ...badgeForMembers(members, f), indexing};
    });
    return {folders, folder: folder.id,
      chats: chats.map(chat => tagsById.get(chat.id)?.length ? {...chat, folderTags:tagsById.get(chat.id)} : chat),
      more: rows.length > limit || sources.some(s => !s.done),
      scanning: indexing || (Date.now() >= this.topicRetryAt && pending.some(({forumBadge: scan}) =>
        scan && !(scan.retryAt > Date.now()) && (scan.count === null || scan.expires <= Date.now()))) };
  }

  async advanceForumBadge(entry) {
    const scan=entry.forumBadge;
    if(!scan || scan.job)return scan?.job;
    scan.job=(async()=>{
      try {
        const count = await retryStaleTopicCount(() => readForumBadgePage(this.client, entry.peer, scan, topic => {
          rememberTopicOutbox(entry,topic.id,topic.readOutboxMaxId);
          return topicInboxState(entry,topic).unread;
        }));
        delete scan.error;
        delete scan.retryAt;
        if (entry.forumBadge === scan && count !== null) {
          scan.count = count;
          scan.checkedAt = Date.now();
          scan.expires = scan.checkedAt + 300_000;
          delete scan.offset;
          scan.seen.clear();
          applyForumBadge(entry);
        }
      } catch (error) {
        if(error instanceof RepeatedTopicOffset){
          // A pin, deletion or newer reply can move the boundary between pages.
          delete scan.offset;
          scan.seen.clear();
        }else scan.error=error;
        scan.retryAt = Date.now() + Math.max(30, Number(error.seconds) || 0) * 1000;
        if (error.seconds > 0) this.topicRetryAt = Math.max(this.topicRetryAt, scan.retryAt);
      }
    })();
    try { await scan.job; } finally { delete scan.job; }
  }

  async unreadTopicIds(entry,after) {
    const scan=entry.forumBadge ??= {count:null,seen:new Map()};
    const now=Date.now();
    const retryAt=Math.max(this.topicRetryAt,scan.retryAt || 0);
    if(now>=retryAt && (scan.count===null || now-(scan.checkedAt || 0)>=30_000))await this.advanceForumBadge(entry);
    // An update may invalidate the entire scan while its Telegram request is in flight.
    if(entry.forumBadge!==scan)return {ids:[],scanning:true,next:null};
    if(scan.error)throw scan.error;
    const scanning=scan.count===null || !!scan.offset || now-(scan.checkedAt || 0)>=30_000;
    const ids=scan.unreadIds || visibleUnreadTopicIds(scan);
    const start=after ? ids.indexOf(after)+1 : 0;
    const page=ids.slice(start,start+50);
    const wait=Math.max(this.topicRetryAt,scan.retryAt || 0)-Date.now();
    return {ids:page,scanning,...(scanning && wait>0 && {retryAfterMs:wait}),
      next:start+page.length<ids.length ? {topic:page.at(-1)} : null};
  }

  async community(id) {
    if (!this.updated || Date.now() - this.updated > 300_000) await this.configure();
    const entry = this.communities.get(id);
    if (!entry) return null;
    const result = await this.client.getCommunity(entry.peer);
    const entities = new Map([...result.users, ...result.chats].map(entity => [idOf(entity), entity]));
    const members = [];
    for (const link of result.fullChat.linkedPeers) {
      const memberId = idOf(link.peer), indexed = this.entries.get(memberId);
      const entity = entities.get(memberId) || indexed?.entity;
      if (link.visible === false || !entity || (entity.min && !indexed) || entity.deleted || /Forbidden/.test(entity.className)) continue;
      const row = indexed?.row || chatInfo(entity);
      const readable = !entity.left || !!link.canViewHistory;
      if (readable && !indexed) this.entries.set(memberId, {name: row.name, entity, row, peer: utils.getInputPeer(entity)});
      members.push({...row, readable});
    }
    return {community: entry.row, about: result.fullChat.about || '', members};
  }

  async resolve(username) {
    const entity = await this.client.getEntity(username === 'me' ? 'me' : '@' + username);
    const row = chatInfo(entity);
    if (!this.entries.has(row.id)) this.entries.set(row.id, { name: row.name, entity, row, peer: await this.client.getInputEntity(entity) });
    return this.entries.get(row.id).row;
  }

  recover(id, username) {
    const job=this.pending.then(async()=>{
      if(this.entries.has(id))return this.entries.get(id);
      for(const ref of [username && (username==='me'?'me':'@'+username),BigInt(id)].filter(Boolean)) {
        try {
          const entity=await this.client.getEntity(ref);
          if(idOf(entity)!==id)continue;
          const row=chatInfo(entity);
          const entry={name:row.name,entity,row,peer:await this.client.getInputEntity(entity)};
          this.entries.set(id,entry);return entry;
        } catch(error) {if(error.seconds)throw error;}
      }
      if(!this.sources.length)await this.configure();
      await Promise.all(this.sources.filter(s=>!s.done).map(s=>this.readPage(s)));
      return this.entries.get(id);
    });
    this.pending=job.catch(()=>{});
    return job;
  }

  async photo(entry) {
    const id = currentProfilePhotoId(entry);
    if (!id) return null;
    if (entry.photo?.id === id) return entry.photo.job;
    const job = this.client.downloadProfilePhoto(entry.entity, { isBig: false });
    entry.photo = { id, job };
    try {
      return await job;
    } catch (error) {
      if (entry.photo?.job === job) delete entry.photo;
      throw error;
    }
  }
}
