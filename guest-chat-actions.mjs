import {createHash} from 'node:crypto';
import {AppError} from './telegram.mjs';
import {guestEmojis} from './guest-data.mjs';
import {scheduledTime} from './scheduled.mjs';

const now=()=>Math.floor(Date.now()/1000);
const version=value=>createHash('sha256').update(JSON.stringify(value)).digest('base64url');
const conflict=()=>new AppError(409,'Сообщение изменилось. Открой его ещё раз.');
const missing=()=>new AppError(404,'Сообщение больше недоступно.');
const full=()=>new AppError(409,'Сбрось учебные чаты, чтобы освободить место.');
const seedTags=['⭐','👍','❤️','🔥',...[...guestEmojis.keys()].map(id=>'custom:'+id)];
const emoji=key=>guestEmojis.get(key.slice(7))?.emoji || key;
function requireRow(rows,id){
  const row=rows.find(r=>r.id===Number(id));
  if(!row)throw missing();
  return row;
}
function findPage(rows,mode,query,before){
  const filters={
    recent:()=>true,pins:m=>m.pinned,photos:m=>['photo','round','video'].includes(m.visual?.kind),
    gifs:m=>m.visual?.kind==='gif',polls:m=>m.poll,files:m=>m.attachment?.kind==='file',music:m=>m.attachment?.kind==='music',
    voice:m=>m.audio,links:m=>/https?:\/\//i.test(m.text),search:m=>m.text.toLowerCase().includes(query.toLowerCase()),
    mentions:m=>m.mentioned,reactions:m=>m.unreadReaction,pollVotes:m=>m.poll?.unreadVotes,
  };
  if(!Object.hasOwn(filters,mode))throw new AppError(400,'Выбери раздел поиска.');
  const found=rows.filter(r=>(!before || r.id<before) && filters[mode](r)).reverse();
  return {messages:found.slice(0,25),next:found.length>25?found[24].id:null};
}
function deliver(w,key,item){
  const rows=w.messages.get(item.chatId);
  if(rows.length>=100)throw full();
  rows.push({...item.message,id:w.nextId(item.chatId),date:now()});
  w.scheduled.delete(key);w.revision++;
}
export function deliverDue(w){
  for(const [key,item] of w.scheduled)if(item.date<=now() && w.messages.get(item.chatId).length<100)deliver(w,key,item);
}
function tagAction(w,rows,data,id,source){
  const row=id?requireRow(rows,id):null;
  if(data){
    if(!seedTags.includes(data.key))throw new AppError(400,'Выбери метку из списка.');
    if(data.action==='rename'){
      if(typeof data.title!=='string' || [...data.title].length>12)throw new AppError(400,'Название метки может содержать до 12 символов.');
      if((w.tagTitles.get(data.key) || '')!==data.previousTitle)throw conflict();
      w.tagTitles.set(data.key,data.title.trim());w.revision++;return {};
    }
    if(data.action!=='toggle' || !row || typeof data.selected!=='boolean')throw conflict();
    const previous=(row.reactions || []).map(r=>r.key);
    if(previous.includes(data.key)!==data.selected){
      if(JSON.stringify(previous)!==JSON.stringify(data.previous))throw conflict();
      row.reactions=(row.reactions || []).filter(r=>r.key!==data.key);
      if(data.selected)row.reactions.push({key:data.key,label:emoji(data.key),chosen:true,count:1});
      row.asTags=true;w.revision++;
    }
    return {summary:row.reactions || [],asTags:true};
  }
  const visible=source?rows.filter(r=>(r.savedSource || '86')===source):rows;
  return {premium:true,id:row?.id,legacy:false,previous:(row?.reactions || []).map(r=>r.key),
    options:seedTags.map(key=>({key,emoji:emoji(key),title:w.tagTitles.get(key) || '',count:visible.filter(r=>r.reactions?.some(t=>t.key===key)).length}))};
}
export async function guestChatAction({w,chat,rows,topicId,op,post,params,body,lang}){
  const id=params.get('id');
  if(op==='find' && !post)return findPage(rows,params.get('mode'),params.get('q') || '',Number(params.get('before')));
  if(op==='album' && !post){
    const selected=requireRow(rows,id);
    return {messages:rows.filter(r=>selected.albumId?r.albumId===selected.albumId:r.id===selected.id)};
  }
  if(op==='pin'){
    if(post){
      const input=await body();
      if(!chat.canPin || typeof input.pin!=='boolean')throw new AppError(403,'Закрепление недоступно в этом чате.');
      requireRow(rows,input.id).pinned=input.pin;w.pinRevision=++w.revision;return {};
    }
    const pins=rows.filter(r=>r.pinned),before=Number(params.get('before'));
    const message=pins.findLast(r=>!before || r.id<before) || pins.at(-1);
    return {message:message || null,count:pins.length,position:message?pins.indexOf(message)+1:null,approximate:false};
  }
  if(op==='edit'){
    const data=post?await body():{},row=requireRow(rows,post?data.id:id);
    if(!row.editKind || !(row.out || chat.kind==='saved'))throw new AppError(403,'Это сообщение нельзя изменить.');
    const stamp=version([row.id,row.text,row.editDate]);
    if(!post)return {id:row.id,text:row.text,kind:row.editKind,version:stamp};
    if(data.version!==stamp && data.text!==row.text)throw conflict();
    if(typeof data.text!=='string' || data.text.length>4096 || !data.text.trim() && row.editKind!=='caption')throw new AppError(400,'Проверь текст.');
    if(data.text!==row.text){row.text=data.text;row.entities=[];row.editDate=now();w.revision++;}
    return {message:row};
  }
  if((op==='forward' || op==='delete') && post){
    const data=await body(),ids=data.ids;
    if(!Array.isArray(ids) || !ids.length || ids.length>100 || !ids.every(Number.isSafeInteger))throw missing();
    const key=chat.id+'/forward/'+data.to+'/'+data.requestId;
    if(op==='forward' && w.sent.has(key))return w.sent.get(key);
    const selected=[...new Set(ids)].sort((a,b)=>a-b).map(id=>requireRow(rows,id));
    if(op==='delete'){
      if(data.forEveryone && !chat.canDeleteOthers && !['saved','user','bot'].includes(chat.kind) && selected.some(r=>!r.out))throw new AppError(403,'Нет прав на это сообщение.');
      const timeline=w.messages.get(chat.id);
      for(let i=timeline.length-1;i>=0;i--)if(ids.includes(timeline[i].id))timeline.splice(i,1);w.revision++;return {};
    }
    const target=w.chats.find(c=>c.id===data.to),dest=w.messages.get(data.to);
    if(!target?.canSend || !data.requestId)throw new AppError(400,'Выбери адресата.');
    const toTopic=data.toTopic || (target.forum?1:null);
    if(toTopic && (!target.forum || !w.topics.some(t=>t.id===toTopic && !t.closed)))throw new AppError(409,'Тема недоступна.');
    if(dest.length+selected.length>100)throw full();
    const copies=selected.map(source=>{
      const {replyId,quoteText,quoteAuthor,forwardPeer,forwardName,savedOrigin,forwardAction,savedSource,originalId,topicId:sourceTopic,...copy}=structuredClone(source);
      return {...copy,id:w.nextId(target.id),date:now(),...(toTopic && {topicId:toTopic}),sender:w.account.name,out:true,pinned:false,asTags:false,reactions:[],buttons:[],keyboard:null,
        text:data.hideCaption && source.visual?'':source.text,forwarded:!data.hideAuthor,
        ...(!data.hideAuthor && {forwardName:source.forwardName || source.sender || chat.name,forwardPeer:chat.id,forwardAction:'post',originalId:source.id}),
        ...(target.kind==='saved' && {savedSource:chat.id,savedOrigin:!data.hideAuthor})};
    });
    dest.push(...copies);w.revision++;
    const result={count:copies.length,firstMessageId:copies[0].id};
    w.sent.set(key,result);return result;
  }
  if(op==='forward-origin' && !post){
    const row=requireRow(rows,id),peer=w.chats.find(c=>c.id===row.forwardPeer);
    if(!peer)throw missing();
    return {peer,context:{messages:w.messages.get(peer.id),target:requireRow(w.messages.get(peer.id),row.originalId).id}};
  }
  if(op==='notifications'){
    if(post){
      const {until,expected}=await body();
      if(!Number.isSafeInteger(until) || until<0 || until>2147483647)throw new AppError(400,'Проверь срок.');
      if((chat.muteUntil ?? null)!==expected && chat.muteUntil!==until)throw conflict();
      chat.muteUntil=until;w.revision++;
    }
    chat.muted=(chat.muteUntil || 0)>now();
    return {local:chat.muteUntil ?? null,until:chat.muteUntil || 0,muted:chat.muted,topic:false};
  }
  if(op==='organize' && post){
    const {action}=await body();
    if(['archive','unarchive'].includes(action) && chat.kind!=='saved')chat.archived=action==='archive';
    else if(['read','unread','clearMark'].includes(action)){chat.unreadMark=action==='unread';if(action==='read')chat.unread=0;}
    else throw new AppError(400,'Выбери действие для чата.');
    w.revision++;return {ok:true};
  }
  if(op==='unread' && !post){
    const unread=rows.filter(r=>r.id>Number(params.get('after') || 0));
    return {messages:unread.slice(0,40),next:unread.length>40?unread[39].id:null};
  }
  if(op==='article' && !post){
    const row=requireRow(rows,id);
    if(!row.article)throw missing();
    return {...row,text:w.article,article:{...row.article,shortened:false}};
  }
  if(op==='post-summary' && post){
    const data=await body(),row=requireRow(rows,data.id);
    if(!row.canSummarize)throw missing();
    return {id:row.id,editDate:null,text:({en:'Workshop registration closes at noon on Friday.',ru:'Запись на мастерскую заканчивается в пятницу в полдень.',fr:'Les inscriptions à l’atelier se terminent vendredi à midi.'})[data.language] || row.text};
  }
  if(op==='message-link' && !post && chat.messageLinks){
    const row=requireRow(rows,id);
    return {guestTarget:{chat:chat.username,message:row.id,...(row.topicId && {topic:row.topicId})}};
  }
  if(op==='scheduled'){
    const list=[...w.scheduled.values()].filter(item=>item.chatId===chat.id && (!topicId || item.message.topicId===topicId));
    const describe=({date,message})=>({id:message.id,date,text:message.text,attachment:false,canChange:true,version:version([date,message.id,message.text])});
    if(!post)return {messages:list.map(describe).sort((a,b)=>a.date-b.date)};
    const data=await body(),key=data.id+'@'+chat.id,item=w.scheduled.get(key);
    if(!item || topicId && item.message.topicId!==topicId || data.version!==describe(item).version)throw conflict();
    if(data.action==='cancel')w.scheduled.delete(key);
    else if(data.action==='move')item.date=scheduledTime(data.date);
    else if(data.action==='now')deliver(w,key,item);
    else throw conflict();
    w.revision++;return {ok:true};
  }
  if(chat.kind==='saved'){
    if(op==='saved-tags'){
      const data=post?await body():null;
      return tagAction(w,rows,data,data?.id || id,params.get('source'));
    }
    if(op==='saved-sources' && !post){
      const sources=new Map();
      for(const row of rows){
        const source=w.chats.find(c=>c.id===(row.savedSource || chat.id));
        sources.set(source.id,{id:source.id,name:source.name,kind:source.kind,own:source.id===chat.id,latest:row});
      }
      return {sources:[...sources.values()].reverse(),next:null};
    }
    if(op==='saved-history' && !post){
      const source=params.get('source'),q=params.get('q')?.toLowerCase() || '',tags=params.getAll('tag');
      return {messages:rows.filter(r=>(!source || (r.savedSource || chat.id)===source) && r.text.toLowerCase().includes(q) &&
        tags.every(key=>r.reactions?.some(t=>t.key===key)) && (!params.get('before') || r.id<Number(params.get('before')))).reverse(),next:null};
    }
  }
  if(op==='poll'){
    const data=post?await body():{},poll=requireRow(rows,post?data.id:id).poll;
    if(!poll)throw missing();
    if(!post)return {poll,eligible:true};
    if(params.get('view')==='read')return {};
    if(data.pollId!==poll.id || !Array.isArray(data.options) || data.options.length>1 || data.options.some(k=>!poll.choices.some(c=>c.key===k)))throw conflict();
    const selected=poll.choices.filter(c=>c.chosen).map(c=>c.key);
    if(JSON.stringify(selected)!==JSON.stringify(data.options) && JSON.stringify(selected)!==JSON.stringify(data.previous))throw conflict();
    poll.voted=!!data.options.length;poll.total=data.options.length;
    for(const c of poll.choices){c.chosen=data.options.includes(c.key);c.votes=Number(c.chosen);c.percent=c.votes*100;}
    w.revision++;return {poll};
  }
  if(op==='common-groups' && !post)return {chats:chat.kind==='user'?[w.chats[0]]:[],next:null};
  if(op==='profile-photos' && !post)return {photos:[],next:null};
  if(op==='mention-candidates' && !post){
    const q=(params.get('q') || '').toLowerCase();
    return {choices:w.chats.filter(c=>c.kind==='user' && (c.name+' '+c.username).toLowerCase().includes(q)).map(({id,name,username})=>({id,name,username})),next:null};
  }
  if(op==='mention' && !post){
    const peer=w.chats.find(c=>c.id===params.get('user') && c.kind==='user');
    if(!peer)throw missing();
    return {peer,profile:peer};
  }
  if(op==='business-replies' && chat.kind==='user'){
    const text={ru:'Принято, пришлю чертёж к пяти.',en:'Got it. I will send the drawing by five.',fr:'Entendu, je vous enverrai le dessin à dix-sept heures.'}[lang];
    const preview={id:1,text,kind:''},template={id:1,name:'handoff',count:1,latest:preview};
    if(!post)return id?{...template,messages:[preview],insert:text,version:version(text)}:{shortcuts:[template]};
    const data=await body(),key=chat.id+'/template/'+data.requestId;
    if(data.id!==1 || !data.requestId || data.version!==version(text))throw conflict();
    if(!w.sent.has(key)){
      if(rows.length>=100)throw full();
      rows.push({id:w.nextId(chat.id),date:now(),text,out:true,sender:w.account.name,buttons:[],entities:[],editKind:'text',canReact:true});
      w.sent.set(key,true);w.revision++;
    }
    return {count:1};
  }
}

