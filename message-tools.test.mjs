import {strict as assert} from 'node:assert';
import test from 'node:test';
import {Api,utils} from 'teleproto';
import {aroundMessage,visibleMessages,findInChat,pinnedBanner,pinMessage,forwardSelected,deleteSelected,messageLink} from './message-tools.mjs';
import {presenceLabel} from './src/hud.js';
import {presenceOf} from './dialogs.mjs';

const peer = new Api.InputPeerChannel({channelId:64n,accessHash:1n});
const entry = {peer,topic:10,row:{id:String(utils.getPeerId(peer)),kind:'group',canPin:true}};
function message(id,topic=10,channelId=64n) {
  return new Api.Message({id,date:1700000000,message:'Тест '+id,peerId:new Api.PeerChannel({channelId}),
    replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:topic})});
}
test('ссылка Telegram ведёт к выбранному сообщению в теме, не включает HTML и не объединяет весь альбом',async()=>{
  const entity=new Api.Channel({id:64n,accessHash:1n});
  const source={...entry,entity};
  for(const link of ['https://t.me/example_forum/10/120','https://t.me/c/64/10/120']){
    const client={
      getMessages:async(p,options)=>{assert.equal(p,peer);assert.deepEqual(options.ids,[120]);return [message(120)];},
      invoke:async rpc=>{
        assert.ok(rpc instanceof Api.channels.ExportMessageLink);assert.ok(rpc.channel instanceof Api.InputChannel);
        assert.equal(rpc.channel.channelId,64n);assert.equal(rpc.id,120);assert.equal(rpc.thread,true);
        assert.equal(rpc.grouped,false);return {link,html:'<blockquote>…</blockquote>'};
      },
    };
    assert.deepEqual(await messageLink(client,source,120),{link});
  }
});
test('для чужой темы, личного чата и защищённого или исчезающего сообщения ссылка не запрашивается',async()=>{
  const entity=new Api.Channel({id:64n,accessHash:1n});
  const protectedEntity=new Api.Channel({id:64n,accessHash:1n,noforwards:true});
  const secure=message(120);secure.noforwards=true;
  const timed=message(120);timed.media=new Api.MessageMediaPhoto({ttlSeconds:5});
  for(const [chat,msg,status] of [[{},message(120),400],[protectedEntity,message(120),403],[entity,secure,403],
    [entity,timed,403],[entity,message(120,91),404],[entity,message(120,10,61n),404],[entity,message(121),404]]){
    await assert.rejects(messageLink({getMessages:async()=>[msg],invoke:assert.fail},{...entry,entity:chat},120),{status});
  }
});
test('поиск и закреплённые используют фильтр темы и удаляют ответы из посторонних тем',async()=>{
  const client={getMessages:async(p,opt)=>{
    assert.equal(p,peer);assert.equal(opt.topMsgId,10);assert.equal(opt.replyTo,undefined);
    if(!opt.search)assert.ok(opt.filter instanceof Api.InputMessagesFilterPinned);
    return [message(13),message(11,9),message(12,10,65n)];
  }};
  for(const mode of ['pins','search']) {
    const r=await findInChat(client,entry,{mode,text:' тест '});
    assert.deepEqual(r.messages.map(m=>m.id),[13]);assert.equal(r.next,null);
  }
});
test('контекст содержит искомое сообщение один раз и упорядочивает соседей по времени',async()=>{
  const client={getMessages:async(_peer,options)=>options.ids?[message(41)]:[message(43),message(41),message(40),message(42,25)]};
  const result=await aroundMessage(client,entry,41);
  assert.deepEqual(result.messages.map(m=>m.id),[40,41,43]);assert.equal(result.target,41);
});
test('по цитате лента загружает соседей только из текущей темы и сохраняет границы страницы даже у альбома',async()=>{
  const anchor=message(88);anchor.groupedId=1234n;
  const calls=[];
  const client={getMessages:async(p,options)=>{
    assert.equal(p,peer);calls.push(options);
    return options.ids?[anchor]:[message(94),message(93,99),anchor,message(83),message(80,10,65n)];
  }};
  const result=await aroundMessage(client,entry,88,{timeline:true});
  assert.deepEqual(calls,[{ids:[88]},{limit:41,offsetId:88,addOffset:-20,replyTo:10}]);
  assert.equal(result.target,88);assert.deepEqual(result.messages.map(m=>m.id),[83,88,94]);
  await assert.rejects(aroundMessage(client,{...entry,topic:99},88,{timeline:true}),{status:404});
});
test('упоминания, реакции и новые голоса запрашиваются отдельно с курсором внутри выбранной темы',async()=>{
  const calls=[];
  const client={invoke:async rpc=>{
    calls.push(rpc);
    return {messages:[message(24),message(23,999),message(22,10,65n)],users:[],chats:[]};
  }};
  for(const mode of ['mentions','reactions','pollVotes']){
    const page=await findInChat(client,entry,{mode,before:27});
    assert.deepEqual(page.messages.map(m=>m.id),[24]);
    assert.equal(page.next,null);
  }
  assert.deepEqual(calls.map(c=>c.className),['messages.GetUnreadMentions','messages.GetUnreadReactions','messages.GetUnreadPollVotes']);
  for(const rpc of calls) {
    assert.equal(rpc.peer,peer);assert.equal(rpc.topMsgId,10);assert.equal(rpc.offsetId,27);
  }
});
test('закрепление проверяет право, тип и принадлежность сообщения до изменения в Telegram',async()=>{
  let sent=0;
  const client={getMessages:async()=>[message(15,11)],invoke:()=>sent++};
  const input={id:15,pin:true,onlyMe:true};
  await assert.rejects(pinMessage(client,entry,input),{status:404});
  await assert.rejects(pinMessage(client,{...entry,row:{...entry.row,canPin:false}},input),{status:403});
  await assert.rejects(pinMessage(client,entry,{...input,pin:'true'}),{status:400});
  assert.equal(sent,0);
});
test('закрепление только у себя в личном чате и повторные нажатия',async()=>{
  const personal={peer:new Api.InputPeerUser({userId:21n,accessHash:3n}),row:{id:'21',kind:'user',canPin:true}};
  const m=new Api.Message({id:22,date:1700000000,message:'Тест',peerId:new Api.PeerUser({userId:21n})});
  const calls=[];const client={getMessages:async()=>[m],invoke:rpc=>calls.push(rpc)};
  await pinMessage(client,personal,{id:22,pin:true,onlyMe:true});m.pinned=true;
  await pinMessage(client,personal,{id:22,pin:true,onlyMe:true});
  assert.equal(calls.length,1);assert.equal(calls[0].pmOneside,true);assert.equal(calls[0].silent,true);
});
test('присутствие сохраняет точность, разрешённую пользователем, и учитывает истечение онлайн-статуса',()=>{
  assert.equal(presenceLabel(presenceOf(new Api.UserStatusLastWeek({})),1000),'в сети на этой неделе');
  const status=presenceOf(new Api.UserStatusOnline({expires:110}));
  assert.equal(presenceLabel(status,109000),'в сети');assert.equal(presenceLabel(status,110000),'недавно в сети');
  assert.equal(presenceLabel(presenceOf(new Api.UserStatusEmpty({})),1000),'');
});

