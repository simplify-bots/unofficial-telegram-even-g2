import {Api,utils} from 'teleproto';
import {communityId} from '../communities.mjs';

const idOf=peer=>utils.getPeerId(peer).toString();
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
