import {serializeMessage} from './telegram.mjs';
import {createSavedOperations} from './src/telegram-saved.js';
export {inputSource,requireSaved} from './src/telegram-saved.js';

export const {savedDialogs,savedHistory}=createSavedOperations(serializeMessage);
