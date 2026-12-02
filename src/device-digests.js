import {Api} from 'teleproto';
import {AppError} from './app-error.js';
import {digestAttestation} from './catch-up-ranges.js';
import {catchUpOptions,commonSkipReason,summaryCoverage} from './preview-summary.js';

const main='main';
const blank={listId:main,name:'',chats:[],revision:0};
const idPattern=/^-?\d{1,20}$/;
const stale=()=>new AppError(409,'Подборка или период изменились. Подтверди дайджест заново.');

function reference(peer){
  if(peer instanceof Api.InputPeerSelf)return ['self'];
  if(peer instanceof Api.InputPeerUser)return ['user',String(peer.userId),String(peer.accessHash)];
  if(peer instanceof Api.InputPeerChat)return ['chat',String(peer.chatId)];
  if(peer instanceof Api.InputPeerChannel)return ['channel',String(peer.channelId),String(peer.accessHash)];
  throw new AppError(400,'Этот диалог недоступен для сводки.');
}

export function digestInputPeer(ref){
  const [kind,id,hash]=ref;
  if(kind==='self')return new Api.InputPeerSelf();
  if(!idPattern.test(id))throw new AppError(400,'Диалог больше недоступен.');
  if(kind==='chat')return new Api.InputPeerChat({chatId:BigInt(id)});
  if(!idPattern.test(hash))throw new AppError(400,'Диалог больше недоступен.');
  if(kind==='user')return new Api.InputPeerUser({userId:BigInt(id),accessHash:BigInt(hash)});
  if(kind==='channel')return new Api.InputPeerChannel({channelId:BigInt(id),accessHash:BigInt(hash)});
  throw new AppError(400,'Диалог больше недоступен.');
}

