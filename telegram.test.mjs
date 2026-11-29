import assert from 'node:assert/strict';
import test from 'node:test';
import { Api, utils } from 'teleproto';
import { DEFAULT_BOT, TelegramSession, groupMessageAvatar, serializeMessage,quoteFields } from './telegram.mjs';

const username = DEFAULT_BOT.username;
const peer = new Api.InputPeerUser({ userId: 1n, accessHash: 2n });
const callback = (text, data) => new Api.ReplyInlineMarkup({ rows: [new Api.KeyboardInlineButtonRow({
  buttons: [new Api.KeyboardInlineButton({ text, type: new Api.InlineButtonTypeCallback({ data: Buffer.from(data) }) })],
})] });
const message = (id, text, markup, editDate) => new Api.Message({
  id, message: text, replyMarkup: markup, peerId: new Api.PeerUser({ userId: 1n }), date: 1700000000, editDate,
});

test('group avatars only resolve the author of a message in the authorized chat and topic', async () => {
  const author=new Api.User({id:7n,firstName:'Maya',photo:new Api.UserProfilePhoto({photoId:42n,dcId:2})});
  const statedPeer=new Api.InputPeerChannel({channelId:8n,accessHash:2n});
  const entry={peer:statedPeer,row:{id:String(utils.getPeerId(statedPeer)),kind:'group'},topic:12};
  const raw=new Api.Message({id:20,peerId:new Api.PeerChannel({channelId:8n}),fromId:new Api.PeerUser({userId:7n}),date:1700000000,message:'Ready',
    replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:12})});
  raw._sender=author;
  let downloads=0;
  const directory={photo:async ({entity,row})=>{
    assert.equal(entity,author);assert.equal(row.photo,'42');downloads++;
    return Buffer.from([1]);
  }};
  const client={getMessages:async (peer,{ids})=>{
    assert.equal(peer,statedPeer);assert.deepEqual(ids,[20]);return [raw];
  }};
  assert.deepEqual(serializeMessage(raw).senderPortrait,{id:'7',photo:'42'});
  assert.deepEqual(await groupMessageAvatar(client,directory,entry,20),Buffer.from([1]));
  assert.equal(await groupMessageAvatar(client,directory,{...entry,topic:13},20),null);
  assert.equal(await groupMessageAvatar(client,directory,{...entry,row:{id:'-1009',kind:'group'}},20),null);
  author.photo=undefined;
  assert.equal(await groupMessageAvatar(client,directory,entry,20),null);
  assert.equal(serializeMessage(raw).senderPortrait,undefined);
  assert.equal(downloads,1);
});

test('contact, venue, live location and file cards expose only their visible Telegram fields', () => {
  const raw=message(120,'');
  const details=media=>{raw.media=media;return serializeMessage(raw).attachment;};
  assert.deepEqual(details(new Api.MessageMediaContact({firstName:'Test',lastName:'Contact',phoneNumber:'+12025550142',vcard:'extra data',userId:0n})),
    {kind:'contact',name:'Test Contact',phone:'+12025550142'});
  const geo=new Api.GeoPoint({lat:0,long:2.12345678,accessHash:123n});
  assert.deepEqual(details(new Api.MessageMediaVenue({geo,title:'A place',address:'Main St',provider:'',venueId:'',venueType:''})),
    {kind:'place',name:'A place',address:'Main St',point:'0, 2.123457',expires:null});
  assert.equal(details(new Api.MessageMediaGeoLive({geo,period:60})).expires,raw.date+60);
  assert.equal(details(new Api.MessageMediaGeoLive({geo,period:2147483647})).expires,null);
  assert.equal(details(new Api.MessageMediaGeo({geo:new Api.GeoPointEmpty()})).point,'');
  const doc=new Api.Document({id:42n,size:2048n,mimeType:'application/pdf',attributes:[new Api.DocumentAttributeFilename({fileName:'Example.pdf'})]});
  const file=new Api.MessageMediaDocument({document:doc});
  assert.deepEqual(details(file),{kind:'file',name:'Example.pdf',size:2048,reader:{kind:'pdf',key:'42'}});
  file.spoiler=true;assert.equal(details(file),null);
  file.spoiler=false;file.ttlSeconds=10;assert.equal(details(file),null);
});

