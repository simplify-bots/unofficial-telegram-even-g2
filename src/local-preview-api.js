import {Api,utils} from 'teleproto';
import {DeviceTelegram} from './device-telegram.js';
import {catchUpAttestation,channelCatchUpAttestation} from './catch-up-ranges.js';
import {catchUpOptions,catchUpWindow,summarizeWindow,summaryCoverage} from './preview-summary.js';
import {spoilerPreview} from './rich-text.js';
import {deviceDictationRelay} from './device-dictation-relay.js';
import {apiURL} from '../endpoint.mjs';
import {telegramAppCredentials,telegramAppConfigPath} from '../device-telegram-config.mjs';
import {audioNote,downloadSize,frameSize,videoMedia} from './telegram-media.js';

const storage={get:key=>localStorage.getItem(key),set:(key,value)=>value?localStorage.setItem(key,value):localStorage.removeItem(key)};
const json=(data,status=200)=>new Response(status===204?null:JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
const readBody=options=>options.body?JSON.parse(options.body):{};
const localError=(status,message)=>Object.assign(Error(message),{status});
const protectedMedia=message=>message.noforwards || message.ttlPeriod || message.media?.ttlSeconds || message.media?.spoiler;
const number=(value,fallback,max)=>Math.max(1,Math.min(max,Number(value)||fallback));
const supportsChat=entity=>!(entity?.bot || entity?.broadcast || entity?.forum);
const recordingLimit=32*1024*1024;
const voiceTypes=new Map([['audio/ogg','audio/ogg'],['application/ogg','audio/ogg'],['audio/opus','audio/ogg'],
  ['audio/mp4','audio/mp4'],['audio/mpeg','audio/mpeg'],['audio/webm','audio/webm'],['audio/wav','audio/wav']]);
const textStyles=new Set(['MessageEntityBlockquote','MessageEntityBold','MessageEntityItalic','MessageEntityUnderline',
  'MessageEntityStrike','MessageEntityCode','MessageEntityPre','MessageEntitySpoiler']);
const textEntities=entities=>(entities || []).filter(entity=>textStyles.has(entity.className))
  .map(({className,offset,length})=>({className,offset,length}));

export const openRouterKeyName=owner=>'even-openrouter-device-v1:'+owner;
const names={
  PHONE_NUMBER_INVALID:'Проверь номер телефона и международный код.',
  PHONE_CODE_INVALID:'Код неверный. Проверь последнее сообщение от Telegram.',
  PHONE_CODE_EXPIRED:'Код истёк. Запроси новый.',
  PASSWORD_HASH_INVALID:'Облачный пароль неверный.',
  API_ID_INVALID:'Telegram отклонил API ID или API Hash. Проверь данные приложения.',
  AUTH_KEY_UNREGISTERED:'Сессия Telegram недействительна. Войди заново.',
};

export async function fetchDeviceTelegramCredentials(origin,request=fetch) {
  try {
    const response=await request(apiURL(telegramAppConfigPath,origin),{
      credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(3500),
    });
    return response.ok ? telegramAppCredentials((await response.json())?.credentials) : null;
  } catch {
    return null;
  }
}

export function createLocalPreviewApi({session=new DeviceTelegram(storage), readKey=owner=>localStorage.getItem(openRouterKeyName(owner)),
  appCredentials=null, dictationRequest, origin='', summary=summarizeWindow, clock=()=>Math.floor(Date.now()/1000)}={}){
  const relay=dictationRequest ? (fragment,options)=>dictationRequest('/api/dictate'+(fragment?'?fragment=1':''),{...options,method:'POST',redirect:'error'})
    : deviceDictationRelay(origin);
  const peers=new Map(),drafts=new Map(),reviews=new Map();
  let dialogList,dialogExpiry=0,revision=1;
  const instance=crypto.randomUUID();

  function state(extra){
    return {stage:session.stage,account:session.account,needsCredentials:!appCredentials,chatDirectory:true,liveChanges:false,
      remembered:session.stage==='ready',deviceScope:'device-preview',bots:[],...extra};
  }
  function entry(name,id,input,entity,dialog={}){
    const kind=name==='me'?'saved':entity instanceof Api.User?(entity.bot?'bot':'user')
      :entity instanceof Api.Channel && entity.broadcast?'channel':'group';
    const row={id,name:kind==='saved'?'Избранное':(entity&&utils.getDisplayName(entity))||name,username:kind==='saved'?'me':entity?.username,
      kind,date:dialog.date || 0,unread:dialog.unreadCount || 0,
      preview:dialog.message?spoilerPreview(dialog.message.message || '',dialog.message.entities):'',
      protectedContent:!!entity?.noforwards,canSend:true,canVoice:false};
    const result={row,input,id};
    peers.set(id,result);
    return result;
  }

  async function saved(client){
    const account=session.account;
    return peers.get(account.id) ?? entry('me',account.id,await client.getInputEntity('me'));
  }

  async function dialogs(client,params){
    const take=number(params.get('limit'),32,100);
    if(!dialogList || Date.now()>dialogExpiry || dialogList.limit<take){
      const loaded=await client.getDialogs({limit:take+1});
      const own=await saved(client);
      const rows=loaded.filter(dialog=>dialog.entity && supportsChat(dialog.entity) && String(dialog.id)!==own.row.id).map(dialog=>entry(
        dialog.name,String(dialog.id),dialog.inputEntity,dialog.entity,dialog).row);
      dialogList={limit:take,rows:[own.row,...rows],more:loaded.length>take};
      dialogExpiry=Date.now()+15000;
    }
    const query=(params.get('q')||'').trim().toLowerCase().replace(/^@/,'');
    const rows=query?dialogList.rows.filter(row=>[row.name,row.username].some(value=>value?.toLowerCase().includes(query))):dialogList.rows;
    return {chats:rows.slice(0,take),more:dialogList.more || rows.length>take,folder:'all',folders:[{id:'all',title:'Все чаты'}]};
  }

  async function resolve(client,value){
    const username=String(value||'').trim().replace(/^@/,'');
    if(username==='me')return (await saved(client)).row;
    if(!/^[a-z][a-z\d_]{3,31}$/i.test(username))throw localError(400,'Проверь публичное имя Telegram.');
    const entity=await client.getEntity(username);
    if(!supportsChat(entity))throw localError(400,'Экран прямого входа пока поддерживает личные чаты, обычные группы и «Избранное».');
    return entry(username,String(utils.getPeerId(entity)),await client.getInputEntity(entity),entity).row;
  }

  function displayMessage(message){
    const audio=audioNote(message);
    const visual=audio?.kind==='round' ? videoMedia(message) : null;
    const reply=message.replyTo;
    const samePeer=!reply?.replyToPeerId || utils.getPeerId(reply.replyToPeerId)===utils.getPeerId(message.peerId);
    return {id:message.id,date:message.date,text:message.message || '',entities:textEntities(message.entities),
      out:!!message.out,replyId:samePeer?reply?.replyToMsgId:undefined,protectedContent:!!message.noforwards,
      sender:message.sender&&!message.out?utils.getDisplayName(message.sender):'',buttons:[],
      ...(audio && {audio:{...audio,canTranscribe:false}}),...(visual && {visual}),
      ...(reply?.quoteText && {quoteText:reply.quoteText,quoteOffset:reply.quoteOffset,
        quoteAuthor:reply.replyFrom?.fromName,quoteEntities:textEntities(reply.quoteEntities)})};
  }

  function isChatMessage(message,chat){
    return message instanceof Api.Message && !message.ttlPeriod && message.peerId &&
      String(utils.getPeerId(message.peerId))===chat.id;
  }

  async function recording(client,chat,{id,key,kind,action,preview,signal}){
    const unavailable=()=>localError(404,'Запись больше недоступна.');
    const account=session.account;
    const [message]=await client.getMessages(chat.input,{ids:[id]});
    signal?.throwIfAborted();
    if(session.account!==account)throw unavailable();
    if(message?.id!==id || !isChatMessage(message,chat))throw unavailable();
    const note=audioNote(message);
    if(note?.key!==key)throw unavailable();
    if(action==='played'){
      if(!message.out && message.mediaUnread){
        const peer=message.peerId;
        const request=peer instanceof Api.PeerChannel
          ? new Api.channels.ReadMessageContents({channel:utils.getInputChannel(chat.input),id:[id]})
          : new Api.messages.ReadMessageContents({id:[id]});
        await client.invoke(request);
      }
      return json({played:!message.out});
    }
    if(note.kind!==kind)throw unavailable();
    const doc=message.document;
    const type=kind==='voice'?voiceTypes.get(doc.mimeType):videoMedia(message) && doc.mimeType;
    if(!type)throw unavailable();
    const thumb=preview && frameSize(doc.thumbs,150);
    if(preview && !thumb)throw unavailable();
    const size=Number(doc.size);
    if(!thumb && (!Number.isSafeInteger(size) || size<=0 || size>recordingLimit || note.duration>1200)){
      throw localError(413,'Поддерживаются записи до 20 минут и 32 МБ.');
    }
    const bytes=await client.downloadMedia(message,{...(thumb && {thumb:downloadSize(thumb)}),signal,requestTimeout:15000});
    signal?.throwIfAborted();
    if(session.account!==account || !bytes?.length || bytes.length>recordingLimit || !thumb && bytes.length!==size)throw unavailable();
    return new Response(bytes,{headers:{'Content-Type':thumb?'image/jpeg':type,'Cache-Control':'no-store'}});
  }

  async function history(client,chat,params,older=false){
    const limit=number(params.get('limit'),40,100);
    const offsetId=older?Number(params.get('before'))||0:undefined;
    const batch=await client.getMessages(chat.input,{limit:limit+1,...(offsetId && {offsetId})});
    const messages=batch.slice(0,limit).filter(message=>message instanceof Api.Message && !message.ttlPeriod).map(displayMessage).reverse();
    return {name:chat.row.name,messages,more:batch.length>limit,before:messages[0]?.id || 0,revision:String(revision),unread:0};
  }

  async function catchUp(client,chat,input,signal){
    if(chat.row.protectedContent)return {status:'restricted',reason:'В этом чате включена защита контента Telegram. Выжимка недоступна.'};
    const options=catchUpOptions(input),owner=session.account.id;
    const channel=chat.row.kind==='channel';
    const binding=JSON.stringify([owner,chat.id,options]);
    const submitted=input.confirmation!==undefined || input.attestation!==undefined;
    const review=reviews.get(chat.id);
    const expected=channel?channelCatchUpAttestation:catchUpAttestation;
    if(submitted && (!review || review.binding!==binding || review.key!==input.confirmation ||
        review.expires<clock() || input.attestation!==expected))throw localError(409,'Выбери период и подтверди анализ ещё раз.');
    if(submitted)reviews.delete(chat.id);
    const anchor=submitted?review.anchor:clock()-1;
    const read=async offsetId=>{
      signal?.throwIfAborted();
      const page=await client.getMessages(chat.input,{limit:100,...(offsetId&&{offsetId})});
      return {messages:page.map(message=>{
        const row={id:message.id,date:message.date,text:''};
        if(!(message instanceof Api.Message))return {...row,historyEvent:true};
        if(protectedMedia(message))return {...row,skipReason:'protected'};
        if(message.fwdFrom)return {...row,skipReason:'forwarded'};
        if(message.viaBotId || message.viaBusinessBotId)return {...row,skipReason:'viaBot'};
        if(message.richMessage)return {...row,skipReason:'richMessage'};
        const author=message.fromId?.userId ?? (message.out || chat.row.kind==='saved'?owner:
          chat.row.kind==='user'?chat.id:undefined);
        if(author)row.author=String(author);
        else if(channel && message.post && !message.fromId?.userId)row.publishedAsChannel=true;
        else return {...row,skipReason:'unknownAuthor'};
        row.text=spoilerPreview(message.message||'',message.entities).trim();
        if(!row.text.replaceAll('•••','').trim()){row.text='';row.skipReason='noText';}
        if(message.groupedId)row.albumId=String(message.groupedId);
        if(!message.replyTo?.replyToPeerId)row.replyId=message.replyTo?.replyToMsgId;
        return row;
      }),next:page.length===100?page.at(-1)?.id:null};
    };
    const window=await catchUpWindow(options.minutes,read,anchor,signal);
    signal?.throwIfAborted();
    if(session.account?.id!==owner)throw localError(409,'Аккаунт изменился. Открой настройки заново.');
    const coverage={...summaryCoverage(window.rows),partial:window.partial};
    const period={...coverage,from:anchor-options.minutes*60,until:anchor,...(channel && {channel:true})};
    if(!coverage.included){reviews.delete(chat.id);return {...period,status:coverage.count?'noText':'empty'};}
    const bytes=new TextEncoder().encode(JSON.stringify(window.rows));
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join(',');
    if(!submitted || review.digest!==digest){
      const key=crypto.randomUUID();
      reviews.set(chat.id,{binding,anchor,digest,key,expires:clock()+600});
      return {...period,status:'confirm',confirmation:key,...(submitted&&{changed:true})};
    }
    const key=readKey(owner);
    if(!key)throw localError(400,'Добавь ключ OpenRouter в разделе «Голос и ИИ».');
    return await summary({window,...options,channel,viewer:owner,signal,credentials:()=>({key}),
      authorize:()=>session.account?.id===owner && readKey(owner)===key && !signal?.aborted});
  }

  function clear(){
    peers.clear();drafts.clear();reviews.clear();dialogList=null;dialogExpiry=0;
  }
  return {
    visibleState:state,
    signInWithQr: (input,options) => session.signInWithQr(appCredentials || input,options),
    async request(path,options={}){
      try{
        options.signal?.throwIfAborted();
        const url=new URL(path,'file:///'),route=url.pathname,params=url.searchParams;
        if(route==='/api/session'){
          await session.bootstrap();
          return json(state());
        }
        if(route.startsWith('/api/auth/')){
          const op=route.slice('/api/auth/'.length),input=readBody(options);
          if(op==='start')return json(state(await session.requestCode(appCredentials ? {phone:input.phone,...appCredentials} : input)));
          if(op==='code'){await session.submitCode(input.code);return json(state());}
          if(op==='password'){await session.submitPassword(input.password);return json(state());}
          if(op==='logout')await session.logout();
          else if(op==='reset')await session.reset();
          else throw localError(404,'Действие недоступно.');
          clear();return json(state());
        }
        const client=session.authorized(),owner=session.account.id;
        if(route==='/api/chats')return json(await dialogs(client,params));
        if(route==='/api/chats/resolve')return json(await resolve(client,readBody(options).username));
        if(route==='/api/changes')return json({revision,instance});
        if(route==='/api/assistant')return json({online:false});
        if(route==='/api/digest')return json({listId:'main',chats:[],lists:[],canSchedule:false});
        if(route==='/api/service-notices')return json({items:[],instance,revision:0});
        if(route==='/api/providers'){
          if(options.method==='POST'){
            const data=readBody(options);
            if(data.action!=='settings' || data.source!=='app' || data.key!==undefined)throw localError(400,'Личные ключи сохраняются на этом устройстве.');
            localStorage.setItem('even-preview-deepgram-mode:'+owner,data.mode==='off'?'off':'always');
          }
          return json({owner,deepgram:{source:'app',hasKey:false,revision:0,mode:localStorage.getItem('even-preview-deepgram-mode:'+owner)||'always'},
            openrouter:{source:'app',hasKey:false,revision:0},recordings:[]});
        }
        const note=/^\/api\/chats\/(-?\d+)\/(audio|media)\/(\d+)\/(\d+)(?:\/(listen|played))?$/.exec(route);
        const recordingChat=note && peers.get(note[1]);
        if(recordingChat && !params.has('asset') && !params.has('document')){
          const [, , scope, id, key, action]=note;
          const method=options.method || 'GET';
          if(method==='GET' && (scope==='audio'?action==='listen':!action) || method==='POST' && scope==='audio' && action==='played'){
            return await recording(client,recordingChat,{id:Number(id),key,kind:scope==='audio'?'voice':'round',action,
              preview:scope==='media' && ['1','grid'].includes(params.get('preview')),signal:options.signal});
          }
        }
        const match=/^\/api\/chats\/(-?\d+)\/([\w-]+)$/.exec(route);
        if(options.method==='POST' && (route==='/api/dictate' || match?.[2]==='dictate')){
          const language=new Headers(options.headers).get('X-Even-Speech-Language') || 'ru';
          return await relay(params.get('fragment')==='1',{headers:{'Content-Type':'application/octet-stream',
            'X-Even-Speech-Language':language},body:options.body,signal:options.signal});
        }
        const chat=match && peers.get(match[1]);
        if(chat){
          const op=match[2];
          if(op==='history' || op==='older')return json(await history(client,chat,params,op==='older'));
          if(op==='visible'){
            const ids=[...new Set((params.get('ids') || '').split(',').map(Number))]
              .filter(id=>Number.isSafeInteger(id) && id>0 && id<=2147483647).slice(0,20);
            const messages=ids.length?await client.getMessages(chat.input,{ids}):[];
            return json({messages:messages.filter(message=>isChatMessage(message,chat)).map(displayMessage)});
          }
          if(op==='catch-up')return json(await catchUp(client,chat,readBody(options),options.signal));
          if(op==='profile')return json({...chat.row,commands:[]});
          if(op==='avatar')return json(null,204);
          if(op==='draft'){
            if(options.method==='POST')drafts.set(chat.id,String(readBody(options).text||''));
            return json({version:'1',editable:true,text:drafts.get(chat.id)||''});
          }
          if(op==='send' && options.method==='POST'){
            const input=readBody(options),text=String(input.text||'').trim();
            if(!chat.row.canSend || !text || text.length>4096)throw localError(400,'Напиши сообщение длиной до 4096 символов.');
            const replyTo=Number.isSafeInteger(input.replyId)?input.replyId:undefined;
            await client.sendMessage(chat.input,{message:text,replyTo});
            drafts.delete(chat.id);revision++;return json({sent:true});
          }
          if(op==='read' && options.method==='POST'){
            const {maxId}=readBody(options);
            if(!Number.isSafeInteger(maxId) || maxId<1 || maxId>2147483647)throw localError(400,'Некорректная позиция чтения.');
            await client.markAsRead(chat.input,maxId);
            return json({readInbox:maxId});
          }
          if(op==='typing' && options.method==='POST'){
            const {kind}=readBody(options);
            const action=kind==='typing'?new Api.SendMessageTypingAction():new Api.SendMessageCancelAction();
            await client.invoke(new Api.messages.SetTyping({peer:chat.input,action}));
            return json({});
          }
          if(op==='pin')return json({});
        }
        return json({error:'Эта функция пока не подключена в локальном предпросмотре.'},404);
      }catch(error){
        if(options.signal?.aborted)throw error;
        return json({error:names[error.errorMessage] || (error.errorMessage?'Telegram не смог выполнить запрос.':error.message || 'Запрос не выполнен.')},
          error.status || (error.errorMessage?502:400));
      }
    },
  };
}
