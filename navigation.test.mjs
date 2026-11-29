import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {readForumBadgePage} from './forum-unread.mjs';
import {webInput} from './src/web-input.js';
import {selectFolder,folderBadge,DialogDirectory,chatInfo} from './dialogs.mjs';
import {getProfile} from './chat-tools.mjs';
import {safeError} from './telegram.mjs';
import {toneWebFrame} from './src/web-display.js';

const folder={id:'9',bots:true,pins:['old'],includes:new Set(['archived']),excludes:new Set(['excluded']),excludeArchived:true};
const dialogs=[
  {id:'old',category:'bots',date:1,unread:0},
  {id:'recent',category:'bots',date:8,unread:73},
  {id:'silent',category:'bots',date:9,unread:2,muted:true},
  {id:'mark',category:'bots',date:7,unreadMark:true},
  {id:'archived',category:'bots',date:15,archived:true},
  {id:'excluded',category:'bots',date:20},
  {id:'archivedAuto',category:'bots',date:22,archived:true},
];

test('отметка из другого клиента меняет состав папки до опроса сервера, отметка поддиалога не меняет родителя',()=>{
  const directory=new DialogDirectory({});
  directory.sources=[{folder:0,ids:[]},{folder:1,ids:[]}];
  const entity=new Api.User({id:11n,bot:true,firstName:'Бот'});
  const id=directory.indexDialog({entity,dialog:{},date:1});
  const row=directory.entries.get(id).row;
  const filter={...folder,excludeRead:true};
  const peer=new Api.DialogPeer({peer:new Api.PeerUser({userId:11n})});
  const update=(unread,savedPeerId)=>directory.invalidate(new Api.UpdateDialogUnreadMark({peer,unread,savedPeerId}));
  update(true);
  assert.deepEqual(selectFolder([row],filter).map(c=>c.id),[id]);
  update(false,peer.peer);
  assert.equal(row.unreadMark,true);
  update(false);
  assert.deepEqual(selectFolder([row],filter),[]);
});

test('истёкшая пауза, общий режим и явное включение звука меняют папку и значок без нового сообщения',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1795490000000});
  const dir=new DialogDirectory({});
  const f={...folder,excludeMuted:true};
  dir.folders=[f,{id:'all'}];dir.updated=dir.headChecked=Date.now();
  dir.sources=[{folder:0,ids:[],done:true},{folder:1,ids:[],done:true}];
  const until=Date.now()/1000+2;
  for(const [id,notifySettings] of [[11,{muteUntil:until}],[12,{}],[13,{muteUntil:0}]]){
    dir.indexDialog({entity:new Api.User({id:BigInt(id),bot:true,firstName:'Бот'}),
      dialog:{topMessage:1,notifySettings},message:{id:1},date:1,unreadCount:1});
  }
  dir.defaults.bots=until+10;
  const list=()=>dir.list({folderId:f.id,limit:8});
  assert.deepEqual((await list()).chats.map(c=>c.id),['13']);
  t.mock.timers.tick(2000);
  const after=await list();
  assert.deepEqual(after.chats.map(c=>c.id),['11','13']);
  assert.equal(after.folders[0].unread,2);
  assert.equal(after.folders[1].unread,3);
  dir.defaults.bots=0;
  assert.deepEqual((await list()).chats.map(c=>c.id),['11','12','13']);
});

