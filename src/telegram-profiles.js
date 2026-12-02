import {Api,utils} from 'teleproto';
import {AppError} from './app-error.js';
import {chatInfo,currentProfilePhotoId,presenceOf,telegramBadge} from './telegram-chat-info.js';

function commandsForChat(kind,full,users,directory) {
  if(kind==='bot')return (full.botInfo?.commands || []).map(({command,description})=>({command,description}));
  if(kind!=='group')return undefined;
  const returned=new Map((users || []).map(user=>[String(user.id),user]));
  return (full.botInfo || []).flatMap(info=>{
    const id=String(info.userId);
    const bot=returned.get(id) ?? directory?.entries.get(id)?.entity;
    if(!bot?.bot || bot.deleted)return [];
    const username=bot.username || bot.usernames?.find(u=>u.active)?.username;
    if(!username || !info.commands?.length)return [];
    let portrait;
    if(directory && bot.photo?.photoId && !bot.min && bot.accessHash){
      const row=chatInfo(bot),existing=directory.entries.get(row.id);
      if(existing){
        existing.entity=bot;existing.row.photo=row.photo;
      }else directory.entries.set(row.id,{name:row.name,entity:bot,peer:utils.getInputPeer(bot),row});
      portrait={id:row.id,name:row.name,photo:row.photo};
    }
    return info.commands.map(({command,description})=>({command,description,username,...(portrait && {portrait})}));
  });
}

export async function getProfile(client, entry, directory) {
  const e = entry.entity;
  const result = e instanceof Api.User
    ? await client.invoke(new Api.users.GetFullUser({ id: utils.getInputUser(entry.peer || e) }))
    : e instanceof Api.Chat ? await client.invoke(new Api.messages.GetFullChat({ chatId: e.id }))
    : await client.invoke(new Api.channels.GetFullChannel({ channel: utils.getInputChannel(e) }));
  const full = result.fullUser || result.fullChat;
  const count = full.participantsCount ?? full.participants?.participants?.length;
  const user = e instanceof Api.User && result.users?.find(u=>String(u.id)===String(e.id));
  const peer=user || result.chats?.find(chat=>chat.className===e.className && String(chat.id)===String(e.id));
  const own = entry.row.kind === 'saved';
  if (peer && !peer.min) {
    entry.entity = peer;
    if (!own) {
      entry.row.photo = peer.photo?.photoId?.toString() || null;
      entry.row.identityBadge = telegramBadge(peer);
      if (entry.row.kind === 'bot') entry.row.mainApp = !!peer.botHasMainApp && !peer.deleted;
    }
  }
  const account = entry.entity;
  const identity = own ? {
    name: utils.getDisplayName(account) || account.username || '',
    username: account.username || '', photo: currentProfilePhotoId(entry), identityBadge: telegramBadge(account),
  } : {};
  if (user && entry.row.kind==='user') entry.row.presence=presenceOf(user.status);
  return { ...entry.row, ...identity, about: full.about || full.botInfo?.description || '',
    ...(entry.row.kind==='user' && Number.isInteger(full.commonChatsCount) && {commonChatsCount:full.commonChatsCount}),
    commands: commandsForChat(entry.row.kind,full,result.users,directory),
    count, verified: !!account.verified, mainApp: !!(account.bot && account.botHasMainApp && !account.deleted), voiceForbidden: !!full.voiceMessagesForbidden };
}

export async function groupsInCommon(session,entry,cursor='0'){
  if(entry.row.kind!=='user')throw new AppError(400,'Профиль недоступен.');
  if(!/^\d{1,19}$/u.test(cursor) || BigInt(cursor)>9223372036854775807n)throw new AppError(400,'Некорректная позиция в истории.');
  const directory=session.directory(),limit=32;
  const page=await session.authorized().invoke(new Api.messages.GetCommonChats({
    userId:utils.getInputUser(entry.peer),maxId:BigInt(cursor),limit,
  }));
  const chats=[];
  for(const entity of page.chats){
    if(!(entity instanceof Api.Chat || entity instanceof Api.Channel) || entity.left || entity.deactivated || entity.migratedTo)continue;
    const id=String(utils.getPeerId(entity));
    let stored=directory.entries.get(id);
    if(!stored){
      if(entity instanceof Api.Channel && (entity.min || !entity.accessHash))continue;
      const row=chatInfo(entity);
      stored={row,name:row.name,entity,peer:utils.getInputPeer(entity)};
      directory.entries.set(id,stored);
    }
    chats.push(stored.row);
  }
  const last=page.chats.at(-1)?.id?.toString();
  return {chats,next:page.chats.length===limit && last && last!==cursor ? last : null};
}
