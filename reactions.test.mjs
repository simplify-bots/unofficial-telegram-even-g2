import test from 'node:test';
import assert from 'node:assert/strict';
import {Api,extensions,utils} from 'teleproto';
import {reactionAuthors,reactionPicker,setReaction} from './reactions.mjs';
import {reactionSummary} from './telegram.mjs';

const peer=new Api.InputPeerChannel({channelId:19n,accessHash:1n});
const emoji=emoticon=>new Api.ReactionEmoji({emoticon});
const custom=documentId=>new Api.ReactionCustomEmoji({documentId});
const ordinary=(reaction,count,chosenOrder)=>new Api.ReactionCount({reaction,count,chosenOrder});
function chat(options={}) {
  const entry={row:{id:String(utils.getPeerId(peer)),kind:'group'},peer,entity:new Api.Channel({id:19n,accessHash:1n})};
  const message=new Api.Message({peerId:new Api.PeerChannel({channelId:19n}),id:12,message:'Доброе утро'});
  message.reactions=new Api.MessageReactions({results:options.results || []});
  const sent=[];
  const client={getMe:async()=>({premium:false}),getMessages:async()=>[message],
    getCustomEmojiDocuments:async()=>[],invoke:async req=>{
      if(req instanceof Api.help.GetAppConfig)return {config:{value:[{key:'reactions_user_max_default',value:{value:options.limit || 1}}]}};
      if(req instanceof Api.messages.GetAvailableReactions)return {reactions:[{reaction:'👍'},{reaction:'🔥'},{reaction:'📌',inactive:true},{reaction:'🥰',premium:true}]};
      if(req instanceof Api.channels.GetFullChannel)return {fullChat:{availableReactions:options.policy || new Api.ChatReactionsAll({}),reactionsLimit:options.distinct}};
      if(req instanceof Api.messages.SendReaction){
        sent.push(req.reaction);
        const prior=message.reactions.results;
        const id=r=>r.emoticon || String(r.documentId);
        const selected=req.reaction.map(id);
        const final=prior.map(r=>{
          if(r.reaction instanceof Api.ReactionPaid)return r;
          const chosen=selected.indexOf(id(r.reaction));
          const n=r.count+Number(chosen>=0)-Number(Number.isInteger(r.chosenOrder));
          return ordinary(r.reaction,n,chosen>=0?chosen:undefined);
        }).filter(r=>r.count>0);
        for(const [i,r] of req.reaction.entries())if(!final.some(item=>id(item.reaction)===id(r)))final.push(ordinary(r,1,i));
        message.reactions.results=final;return {};
      }
      throw Error('Неожиданный запрос '+req.className);
    }};
  return {message,entry,client,sent};
}

test('палитра поднимает недавние реакции аккаунта в пределах правил чата и лимита сообщения',async()=>{
  const {client,entry,message}=chat({policy:new Api.ChatReactionsSome({reactions:[emoji('👍'),emoji('🔥'),custom(81n)]})});
  const original=client.invoke, sent=[];let recentReads=0;
  client.invoke=req=>{
    if(req instanceof Api.messages.GetRecentReactions){
      recentReads++;
      return {reactions:[custom(82n),new Api.ReactionPaid({}),emoji('🔥'),custom(81n),emoji('🔥')]};
    }
    if(req instanceof Api.messages.SendReaction)sent.push(req.addToRecent);
    return original(req);
  };
  const open=()=>reactionPicker(client,entry,12,{includeRecent:true});
  assert.deepEqual((await open()).options.map(r=>[r.key,!!r.recent]),[['🔥',true],['custom:81',true],['👍',false]]);
  await setReaction(client,entry,{id:12,key:'👍',selected:true,previous:[],fromPicker:true});
  assert.equal((await open()).options[0].key,'👍');
  await setReaction(client,entry,{id:12,key:'👍',selected:false,previous:['👍'],fromPicker:true});
  await setReaction(client,entry,{id:12,key:'🔥',selected:true,previous:[]});
  assert.deepEqual(sent,[true,undefined,undefined]);
  const restricted=chat({distinct:1,results:[ordinary(emoji('👍'),2)]});
  const invoke=restricted.client.invoke;
  restricted.client.invoke=req=>req instanceof Api.messages.GetRecentReactions ? {reactions:[emoji('🔥')]} : invoke(req);
  assert.deepEqual((await reactionPicker(restricted.client,restricted.entry,12,{includeRecent:true})).options.map(r=>r.key),['👍']);
  await reactionPicker(client,entry,message.id);
  assert.equal(recentReads,2);
});

