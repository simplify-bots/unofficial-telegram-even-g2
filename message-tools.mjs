import {createHash} from 'node:crypto';
import {serializeMessage} from './telegram.mjs';
import {summarizeTelegramPost} from './src/telegram-post-summary.js';

import {createTelegramQuery} from './src/telegram-query.js';
import {createSelectionOperations} from './src/telegram-selection.js';

const {findInChat,pinnedBanner,scopedMessage,aroundMessage,messageLink,albumAround,albumMessages,pinMessage,visibleMessages,scopedBatch}=createTelegramQuery(serializeMessage);
export {findInChat,pinnedBanner,scopedMessage,aroundMessage,messageLink,albumAround,albumMessages,pinMessage,visibleMessages};

export const summarizePost=(client,entry,input)=>summarizeTelegramPost(client,entry,input,scopedMessage,serializeMessage);

export const {forwardSelected,deleteSelected}=createSelectionOperations(scopedBatch,
  key=>createHash('sha256').update(key).digest().readBigInt64BE());
