import {randomUUID} from 'node:crypto';
import {assistantCommand,deliverGuestEvents,guestAssistantSettings} from './guest-assistant.mjs';
import {digestClock,normalizedDigestName} from './digest.mjs';
import {readFile} from 'node:fs/promises';
import {AppError} from './telegram.mjs';
import {chatCatchUp} from './catch-up-chat.mjs';
import {digestReport} from './digest-report.mjs';
import {transcribe,transcribeAudio,wav} from './dictation.mjs';
import {guestAttestation} from './src/catch-up-ranges.js';
import {guestSticker,guestStickerLibrary,favoriteGuestSticker} from './guest-stickers.mjs';
import {guestChatAction,deliverDue} from './guest-chat-actions.mjs';
import {askAssistant} from './openrouter.mjs';
import {scheduledTime} from './scheduled.mjs';
import {guestUpload,guestMediaAsset,guestGifVisual,guestGifAsset} from './guest-attachments.mjs';
import {guestWorld,guestEmojis,guestEmojiPacks,guestEmojiAsset} from './guest-data.mjs';
import {telegramChatLink} from './src/telegram-links.js';
import {deviceSummaryLimit,deviceSummaryPath,validateSummaryPayload} from './src/device-summary-relay.js';
import {catchUpOptions,summarizeWindow} from './src/preview-summary.js';
import {planSummary,requestCatchUpText} from './openrouter.mjs';
import {guideUrl,workshopBot,workshopLanguage,workshopProfile,openGuestWorkshop,appendWorkshopReply} from './guest-workshop.mjs';

const unavailable=()=>new AppError(400,'Действие недоступно для этого учебного сообщения.');
const missing=()=>new AppError(404,'Сообщение больше недоступно.');
const resources=new URL('./guest-media/',import.meta.url);
function binary(res,type,bytes){
  res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(bytes);
}

