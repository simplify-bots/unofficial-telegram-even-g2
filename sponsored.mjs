import {createHash} from 'node:crypto';
import {downloadVisual} from './media.mjs';
import {scopedMessage} from './message-tools.mjs';
import {createSponsoredOperations} from './src/telegram-sponsored.js';

export const {sponsoredMessages,sponsoredAsset,sponsoredAction}=createSponsoredOperations(scopedMessage,
  bytes=>createHash('sha256').update(bytes).digest('base64url').slice(0,24),downloadVisual);
