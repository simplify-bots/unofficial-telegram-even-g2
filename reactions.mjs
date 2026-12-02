import {emojiAlternatives} from './custom-emoji.mjs';
import {albumMessages,scopedMessage} from './message-tools.mjs';
import {createTelegramReactions} from './src/telegram-reactions.js';

export const {reactionPicker,setReaction,reactionAuthors}=createTelegramReactions({emojiAlternatives,albumMessages,scopedMessage});