test('метки папок следуют настройке Telegram, порядку вкладок и их членству',async()=>{
  let enabled=true,premium=true;
  const filter=(id,color,excluded=false)=>new Api.DialogFilter({id,color,bots:true,
    title:new Api.TextWithEntities({text:'Папка '+id,entities:[]}),pinnedPeers:[],includePeers:[],
    excludePeers:excluded?[new Api.InputPeerUser({userId:11n,accessHash:3n})]:[]});
  const dir=new DialogDirectory({
    getDialogFilters:async()=>({tagsEnabled:enabled,filters:[filter(6,5),filter(2,0),filter(3,-1),filter(4,2,true),filter(5)]}),
    getMe:async()=>({id:7n,premium}),getJoinedCommunities:async()=>[],invoke:async()=>({}),
  });
  dir.sources=[{folder:0,ids:[],done:true},{folder:1,ids:[],done:true}];
  dir.headChecked=Date.now();
  dir.indexDialog({entity:new Api.User({id:11n,bot:true,firstName:'Бот'}),dialog:{},date:1});
  const list=(folderId,extra)=>dir.list({folderId,limit:10,...extra});
  await dir.configure();
  const allRows=await list('all');
  assert.deepEqual(allRows.chats[0].folderTags,['6','2']);
  assert.equal(allRows.folders.find(f=>f.id==='2').color,0);
  assert.deepEqual((await list('6')).chats[0].folderTags,['2']);
  assert.equal((await list('4')).chats.length,0);
  assert.equal((await list('all',{recipients:true})).chats[0].folderTags,undefined);
  assert.equal((await list('all',{query:'бот'})).chats[0].folderTags,undefined);
  enabled=false;await dir.configure();
  assert.equal((await list('all')).chats[0].folderTags,undefined);
  enabled=true;premium=false;await dir.configure();
  assert.equal((await list('all')).chats[0].folderTags,undefined);
});

test('старая строка синхронизируется без входа в чат, включая пометку, архив и исчезновение',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1795490000000});
  const reads=[];
  const users=[21n,22n,23n,24n].map(id=>new Api.User({id,accessHash:9n,firstName:'Демо',bot:true}));
  const peer=user=>new Api.PeerUser({userId:user.id});
  const dir=new DialogDirectory({invoke:async request=>{
    assert.ok(request instanceof Api.messages.GetPeerDialogs);
    reads.push(request.peers.map(p=>String(p.peer.userId)).sort());
    return {users,chats:[],messages:[],dialogs:users.slice(0,3).map((user,i)=>new Api.Dialog({
      peer:peer(user),unreadCount:i===2?1:0,unreadMark:i===1,folderId:i===2?1:0,
    }))};
  }});
  const f={...folder,excludeRead:true};
  dir.folders=[f,{id:'all'},{id:'archive'}];
  dir.sources=[{folder:0,ids:[],done:true},{folder:1,ids:[],done:true}];
  for(const [i,entity] of users.entries()){
    dir.indexDialog({entity,inputEntity:new Api.InputPeerUser({userId:entity.id,accessHash:9n}),
      unreadCount:i===1?0:1,dialog:{},date:100});
  }
  const list=()=>dir.list({folderId:f.id,limit:10});
  dir.updated=dir.headChecked=Date.now();
  assert.deepEqual((await list()).chats.map(c=>c.id),['21','23','24']);
  t.mock.timers.tick(120_000);
  dir.headChecked=Date.now(); // These four rows were outside both refreshed heads.
  const fresh=await list();
  assert.deepEqual(fresh.chats.map(c=>c.id),['22']);
  assert.deepEqual(fresh.folders.map(f=>f.unread),[1,1,1]);
  assert.equal((await list()).chats[0].unreadMark,true);
  assert.deepEqual(reads,[['21','22','23','24']]);
});

test('сверка старых чатов ограничивает пакет и оставляет место прочитанным диалогам',()=>{
  const dir=new DialogDirectory({});
  dir.sources=[{ids:[]}];
  for(let i=0;i<80;i++){
    const id=String(i),row={id,unread:i<40?0:1};
    dir.sources[0].ids.push(id);
    dir.entries.set(id,{row,peer:{id},checkedAt:i});
  }
  dir.queueOlderPeers(200_000);
  assert.equal(dir.dirty.size,32);
  assert.equal([...dir.dirty.keys()].filter(id=>Number(id)<40).length,16);
  for(const id of dir.dirty.keys())dir.entries.get(id).checkedAt=200_000;
  dir.dirty.clear();
  dir.queueOlderPeers(200_001);
  assert.equal(dir.dirty.size,0);
  dir.queueOlderPeers(230_000);
  assert.deepEqual([...dir.dirty.keys()].slice(0,2),['56','57']);
});