test('недавние эмодзи из набора учитывают Premium, разрешение чата и диапазон документа',async()=>{
  for(const [premium,allowCustom] of [[true,true],[true,false],[false,true]]){
    const {client,entry}=chat({policy:new Api.ChatReactionsAll({allowCustom})});
    client.getMe=async()=>({premium});
    const invoke=client.invoke;
    client.invoke=req=>req instanceof Api.messages.GetRecentReactions?
      {reactions:[custom(89n),custom(-10n),custom(9223372036854775808n)]}:invoke(req);
    const {options}=await reactionPicker(client,entry,12,{includeRecent:true});
    assert.deepEqual(options.filter(option=>option.key.startsWith('custom:')).map(option=>option.key),premium && allowCustom?['custom:89']:[]);
    const add=key=>setReaction(client,entry,{id:12,key,selected:true,previous:[],fromPicker:true});
    await assert.rejects(add('custom:9223372036854775808'),{status:403});
    if(premium && allowCustom)await add('custom:89');
    else await assert.rejects(add('custom:89'),{status:403});
  }
  const {client,entry}=chat();
  const invoke=client.invoke;
  client.invoke=req=>{
    if(req instanceof Api.messages.GetRecentReactions)throw new Error('Offline');
    return invoke(req);
  };
  const {options}=await reactionPicker(client,entry,12,{includeRecent:true});
  assert.deepEqual(options.map(choice=>[choice.key,choice.recent]),[['👍',false],['🔥',false]]);
});

test('реакции сохраняют порядок выбора, снимают нужную один раз и не затрагивают звёзды',async()=>{
  const {entry,client,sent}=chat({limit:2,results:[ordinary(custom(99n),1,0),ordinary(emoji('🔥'),1,1),ordinary(new Api.ReactionPaid({}),4,0)]});
  const choice=await reactionPicker(client,entry,12);
  assert.deepEqual(choice.previous,['custom:99','🔥']);
  assert.deepEqual(choice.options.map(r=>r.key),['custom:99','🔥','👍']);
  const newChoice={id:12,key:'👍',selected:true,previous:choice.previous};
  const result=await setReaction(client,entry,newChoice);
  assert.equal(result.summary.find(r=>r.key==='paid').count,4);
  assert.deepEqual(sent[0].map(r=>r.emoticon),['🔥','👍']);
  await setReaction(client,entry,newChoice);
  const removal={id:12,key:'🔥',selected:false,previous:['🔥','👍']};
  await Promise.all([setReaction(client,entry,removal),setReaction(client,entry,removal)]);
  assert.equal(sent.length,2);
  assert.deepEqual(sent[1].map(r=>r.emoticon),['👍']);
});

