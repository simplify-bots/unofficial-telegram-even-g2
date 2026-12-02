import {Api,utils} from 'teleproto';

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

export function telegramFolders(filters,selfId){
  const folders = filters.map(filter=>folderInfo(filter,selfId));
  if(!folders.some(folder=>folder.id==='all'))folders.unshift(all);
  return [...folders,archive];
}

// Web A filters forums by all topic read states, even in single-thread view.
function folderMentions(row) { return row.folderMentions ?? row.mentions; }
export function unreadInFolder(row) { return (row.folderUnread ?? row.unread) || row.unreadMark || folderMentions(row); }

export function byActivity(a,b) {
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

export function badgeForMembers(members, folder) {
  const unread = members.filter(unreadInFolder);
  const notifying = unread.filter(row => !row.muted || folderMentions(row));
  const aggregate = folder.id === 'all' || folder.id === 'archive';
  const count = unread.reduce((total, row) => total + (aggregate && row.kind === 'community' ? row.unread : 1), 0);
  return { unread: count, muted: !!count && !notifying.length };
}