test('пометка аккаунта приходит из Telegram и меняется при обновлении профиля',async()=>{
  const original=new Api.User({id:78n,accessHash:19n,firstName:'✓',verified:true});
  const entry={entity:original,row:chatInfo(original)};
  assert.equal(entry.row.identityBadge,'verified');
  assert.equal(chatInfo(new Api.User({id:79n,firstName:'✓',botVerificationIcon:123n})).identityBadge,undefined);
  assert.equal(chatInfo(new Api.Channel({id:91n,title:'Тест',scam:true,verified:true})).identityBadge,'scam');
  for(const [flags,expected] of [[{fake:true},'fake'],[{},undefined]]){
    const fresh=new Api.User({id:78n,accessHash:19n,firstName:'✓',...flags});
    const profile=await getProfile({invoke:async()=>({users:[fresh],fullUser:{}})},entry);
    assert.equal(profile.identityBadge,expected);assert.equal(profile.verified,false);
    assert.equal(entry.row.identityBadge,expected);
  }
});

test('во время паузы Telegram папки отбирают свои чаты из индекса и продолжают обновление после паузы',async()=>{
  const wait=Object.assign(new Error('FLOOD_WAIT'),{errorMessage:'FLOOD_WAIT',seconds:3});
  let calls=0,flood=true;
  const dir=new DialogDirectory({getDialogs:async()=>{calls++;if(flood)throw wait;return [];}});
  dir.folders=[{id:'all',title:'Все чаты'},folder];
  dir.updated=Date.now();dir.sources=[{folder:0,ids:['recent','excluded'],done:true},{folder:1,ids:[],done:true}];
  for(const row of dialogs.filter(r=>['recent','excluded'].includes(r.id)))dir.entries.set(row.id,{row:{archived:false,...row}});
  const show=id=>dir.list({folderId:id,limit:8});
  const first=await show('all');assert.deepEqual(first.chats.map(c=>c.id),['excluded','recent']);
  assert.ok(first.retryAfterMs>0 && first.retryAfterMs<=3000);
  const attempts=calls;
  const second=await show(folder.id);assert.deepEqual(second.chats.map(c=>c.id),['recent']);
  assert.equal(calls,attempts);
  flood=false;dir.listRetryAt=0;
  const next=await show(folder.id);assert.equal(next.retryAfterMs,undefined);assert.ok(calls>attempts);
  const cold=new DialogDirectory({getDialogFilters:async()=>{throw wait;}});
  await assert.rejects(()=>cold.list({folderId:'all',limit:8}),e=>safeError(e).retryAfter===3);
  assert.equal(safeError({errorMessage:'FLOOD_WAIT',seconds:Infinity}).retryAfter,undefined);
});
test('папка сохраняет собственный порядок закреплений, исключения и архив',()=>{
  assert.deepEqual(selectFolder(dialogs,folder).map(r=>r.id),['old','archived','silent','recent','mark']);
  assert.deepEqual(selectFolder(dialogs,{...folder,pins:['mark','old']}).slice(0,2).map(r=>r.id),['mark','old']);
});
test('недавняя дата канала влияет на порядок вкладок, сохраняя дату последней реплики и порядок закреплений',()=>{
  const dir=new DialogDirectory({});
  const channel=new Api.Channel({id:21n,title:'Путешествия',date:500,broadcast:true});
  const id=dir.remember({entity:channel,dialog:{},message:{message:'Маршрут'},date:100});
  const row=dir.entries.get(id).row;
  const older={...row,id:'other',date:400,creationDate:10};
  const recent={...row,id:'new',date:600,creationDate:20};
  const list=[older,row,recent];
  assert.equal(row.date,100);
  for(const folder of [{id:'all'},{id:'custom',broadcasts:true,pins:[],includes:new Set(),excludes:new Set()}]){
    assert.deepEqual(selectFolder(list,folder).map(r=>r.id),['new',id,'other']);
  }
});
test('в папке считаются диалоги, включая ручную пометку и упоминания',()=>{
  assert.deepEqual(folderBadge(dialogs,folder),{unread:3,muted:false});
  assert.deepEqual(folderBadge(dialogs.filter(r=>r.muted),folder),{unread:1,muted:true});
  assert.deepEqual(folderBadge(dialogs.map(r=>({...r,mentions:r.muted?1:0})),folder),{unread:3,muted:false});
});
test('упоминание возвращает тихий архивный чат только в папки, допускающие архив',()=>{
  const row={id:'mentioned',category:'bots',archived:true,muted:true,mentions:1};
  const filter={...folder,excludeMuted:true,excludeRead:true,excludeArchived:false};
  assert.deepEqual(selectFolder([row],filter).map(c=>c.id),['mentioned']);
  assert.equal(selectFolder([row],{...filter,excludeArchived:true}).length,0);
  assert.equal(selectFolder([{...row,mentions:0}],filter).length,0);
  assert.equal(selectFolder([row],{...filter,excludes:new Set(['mentioned'])}).length,0);
});
test('удаление черновика возвращает диалог на место по дате последнего сообщения',()=>{
  const directory = new DialogDirectory({});
  const dialog = {entity:new Api.User({id:11n,firstName:'Анна'}), date:1000,
    message:{message:'Ранее отправлено'},dialog:{draft:new Api.DraftMessage({message:'Договоримся',date:2000})}};
  const id = directory.remember(dialog);
  assert.equal(directory.entries.get(id).row.date,2000);
  dialog.dialog.draft = new Api.DraftMessageEmpty({date:3000});
  directory.remember(dialog);
  assert.equal(directory.entries.get(id).row.date,1000);
  assert.equal(directory.entries.get(id).row.preview,'Ранее отправлено');
});