const destination={peer,topic:12,row:{id:entry.row.id,canSend:true}};
const forwardInput={ids:[52,51,52],requestId:'fb5a3210-23cb-4ec9-b310-5cb614c0bccf',hideAuthor:true,hideCaption:true,silent:true};
test('пересылка сохраняет порядок, тему и настройки и повторяет тот же random_id при сетевом повторе',async()=>{
  const calls=[];const client={getMessages:async()=>[message(52),message(51)],invoke:async rpc=>{calls.push(rpc);}};
  const result=await forwardSelected(client,entry,destination,forwardInput);
  await forwardSelected(client,entry,destination,forwardInput);
  assert.equal(result.count,2);assert.deepEqual(calls[0].id,[51,52]);assert.equal(calls[0].topMsgId,12);
  assert.equal(calls[0].silent,true);assert.equal(calls[0].dropMediaCaptions,true);
  assert.deepEqual(calls[0].randomId,calls[1].randomId);assert.equal(new Set(calls[0].randomId).size,2);
  assert.ok(calls[0].getBytes().length);
});
test('переход после пересылки использует ID, назначенный Telegram первой отправленной реплике',async()=>{
  const client={getMessages:async(_peer,{ids})=>ids.map(id=>message(id)),invoke:async rpc=>({updates:[
    new Api.UpdateMessageID({randomId:rpc.randomId[1],id:719}),
    new Api.UpdateMessageID({randomId:890n,id:770}),
    new Api.UpdateMessageID({randomId:rpc.randomId[0],id:718}),
  ]})};
  assert.deepEqual(await forwardSelected(client,entry,destination,forwardInput),{count:2,firstMessageId:718});
  client.invoke=async()=>({updates:[new Api.UpdateMessageID({randomId:890n,id:770})]});
  assert.deepEqual(await forwardSelected(client,entry,destination,forwardInput),{count:2});
});

