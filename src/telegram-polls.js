import {Api,utils} from 'teleproto';
import {Buffer} from 'teleproto/platform/buffer/index';
import {AppError} from './app-error.js';
import {scopedMessage} from './telegram-query.js';

async function eligible(client,entry,message) {
  const {poll}=message.media;
  if(poll.subscribersOnly){
    const origin=message.fwdFrom;
    const channel=origin?.fromId?await client.getEntity(origin.fromId):origin?null:entry.entity;
    const joined=channel?.date;
    if(!(channel instanceof Api.Channel) || channel.left || !joined || (origin?.date || message.date)-joined<86400)return false;
  }
  if(poll.countriesIso2?.length){
    const config=await client.invoke(new Api.help.GetAppConfig({hash:0}));
    const country=config.config?.value?.find(pair=>pair.key==='phone_country_iso2')?.value?.value;
    if(!country || !poll.countriesIso2.includes(country.toUpperCase()))return false;
  }
  return true;
}

export function createPollOperations(pollSummary){
  async function checkPoll(client,entry,id){
    const message=await scopedMessage(client,entry,id);
    if(message.id!==id || !(message.media instanceof Api.MessageMediaPoll))throw new AppError(404,'Опрос недоступен.');
    if(message.media.results?.min){
      const update=await client.invoke(new Api.messages.GetPollResults({peer:entry.peer,msgId:id}));
      const current=update.updates?.find(u=>u instanceof Api.UpdateMessagePoll && String(u.pollId)===String(message.media.poll.id));
      if(current){message.media.results=current.results;if(current.poll)message.media.poll=current.poll;}
    }
    const poll=pollSummary(message);
    if(!poll || poll.partial)throw new AppError(409,'Обнови опрос и попробуй ещё раз.');
    return {poll,eligible:!poll.closed && await eligible(client,entry,message)};
  }

  // Telegram acknowledges new votes per message. Listing polls must not consume them.
  async function readPollVotes(client,entry,{id,pollId,version}){
    const message=await scopedMessage(client,entry,id);
    if(!(message.media instanceof Api.MessageMediaPoll) || String(message.media.poll.id)!==pollId)
      throw new AppError(404,'Опрос недоступен.');
    const current=pollSummary(message);
    if(!current)throw new AppError(404,'Опрос недоступен.');
    if(current.unreadVotes && current.unreadVotes!==version)return {poll:current};
    if(current.unreadVotes){
      if(message.peerId instanceof Api.PeerChannel){
        const read=await client.invoke(new Api.channels.ReadMessageContents({channel:utils.getInputChannel(entry.peer),id:[id]}));
        if(!read)throw new AppError(503,'Telegram не подтвердил просмотр голосов.');
      }else await client.invoke(new Api.messages.ReadMessageContents({id:[id]}));
    }
    // A result page counts poll messages. The badge counts unread votes in this dialog or topic.
    const state=entry.topic
      ? await client.invoke(new Api.messages.GetForumTopicsByID({peer:entry.peer,topics:[entry.topic]}))
      : await client.invoke(new Api.messages.GetPeerDialogs({peers:[new Api.InputDialogPeer({peer:entry.peer})]}));
    const row=entry.topic ? state.topics.find(t=>t instanceof Api.ForumTopic && !t.short && t.id===entry.topic) :
      state.dialogs.find(d=>d instanceof Api.Dialog && utils.getPeerId(d.peer).toString()===entry.row.id);
    if(!row)return {};
    const unreadPollVotes=row.unreadPollVotesCount || 0;
    entry.row.unreadPollVotes=unreadPollVotes;
    return {unreadPollVotes};
  }

  const sameKeys=(a,b)=>a.length===b.length && a.every(key=>b.includes(key));
  const validKeys = list => Array.isArray(list) && list.length<=100 && list.every(k=>typeof k==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(k)) && new Set(list).size===list.length;

  function voteInPoll(client,entry,{id,pollId,options,previous}) {
    if(typeof pollId!=='string' || !validKeys(options) || !validKeys(previous))throw new AppError(400,'Проверь варианты ответа.');
    const work=(entry.voting || Promise.resolve()).then(async()=>{
      const {poll,eligible}=await checkPoll(client,entry,id);
      if(poll.id!==pollId)throw new AppError(409,'Опрос изменился.');
      const selected=poll.choices.filter(opt=>opt.chosen).map(opt=>opt.key);
      if(sameKeys(selected,options))return {poll};
      if(!sameKeys(selected,previous))throw new AppError(409,'Голос уже изменён на другом устройстве.');
      if(!eligible || (poll.voted && poll.locked))throw new AppError(403,'Голосование недоступно.');
      if((!poll.multiple && options.length>1) || options.some(key=>!poll.choices.some(opt=>opt.key===key)))throw new AppError(400,'Проверь варианты ответа.');
      await client.invoke(new Api.messages.SendVote({peer:entry.peer,msgId:id,options:options.map(key=>Buffer.from(key,'base64'))}));
      return {poll:(await checkPoll(client,entry,id)).poll};
    });
    entry.voting=work.catch(()=>{});return work;
  }
  return {checkPoll,readPollVotes,voteInPoll};
}