test('запаздывающая страница папки не возвращает из архива чат и не воскрешает убранный диалог',async()=>{
  const entity=new Api.User({id:95n,firstName:'Test'}),peer=new Api.InputPeerUser({userId:95n,accessHash:8n});
  const make=folderId=>({entity,inputEntity:peer,dialog:{folderId,topMessage:9},message:{id:9},date:30});
  const directory=new DialogDirectory({});
  const source=folder=>({folder,ids:[],iterator:(async function*(){yield make(folder);})()});
  directory.sources=[source(0),source(1)];
  directory.indexDialog(make(0));directory.indexDialog(make(1));
  await directory.readPage(directory.sources[0]);
  assert.deepEqual(directory.sources.map(s=>s.ids),[[],['95']]);
  assert.equal(directory.entries.get('95').row.archived,true);
  directory.setListFolder('95',null);
  await directory.readPage(directory.sources[1]);
  assert.deepEqual(directory.sources.map(s=>s.ids),[[],[]]);
  directory.indexDialog(make(0));assert.deepEqual(directory.sources[0].ids,['95']);
});

test('удаление последнего личного сообщения проверяет у Telegram только нужный диалог, исключая совпадение ID канала',()=>{
  const directory=new DialogDirectory({});
  const user=new Api.User({id:95n,firstName:'Test'}),channel=new Api.Channel({id:77n,title:'Test'});
  for(const entity of [user,channel])directory.remember({entity,inputEntity:{},dialog:{topMessage:22}});
  directory.invalidate(new Api.UpdateDeleteMessages({messages:[22]}));
  assert.deepEqual([...directory.dirty.keys()],['95']);
});
test('покинутый и мигрировавший чаты не входят в список, технический чат возвращается с новым сообщением',()=>{
  const directory=new DialogDirectory({});directory.sources=[{folder:0,ids:[]},{folder:1,ids:[]}];
  const service=new Api.User({id:777000n,firstName:'Telegram'});
  const history=action=>({entity:service,dialog:{topMessage:2},message:action?{action}:undefined});
  directory.indexDialog(history());directory.indexDialog(history(new Api.MessageActionHistoryClear({})));
  directory.indexDialog({entity:new Api.Channel({id:56n,title:'Group',left:true}),dialog:{}});
  directory.indexDialog({entity:new Api.Chat({id:80n,title:'Old',migratedTo:{}}),dialog:{}});
  assert.deepEqual(directory.sources[0].ids,[]);
  directory.indexDialog({...history(),message:{message:'Test'}});
  assert.deepEqual(directory.sources[0].ids,['777000']);
});
const topic=(id,unreadCount=1,hidden=false)=>({className:'ForumTopic',id,topMessage:id*10,date:id,unreadCount,hidden});
const result=(topics,count,orderByCreateDate=false)=>({topics,count,orderByCreateDate,messages:topics.map(t=>({id:t.topMessage,date:200+t.id}))});
test('прочтение содержимого в теме обновляет папку при прежних счётчиках всего форума',async()=>{
  let mentions=1;
  const entity=new Api.Channel({id:70n,title:'Форум',megagroup:true,forum:true,accessHash:5n});
  const peer=new Api.PeerChannel({channelId:70n});
  const raw=new Api.Dialog({peer,topMessage:14,unreadCount:0,unreadMentionsCount:0,notifySettings:{}});
  const directory=new DialogDirectory({
    getForumTopics:async()=>result([{...topic(2,0),unreadMentionsCount:mentions}],1),
    invoke:async()=>({dialogs:[raw],users:[],chats:[entity],messages:[]}),
  });
  directory.folders=[{...folder,id:'new',groups:true,excludeRead:true}];
  directory.sources=[{folder:0,ids:[],done:true},{folder:1,ids:[],done:true}];
  directory.updated=directory.headChecked=Date.now();
  directory.indexDialog({entity,dialog:raw,inputEntity:new Api.InputPeerChannel({channelId:70n,accessHash:5n})});
  const list=()=>directory.list({folderId:'new',limit:10});
  assert.equal((await list()).folders[0].unread,1);
  mentions=0;
  directory.invalidate(new Api.UpdateChannelReadMessagesContents({channelId:70n,messages:[10]}));
  const after=await list();
  assert.deepEqual(after.chats,[]);
  assert.equal(after.folders[0].unread,0);
});
test('непрочитанная папка обнаруживает форум по теме даже при нулевом счётчике родительского диалога',async()=>{
  let topics=[{...topic(2,0),unreadMentionsCount:1},topic(4),{...topic(8,5,true),unreadMentionsCount:3}];
  const directory=new DialogDirectory({getForumTopics:async()=>result(topics,topics.length)});
  const custom={...folder,id:'unread',excludeRead:true,excludeMuted:true,groups:true};
  directory.folders=[custom];
  directory.updated=directory.headChecked=Date.now();
  directory.sources=[{folder:0,ids:[],done:true},{folder:1,ids:[],done:true}];
  const dialog={entity:new Api.Channel({id:70n,title:'Форум',megagroup:true,forum:true}),dialog:{
    topMessage:14,unreadCount:0,notifySettings:{muteUntil:2147483647},
  },unreadCount:0,inputEntity:new Api.InputPeerChannel({channelId:70n,accessHash:5n})};
  const id=directory.indexDialog(dialog);
  let page=await directory.list({folderId:custom.id,limit:20});
  assert.deepEqual(page.chats.map(row=>[row.id,row.unread,row.mentions]),[[id,1,1]]);
  assert.equal(page.folders[0].unread,1);assert.equal(page.folders[0].muted,false);
  directory.entries.get(id).forumBadge.expires=0;
  topics=[topic(2,0),topic(4,0)];
  // A chat outside the head page must refresh even if its parent dialog never changes.
  page=await directory.list({folderId:custom.id,limit:20});
  assert.deepEqual(page.chats,[]);assert.equal(page.folders[0].unread,0);
});
test('форум считает каждую видимую непрочитанную тему один раз, включая короткие страницы',async()=>{
  const pages=[result([topic(1,14),topic(2,9,true)],4),result([topic(1,0),topic(3,2),topic(4,1)],4)];
  const calls=[],scan={seen:new Map()};
  const client={getForumTopics:async(_,o)=>{calls.push(o);return pages.shift();}};
  assert.equal(await readForumBadgePage(client,'peer',scan),null);
  assert.equal(await readForumBadgePage(client,'peer',scan),2);
  assert.deepEqual(calls[1],{limit:100,offsetDate:202,offsetTopic:2,offsetId:20});
});
test('курсор использует дату создания по флагу Telegram и распознаёт повтор страницы',async()=>{
  const scan={seen:new Map()}, client={getForumTopics:async()=>result([topic(1)],8,true)};
  await readForumBadgePage(client,'peer',scan);
  assert.equal(scan.offset.offsetDate,1);
  await assert.rejects(readForumBadgePage(client,'peer',scan),/курсор/);
});
test('удалённые темы и пустой конец страницы не увеличивают счётчик',async()=>{
  const scan={seen:new Map([[12,true]])};
  const client={getForumTopics:async()=>({count:1,topics:[{id:12,className:'ForumTopicDeleted'}],messages:[]})};
  assert.equal(await readForumBadgePage(client,'peer',scan),0);
  client.getForumTopics=async()=>result([],0);
  assert.equal(await readForumBadgePage(client,'peer',{seen:new Map()}),0);
});
test('жесты во время загрузки кадра выполняются в порядке ввода, активация не дублируется',async()=>{
  const hold=Promise.withResolvers(),done=[];
  const enqueue=webInput(async action=>{done.push(action);if(action==='frame')await hold.promise;});
  const batch=['frame','frame','next','next','prev','enter','enter','frame'].map(a=>enqueue(a));
  hold.resolve();await Promise.all(batch);
  assert.deepEqual(done,['frame','next','next','prev','enter']);
});
test('ошибка веб-запроса не блокирует следующую команду',async()=>{
  const results=[];
  const enqueue=webInput(async action=>{if(action==='next')throw Error('сеть');results.push(action);});
  await assert.rejects(enqueue('next'));await enqueue('close');
  assert.deepEqual(results,['close']);
});
test('светлая Mini App темнеет, собственное медиа сохраняет тон и чёрная страница сохраняет фон',()=>{
  const image={width:30,height:10,data:new Uint8ClampedArray(1200).fill(255)};
  assert.equal(toneWebFrame(image,[{x:2,y:2,w:2,h:2}]),true);
  assert.equal(image.data[0],0);assert.equal(image.data[(2*30+2)*4],255);
  assert.equal(toneWebFrame(image,[],true),false);
});