function sessionFor(initial) {
  let messages = initial;
  const requests = [];
  const session = new TelegramSession();
  session.stage = 'ready';
  session.bots.get(username).peer = peer;
  session.client = {
    getMessages: async (_, { ids }) => ids ? ids.map(id => messages.find(item => item.id === id)) : messages,
    markAsRead: async () => true,
    invoke: async rpc => { requests.push(rpc); return { message: 'Готово' }; },
    sendMessage: async (_, request) => { requests.push(request); },
  };
  return { session, requests, sync(next) { messages = next; session.invalidate(); } };
}

test('ответ цитирует выбранное вхождение, переносит оформление и сохраняет идентичность повтора',async()=>{
  const original=message(31,'📅 завтра. Затем завтра утром!');
  const offset=original.message.lastIndexOf('завтра');
  original.entities=[new Api.MessageEntityItalic({offset:offset-2,length:9}),
    new Api.MessageEntitySpoiler({offset:offset+6,length:5})];
  const quote={text:'завтра утром',offset};
  const {session,requests}=sessionFor([original]);
  session.dialogs={entries:new Map([['1',{peer,row:{id:'1',canSend:true}}]]),invalidate(){}};
  const submit=(q,id)=>session.send('1','Хорошо',undefined,31,id,false,undefined,[],q);
  const id='ac'.repeat(16);
  await submit(quote,id);
  const first=requests[0];
  assert.equal(first.replyTo.quoteOffset,offset);
  assert.equal(first.replyTo.quoteText,quote.text);
  assert.deepEqual(first.replyTo.quoteEntities.map(e=>[e.className,e.offset,e.length]),[
    ['MessageEntityItalic',0,7],['MessageEntitySpoiler',6,5]]);
  assert.ok(first.getBytes().length>0);
  await submit(quote,id);
  await submit({text:'завтра',offset:3},id);
  assert.equal(String(first.randomId),String(requests[1].randomId));
  assert.notEqual(String(first.randomId),String(requests[2].randomId));
  await submit(quote);
  assert.equal(requests[3].replyTo.quoteText,quote.text);
  await assert.rejects(submit({...quote,offset:0},id),{status:409});
  assert.throws(()=>quoteFields(original,{text:'\uD83D',offset:0}),{status:400});
  assert.equal(requests.length,4);
});

test('text delivery survives a lost receipt and keeps intentional repeats, accounts and topics distinct', async () => {
  const requestId = '0123456789abcdef'.repeat(2);
  const text = 'literal **text**';
  const base = {peer, row:{id:'1',canSend:true}};
  const original = message(31,'Original');
  original.replyTo = new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:22});
  function connected(ownerId) {
    const result = sessionFor([original]);
    result.session.ownerId = ownerId;
    result.session.dialogs = {entries:new Map([['1',{...base,topics:new Map([[22,{...base,topic:22}]])}]]),invalidate(){}};
    return result;
  }
  const first = connected(42);
  await first.session.send('1',text,22,31,requestId);
  const rpc = first.requests[0];
  assert.ok(rpc instanceof Api.messages.SendMessage);
  assert.ok(rpc.getBytes().length > 0);
  assert.deepEqual([rpc.replyTo.replyToMsgId,rpc.replyTo.topMsgId],[31,22]);
  assert.equal(rpc.message,text);
  const retry = connected(42);
  await retry.session.send('1',text,22,31,requestId);
  assert.equal(String(retry.requests[0].randomId),String(rpc.randomId));
  await first.session.send('1',text,22,31,'f'.repeat(32));
  await first.session.send('1',text+'!',22,31,requestId);
  await first.session.send('1',text,22,undefined,requestId);
  await first.session.send('1',text,undefined,undefined,requestId);
  const other = connected(43);
  await other.session.send('1',text,22,31,requestId);
  assert.equal(new Set([...first.requests,...other.requests].map(item=>String(item.randomId))).size,6);
  await assert.rejects(first.session.send('1',text,22,31,'bad'),{status:400});
  first.session.client.invoke = async () => {throw Object.assign(Error(),{errorMessage:'RANDOM_ID_DUPLICATE'});};
  assert.deepEqual(await first.session.send('1',text,22,31,requestId),{});
  first.session.client.invoke = async () => {throw Object.assign(Error(),{errorMessage:'CHAT_WRITE_FORBIDDEN'});};
  await assert.rejects(first.session.send('1',text,22,31,requestId),{errorMessage:'CHAT_WRITE_FORBIDDEN'});
});

