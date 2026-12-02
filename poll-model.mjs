import {createHash} from 'node:crypto';
import {describePoll} from './src/telegram-poll-model.js';

export const pollSummary=message=>describePoll(message,value=>createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0,16));