test('новый эмодзи из набора сохраняет точный 64-битный ID при добавлении, чтении и снятии',async()=>{
  const {client,entry,sent}=chat({policy:new Api.ChatReactionsAll({allowCustom:true})});
  client.getMe=async()=>({premium:true});
  const id=6000000000000000001n,other=id+1n,key='custom:'+id;
  // Telegram decodes long integers as library objects. Native BigInt mocks alone hide precision loss.
  const fromWire=r=>new extensions.BinaryReader(r.getBytes()).tgReadObject();
  const invoke=client.invoke;
  client.invoke=async rpc=>{
    const reply=await invoke(rpc);
    if(rpc instanceof Api.messages.SendReaction){
      const msg=(await client.getMessages())[0];
      msg.reactions.results.forEach(row=>{row.reaction=fromWire(row.reaction);});
    }
    return reply;
  };
  client.getCustomEmojiDocuments=async ids=>[id,other].filter(n=>ids.includes(n)).map(n=>new Api.Document({id:n,
    attributes:[new Api.DocumentAttributeCustomEmoji({alt:'🦊'})]}));
  const initial=await reactionPicker(client,entry,12);
  assert.ok(initial.canBrowseCustom);assert.equal(initial.packRestriction,null);
  assert.ok(!initial.options.some(o=>o.key===key));
  await setReaction(client,entry,{id:12,key,selected:true,previous:[],fromPicker:true});
  assert.equal(String(sent[0][0].documentId),String(id));
  const next=await reactionPicker(client,entry,12),chosen=next.options.find(o=>o.key===key);
  assert.deepEqual([chosen.label,chosen.chosen,chosen.count],['🦊',true,1]);
  assert.equal(next.options.some(o=>o.key==='custom:'+other),false);
  await setReaction(client,entry,{id:12,key,selected:false,previous:next.previous,fromPicker:true});
  assert.deepEqual((await reactionPicker(client,entry,12)).previous,[]);
});

test('без Premium можно присоединиться к уже поставленному эмодзи, а настройки и лимит чата проверяются при отправке',async()=>{
  const key='custom:81',existing=[ordinary(custom(81n),1)];
  const {client,entry,sent}=chat({policy:new Api.ChatReactionsAll({allowCustom:true}),results:existing});
  const picker=await reactionPicker(client,entry,12);
  assert.equal(picker.packRestriction,'premium');assert.ok(picker.options.some(o=>o.key===key));
  await assert.rejects(setReaction(client,entry,{id:12,key:'custom:83',selected:true,previous:[]}),/Premium/);
  await setReaction(client,entry,{id:12,key,selected:true,previous:[]});
  assert.equal(sent[0][0].documentId,81n);
  const limited=chat({policy:new Api.ChatReactionsAll({allowCustom:true}),distinct:1,results:existing});
  limited.client.getMe=async()=>({premium:true});
  assert.equal((await reactionPicker(limited.client,limited.entry,12)).packRestriction,'limit');
  await assert.rejects(setReaction(limited.client,limited.entry,{id:12,key:'custom:83',selected:true,previous:[]}),/лимит/);
  assert.equal(limited.sent.length,0);
  const restricted=chat({policy:new Api.ChatReactionsSome({reactions:[custom(81n)]})});
  assert.equal((await reactionPicker(restricted.client,restricted.entry,12)).canBrowseCustom,false);
  await setReaction(restricted.client,restricted.entry,{id:12,key,selected:true,previous:[]});
  assert.equal(restricted.sent[0][0].documentId,81n);
});

test('два соседних ID в недавних реакциях Telegram остаются разными при выборе по рисунку',async()=>{
  const {client,entry,sent}=chat({policy:new Api.ChatReactionsAll({allowCustom:true})});
  client.getMe=async()=>({premium:true});
  const ids=[5406913184810409829n,5406913184810409830n];
  const recent=ids.map(n=>new extensions.BinaryReader(custom(n).getBytes()).tgReadObject());
  const invoke=client.invoke;
  client.invoke=rpc=>rpc instanceof Api.messages.GetRecentReactions?{reactions:recent}:invoke(rpc);
  const docIds=[];
  client.getCustomEmojiDocuments=async request=>{
    docIds.push(...request.map(String));
    return recent.map(r=>new Api.Document({id:r.documentId,attributes:[new Api.DocumentAttributeCustomEmoji({alt:'😂'})]}));
  };
  const picker=await reactionPicker(client,entry,12,{includeRecent:true});
  assert.deepEqual(docIds,ids.map(String));
  const items=picker.options.filter(o=>o.recent);
  assert.deepEqual(items.map(o=>[o.key,o.label]),ids.map(id=>['custom:'+id,'😂']));
  await setReaction(client,entry,{id:12,key:items[1].key,selected:true,previous:[]});
  assert.equal(String(sent[0][0].documentId),String(ids[1]));
});

