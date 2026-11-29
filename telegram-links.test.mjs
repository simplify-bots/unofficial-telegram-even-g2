import assert from 'node:assert/strict';
import test from 'node:test';
import {Api,utils} from 'teleproto';
import {telegramChatLink} from './src/telegram-links.js';
import {forwardDestination,resolveForwardOrigin,resolveLinkedChat,startLinkedBot} from './telegram-links.mjs';
import {serializeMessage} from './telegram.mjs';

test('нативные адреса Telegram различают чат, профиль, тему, публикацию и параметр запуска',()=>{
 const parse=telegramChatLink;
 assert.equal(parse('https://t.me/abc_bot?start=code_4').start,'code_4');
 assert.equal(parse('tg://resolve?domain=abc_bot&start=').start,'');
 assert.equal(parse('https://t.me/test_chat?profile').profile,true);
 const topic=parse('https://t.me/test_chat/19/51');
 assert.deepEqual(topic,parse('tg://resolve?domain=test_chat&post=51&thread=19'));
 assert.deepEqual(topic,parse('https://t.me/test_chat/51?thread=19'));
 assert.deepEqual(topic,parse('https://test_chat.t.me/19/51'));
 assert.equal(parse('https://test_bot.t.me').username,'test_bot');
 assert.equal(parse('https://t.me/c/6511234555/51').channel,'6511234555');
 assert.deepEqual(parse('tg://privatepost?channel=6511234555&post=51'),parse('https://t.me/c/6511234555/51'));
 assert.deepEqual(parse('https://t.me/s/test_chat/51'),parse('https://telegram.dog/test_chat/51'));
 for(const url of ['https://t.me/test_bot/demo?startapp=abc','https://t.me/test_bot?startapp','https://t.me/test_chat/42?comment=63',
  'https://t.me/test_chat?startgroup=x','https://t.me/+InviteHash','https://t.me/share/url?url=https://example.com','https://example.org/test_chat',
  'https://t.me.evil.example/test_chat','https://user@t.me/test_chat','https://t.me:4001/test_chat','https://t.me/test_chat/0','https://t.me/c/test/4',
  'https://t.me/test_chat/4/2?thread=5','https://t.me/test_chat?thread=4','https://t.me/test_bot?start=x&start=y','https://t.me/test_chat/2147483648'])
  assert.equal(parse(url),null,url);
});
test('открытие ссылки не запускает бота, подтверждённый запуск устойчив к повторной доставке',async()=>{
 const bot=new Api.User({id:42n,accessHash:23n,bot:true,firstName:'Example'}),row={id:'42',name:'Example',kind:'bot',canSend:true};
 const entry={entity:bot,row,peer:utils.getInputPeer(bot)},rpc=[];
 const session={ownerId:'51',authorized:()=>({invoke:async call=>{rpc.push(call);}}),invalidate(){},
  directory:()=>({resolve:async name=>{assert.equal(name,'test_bot');return row;},entries:new Map([['42',entry]])})};
 const route=await resolveLinkedChat(session,telegramChatLink('https://t.me/test_bot?start=token-1'));
 assert.equal(route.start,'token-1');assert.deepEqual(rpc,[]);
 const args={start:route.start,requestId:'abc321bc'.repeat(4)};
 await startLinkedBot(session,entry,args);await startLinkedBot(session,entry,args);
 assert.ok(rpc[0] instanceof Api.messages.StartBot);assert.equal(rpc[0].startParam,route.start);
 assert.equal(rpc[0].randomId,rpc[1].randomId);assert.ok(rpc[0].getBytes().length);
 await assert.rejects(startLinkedBot(session,{...entry,row:{...row,kind:'user'}},args),{status:400});
});
test('закрытая ссылка запрашивает только соответствующий канал, а чужой номер поста отклоняется',async()=>{
 const id=3000001234n,channel=new Api.PeerChannel({channelId:id}),marked=utils.getPeerId(channel);
 const raw=new Api.Message({id:51,message:'Открытый пост',date:1,peerId:channel});
 let items=[raw],recovered;
 const entry={row:{id:marked,kind:'channel'},peer:new Api.InputPeerChannel({channelId:id,accessHash:55n})};
 const session={authorized:()=>({getMessages:async(p)=>{assert.equal(p,entry.peer);return items;}}),
  directory:()=>({entries:new Map(),recover:async id=>{recovered=id;return entry;}})};
 const route=telegramChatLink('https://t.me/c/'+String(id)+'/51');
 const result=await resolveLinkedChat(session,route);assert.equal(recovered,marked);
 assert.equal(result.context.target,51);assert.equal(result.context.messages[0].text,'Открытый пост');
 items=[new Api.Message({id:51,message:'Другая переписка',date:1,peerId:new Api.PeerChannel({channelId:17n})})];
 await assert.rejects(resolveLinkedChat(session,route),{status:404});
});