test('фотографии в адаптированном каталоге сохраняют полутона на G2, а подписи остаются контрастными',()=>{
  const image={width:8,height:4,data:new Uint8ClampedArray(8*4*4).fill(255)};
  for(let y=0;y<4;y++)for(let x=0;x<4;x++)image.data.fill(128,(y*8+x)*4,(y*8+x)*4+3);
  assert.equal(toneWebFrame(image,[{x:0,y:0,w:4,h:4}],false,true),true);
  const photo=new Set();
  for(let y=0;y<4;y++)for(let x=0;x<8;x++){
    const value=image.data[(y*8+x)*4];
    if(x<4)photo.add(value);else assert.equal(value,0);
  }
  assert.deepEqual([...photo].sort((a,b)=>a-b),[17,34]);
});

test('удалённые темы на смешанной странице не скрывают живую тему со следующей страницы',async()=>{
  const deleted={id:3,className:'ForumTopicDeleted'};
  const pages=[result([topic(1,2),deleted],2),result([topic(2,5)],2)];
  const scan={seen:new Map()},client={getForumTopics:async()=>pages.shift()};
  assert.equal(await readForumBadgePage(client,'peer',scan),null);
  assert.equal(await readForumBadgePage(client,'peer',scan),2);
});
test('значок темы сохраняет точный ID, цвет и доступен при повторном входе без запроса документов',async()=>{
  const {getTopics}=await import('./chat-tools.mjs');
  const id=9007199254741381n;
  const topics=[new Api.ForumTopic({id:1,title:'General',iconColor:0x6FB9F0}),
    new Api.ForumTopic({id:2,title:'Design',iconEmojiId:id}),new Api.ForumTopic({id:3,title:'Hidden',iconEmojiId:99n,hidden:true})];
  let loads=0;
  const client={getForumTopics:async()=>({topics,count:3,messages:[]}),getCustomEmojiDocuments:async ids=>{
    assert.deepEqual(ids,[id]);loads++;
    return [new Api.Document({id,attributes:[new Api.DocumentAttributeCustomEmoji({alt:'☀'})]})];
  }};
  const entry={row:{canSend:true}};
  for(let visit=0;visit<2;visit++){
    const page=await getTopics(client,entry,{});
    assert.deepEqual(page.topics.map(t=>[t.id,t.iconId,t.icon,t.iconColor]),[[1,null,'',0x6FB9F0],[2,String(id),'☀',undefined]]);
  }
  assert.equal(loads,1);
});
test('повторный вход в большой форум снова выдаёт доступ ко второй странице',async()=>{
  const {getTopics}=await import('./chat-tools.mjs');
  const peer=new Api.InputPeerChannel({channelId:8n,accessHash:1n});
  const entry={peer,row:{id:'-1008',canSend:true},entity:{}};
  const raw=(id,hidden=false)=>new Api.ForumTopic({id,title:'Тема '+id,topMessage:id*10,date:id,hidden});
  const client={getForumTopics:async(_peer,options)=>({count:3,topics:options.offsetTopic?[raw(3)]:[raw(1),raw(2)],messages:[],users:[],chats:[]})};
  for(let i=0;i<2;i++){
    const one=await getTopics(client,entry,{});
    assert.equal(one.next.topic,2);
    const two=await getTopics(client,entry,one.next);
    assert.deepEqual(two.topics.map(t=>t.id),[3]);assert.equal(two.next,null);
  }
  client.getForumTopics=async()=>({count:2,topics:[raw(1),raw(3),new Api.ForumTopicDeleted({id:2})],messages:[],users:[],chats:[]});
  await getTopics(client,entry,{});assert.equal(entry.topics.has(2),false);
});

