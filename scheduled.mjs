import {createHash} from 'node:crypto';
import {createScheduledOperations} from './src/telegram-scheduled.js';
export {scheduledTime,deliveryOptions} from './src/telegram-scheduled.js';

export const {scheduledList,changeScheduled}=createScheduledOperations(value=>createHash('sha256').update(JSON.stringify(value)).digest('base64url'));