test('ответ Telegram на отправку учитывает сообщение и чат, сокращённое обновление требует повторного чтения',async()=>{
  for(const mode of ['confirmed','other chat','other message','partial']){
    const {client,entry}=chat({policy:new Api.ChatReactionsSome({reactions:[emoji('🔥')]})});
    const invoke=client.invoke,get=client.getMessages;
    let reads=0;client.getMessages=async(...args)=>{reads++;return get(...args);};
    client.invoke=async rpc=>{
      if(!(rpc instanceof Api.messages.SendReaction))return invoke(rpc);
      await invoke(rpc);
      return {updates:[new Api.UpdateMessageReactions({peer:new Api.PeerChannel({channelId:mode==='other chat'?20n:19n}),
        msgId:mode==='other message'?13:12,reactions:new Api.MessageReactions({min:mode==='partial',
          results:[ordinary(emoji('🔥'),5,0)]})})]};
    };
    const result=await setReaction(client,entry,{id:12,key:'🔥',selected:true,previous:[]});
    assert.equal(result.summary[0].count,mode==='confirmed'?5:1);
    assert.equal(reads,mode==='confirmed'?1:2);
  }
});

test('отказы Telegram при записи реакции сообщают причину; повторного запроса записи нет',async()=>{
  const {client,entry}=chat({policy:new Api.ChatReactionsAll({allowCustom:true})});
  client.getMe=async()=>({premium:true});
  const invoke=client.invoke;let failure,writes=0;
  client.invoke=rpc=>{
    if(rpc instanceof Api.messages.SendReaction){writes++;throw Object.assign(new Error('RPC'),{errorMessage:failure});}
    return invoke(rpc);
  };
  const cases=[['REACTION_INVALID',/другую/],['DOCUMENT_INVALID',/другую/],['PREMIUM_ACCOUNT_REQUIRED',/Premium/],
    ['CUSTOM_REACTIONS_TOO_MANY',/эмодзи из наборов/],['REACTIONS_TOO_MANY',/уже есть/],['CHAT_WRITE_FORBIDDEN',/не можешь/],
    ['MSG_ID_INVALID',/недоступно/]];
  for(const [code,reason] of cases){
    failure=code;await assert.rejects(setReaction(client,entry,{id:12,key:'custom:82',selected:true,previous:[]}),reason);
  }
  assert.equal(writes,cases.length);
});

test('учитываются настройки чата, ограничения разных реакций и новое состояние другого клиента',async()=>{
  const {entry,client,sent}=chat({policy:new Api.ChatReactionsSome({reactions:[emoji('🔥'),emoji('👍')]}),distinct:1,results:[ordinary(emoji('🔥'),3,0)]});
  assert.deepEqual((await reactionPicker(client,entry,12)).options.map(r=>r.key),['🔥']);
  await assert.rejects(setReaction(client,entry,{id:12,key:'👍',selected:true,previous:['🔥']}),{status:403});
  await assert.rejects(setReaction(client,entry,{id:12,key:'🔥',selected:false,previous:[]}),{status:409});
  await assert.rejects(setReaction(client,entry,{id:12,key:'paid',selected:true,previous:['🔥']}),{status:403});
  const none=chat({policy:new Api.ChatReactionsNone({})});
  assert.deepEqual((await reactionPicker(none.client,none.entry,12)).options,[]);
  assert.equal(sent.length,0);
});
test('исчезнувшая реплика и чужая тема не получают реакцию',async()=>{
  const {entry,client,sent}=chat();
  await assert.rejects(reactionPicker(client,{...entry,topic:11},12),{status:404});
  client.getMessages=async()=>[];await assert.rejects(reactionPicker(client,entry,12),{status:404});
  assert.deepEqual(reactionSummary({}),[]);assert.equal(sent.length,0);
});

