import {randomUUID} from 'node:crypto';
import {digestCounts} from './digest.mjs';
import {catchUpOptions,catchUpWindow,commonSkipReason,sameSummaryCoverage,summarizeWindow,summaryCoverage} from './catch-up-summary.mjs';
import {chatSummarySource} from './catch-up-chat.mjs';
import {digestAttestation} from './src/catch-up-ranges.js';
import {AppError} from './telegram.mjs';

const pending=new WeakMap();
const stale=()=>new AppError(409,'Подборка или период изменились. Подтверди дайджест заново.');
const statusForError=error=>error.status===403?'restricted':'unavailable';

async function canInclude(source,rows,row){
  let reason;
  if(source.restriction)reason=await source.restriction(rows);
  else if(!await source.authorize(rows))reason='AI-анализ недоступен';
  if(!reason)return true;
  Object.assign(row,{status:'restricted',reason});
  return false;
}

export async function digestReport({session,digest,listId,input,signal,onAttempt,resolveEntry,credentials,ask,plan,requiredAttestation=digestAttestation,
  getCounts=digestCounts,sourceFor=chatSummarySource}){
  const owner=session.ownerId,account=session.account,client=session.authorized();
  const options=catchUpOptions(input),list=digest.visible(owner,listId),peers=digest.peers(owner,listId);
  const now=Math.floor(Date.now()/1000);
  const binding=JSON.stringify([owner,listId,list.revision,options.minutes,options.language,options.zone,options.detail]);
  if(!peers.length)throw new AppError(400,'Сначала добавь в подборку хотя бы один чат.');
  function check(){
    signal?.throwIfAborted();
    if(!account || session.account!==account || session.ownerId!==owner || digest.state(owner,listId)?.revision!==list.revision)throw stale();
    return true;
  }
  check();
  const submitted=input.confirmation!==undefined || input.attestation!==undefined;
  const ticket=submitted?pending.get(session):{id:randomUUID(),account,binding,until:now-1,expires:now+600};
  if(submitted){
    if(!ticket || ticket.account!==account || ticket.binding!==binding || ticket.id!==input.confirmation ||
       input.attestation!==requiredAttestation || now>=ticket.expires)throw stale();
    pending.delete(session);
  }else pending.set(session,ticket);
  const sources=new Map(),rows=[];
  for(const peer of peers){
    const row={id:peer.id,title:peer.title};
    rows.push(row);
    // Only chats displayed as eligible on the confirmation screen may enter inference.
    const reviewed=ticket.rows?.get(peer.id);
    if(reviewed && ['restricted','unavailable'].includes(reviewed.status)){Object.assign(row,reviewed);continue;}
    try{
      const entry=await resolveEntry(peer.id);
      row.kind=entry.row.kind;
      const source=sourceFor({session,entry,signal,checkAccount:check,purpose:'openrouter-digest'});
      if(await canInclude(source,[],row))sources.set(peer.id,source);
    }catch(error){check();row.status=statusForError(error);}
    check();
  }
  const interval={from:ticket.until-options.minutes*60,until:ticket.until};
  const groups=[],messages=[];
  for(const row of rows){
    const source=sources.get(row.id);
    if(!source)continue;
    try{
      const window=await catchUpWindow(options.minutes,source.read,ticket.until,signal,{countsOnly:!submitted});
      check();
      const included=window.rows.filter(m=>m.text || m.audio?.text);
      Object.assign(row,summaryCoverage(window.rows),{partial:window.partial});
      if(!included.length){row.status=row.count?'noText':'empty';continue;}
      if(!await canInclude(source,included,row))continue;
      row.status='included';
      if(!submitted)continue;
      const discussion=groups.length+1;
      groups.push({row,source,included,discussion});
      // Message IDs and reply IDs are local to their peer. Only relative IDs and speaker aliases leave this process.
      for(const message of window.rows)messages.push({...message,discussion,id:discussion+'/'+message.id,
        replyId:message.replyId?discussion+'/'+message.replyId:undefined,
        author:message.author && (message.author===String(owner)?String(owner):discussion+'/'+message.author)});
    }catch(error){check();row.status=statusForError(error);}
  }
  check();
  const visited=rows.filter(r=>['included','empty','noText'].includes(r.status));
  const channel=visited.length>0 && visited.every(row=>row.kind==='channel');
  const sum=key=>visited.reduce((n,r)=>n+(r[key] || 0),0);
  const base={...interval,rows,count:sum('count'),included:sum('included'),missingVoice:sum('missingVoice'),
    skipped:sum('skipped'),...commonSkipReason(visited.filter(row=>row.skipped)),partial:visited.some(r=>r.partial),...(channel && {channel:true})};

  if(submitted?pending.has(session):pending.get(session)!==ticket)throw stale();
  const changed=submitted && rows.some(row=>{
    const prior=ticket.rows.get(row.id);
    return prior.status!==row.status || !sameSummaryCoverage(prior,row);
  });
  if(base.included && (!submitted || changed)){
    const next={...ticket,id:submitted?randomUUID():ticket.id,expires:Math.floor(Date.now()/1000)+600,
      rows:new Map(rows.map(row=>[row.id,{...row}]))};
    pending.set(session,next);
    return {...base,status:'confirm',confirmation:next.id,...(changed && {changed:true})};
  }
  if(!submitted)pending.delete(session);
  let counts;
  try{counts=new Map((await getCounts(client,peers)).map(row=>[row.id,row]));}
  catch{check();counts=new Map();}
  check();
  base.countsAt=Math.floor(Date.now()/1000);
  for(const row of rows){
    const counters=counts.get(row.id);
    if(!counters || counters.unavailable)row.countsUnavailable=true;
    else Object.assign(row,{unread:counters.unread,mentions:counters.mentions,reactions:counters.reactions,marked:counters.marked});
  }
  if(!groups.length)return {...base,status:'noSources'};
  const discussions=groups.map(({row,discussion})=>({chat:discussion,title:row.title.slice(0,128),
    ...(!row.countsUnavailable && {unread:row.unread,mentions:row.mentions,reactions:row.reactions})}));
  const authorize=async()=>{
    check();
    for(const {source,included} of groups)if(!await source.authorize(included))return false;
    return check();
  };
  try{
    const result=await summarizeWindow({window:{rows:messages.sort((a,b)=>b.date-a.date),partial:rows.some(r=>r.partial)},
      ...options,viewer:String(owner),authorize,signal,onAttempt,credentials,ask,plan,discussions,channel});
    check();
    return {...base,status:result.status,summary:result.summary};
  }catch(error){
    check();
    if(error.status===409)throw error;
    return {...base,status:'aiError',error:error.status?error.message:'Не удалось подготовить AI-выжимку. Повтори запрос.',
      ...(error.retryAfter && {retryAfter:error.retryAfter})};
  }
}
