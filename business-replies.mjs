import {createHash} from 'node:crypto';
import {createBusinessOperations} from './src/telegram-business.js';
export {invalidateBusiness} from './src/telegram-business.js';

export const {businessReplies,sendBusinessReply}=createBusinessOperations(
  parts=>createHash('sha256').update(JSON.stringify(parts)).digest('base64url'),
  parts=>createHash('sha256').update(JSON.stringify(parts)).digest().readBigInt64LE() || 1n,
);