test('пересылка отличает подписанную публикацию от сообщения в чате, из которого её сохранили',async()=>{
 const saved=new Api.PeerUser({userId:14n}),group=new Api.PeerChat({chatId:16n});
 const channel=new Api.PeerChannel({channelId:18n});
 const entry=(peer,kind)=>({row:{id:utils.getPeerId(peer),kind},peer});
 const source=entry(saved,'saved'),publication=entry(channel,'channel'),conversation=entry(group,'group');
 const fwd=new Api.MessageFwdHeader({fromId:channel,channelPost:31,postAuthor:'Редактор',savedFromPeer:group,savedFromMsgId:72});
 const msg=(peerId,id,message,fwdFrom)=>new Api.Message({peerId,id,message,date:1,fwdFrom});
 const copy=msg(saved,99,'Текст',fwd);
 Object.defineProperty(copy,'forward',{value:{chat:new Api.Channel({id:18n,title:'Маршруты'})}});
 const data=serializeMessage(copy);
 assert.equal(data.forwardName,'Маршруты');assert.equal(data.forwardSignature,'Редактор');
 assert.equal(data.forwardAction,'post');assert.equal(data.savedOrigin,true);
 const items=new Map([[saved,copy],[channel,msg(channel,31,'Оригинал')],[group,msg(group,72,'Копия в группе',fwd)]]);
 const directory={entries:new Map([publication,conversation].map(e=>[e.row.id,e]))};
 const client={getMessages:async(peer,options)=>{
   const m=items.get(peer);return m && (!options.ids || options.ids.includes(m.id)) ? [m] : [];
 }};
 const session={authorized:()=>client,directory:()=>directory};
 for(const [mode,expected,id] of [['author',publication,31],['saved',conversation,72]]){
   const result=await resolveForwardOrigin(session,source,99,mode);
   assert.equal(result.peer,expected.row);assert.equal(result.context.target,id);
   assert.equal(result.context.messages[0].text,items.get(expected.peer).message);
 }
 await assert.rejects(resolveForwardOrigin(session,conversation,72,'saved'),{status:404});
 items.set(channel,msg(group,31,'Совпадает только номер сообщения'));
 await assert.rejects(resolveForwardOrigin(session,source,99,'author'),{status:404});
});

test('скрытый автор остаётся текстом, личная пересылка открывает профиль, импорт не создаёт ссылку',async()=>{
 const from=new Api.PeerUser({userId:18n});
 assert.deepEqual(forwardDestination({fromId:from,channelPost:11},'author'),{peer:from,post:null});
 assert.equal(forwardDestination({imported:true,fromId:from},'author'),null);
 const header=new Api.MessageFwdHeader({fromName:'Скрытый автор',date:1});
 const copy=new Api.Message({id:9,date:1,message:'Пример',fwdFrom:header,peerId:from});
 const row=serializeMessage(copy);
 assert.equal(row.forwardName,'Скрытый автор');assert.equal(row.forwardAction,undefined);assert.equal(row.savedOrigin,false);
 const session={authorized:()=>({getMessages:async()=>[copy]}),directory:()=>assert.fail('Поиск скрытого автора')};
 await assert.rejects(resolveForwardOrigin(session,{row:{id:'18'},peer:from},9,'author'),{status:404});
});

test('именованное упоминание без username сохраняет точный ID и открывает профиль через исходную тему',async()=>{
  const {resolveNamedMention}=await import('./telegram-links.mjs');
  const id=710000000000001n;
  const peer=new Api.InputPeerChannel({channelId:10n,accessHash:1n});
  const source={peer,row:{id:String(utils.getPeerId(peer))},topic:8};
  const name='Тот же Ник';
  const entity=new Api.MessageEntityMentionName({offset:3,length:name.length,userId:id});
  const msg=new Api.Message({id:19,peerId:new Api.PeerChannel({channelId:10n}),replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:8}),date:1,message:'😀 '+name,entities:[entity]});
  assert.equal(serializeMessage(msg).entities[0].userId,String(id));
  const entries=new Map(),user=new Api.User({id,firstName:name,min:true});
  const rpc=[];
  const client={getMessages:async(p,o)=>{assert.equal(p,source.peer);assert.deepEqual(o.ids,[19]);return [msg];},
    invoke:async req=>{
      const ref=req instanceof Api.users.GetUsers?req.id[0]:req.id;
      assert.ok(ref instanceof Api.InputUserFromMessage);assert.equal(ref.peer,source.peer);assert.equal(ref.msgId,19);assert.equal(ref.userId,id);
      rpc.push(req.className);
      if(req instanceof Api.users.GetUsers)return [user];
      assert.ok(req instanceof Api.users.GetFullUser);return {users:[user],fullUser:{about:'Профиль участника'}};
    }};
  const session={authorized:()=>client,directory:()=>({entries})};
  for(const [origin,userId] of [[{...source,topic:9},String(id)],[source,'710000000000002']])
    await assert.rejects(resolveNamedMention(session,origin,19,userId),{status:404});
  assert.deepEqual(rpc,[]);
  const result=await resolveNamedMention(session,source,19,String(id));
  assert.equal(result.profile.id,String(id));assert.equal(result.profile.name,name);assert.equal(result.profile.about,'Профиль участника');
  assert.equal(entries.size,1);assert.equal(rpc.length,2);
});