test('повтор точного пакета после потери подтверждения и раздельные ключи для других настроек',async()=>{
  const sent=new Set(),calls=[];
  const duplicate=Object.assign(new Error(),{errorMessage:'RANDOM_ID_DUPLICATE'});
  const client={getMessages:async(_peer,{ids})=>ids.map(id=>message(id)),invoke:async rpc=>{
    calls.push(rpc.randomId);
    if(rpc.randomId.some(id=>sent.has(id)))throw duplicate;
    for(const id of rpc.randomId)sent.add(id);
  }};
  const input={...forwardInput,version:2};
  assert.deepEqual(await forwardSelected(client,entry,destination,input),{count:2});
  assert.deepEqual(await forwardSelected(client,entry,destination,{...input,ids:[51,52]}),{count:2});
  assert.equal(sent.size,2);
  await forwardSelected(client,entry,destination,{...input,silent:false});
  await forwardSelected(client,entry,destination,{...input,ids:[51]});
  assert.equal(sent.size,5);
  const denied=Object.assign(new Error(),{errorMessage:'CHAT_WRITE_FORBIDDEN'});
  await assert.rejects(forwardSelected({...client,invoke:async()=>{throw denied;}},entry,destination,input),denied);
  await forwardSelected(client,entry,destination,forwardInput);
  await assert.rejects(forwardSelected(client,entry,destination,forwardInput),duplicate);
  assert.deepEqual(calls.at(-2),calls.at(-1));
});
test('защищённое, недоступное или чужое сообщение блокирует пересылку всего выделения',async()=>{
  const protectedMessage=message(52);protectedMessage.noforwards=true;
  const expiring=message(52);expiring.media=new Api.MessageMediaPhoto({ttlSeconds:10});
  const cases=[[entry,[message(51),protectedMessage],403],[{...entry,entity:{noforwards:true}},[message(51),message(52)],403],
    [entry,[message(51),expiring],403],[entry,[message(51)],409],[entry,[message(51),message(52,15)],409]];
  for(const [source,items,status] of cases) {
    await assert.rejects(forwardSelected({getMessages:async()=>items,invoke:assert.fail},source,destination,forwardInput),{status});
  }
});
test('удаление без права на чужие сообщения проверяет всю подборку перед операцией',async()=>{
  const own=message(51);own.out=true;
  const ids=[51,52];const other=message(52);let calls=0;
  const client={getMessages:async()=>[own,other],deleteMessages:async(p,list,opts)=>{
    assert.equal(p,peer);assert.deepEqual(list,ids);assert.equal(opts.revoke,true);calls++;}};
  await assert.rejects(deleteSelected(client,entry,{ids,forEveryone:true}),{status:403});
  await assert.rejects(deleteSelected(client,entry,{ids,forEveryone:false}),{status:403});
  assert.equal(calls,0);
  await deleteSelected(client,{...entry,row:{...entry.row,canDeleteOthers:true}},{ids,forEveryone:true});
  assert.equal(calls,1);
});

