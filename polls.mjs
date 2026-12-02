import {createPollOperations} from './src/telegram-polls.js';
import {pollSummary} from './poll-model.mjs';

export const {checkPoll,readPollVotes,voteInPoll}=createPollOperations(pollSummary);