test('список реакций использует только разрешённую Telegram страницу и непрозрачный курсор',async()=>{
  const {client,entry,message}=chat();
  message.reactions.canSeeList=true;
  const author=new Api.User({id:17n,firstName:'Анна',photo:new Api.UserProfilePhoto({photoId:9n})});
  const channel=new Api.Channel({id:18n,title:'Редакция',broadcast:true});
  const rows=[
    new Api.MessagePeerReaction({peerId:new Api.PeerUser({userId:17n}),reaction:emoji('👍'),date:120}),
    new Api.MessagePeerReaction({peerId:new Api.PeerChannel({channelId:18n}),reaction:custom(41n),date:115}),
    new Api.MessagePeerReaction({peerId:new Api.PeerUser({userId:19n}),reaction:emoji('🔥'),date:100})
  ];
  const requests=[];
  client.invoke=async req=>{
    assert.ok(req instanceof Api.messages.GetMessageReactionsList);
    requests.push([req.id,req.offset,req.limit]);
    return {count:5,reactions:rows,users:[author],chats:[channel],nextOffset:'p/+=2'};
  };
  const page=await reactionAuthors(client,entry,12,null);
  assert.deepEqual(page.items.map(r=>[r.name,r.label,r.available]),[['Анна','👍',true],['Редакция','✧',true],['','🔥',false]]);
  assert.equal(page.items[0].photo,'9');assert.equal(page.items[1].id,utils.getPeerId(channel));
  assert.equal(page.next,'p/+=2');assert.equal((await reactionAuthors(client,entry,12,page.next)).next,null);
  assert.deepEqual(requests,[[12,undefined,30],[12,'p/+=2',30]]);
  client.invoke=async()=>({count:rows.length,reactions:rows,users:[author],chats:[channel],nextOffset:'redundant'});
  assert.equal((await reactionAuthors(client,entry,12)).next,null);
  client.invoke=()=>{throw Object.assign(new Error(),{errorMessage:'BROADCAST_FORBIDDEN'});};
  await assert.rejects(reactionAuthors(client,entry,12),{status:403});
});

test('закрытый список, канал, метки и сообщение из чужой темы не запрашивают участников',async()=>{
  const {client,entry,message}=chat();
  client.invoke=()=>assert.fail('Запрошен список участников без разрешения');
  message.reactions.recentReactions=[{peerId:new Api.PeerUser({userId:88n})}];
  await assert.rejects(reactionAuthors(client,entry,12),{status:403});
  message.reactions.canSeeList=true;
  await assert.rejects(reactionAuthors(client,{...entry,row:{...entry.row,kind:'channel'}},12),{status:403});
  await assert.rejects(reactionAuthors(client,{...entry,topic:11},12),{status:404});
  message.reactions.reactionsAsTags=true;
  await assert.rejects(reactionAuthors(client,entry,12),{status:403});
});

test('реакция со второго фото читает, меняет и возвращает выбор первого доступного сообщения альбома',async()=>{
  const {client,entry,message}=chat({limit:2,results:[ordinary(emoji('🔥'),1,0)]});
  const media=id=>new Api.MessageMediaPhoto({photo:new Api.Photo({id:BigInt(id),sizes:[
    new Api.PhotoSize({type:'m',w:200,h:120,size:4000}),
  ]})});
  Object.assign(message,{groupedId:71n,media:media(8)});
  const next=new Api.Message({id:23,peerId:message.peerId,date:1,groupedId:71n,media:media(9),message:''});
  const other=new Api.Message({id:3,peerId:message.peerId,date:1,groupedId:72n,media:media(7),message:''});
  const invoke=client.invoke, writes=[];
  client.getMessages=async(_peer,params)=>params.ids ? [message,next,other].filter(m=>params.ids.includes(m.id)) : [next,other,message];
  client.invoke=async rpc=>{
    if(rpc instanceof Api.messages.SendReaction)writes.push(rpc.msgId);
    return invoke(rpc);
  };
  const current=await reactionPicker(client,entry,23);
  assert.equal(current.id,12);assert.deepEqual(current.previous,['🔥']);
  const added=await setReaction(client,entry,{id:23,key:'👍',selected:true,previous:current.previous});
  assert.equal(added.id,12);assert.deepEqual(added.summary.map(r=>r.key),['🔥','👍']);
  const removed=await setReaction(client,entry,{id:23,key:'👍',selected:false,previous:['🔥','👍']});
  assert.deepEqual(writes,[12,12]);assert.deepEqual(removed.summary.map(r=>r.key),['🔥']);
});
