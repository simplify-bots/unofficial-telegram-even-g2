import {createHash} from 'node:crypto';
import {Api} from 'teleproto';
import {scopedMessage} from './message-tools.mjs';
import {plainDraft as draftDetails,createDraftOperations} from './src/telegram-drafts.js';

export function plainDraft(raw,topic){
  const version=raw && !(raw instanceof Api.DraftMessageEmpty)?createHash('sha256').update(raw.getBytes()).digest('base64url'):'empty';
  return draftDetails(raw,topic,version);
}

export const {getDraft,saveDraft}=createDraftOperations(scopedMessage,plainDraft);