async function fingerprint(value){
  const bytes=new TextEncoder().encode(JSON.stringify(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join(',');
}

const rowCounts=row=>({unread:row.unread || 0,mentions:row.mentions || 0,reactions:row.unreadReactions || 0,marked:!!row.unreadMark});
const publicList=({listId,name,chats,revision})=>({listId,name,revision,enabled:false,time:'09:00',zone:null,
  chats:chats.map(({id,title})=>({id,title}))});

export function deviceDigests(storage){
  let review;
  const key=owner=>'even-device-digests-v1:'+owner;
  function listsFor(owner){
    const raw=storage.get(key(owner));
    if(!raw)return [blank];
    try {const lists=JSON.parse(raw);return Array.isArray(lists) && lists[0]?.listId===main?lists:[blank];}
    catch{return [blank];}
  }
  function current(lists,id){
    const list=lists.find(item=>item.listId===id);
    if(!list)throw new AppError(404,'Подборка больше недоступна.');
    return list;
  }
  function named(lists,id,value){
    const name=typeof value==='string'?value.trim().replace(/\s+/gu,' ').normalize('NFC'):'';
    if(!name || [...name].length>48 || /[\p{Cc}]/u.test(name))throw new AppError(400,'Введи название длиной от 1 до 48 знаков.');
    if(lists.some(item=>item.listId!==id && item.name.toLowerCase()===name.toLowerCase()))
      throw new AppError(409,'Подборка с таким названием уже есть.');
    return name;
  }
  const expose=(lists,id)=>({...publicList(current(lists,id)),lists:lists.map(publicList),canSchedule:false});
  const save=(owner,lists)=>storage.set(key(owner),JSON.stringify(lists));
  function replace(lists,list){
    return lists.map(item=>item.listId===list.listId?list:item);
  }

  async function report({account,list,input,signal,clock,resolve,loadWindow,summary,provider,isActive}){
    if(!list.chats.length)throw new AppError(400,'Сначала добавь в подборку хотя бы один чат.');
    const options=catchUpOptions(input),owner=account.id;
    const binding=JSON.stringify([owner,list.listId,list.revision,options,provider]);
    const submitted=input.confirmation!==undefined || input.attestation!==undefined;
    const ticket=submitted?review:{id:crypto.randomUUID(),account,binding,anchor:clock()-1,expires:clock()+600};
    if(submitted && (!ticket || ticket.account!==account || ticket.binding!==binding || ticket.id!==input.confirmation ||
      input.attestation!==digestAttestation || ticket.expires<clock()))throw stale();
    if(submitted)review=null;
    const check=()=>{
      signal?.throwIfAborted();
      if(!isActive() || current(listsFor(owner),list.listId).revision!==list.revision)throw stale();
    };
    const rows=[],messages=[],discussions=[],includedSources=[];
    for(const source of list.chats){
      check();
      const row={id:source.id,title:source.title};
      rows.push(row);
      try{
        const chat=await resolve(source);
        Object.assign(row,rowCounts(chat.row),{kind:chat.row.kind});
        if(chat.row.protectedContent){
          Object.assign(row,{status:'restricted',reason:'В этом чате включена защита контента Telegram.'});
          continue;
        }
        const window=await loadWindow(chat,options.minutes,ticket.anchor,signal);
        Object.assign(row,summaryCoverage(window.rows),{partial:window.partial});
        row.status=row.included?'included':row.count?'noText':'empty';
        if(!row.included)continue;
        includedSources.push(source);
        const discussion=discussions.length+1;
        discussions.push({chat:discussion,title:row.title.slice(0,128),...rowCounts(chat.row)});
        for(const message of window.rows)messages.push({...message,discussion,id:discussion+'/'+message.id,
          replyId:message.replyId?discussion+'/'+message.replyId:undefined,
          author:message.author && (message.author===owner?owner:discussion+'/'+message.author)});
      }catch(error){check();if(error.status===409)throw error;row.status='unavailable';}
    }
    check();
    const shown=rows.filter(row=>['included','noText','empty'].includes(row.status));
    const count=field=>shown.reduce((total,row)=>total+(row[field] || 0),0);
    const base={rows,from:ticket.anchor-options.minutes*60,until:ticket.anchor,count:count('count'),included:count('included'),
      missingVoice:count('missingVoice'),skipped:count('skipped'),...commonSkipReason(shown.filter(row=>row.skipped)),
      partial:shown.some(row=>row.partial),countsAt:clock()};
    if(!base.included)return {...base,status:'noSources'};
    const digest=await fingerprint([rows.map(({unread,mentions,reactions,marked,...row})=>row),messages]);
    check();
    if(!submitted || ticket.digest!==digest){
      const next={...ticket,digest,id:submitted?crypto.randomUUID():ticket.id,expires:clock()+600};
      review=next;
      return {...base,status:'confirm',confirmation:next.id,...(provider==='app' && {provider}),
        ...(submitted && {changed:true})};
    }
    const authorize=async()=>{
      check();
      for(const source of includedSources){
        if((await resolve(source)).row.protectedContent)return false;
      }
      check();
      return true;
    };
    const result=await summary({window:{rows:messages.sort((a,b)=>b.date-a.date),partial:base.partial},...options,viewer:owner,
      signal,authorize,discussions,channel:shown.length>0 && shown.every(row=>row.kind==='channel')});
    check();
    return {...base,status:result.status,summary:result.summary};
  }

  return async ({account,input,requested,resolve,find,...context})=>{
    const owner=account.id,listId=input?.listId ?? requested ?? main;
    let lists=listsFor(owner);
    const list=current(lists,listId);
    if(!input)return expose(lists,listId);
    const {action,id}=input;
    if(action==='preview'){
      const rows=await Promise.all(list.chats.map(async source=>{
        try {const chat=await resolve(source);return {id:source.id,title:source.title,...rowCounts(chat.row)};}
        catch{return {id:source.id,title:source.title,unavailable:true};}
      }));
      return {rows};
    }
    if(action==='report')return report({...context,account,list,input,resolve});
    if(action==='create'){
      const id=crypto.randomUUID(),name=named(lists,id,input.name);
      const chat=input.id===undefined?null:find(input.id);
      if(input.id!==undefined && !chat)throw new AppError(404,'Открой чат из списка ещё раз.');
      const chats=chat?[{id:chat.id,title:chat.row.name,ref:reference(chat.input)}]:[];
      lists=[...lists,{listId:id,name,chats,revision:0}];save(owner,lists);return expose(lists,id);
    }
    if(action==='rename'){
      lists=replace(lists,{...list,name:named(lists,listId,input.name),revision:list.revision+1});
    }else if(action==='delete' && listId!==main){
      lists=lists.filter(item=>item.listId!==listId);
    }else if(action==='select' && typeof input.selected==='boolean' && typeof id==='string' && idPattern.test(id)){
      const chats=list.chats.filter(item=>item.id!==id);
      if(input.selected){
        const chat=find(id);
        if(!chat)throw new AppError(404,'Открой чат из списка ещё раз.');
        if(chats.length>=12)throw new AppError(400,'Можно выбрать до 12 чатов.');
        chats.push({id,title:chat.row.name,ref:reference(chat.input)});
      }
      lists=replace(lists,{...list,chats,revision:list.revision+1});
    }else{
      throw new AppError(400,'Действие со сводкой недоступно.');
    }
    save(owner,lists);
    return expose(lists,action==='delete'?main:listId);
  };
}
