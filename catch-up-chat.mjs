import {Api,utils} from 'teleproto';
import {randomUUID} from 'node:crypto';
import {AppError} from './telegram.mjs';
import {findInChat} from './message-tools.mjs';
import {audioNote} from './media.mjs';
import {spoilerPreview} from './src/rich-text.js';
import {catchUpExamplePage,catchUpOptions,catchUpWindow,checkCatchUpConsent,sameSummaryCoverage,summarizeWindow,summaryCoverage} from './catch-up-summary.mjs';
import {catchUpAttestation,channelCatchUpAttestation} from './src/catch-up-ranges.js';

const recordings=new WeakMap();
const pendingReviews=new WeakMap();
const recordingKey=(entry,id,key)=>[entry.row.id,entry.topic || 0,id,key].join(':');

export function rememberCatchUpTranscript(account,entry,message,result){
  if(result.provider!=='telegram' || !result.text?.trim() || result.pending || !account)return;
  const audio=audioNote(message);
  if(!audio || entry.row.protectedContent || message.noforwards || message.ttlPeriod || message.fwdFrom)return;
  let cache=recordings.get(account);
  if(!cache){cache=new Map();recordings.set(account,cache);}
  const key=recordingKey(entry,message.id,audio.key);
  cache.delete(key);
  cache.set(key,{text:result.text,until:Date.now()+30*60000});
  if(cache.size>64)cache.delete(cache.keys().next().value);
}

export function catchUpRow(account,entry,message,includePublisher=false){
  const row={id:message.id,date:message.date,text:''};
  const channel=entry.row.kind==='channel';
  if(!(message instanceof Api.Message) || (channel && (!message.post || !(message.peerId instanceof Api.PeerChannel))))return {...row,historyEvent:true};
  if(message.groupedId)row.albumId=String(message.groupedId);
  if(message.noforwards)return {...row,skipReason:'protected'};
  if(message.media?.ttlSeconds || message.ttlPeriod)return {...row,skipReason:'expiring'};
  if(message.media?.spoiler)return {...row,skipReason:'spoiler'};
  if(message.fwdFrom)return {...row,skipReason:'forwarded'};
  if(message.viaBotId || message.viaBusinessBotId)return {...row,skipReason:'viaBot'};
  if(message.richMessage)return {...row,skipReason:'richMessage'};
  const direct=['user','saved'].includes(entry.row.kind);
  const author=message.fromId?.userId ?? (!message.fromId && direct ? message.out?account.id:entry.row.id : undefined);
  if(author)row.author=String(author);
  else if(channel && includePublisher && (!message.fromId || message.fromId instanceof Api.PeerChannel &&
    String(message.fromId.channelId)===String(message.peerId.channelId)))row.publishedAsChannel=true;
  else return {...row,skipReason:message.fromId instanceof Api.PeerChannel?'chatSender':'unknownAuthor'};
  row.text=spoilerPreview(message.message,message.entities).trim();
  if(!row.text.replaceAll('•••','').trim()){
    if(row.text && message.entities?.some(entity=>entity instanceof Api.MessageEntitySpoiler))row.skipReason='spoiler';
    row.text='';
  }
  if(!message.replyTo?.replyToPeerId)row.replyId=message.replyTo?.replyToMsgId;
  const note=audioNote(message);
  if(note){
    const saved=recordings.get(account)?.get(recordingKey(entry,row.id,note.key));
    row.audio={key:note.key,text:saved?.until>Date.now()?saved.text:''};
  }else if(!row.text && !row.skipReason)row.skipReason='noText';
  return row;
}

async function chatMembers(client,entry,viewer,signal){
  if(entry.row.kind==='saved')return [viewer];
  if(entry.row.kind==='user')return [viewer,entry.row.id];
  if(entry.row.kind!=='group')return null;
  if(entry.peer instanceof Api.InputPeerChat){
    const full=await client.invoke(new Api.messages.GetFullChat({chatId:entry.peer.chatId}));
    const members=full.fullChat?.participants?.participants;
    if(!members?.length || full.chats?.some(chat=>chat.noforwards))return null;
    return members.map(p=>String(p.userId));
  }
  if(!(entry.peer instanceof Api.InputPeerChannel))return null;
  const channel=utils.getInputChannel(entry.peer);
  const full=await client.invoke(new Api.channels.GetFullChannel({channel}));
  const total=full.fullChat?.participantsCount;
  if(!Number.isSafeInteger(total) || total<1 || full.fullChat.participantsHidden || full.chats?.some(chat=>chat.noforwards))return null;
  const people=new Set();
  for(let offset=0;offset<total;){
    signal?.throwIfAborted();
    const page=await client.invoke(new Api.channels.GetParticipants({channel,filter:new Api.ChannelParticipantsRecent({}),offset,limit:200,hash:0n}));
    if(!page.participants?.length || page.count!==total)return null;
    for(const p of page.participants)people.add(String(p.userId));
    offset+=page.participants.length;
  }
  return people.size===total?[...people]:null;
}

