import {createHash} from 'node:crypto';
import {serializeMessage} from './telegram.mjs';
import {scopedMessage} from './message-tools.mjs';
import {createEditOperations} from './src/telegram-edit.js';
export {revisedEntities} from './src/telegram-edit.js';

function version(message){
  const hash=createHash('sha256').update(message.message || '').update('\0'+String(message.editDate || 0));
  for(const e of message.entities || [])hash.update(e.getBytes());
  hash.update('\0'+String(message.media?.photo?.id || message.media?.document?.id || ''));
  return hash.digest('base64url');
}

export const {openEdit,saveEdit}=createEditOperations(scopedMessage,serializeMessage,version);
