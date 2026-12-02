import {Api,utils} from 'teleproto';
import {AppError} from './src/app-error.js';
import {confirmTopicRead, nextTopicOffset} from './forum-unread.mjs';

async function readForum(client,entry,maxId){
  const {peer}=entry;
  const seen=new Set();
  let offset;
  do{
    const result=await client.getForumTopics(peer,{limit:100,...offset});
    for(const topic of result.topics){
      if(topic.className!=='ForumTopic' || seen.has(topic.id))continue;
      seen.add(topic.id);
      const max=Math.min(maxId,topic.topMessage);
      if(topic.hidden || topic.id>max || !topic.unreadCount || max<=topic.readInboxMaxId)continue;
      await client.invoke(new Api.messages.ReadDiscussion({peer,msgId:topic.id,readMaxId:max}));
      confirmTopicRead(entry,topic.id,max);
    }
    if(seen.size>=result.count)break;
    offset=nextTopicOffset(result,offset);
  }while(offset);
}

export async function organizeDialog(client,entry,input) {
  const id=entry.row?.id;
  if(!id || entry.topic || !['archive','unarchive','read','unread','clearMark'].includes(input?.action))
    throw new AppError(400,'Выбери действие для чата.');
  const peer=new Api.InputDialogPeer({peer:entry.peer});
  const result=await client.invoke(new Api.messages.GetPeerDialogs({peers:[peer]}));
  const dialog=result.dialogs.find(row=>row instanceof Api.Dialog && utils.getPeerId(row.peer).toString()===id);
  if(!dialog)throw new AppError(404,'Чат больше не доступен в списке.');
  if(input.action==='archive' || input.action==='unarchive'){
    if(entry.row.kind==='saved' || id==='777000')throw new AppError(400,'Этот чат нельзя переместить в архив.');
    const target=input.action==='archive'?1:0;
    if((dialog.folderId || 0)!==target)await client.editPeerFolders(entry.peer,target);
  }else if(input.action==='unread'){
    if(!dialog.unreadMark)await client.invoke(new Api.messages.MarkDialogUnread({peer,unread:true}));
  }else if(input.action==='clearMark'){
    if(dialog.unreadMark)await client.invoke(new Api.messages.MarkDialogUnread({peer}));
    entry.row.unreadMark=false;
  }else{
    const maxId=input.maxId;
    if(!Number.isSafeInteger(maxId) || maxId<1 || maxId>dialog.topMessage)
      throw new AppError(409,'Список изменился. Открой действия чата ещё раз.');
    if(entry.row.forum && !dialog.viewForumAsMessages)await readForum(client,entry,maxId);
    else if(dialog.unreadCount && (dialog.readInboxMaxId || 0)<maxId)await client.markAsRead(entry.peer,maxId);
    if(dialog.unreadMark)await client.invoke(new Api.messages.MarkDialogUnread({peer}));
  }
}
