import {Api} from 'teleproto';

export const stickerUpdates=[Api.UpdateFavedStickers,Api.UpdateRecentStickers,Api.UpdateNewStickerSet,Api.UpdateStickerSets,Api.UpdateStickerSetsOrder].filter(Boolean);
export const messageUpdates = [
  ...stickerUpdates, Api.UpdateSavedGifs,
  Api.UpdateNewMessage, Api.UpdateEditMessage, Api.UpdateDeleteMessages,Api.UpdateNewScheduledMessage,Api.UpdateDeleteScheduledMessages,
  Api.UpdateShortMessage, Api.UpdateShortChatMessage, Api.UpdateNewChannelMessage, Api.UpdateEditChannelMessage, Api.UpdateDeleteChannelMessages,
  Api.UpdateReadHistoryInbox, Api.UpdateReadHistoryOutbox, Api.UpdateReadChannelInbox, Api.UpdateReadChannelOutbox,
  Api.UpdateReadChannelDiscussionInbox, Api.UpdateReadChannelDiscussionOutbox, Api.UpdateReadMessagesContents, Api.UpdateChannelReadMessagesContents,
  Api.UpdateDialogUnreadMark, Api.UpdateFolderPeers, Api.UpdatePinnedDialogs, Api.UpdateDialogPinned, Api.UpdateNotifySettings,
  Api.UpdateDialogFilter, Api.UpdateDialogFilters, Api.UpdateDialogFilterOrder, Api.UpdateDraftMessage, Api.UpdateChannel,
  Api.UpdateEditForumTopic, Api.UpdatePinnedForumTopic, Api.UpdatePinnedForumTopics,
  Api.UpdateSavedDialogPinned,Api.UpdatePinnedSavedDialogs,Api.UpdateSavedReactionTags,
  Api.UpdateQuickReplies,Api.UpdateNewQuickReply,Api.UpdateDeleteQuickReply,Api.UpdateQuickReplyMessage,Api.UpdateDeleteQuickReplyMessages,
  Api.UpdateMessageReactions, Api.UpdateMessagePoll, Api.UpdateUserName, Api.UpdateUserStatus, Api.UpdatePinnedMessages, Api.UpdatePinnedChannelMessages, Api.UpdateBotCommands,
].filter(Boolean);