export function chatSummarySource({session,entry,signal,checkAccount,purpose='openrouter-catch-up',
  consent=process.env.BOT_DIALOG_CATCH_UP_CONSENTS?checkCatchUpConsent:null}){
  const account=session.account,viewer=String(session.ownerId),client=session.authorized();
  const scope={viewer,chatId:entry.row.id,topicId:entry.topic || 0,purpose};
  const channel=entry.row.kind==='channel';
  const restriction=async rows=>{
    checkAccount();
    const current=session.getBot(scope.chatId,entry.topic);
    if(current.row.protectedContent || current.entity?.noforwards)return 'В этом чате включена защита контента Telegram. Выжимка недоступна.';
    if(!['user','group','saved','channel'].includes(current.row.kind))return 'Для этого типа чата выжимка пока недоступна.';
    if(!consent)return null;
    let members;
    if(rows.length){
      // In a broadcast only the reader and the authors contribute data. Subscriber lists are not part of the request.
      members=channel?[...new Set([viewer,...rows.map(row=>row.author)])]:await chatMembers(client,current,viewer,signal);
    }
    if((!rows.length || members?.includes(viewer)) && checkAccount() && await consent({...scope,members},rows))return null;
    return 'Для этого анализа нет действующего подтверждения согласия.';
  };
  // A post made as the channel has no individual Telegram ID to match against managed receipts.
  const includePublisher=channel && !consent;
  return {restriction,authorize:async rows=>!(await restriction(rows)),
    read:before=>findInChat(client,entry,{mode:'recent',before},message=>catchUpRow(account,entry,message,includePublisher),100)};
}

export async function chatCatchUp({session,entry,input,signal,onAttempt,credentials,requiredAttestation,sourceFor=chatSummarySource,consent=process.env.BOT_DIALOG_CATCH_UP_CONSENTS?checkCatchUpConsent:null,ask}){
  const options=catchUpOptions(input),account=session.account,viewer=String(session.ownerId);
  session.authorized();
  const now=Math.floor(Date.now()/1000);
  function checkAccount(){
    signal?.throwIfAborted();
    if(!account || session.account!==account || viewer!==String(session.ownerId))
      throw new AppError(409,'Аккаунт изменился. Открой настройки заново.');
    return true;
  }
  checkAccount();
  if(!entry){
    if(input.confirmation!==undefined || input.attestation!==undefined)throw new AppError(400,'Неизвестный период');
    const window=await catchUpWindow(options.minutes,()=>catchUpExamplePage(now),now,signal);
    return summarizeWindow({window,...options,viewer,authorize:checkAccount,signal,onAttempt,credentials,ask});
  }
  const {restriction,read}=sourceFor({session,entry,signal,checkAccount,consent});
  const channel=entry.row.kind==='channel';
  const scope={chatId:entry.row.id,topicId:entry.topic || 0};
  if(entry.row.forum && !entry.topic)return {status:'topic'};
  const binding=JSON.stringify([viewer,scope.chatId,scope.topicId,entry.row.kind,options.minutes,options.language,options.zone,options.detail]);
  const submitted=input.confirmation!==undefined || input.attestation!==undefined;
  // Telegram timestamps have one-second precision. Exclude the still-open second.
  const ticket=submitted?pendingReviews.get(session):{id:randomUUID(),binding,account,until:now-1,expires:now+600};
  if(submitted){
    if(!ticket || ticket.binding!==binding || ticket.account!==account || ticket.id!==input.confirmation ||
       input.attestation!==(requiredAttestation ?? (channel?channelCatchUpAttestation:catchUpAttestation)) || now>=ticket.expires)
      throw new AppError(409,'Выбери период и подтверди анализ ещё раз.');
    pendingReviews.delete(session); // Consume before any asynchronous work, including double taps.
  }else{
    pendingReviews.set(session,ticket);
  }
  const reason=await restriction([]);
  function checkReview(){
    checkAccount();
    signal?.throwIfAborted();
    if(submitted?pendingReviews.has(session):pendingReviews.get(session)!==ticket)
      throw new AppError(409,'Выбери период и подтверди анализ ещё раз.');
  }
  checkReview();
  if(reason){
    if(!submitted)pendingReviews.delete(session);
    return {status:'restricted',reason};
  }
  const window=await catchUpWindow(options.minutes,read,ticket.until,signal,{countsOnly:!submitted});
  checkReview();
  const coverage={...summaryCoverage(window.rows),partial:window.partial};
  const interval={from:ticket.until-options.minutes*60,until:ticket.until,...(channel && {channel:true})};
  if(!coverage.included){
    if(!submitted)pendingReviews.delete(session);
    return {...interval,...coverage,status:coverage.count?'noText':'empty'};
  }
  if(!submitted || !sameSummaryCoverage(ticket.coverage,coverage)){
    const blocked=await restriction(window.rows.filter(row=>row.text || row.audio?.text));
    checkReview();
    if(blocked){
      if(!submitted)pendingReviews.delete(session);
      return {status:'restricted',reason:blocked};
    }
    const next={...ticket,id:submitted?randomUUID():ticket.id,coverage,expires:Math.floor(Date.now()/1000)+600};
    pendingReviews.set(session,next);
    return {...interval,...coverage,status:'confirm',confirmation:next.id,...(submitted && {changed:true})};
  }
  const authorize=async rows=>{
    const reason=await restriction(rows);
    if(reason)throw new AppError(403,reason);
    return true;
  };
  return summarizeWindow({window,...options,viewer,authorize,signal,onAttempt,credentials,ask,channel});
}