test('press sends genuine Telegram callback bytes with the chat and message ID', async () => {
  const original = message(17, 'Следующий?', callback('Далее', 'lesson:next'));
  const { session, requests } = sessionFor([original]);
  const [[button]] = serializeMessage(original).buttons;
  assert.equal(button.kind, 'callback');
  assert.equal(button.data, undefined);
  const result = await session.press(username, { ...button, messageId: 17 });
  assert.equal(result.notice, 'Готово');
  assert.ok(requests[0] instanceof Api.messages.GetBotCallbackAnswer);
  assert.equal(requests[0].peer, peer);
  assert.equal(requests[0].msgId, 17);
  assert.equal(requests[0].data.toString(), 'lesson:next');
});

test('edits replace existing messages, deletions remove them and stale buttons cannot execute', async () => {
  const original = message(17, 'Вопрос', callback('Старый вариант', 'old'));
  const newer = message(18, 'Временно', null);
  const { session, sync, requests } = sessionFor([newer, original]);
  const old = await session.history(username, { limit: 40 });
  assert.deepEqual(old.messages.map(item => item.id), [17, 18]);
  assert.equal(await session.history(username, { limit: 40, after: old.revision }), null);
  sync([message(17, 'Исправленный вопрос', callback('Новый вариант', 'new'), 1700000010)]);
  const updated = await session.history(username, { limit: 40, after: old.revision });
  assert.deepEqual(updated.messages.map(item => item.id), [17]);
  assert.equal(updated.messages[0].text, 'Исправленный вопрос');
  assert.equal(updated.messages[0].editDate, 1700000010);
  assert.equal(updated.messages[0].buttons[0][0].text, 'Новый вариант');
  await assert.rejects(session.press(username, { ...old.messages[0].buttons[0][0], messageId: 17 }), { status: 409 });
  assert.equal(requests.length, 0);
});

test('a text keyboard sends exact text without parse-mode transformations', async () => {
  const markup = new Api.ReplyKeyboardMarkup({ rows: [new Api.KeyboardButtonRow({ buttons: [new Api.KeyboardButton({ text: 'A ** B', type: new Api.ButtonTypeDefault() })] })] });
  const original = message(24, 'Выбери', markup);
  const { session, requests } = sessionFor([original]);
  await session.press(username, { ...serializeMessage(original).buttons[0][0], messageId: 24 });
  assert.deepEqual(requests[0], { message: 'A ** B', parseMode: false });
});

test('a copy button returns the current literal text without contacting the bot or sending a message', async () => {
  const keyboard = type => new Api.ReplyInlineMarkup({ rows: [new Api.KeyboardInlineButtonRow({
    buttons: [new Api.KeyboardInlineButton({ text: 'Код', type })],
  })] });
  const original = message(28, 'Буфер', keyboard(new Api.InlineButtonTypeCopy({ copyText:'TEST-**123**' })));
  const { session, requests, sync } = sessionFor([original]);
  const [[button]] = serializeMessage(original).buttons;
  assert.equal(button.kind, 'copy');
  assert.equal(button.copyText, undefined);
  assert.deepEqual(await session.press(username, { ...button, messageId: 28 }), { copiedText:'TEST-**123**' });
  sync([message(28, 'Буфер', keyboard(new Api.InlineButtonTypeCopy({ copyText:'OTHER' })))]);
  await assert.rejects(session.press(username, { ...button, messageId:28 }), { status:409 });
  const blocked = message(28, 'Закрыто', keyboard(new Api.InlineButtonTypeDisabled()));
  sync([blocked]);
  const [[disabled]] = serializeMessage(blocked).buttons;
  assert.equal(disabled.kind,'disabled');
  await assert.rejects(session.press(username,{ ...disabled,messageId:28 }),{ status:409 });
  assert.equal(requests.length,0);
});