test('сервер различает отказ Telegram в удалении и исчезновение выбранного сообщения',async()=>{
  const own=message(51);own.out=true;
  for(const [code,status] of [['MESSAGE_DELETE_FORBIDDEN',403],['CHAT_ADMIN_REQUIRED',403],['MSG_ID_INVALID',409],['MESSAGE_ID_INVALID',409]]){
    const client={getMessages:async()=>[own],deleteMessages:async()=>{throw Object.assign(Error(),{errorMessage:code});}};
    await assert.rejects(deleteSelected(client,entry,{ids:[51],forEveryone:true}),{status});
  }
});
test('видимая история исключает исчезнувшие реплики, чужую тему и совпадающий номер из другого канала',async()=>{
  let calls=0;
  const client={getMessages:async(peer,params)=>{
    calls++;assert.deepEqual(params.ids,[15,16,17,18]);return [message(15),message(16,11),message(17,10,77n),new Api.MessageEmpty({id:18})];
  }};
  const result=await visibleMessages(client,entry,[18,17,15,16,15]);
  assert.deepEqual(result.map(m=>m.id),[15]);
  await assert.rejects(visibleMessages(client,entry,[2,0]),{status:400});
  await assert.rejects(visibleMessages(client,entry,null),{status:400});
  assert.equal(calls,1);
});

test('полоса закрепления листает назад в теме и после самого старого возвращается к последнему',async()=>{
 const calls=[],client={invoke:async req=>{
   assert.ok(req instanceof Api.messages.Search);
   assert.equal(req.peer,peer);assert.equal(req.limit,1);assert.equal(req.topMsgId,10);
   assert.ok(req.filter instanceof Api.InputMessagesFilterPinned);calls.push(req.offsetId);
   if(req.offsetId===13)return {messages:[],count:32};
   return {messages:[message(req.offsetId?13:48)],count:32,offsetIdOffset:req.offsetId?31:undefined};
 }};
 const head=await pinnedBanner(client,entry),old=await pinnedBanner(client,entry,14);
 assert.deepEqual([head.count,head.position,head.message.id],[32,32,48]);
 assert.deepEqual([old.count,old.position,old.message.id],[32,1,13]);
 assert.deepEqual(await pinnedBanner(client,entry,13),head);assert.deepEqual(calls,[0,14,13,0]);
 for(const id of [-1,1.5,2147483648,NaN])await assert.rejects(pinnedBanner(client,entry,id),{status:400});
});
test('полоса отличает полную выдачу от приблизительного счётчика и отбрасывает чужую тему',async()=>{
 const result=page=>pinnedBanner({invoke:async()=>page},entry,45);
 assert.deepEqual(await result({messages:[message(14,9)]}),{message:null,count:0});
 assert.deepEqual(await result({messages:[message(45)]}),{message:null,count:0});
 for(const [page,approximate,count] of [[{count:30,inexact:true,offsetIdOffset:3},true,30],[{count:7},false,7],[{},false,null]]){
   const pin=await result({...page,messages:[message(41)]});
   assert.deepEqual([pin.count,pin.position,pin.approximate],[count,null,approximate]);
 }
 const all=new Api.messages.Messages({messages:[message(40),message(30)],chats:[],users:[]});
 const head=await pinnedBanner({invoke:async()=>all},entry);assert.equal(head.position,2);assert.equal(head.count,2);
});