export function createGuestDemo({providers,json,readBody,readGlassesAudio,sendSummary,ask,askGuestAssistant=askAssistant}){
  const visitors=new Map(),starts=new Map();
  function admit(address){
    // Only use the actual network peer. Public ingress can enforce its own per-client limit.
    const now=Date.now(),window=starts.get(address);
    if(window && window.until>now){
      if(window.count>=6){
        const error=new AppError(429,'Подожди минуту перед созданием следующей гостевой сессии.');
        error.retryAfter=Math.ceil((window.until-now)/1000);throw error;
      }
      window.count++;
    }else starts.set(address,{count:1,until:now+60000});
  }
  function prune(){
    for(const [key,window] of starts)if(window.until<=Date.now())starts.delete(key);
    for(const [key,w] of visitors)if(!w.working && !w.uploading && !w.openingWorkshop && Date.now()-w.seen>2*3600000){visitors.delete(key);void w.reader?.close().catch(()=>{});}
  }
  const cleanup=setInterval(()=>{prune();providers.pruneGuests();},60000);cleanup.unref();
  function world(owner,lang){
    prune();
    if(!visitors.has(owner)){
      if(visitors.size>=64)throw new AppError(429,'Все гостевые места заняты. Попробуй позже.');
      visitors.set(owner,guestWorld(owner,lang));
    }
    const w=visitors.get(owner);w.seen=Date.now();return w;
  }
  return async function guest(req,res,url){
    const path=url.pathname.slice('/api/guest'.length),post=req.method==='POST',get=req.method==='GET',params=url.searchParams;
    if(!get && !post)throw unavailable();
    const start=path==='/session' && post;
    const token=req.headers.authorization?.replace(/^Bearer /,'');
    if(start)await readBody(req,1024);
    const lang=workshopLanguage(req.headers['accept-language']);
    const identity=providers.guestSession(token,start,()=>admit(req.socket.remoteAddress)),owner=identity.owner,w=world(owner,lang);
    deliverDue(w);deliverGuestEvents(w);
    const reply=data=>json(res,200,data);
    const signalController=new AbortController();
    res.once('close',()=>signalController.abort());
    const signal=signalController.signal;
    async function paid(run){
      if(w.working)throw new AppError(409,'Предыдущий запрос ещё обрабатывается.');
      w.working=true;
      try{return await run();}
      catch(error){
        if(error instanceof AppError || signal.aborted)throw error;
        const known=/^(Для диктовки |Не удалось прочитать аудиозапись|Ключ приложения для распознавания речи |Сервис распознавания |Слишком много запросов на распознавание|На счёте сервиса распознавания )/;
        throw new AppError(502,known.test(error.message)?error.message:'Сервис распознавания временно недоступен.');
      }finally{w.working=false;}
    }
    if(start)return reply({stage:'ready',guest:true,guestWorkshop:true,guestMediaLab:true,liveChanges:true,account:w.account,chatDirectory:true,bots:[],token:identity.token,deepgramMode:'always'});
    if(path==='/leave' && post){
      await readBody(req,1024);
      if(w.working || w.uploading || w.openingWorkshop)throw new AppError(409,'Предыдущий запрос ещё обрабатывается.');
      const result={token:providers.leaveGuest(token)};
      const reader=w.reader;w.reader=null;await reader?.close();
      return reply(result);
    }
    if(path==='/reset' && post){
      if(w.working || w.uploading || w.openingWorkshop)throw new AppError(409,'Предыдущий запрос ещё обрабатывается.');
      visitors.delete(owner);
      const reader=w.reader;w.reader=null;await reader?.close();
      return reply({});
    }
    if(path==='/browser' && post){
      const {id,action,...input}=await readBody(req);
      const reader=w.reader;
      if(!reader || reader.id!==id)throw new AppError(409,'Это окно уже закрыто.');
      return reply(await reader.act(action,input));
    }
    if(path==='/assistant' || path.startsWith('/assistant/'))return reply(await guestAssistantSettings(w,path,post,req,params,()=>readBody(req,4096)));
    if(path==='/providers'){
      if(post){
        const data=await readBody(req,4096);
        providers.guestSession(token);
        if(w.working)throw new AppError(409,'Предыдущий запрос ещё обрабатывается.');
        if(data?.action!=='settings')throw unavailable();
        providers.update(owner,data.service==='deepgram'?{...data,mode:'always'}:data);
      }
      const settings=providers.settings(owner);settings.deepgram.mode='always';return reply(settings);
    }
    if(path==='/service-notices' && get)return reply({instance:w.instance,revision:1,items:Number(params.get('after'))>=1?[]:[w.notice]});
    if(path==='/communities/-90' && get)return reply({community:w.entry('-90').row,about:'Studio North',members:w.chats.filter(c=>c.communityId==='-90').map(c=>({...c,readable:true}))});
    if(path==='/changes' && get)return reply({instance:w.instance,revision:String(w.revision),noticeRevision:1,pinRevision:w.pinRevision || 0,stickerRevision:w.stickerRevision || 0,gifRevision:w.gifRevision || 0});
    if(path==='/chats' && get){
      const folder=params.get('folder')==='archive'?'archive':'all';
      const q=(params.get('q') || '').toLowerCase();
      return reply({chats:w.chats.filter(c=>(!params.has('recipients') || c.canSend) && !!c.archived===(folder==='archive') && c.name.toLowerCase().includes(q)).map(c=>{
        const last=w.messages.get(c.id).at(-1);return {...c,preview:last?.text || '',date:last?.date || 0,topMessage:last?.id || 0};
      }),folder,folders:[{id:'all',title:'Studio North'},...(w.chats.some(c=>c.archived)?[{id:'archive',title:{en:'Archive',fr:'Archives',ru:'Архив'}[lang]}]:[])],more:false});
    }
    if(path==='/chats/resolve' && post){
      const {username:raw}=await readBody(req);
      const username=String(raw || '').trim().replace(/^@/,'').toLowerCase();
      const chat=username==='studio_assistant'?w.entry('88').row:w.chats.find(c=>c.id===username || c.username===username || c.name.toLowerCase().replaceAll(' ','_')===username);
      if(!chat)throw missing();return reply(chat);
    }
    if(path==='/catch-up/example' && post){
      const input=await readBody(req,1024);
      return paid(()=>sendSummary(req,res,(signal,onAttempt)=>chatCatchUp({session:w.session,entry:null,input,signal,onAttempt,credentials:providers.summaryCredentials(owner),ask})));
    }
    if(url.pathname===deviceSummaryPath && post){
      const input=await readBody(req,deviceSummaryLimit);
      const options=catchUpOptions(input),payload=validateSummaryPayload(input);
      return paid(()=>sendSummary(req,res,(signal,onAttempt)=>summarizeWindow({...options,...payload,
        signal,onAttempt,credentials:providers.summaryCredentials(owner),authorize:()=>true,
        ask:ask || requestCatchUpText,plan:planSummary})));
    }
    if(path==='/digest'){
      const data=post?await readBody(req,4096):{};
      const listId=data.listId ?? params.get('listId') ?? 'main';
      let config=w.lists.get(listId);
      if(!config)throw new AppError(404,'Подборка больше недоступна.');
      if(data.action==='report')return paid(()=>sendSummary(req,res,(signal,onAttempt)=>digestReport({
        session:w.session,digest:w.digest,listId,input:data,signal,onAttempt,resolveEntry:w.entry,
        sourceFor:w.sourceFor,getCounts:w.counters,requiredAttestation:guestAttestation,credentials:providers.summaryCredentials(owner),ask})));
      if(data.action==='preview')return reply({rows:w.counters(null,config.chats)});
      if(post){
        const chat=data.id===undefined?undefined:w.chats.find(c=>c.id===data.id);
        if(data.id!==undefined && !chat)throw missing();
        if(data.action==='create' || data.action==='rename'){
          const name=normalizedDigestName(data.name);
          if([...w.lists.values()].some(list=>(data.action==='create' || list!==config) && list.name.toLowerCase()===name.toLowerCase()))
            throw new AppError(409,'Подборка с таким названием уже есть.');
          if(data.action==='create'){
            if(w.lists.size>=12)throw new AppError(409,'Сбрось учебные чаты, чтобы освободить место.');
            config={...config,listId:randomUUID(),name,revision:1,chats:chat?[{id:chat.id,title:chat.name}]:[]};
            w.lists.set(config.listId,config);
          }else if(config.name!==name){config.name=name;config.revision++;}
        }else if(data.action==='delete'){
          if(listId==='main')throw new AppError(400,'Основную подборку можно переименовать.');
          w.lists.delete(listId);config=w.lists.get('main');
        }else if(data.action==='select' && chat && typeof data.selected==='boolean'){
          if(config.chats.some(c=>c.id===chat.id)!==data.selected){
            config.chats=config.chats.filter(c=>c.id!==chat.id);
            if(data.selected)config.chats.push({id:chat.id,title:chat.name});
            config.revision++;
          }
        }else if(data.action==='schedule' && typeof data.enabled==='boolean'){
          if(data.enabled && (!w.assistant.linked || !config.chats.length))throw new AppError(409,'Подключи ассистента и выбери чаты.');
          if(!['ru','en','fr'].includes(data.language))throw unavailable();
          const {day,due}=digestClock(data.time,data.zone);
          Object.assign(config,{enabled:data.enabled,time:data.time,zone:data.zone,language:data.language,lastDay:due?day:config.lastDay});config.revision++;
        }else throw unavailable();
      }
      return reply({...config,lists:[...w.lists.values()],canSchedule:w.assistant.linked});
    }
    if(path==='/stickers' && get)return reply(guestStickerLibrary(w.stickers,params.get('pack')));
    if(path==='/stickers/favorite' && post){const result=favoriteGuestSticker(w.stickers,await readBody(req));w.stickerRevision=++w.revision;return reply(result);}
    const stickerAsset=/^\/stickers\/(\d+)\/(content|thumb)$/.exec(path);
    if(stickerAsset && get){
      const asset=guestSticker(stickerAsset[1]);
      return stickerAsset[2]==='thumb'?binary(res,'image/svg+xml',asset.thumb):binary(res,'application/vnd.even.tgs+json',asset.body);
    }
    const emojiAsset=/^\/emoji\/(\d+)$/.exec(path);
    if(emojiAsset && get && guestEmojis.has(emojiAsset[1]))return binary(res,'application/vnd.even.tgs+json',guestEmojiAsset(emojiAsset[1]));
    if(path==='/gifs' && get)return reply({gifs:[...w.gifIds].map(id=>({...guestGifVisual(id),id,path:'/api/gifs/'+id+'/content'}))});
    const savedGif=/^\/gifs\/(\d+)\/content$/.exec(path);
    if(savedGif && get && w.gifIds.has(savedGif[1])){
      const asset=await guestGifAsset(w,savedGif[1]);return binary(res,asset.type,asset.bytes);
    }
    const match=/^\/chats\/(-?\d+)\/(.+)$/.exec(path),chat=match && w.chats.find(c=>c.id===match[1]);
    const op=match?.[2];
    if((path==='/dictate' || chat && op==='dictate') && post)return paid(async()=>{
      const pcm=await readGlassesAudio(req);
      return reply(await transcribe(pcm,req.headers['x-even-speech-language'] || 'auto',signal,params.get('fragment')==='1',providers.credentials(owner,'deepgram','dictation')));
    });
    if(!chat)throw unavailable();
    const allRows=w.messages.get(chat.id),topicId=params.has('topic')?Number(params.get('topic')):null;
    const topic=chat.forum && w.topics.find(t=>t.id===topicId);
    if(params.has('topic') && !topic)throw new AppError(404,'Тема больше недоступна.');
    if(topic?.closed && post && ['send','sticker','gif','voice','attachment','album','edit'].includes(op))throw new AppError(409,'Тема закрыта.');
    const rows=topic?allRows.filter(r=>r.topicId===topicId):allRows,find=id=>rows.find(row=>row.id===Number(id));
    const scope=topic?chat.id+'/'+topic.id:chat.id;
    if(op==='topics' && chat.forum){
      if(post){
        const data=await readBody(req),item=w.topics.find(t=>t.id===data.id);
        if(!item || typeof data.closed!=='boolean' || data.previousName!==item.name)throw missing();
        item.closed=data.closed;w.revision++;return reply({topic:item});
      }
      const topics=w.topics.map(t=>{
        const recent=allRows.findLast(r=>r.topicId===t.id);
        return {...t,date:recent?.date,preview:recent?.text,topMessage:recent?.id};
      });
      if(params.has('id'))return reply({topic:topics.find(t=>t.id===Number(params.get('id'))) || null});
      return reply({topics:topics.filter(t=>(!params.has('unread') || t.unread) && t.name.toLowerCase().includes((params.get('q') || '').toLowerCase())),next:null});
    }
    if(chat.id===workshopBot.id && post && ['mainapp','press'].includes(op)){
      const data=await readBody(req,4096);
      if(op==='press'){
        const btn=find(data.messageId)?.buttons?.[data.row]?.[data.column];
        if(!btn || !['schedule','ticket','workshop'].includes(btn.id) || btn.id!==data.id)throw missing();
        if(btn.kind==='reply'){
          if(rows.length>98)throw new AppError(409,'Сбрось учебные чаты, чтобы освободить место.');
          rows.push({id:w.nextId(chat.id),text:btn.text,date:Math.floor(Date.now()/1000),out:true,sender:w.account.name,entities:[],buttons:[],editKind:'text',canReact:true});
          appendWorkshopReply(w,lang,btn.id);return reply({});
        }
        if(btn.kind==='callback'){appendWorkshopReply(w,lang,btn.id);return reply({});}
      }
      return reply(await openGuestWorkshop(w,lang,visitors));
    }
    if(op==='start-bot' && post && chat.id===workshopBot.id){
      const input=await readBody(req),key=chat.id+'/start/'+input.requestId;
      if(!w.sent.has(key)){appendWorkshopReply(w,lang,'start');w.sent.set(key,true);}
      return reply({});
    }
    if(op==='link' && post){
      const data=await readBody(req);
      if(data.url==='https://studio.example/workshop')return reply(await openGuestWorkshop(w,lang,visitors));
      if(data.url===guideUrl)return reply(await openGuestWorkshop(w,lang,visitors,guideUrl));
      if(typeof data.url==='string'){
        const address=telegramChatLink(data.url),peer=address?.username && w.chats.find(c=>c.username===address.username.toLowerCase());
        if(peer){
          const timeline=w.messages.get(peer.id);
          if(address.post && !timeline.some(m=>m.id===address.post))throw missing();
          return reply({linkedChat:{peer,...(address.profile && {profile:peer}),...(address.start!==null && {start:address.start}),
            ...(address.post && {context:{messages:timeline,target:address.post}})}});
        }
      }
      throw new AppError(400,'В учебном чате открой ссылку на мастерскую Studio.');
    }
    if(op==='save-gif' && post){
      const data=await readBody(req),m=find(data.messageId);
      if(m?.visual?.kind!=='gif' || m.visual.key!==data.id)throw missing();
      w.gifIds.add(data.id);w.gifRevision=++w.revision;return reply({});
    }
    if(op==='catch-up' && post){
      const data=await readBody(req,4096);
      return paid(()=>sendSummary(req,res,(signal,onAttempt)=>chatCatchUp({session:w.session,entry:w.entry(chat.id,topicId),input:data,
        signal,onAttempt,sourceFor:w.sourceFor,requiredAttestation:guestAttestation,credentials:providers.summaryCredentials(owner),ask})));
    }
    if((op==='history' || op==='older') && get){
      const older=op==='older',before=Number(params.get('before'));
      if(older && (!Number.isSafeInteger(before) || before<1))throw missing();
      const limit=older?40:Math.min(100,Math.max(1,Number(params.get('limit')) || 40));
      const available=older?rows.filter(m=>m.id<before):rows,messages=available.slice(-limit);
      return reply({name:chat.name,messages,revision:String(w.revision),more:available.length>messages.length,
        before:messages[0]?.id || 0,readInbox:rows.at(-1)?.id || 0});
    }
    if(op==='around' && get){
      const row=find(params.get('id'));if(!row)throw missing();
      return reply({messages:rows,target:row.id,more:false});
    }
    if(op==='visible' && get){
      const ids=new Set((params.get('ids') || '').split(',').map(Number));
      return reply({messages:rows.filter(row=>ids.has(row.id))});
    }
    if(op==='profile' && get)return reply({...chat,...(chat.communityId && {communityAvailable:true}),...(chat.kind==='user' && {commonChatsCount:1}),digestSelected:[...w.lists.get('main').chats].some(p=>p.id===chat.id),...(chat.id===workshopBot.id?workshopProfile(lang):
      {about:chat.kind==='group'?'Studio project discussion':chat.kind==='channel'?'Studio announcements':chat.name,commands:[]})});
    if(op==='presence' && get)return reply({presence:chat.presence || null});
    if(chat.id==='87' && get && ['avatar','profile-photos'].includes(op)){
      if(op==='profile-photos' && !params.has('key'))return reply({photos:[{key:'current',id:'91',width:256,height:256}],next:null});
      return binary(res,'image/png',await readFile(new URL('./src/brand/pilot-icon.png',import.meta.url)));
    }
    if(['attachment','album'].includes(op) && post)return reply(await guestUpload(w,chat,req,op,params));
    if((op==='avatar' || op==='profile-photos') && get && chat.id==='88' && w.assistant.photo){
      if(op==='avatar' || params.get('key')==='current')return binary(res,'image/jpeg',w.assistant.photo);
      return reply({photos:[{key:'current',id:chat.photo,width:640,height:640}],next:null});
    }
    const local=await guestChatAction({w,chat,rows,topicId,op,post,params,body:()=>readBody(req),lang});
    if(local!==undefined)return reply(local);
    if(op==='avatar' && get){res.writeHead(204);return res.end();}
    if(op==='sponsors'){
      const ad={id:'studio-workshop',title:'Studio workshop',text:{en:'Workshop at the east entrance.',ru:'Мастерская у восточного входа.',fr:'Atelier à l’entrée est.'}[lang],
        button:{en:'Schedule',ru:'Расписание',fr:'Horaires'}[lang],url:'https://studio.example/workshop',entities:[],canReport:true,sponsorInfo:'Studio North · Demo'};
      if(get)return reply({items:chat.kind==='channel' && !w.hideAd && !params.has('post')?[ad]:[],expires:Date.now()+60000});
      const data=await readBody(req);
      if(chat.kind!=='channel' || data.id!==ad.id)throw missing();
      if(data.action==='view'){w.sawAd=true;return reply({});}
      if(data.action==='click')return reply({url:ad.url});
      if(data.action==='report'){
        if(!data.option)return reply({title:ad.title,options:[{id:'hide',label:{en:'Hide',ru:'Скрыть',fr:'Masquer'}[lang]}]});
        if(data.option==='hide'){w.hideAd=true;return reply({hidden:true});}
      }
      throw unavailable();
    }
    if(op==='typing' && post)return reply({});
    if(op==='read' && post){
      const {maxId}=await readBody(req);
      return reply({readInbox:Math.min(Number(maxId) || 0,rows.at(-1)?.id || 0)});
    }
    if(op==='draft'){
      const existing=w.drafts.get(scope) || {text:'',version:'empty',replyId:null,editable:true};
      if(!post)return reply(existing);
      const data=await readBody(req);
      if(typeof data.text!=='string' || data.text.length>4096 || data.replyId && !find(data.replyId))throw missing();
      if(data.version!==undefined && data.version!==existing.version)throw new AppError(409,'Черновик изменился на другом устройстве.');
      const draft={text:data.text,replyId:data.replyId || null,customEmoji:data.customEmoji || [],mentions:data.mentions || [],quote:data.quote,
        version:String(++w.revision),editable:true};
      w.drafts.set(scope,draft);return reply(draft);
    }
    if(op==='emoji-packs' && get){
      const packs=guestEmojiPacks.map(({id,name,items})=>({id,name,count:items.length,coverId:items[0].id}));
      if(params.has('cover')){
        const pack=packs.find(p=>p.id===params.get('cover'));
        if(!pack)throw missing();
        return binary(res,'application/vnd.even.tgs+json',guestEmojiAsset(pack.coverId));
      }
      if(!params.has('id'))return reply({packs});
      const pack=guestEmojiPacks.find(p=>p.id===params.get('id'));
      if(!pack)throw missing();
      return reply({...pack,count:pack.items.length,unrestricted:true});
    }
    if(op==='reaction'){
      const input=post?await readBody(req):{},row=find(post?input.id:params.get('id'));
      if(!row)throw missing();
      const labels={...Object.fromEntries([...guestEmojis].map(([id,e])=>['custom:'+id,e.emoji])),'👍':'👍','❤️':'❤️','🔥':'🔥'};
      const summary=row.reactions || [];
      if(get && params.get('view')==='authors'){
        const items=summary.flatMap(r=>Array.from({length:r.count},(_,i)=>{
          const own=r.chosen && i===r.count-1,peer=own?w.chats.find(c=>c.kind==='saved'):w.chats.find(c=>c.id===(i===0?'87':'85'));
          return {id:peer.id,name:peer.name,own,available:true,key:r.key,label:r.label,date:row.date};
        }));
        return reply({items,total:items.length,next:null});
      }
      if(post){
        if(!Object.hasOwn(labels,input.key) || typeof input.selected!=='boolean')throw unavailable();
        const r=summary.find(x=>x.key===input.key) || {key:input.key,label:labels[input.key],count:0,chosen:false};
        if(!!r.chosen!==input.selected){r.count+=input.selected?1:-1;r.chosen=input.selected;w.revision++;}
        row.reactions=[...summary.filter(x=>x.key!==r.key),...(r.count?[r]:[])];
      }
      const current=row.reactions || [];
      return reply({id:row.id,previous:current.filter(r=>r.chosen).map(r=>r.key),summary:current,canBrowseCustom:true,
        options:Object.entries(labels).map(([key,label])=>({key,label,...current.find(x=>x.key===key)}))});
    }
    const media=/^media\/(\d+)\/(\d+)$/.exec(op);
    if(media && get){
      const row=find(media[1]);
      if(!row || row.mediaSpoiler && params.get('reveal')!=='1')throw missing();
      const asset=await guestMediaAsset(w,row,media[2],params);
      return binary(res,asset.type,asset.bytes);
    }
    const audio=/^audio\/(\d+)\/(\d+)\/(listen|played|transcribe|telegram-transcript)$/.exec(op);
    if(audio){
      const row=find(audio[1]);
      if(row?.audio?.key!==audio[2])throw missing();
      if(audio[3]==='played' && post)return reply({played:true});
      const recorded=w.clips.get(row.audio.key);
      const file=()=>recorded?wav(recorded):readFile(new URL('handoff.mp3',resources));
      if(audio[3]==='listen' && get){
        if(row.audio.kind==='round')return binary(res,'video/mp4',await readFile(new URL('workshop-round.mp4',resources)));
        return binary(res,recorded?'audio/wav':'audio/mpeg',await file());
      }
      if(post && ['transcribe','telegram-transcript'].includes(audio[3]))return paid(async()=>{
        if(row.transcriptResult)return reply(row.transcriptResult);
        const creds=providers.credentials(owner,'deepgram','transcription');
        const result=recorded?await transcribe(recorded,'auto',signal,false,creds):await transcribeAudio(await file(),'audio/mpeg',signal,'auto',false,false,creds);
        row.transcriptResult={...result,provider:'deepgram'};row.transcript=result.text;w.revision++;
        return reply(row.transcriptResult);
      });
    }
    if(post && chat.canSend && (op==='send' || op==='gif' && chat.canGif || op==='sticker' && chat.canSticker || op==='voice' && chat.canVoice)){
      const data=op==='voice'?{requestId:params.get('requestId'),replyId:Number(params.get('reply'))}:await readBody(req);
      const requestId=typeof data.requestId==='string' && data.requestId.slice(0,96);
      const delivery=requestId && scope+'/'+op+'/'+requestId;
      if(delivery && w.sent.has(delivery))return reply(w.sent.get(delivery));
      let extra={};
      const text=typeof data.text==='string'?data.text.slice(0,4096):'';
      if(op==='send'){
        if(!text.trim())throw unavailable();
        extra.entities=(Array.isArray(data.customEmoji)?data.customEmoji:[]).slice(0,64)
          .filter(e=>guestEmojis.has(e?.documentId) && Number.isInteger(e.offset) && Number.isInteger(e.length) && e.offset>=0 && e.length>0 && e.offset+e.length<=text.length)
          .map(({offset,length,documentId})=>({offset,length,documentId,className:'MessageEntityCustomEmoji'}));
      }
      if(op==='sticker'){extra.visual=guestSticker(data.id).item.visual;}
      if(op==='send' && Array.isArray(data.mentions)){
        for(const e of data.mentions.slice(0,64)){
          const user=e && w.chats.find(c=>c.kind==='user' && (e.userId?c.id===e.userId:text.slice(e.offset,e.offset+e.length)==='@'+c.username));
          if(user && Number.isInteger(e.offset) && e.length>0 && e.offset>=0 && e.offset+e.length<=text.length)
            extra.entities.push({className:e.userId?'MessageEntityMentionName':'MessageEntityMention',offset:e.offset,length:e.length,...(e.userId && {userId:user.id})});
        }
      }
      if(op==='gif'){if(!w.gifIds.has(data.id))throw missing();extra.visual=guestGifVisual(data.id);}
      let pcm;
      if(op==='voice'){
        pcm=await readGlassesAudio(req);
        if(pcm.length<16000 || pcm.length%2)throw new AppError(400,'Запиши от половины секунды до двух минут.');
      }
      if(delivery && w.sent.has(delivery))return reply(w.sent.get(delivery));
      const botText=chat.id===workshopBot.id && op==='send';
      const aiTurn=chat.id==='88' && ['send','voice'].includes(op) && data.scheduleDate===undefined;
      if(allRows.length+(botText || aiTurn?2:1)>100 || pcm && [...w.clips.values()].reduce((n,b)=>n+b.length,pcm.length)>3840000)
        throw new AppError(409,'Сбрось учебные чаты, чтобы освободить место.');
      const date=data.scheduleDate===undefined?null:scheduledTime(data.scheduleDate);
      const original=data.replyId && find(data.replyId);
      const quote=data.quote;
      if(data.replyId && !original || quote && (!original || !Number.isInteger(quote.offset) || quote.offset<0 || !quote.text || !original.text.startsWith(quote.text,quote.offset)))throw missing();
      const id=w.nextId(chat.id);
      let answer,spoken;
      if(aiTurn){
        if(!w.assistant.linked)throw new AppError(409,'Подключи учебного ассистента в разделе «Голос и ИИ».');
        if(w.working)throw new AppError(409,'Предыдущий запрос ещё обрабатывается.');
        w.working=true;
        try{
          if(pcm)spoken=await transcribe(pcm,'auto',signal,false,providers.credentials(owner,'deepgram','dictation'));
          if(pcm && !spoken?.text?.trim())throw new AppError(422,'Речь не обнаружена.');
          const history=rows.filter(r=>r.id>w.assistant.contextAfter && (r.text || r.transcript)).slice(-8).map(r=>({role:r.out?'user':'assistant',content:r.text || r.transcript}));
          const input=spoken?.text || text;
          answer=assistantCommand(w,input,id,lang) ?? await askGuestAssistant(input,history,{signal,...providers.credentials(owner,'openrouter')});
        }catch(error){
          if(error instanceof AppError || signal.aborted)throw error;
          throw new AppError(502,'Сервис ассистента временно недоступен.');
        }finally{w.working=false;}
        if(rows.length>98)throw new AppError(409,'Сбрось учебные чаты, чтобы освободить место.');
      }
      if(pcm){extra.audio={kind:'voice',duration:Math.ceil(pcm.length/32000),key:String(1000+(w.audioSerial=(w.audioSerial || 0)+1))};w.clips.set(extra.audio.key,pcm);}
      const message={id,text,...(topic && {topicId}),out:true,date:Math.floor(Date.now()/1000),sender:w.account.name,entities:[],buttons:[],canReact:true,...extra,
        ...(op==='send' && {editKind:'text'}),...(original && {replyId:original.id,quoteText:quote?.text || original.text,quoteOffset:quote?.offset,quoteAuthor:original.sender})};
      if(date){
        if(w.scheduled.size>=100)throw new AppError(409,'В очереди уже 100 сообщений.');
        w.scheduled.set(id+'@'+chat.id,{message,chatId:chat.id,date});
      }else allRows.push(message);
      if(op==='sticker'){w.stickers.recent=[data.id,...w.stickers.recent.filter(k=>k!==data.id)];w.stickerRevision=++w.revision;}
      if(answer){
        if(spoken){message.transcript=spoken.text;message.transcriptResult={...spoken,provider:'deepgram'};}
        rows.push({id:w.nextId(chat.id),date:Math.floor(Date.now()/1000),text:answer,out:false,sender:chat.name,buttons:[],entities:[],canReact:true});
      }
      const result={id,...(date && {scheduled:date})};
      if(delivery)w.sent.set(delivery,result);
      if(botText && !date){
        const command=text.trim().split(/[@\s]/)[0].toLowerCase();
        appendWorkshopReply(w,lang,command==='/schedule'?'schedule':command==='/ticket'?'ticket':command==='/keyboard'?'keyboard':'start');
      }
      w.revision++;return reply(result);
    }
    throw unavailable();
  };
}