test('фильтр папки проверяет темы также в режиме единой ленты и сохраняет число сообщений строки',async()=>{
  let topics=[topic(8,0),topic(12,0)];
  const directory=new DialogDirectory({getForumTopics:async()=>result(topics,topics.length)});
  const custom={...folder,id:'unread',excludeRead:true,groups:true};
  directory.folders=[custom,{id:'all'}];
  directory.updated=directory.headChecked=Date.now();
  directory.sources=[{folder:0,ids:[],done:true},{folder:1,ids:[],done:true}];
  const id=directory.indexDialog({entity:new Api.Channel({id:31n,title:'Форум',forum:true,megagroup:true}),
    inputEntity:{},unreadCount:11,dialog:{viewForumAsMessages:true,topMessage:20}});
  let page=await directory.list({folderId:'unread',limit:8});
  assert.deepEqual(page.chats,[]);assert.equal(directory.entries.get(id).row.unread,11);
  topics=[topic(8,4),{...topic(12,1,true),unreadMentionsCount:1}];
  directory.entries.get(id).forumBadge.expires=0;
  page=await directory.list({folderId:'unread',limit:8});
  assert.deepEqual(page.chats.map(row=>[row.id,row.unread,row.folderMentions]),[[id,11,1]]);
  assert.equal(page.folders[0].unread,1);
});

test('обновление после перемещения границы тем начинает с первой страницы и не держит форум устаревшим',async()=>{
  const pages=[result([topic(1,0)],3),result([topic(1,0)],3),result([topic(3),topic(5)],2)];
  const offsets=[];
  const dir=new DialogDirectory({getForumTopics:async(_,o)=>{offsets.push(o.offsetTopic);return pages.shift();}});
  dir.folders=[{id:'all'}];dir.updated=dir.headChecked=Date.now();
  dir.sources=[{folder:0,ids:[],done:true},{folder:1,ids:[],done:true}];
  const id=dir.indexDialog({entity:new Api.Channel({id:31n,title:'Forum',forum:true,megagroup:true}),
    inputEntity:{},unreadCount:4,dialog:{topMessage:21}});
  const list=()=>dir.list({folderId:'all',limit:8});
  await list();await list();
  const scan=dir.entries.get(id).forumBadge;
  assert.ok(scan.retryAt>Date.now());assert.equal(scan.seen.size,0);
  scan.retryAt=0;
  assert.equal((await list()).chats[0].unread,2);
  assert.deepEqual(offsets,[undefined,1,undefined]);
});