test('a forum button can be pressed only from the topic that owns its message', async () => {
  const original = message(72, 'Бот', callback('Дальше', 'fixture'));
  original.replyTo = new Api.MessageReplyHeader({ forumTopic:true,replyToMsgId:60 });
  const { session, requests } = sessionFor([original]);
  const base = { row:{id:'1'}, peer };
  session.dialogs = { entries:new Map([['1',{ ...base, topics:new Map([[51,{...base,topic:51}],[60,{...base,topic:60}]]) }]]), invalidate() {} };
  const [[button]] = serializeMessage(original).buttons;
  await assert.rejects(session.press('1',{ ...button,messageId:72 },51),{ status:409 });
  assert.equal(requests.length,0);
  await session.press('1',{ ...button,messageId:72 },60);
  assert.equal(requests.length,1);
});

test('повтор передачи ответа клавиатуре и новое нажатие в теме различимы для Telegram',async()=>{
  const label='  A ** B  ';
  const markup=new Api.ReplyKeyboardMarkup({rows:[new Api.KeyboardButtonRow({buttons:[
    new Api.KeyboardButton({text:label,type:new Api.ButtonTypeDefault()})]})]});
  const original=message(72,'Выбери',markup);
  original.replyTo=new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:60});
  const {session,requests}=sessionFor([original]);
  const base={row:{id:'1',kind:'group',canSend:true},peer};
  session.dialogs={entries:new Map([['1',{...base,topics:new Map([[60,{...base,topic:60}]])}]]),invalidate(){}};
  const button=serializeMessage(original).buttons[0][0];
  const tap=requestId=>session.press('1',{...button,messageId:72,requestId},60);
  await tap('a'.repeat(32));await tap('a'.repeat(32));await tap('b'.repeat(32));
  assert.equal(requests[0].message,label);
  assert.equal(requests[0].replyTo.replyToMsgId,72);
  assert.equal(requests[0].replyTo.topMsgId,60);
  assert.equal(requests[0].randomId,requests[1].randomId);
  assert.notEqual(requests[0].randomId,requests[2].randomId);
  await assert.rejects(tap('x'),{status:400});
  base.row.canSend=false;
  await assert.rejects(tap('a'.repeat(32)),{status:403});
  assert.equal(requests.length,3);
});

test('личный бот восстанавливает клавиатуру старше первых 40 сообщений за один запрос',async()=>{
  const markup=new Api.ReplyKeyboardMarkup({rows:[new Api.KeyboardButtonRow({buttons:[
    new Api.KeyboardButton({text:'Ещё',type:new Api.ButtonTypeDefault()})]})]});
  const {session}=sessionFor([]),limits=[];
  const rows=Array.from({length:90},(_,i)=>message(90-i,'',i===67?markup:null));
  session.client.getMessages=async(_,opts)=>{limits.push(opts.limit);return rows.slice(0,opts.limit);};
  const fresh=()=>session.history(username,{limit:40,force:true});
  assert.equal((await fresh()).messages.length,40);
  assert.equal((await fresh()).replyKeyboard.id,23);
  rows.unshift(message(91,'Готово',new Api.ReplyKeyboardHide({})));
  assert.equal((await fresh()).replyKeyboard,null);
  assert.deepEqual(limits,[100,40,40]);
});

test('новая клавиатура отзывает предыдущую кнопку, даже если исходное сообщение осталось',async()=>{
  const markup=new Api.ReplyKeyboardMarkup({rows:[new Api.KeyboardButtonRow({buttons:[
    new Api.KeyboardButton({text:'Ещё',type:new Api.ButtonTypeDefault()})]})]});
  const old=message(24,'Один',markup);
  const {session,sync,requests}=sessionFor([old]);
  await session.history(username,{limit:40});
  sync([message(25,'Два',markup),old]);
  await assert.rejects(session.press(username,{...serializeMessage(old).buttons[0][0],messageId:24}),{status:409});
  assert.equal(requests.length,0);
});
