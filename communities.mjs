import {Api, utils} from 'teleproto';

export const communityId = id => utils.getPeerId(new Api.PeerChannel({channelId: id})).toString();

export async function getJoinedCommunityRows(client) {
  const joined = (await client.getJoinedCommunities()).filter(entity => entity instanceof Api.Community && !entity.left);
  if (!joined.length) return new Map();
  const peers = joined.map(entity => new Api.InputDialogPeerCommunity({community: utils.getInputChannel(entity)}));
  const result = await client.invoke(new Api.messages.GetPeerDialogs({peers}));
  const byId = new Map(result.dialogs.filter(item => item instanceof Api.DialogCommunity).map(item => [String(item.communityId), item]));
  const entries = new Map();
  for (const entity of joined) {
    const dialog = byId.get(String(entity.id));
    if (!dialog) continue;
    const id = communityId(entity.id);
    const row = {id, kind: 'community', name: entity.title, photo: entity.photo?.photoId?.toString() || null,
      communityMuteUntil: dialog.notifySettings?.muteUntil,
      collapsed: !!entity.collapsedInDialogs, pinned: !!dialog.pinned, muted: (dialog.notifySettings?.muteUntil || 0) > Date.now()/1000,
      archived: false, canSend: false, canVoice: false};
    entries.set(id, {entity, row, peer: utils.getInputPeer(entity)});
  }
  return entries;
}

// Folder counters count each unread member chat even when its parent takes just one row.
export function groupCommunityRows(rows, communities) {
  if (!communities.size) return rows;
  const parents = new Map();
  for (const [id, {row}] of communities) {
    if (row.collapsed) parents.set(id, {...row, unread: 0, notifying: 0, date: 0, previews: []});
  }
  const now=Date.now()/1000;
  const result = rows.map(member => {
    const inherited=member.inheritsCommunityMute ? communities.get(member.communityId)?.row.communityMuteUntil : undefined;
    const row=inherited == null ? member : {...member,muted:inherited>now};
    const parent = parents.get(row.communityId);
    if (!parent) return row;
    const mentions=row.folderMentions ?? row.mentions;
    if ((row.folderUnread ?? row.unread) || row.unreadMark || mentions) {
      parent.unread++;
      if (!row.muted || mentions) parent.notifying++;
    }
    parent.date = Math.max(parent.date, row.lastMessageDate ?? row.date ?? 0);
    parent.previews.push(row);
    return {...row, hiddenInMain: true};
  });
  for (const parent of parents.values()) {
    parent.preview = parent.previews.sort((a,b) => (b.lastMessageDate ?? b.date ?? 0) - (a.lastMessageDate ?? a.date ?? 0)).slice(0,3).map(row => row.name).join(', ');
    delete parent.previews;
    parent.muted = !!parent.unread && !parent.notifying;
    result.push(parent);
  }
  return result;
}

export async function getCommunityDetails(client,entry,entries,chatInfo){
  const idOf=peer=>String(utils.getPeerId(peer));
  const result = await client.getCommunity(entry.peer);
  const entities = new Map([...result.users, ...result.chats].map(entity => [idOf(entity), entity]));
  const members = [];
  for (const link of result.fullChat.linkedPeers) {
    const memberId = idOf(link.peer), indexed = entries.get(memberId);
    const entity = entities.get(memberId) || indexed?.entity;
    if (link.visible === false || !entity || (entity.min && !indexed) || entity.deleted || /Forbidden/.test(entity.className)) continue;
    const row = indexed?.row || chatInfo(entity);
    const readable = !entity.left || !!link.canViewHistory;
    if (readable && !indexed) entries.set(memberId, {name: row.name, entity, row, peer: utils.getInputPeer(entity)});
    members.push({...row, readable});
  }
  return {community: entry.row, about: result.fullChat.about || '', members};
}
