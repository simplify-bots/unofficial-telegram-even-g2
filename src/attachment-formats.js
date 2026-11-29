// Sending an image as a Telegram photo and sending its original are separate chat permissions.
const mediaRights = new Map([
  ['image/jpeg','canPhoto'], ['image/png','canPhoto'], ['image/gif','canGif'], ['video/mp4','canVideo']
]);
const originals = new Set(['image/jpeg','image/png','image/webp']);

export function supportsAttachment(file, asFile, count) {
  return asFile ? originals.has(file.type) : mediaRights.has(file.type) && (count === 1 || file.type !== 'image/gif');
}

export function maySendAttachments(peer, files, asFile) {
  return !!files.length && files.every(file => supportsAttachment(file, asFile, files.length)
    && peer?.[asFile ? 'canFile' : mediaRights.get(file.type)]);
}

export function mayChooseAttachments(peer) {
  return !!(peer?.canPhoto || peer?.canFile || peer?.canVideo || peer?.canGif);
}
