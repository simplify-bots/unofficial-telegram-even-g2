import {scopedMessage} from './message-tools.mjs';
import {createSavedTagOperations} from './src/telegram-saved-tags.js';
export {tagReaction} from './src/telegram-saved-tags.js';

export const {savedTags,changeSavedTag}=createSavedTagOperations(scopedMessage);
