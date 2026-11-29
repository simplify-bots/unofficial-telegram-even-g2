import assert from 'node:assert/strict';
import test from 'node:test';
import {Api,utils} from 'teleproto';
import {currentForumTopic,getTopics,setTopicClosed,unreadForumTopics} from './chat-tools.mjs';
import {DialogDirectory} from './dialogs.mjs';
import {hudModel} from './src/hud.js';

const peer=new Api.InputPeerChannel({channelId:17n,accessHash:19n});
const group=(rights={})=>new Api.Channel({id:17n,title:'Club',forum:true,megagroup:true,...rights});

test('чтение с другого устройства опережает каталог и не затрагивает соседнюю тему', async () => {
  const entry = {peer, entity:group(), row:{id:utils.getPeerId(peer).toString(), forum:true}};
  const topic = (id, readInboxMaxId, unreadCount) =>
    new Api.ForumTopic({id, title:String(id), topMessage:100, readInboxMaxId, unreadCount});
  const snapshot = rows => ({topics:rows, count:rows.length, messages:[], users:[], chats:[]});
  const waiting = Promise.withResolvers();
  const dir = new DialogDirectory();
  dir.entries.set(entry.row.id, entry);
  const read = (id, max) => dir.invalidate(new Api.UpdateReadChannelDiscussionInbox({
    channelId:17n, topMsgId:id, readMaxId:max,
  }));
  const stale = snapshot([topic(10, 80, 6), topic(20, 80, 6)]);
  const first = getTopics({getForumTopics:() => waiting.promise}, entry, {});
  read(10, 100);
  waiting.resolve(stale);
  assert.deepEqual((await first).topics.map(t => t.unread), [0,6]);
  assert.equal(entry.topics.get(10).row.readInbox, 100);
  assert.equal(entry.topics.get(20).row.readInbox, 80);

  read(20, 90);
  const fresh = snapshot([topic(10, 100, 0), topic(20, 90, 2)]);
  let requests = 0;
  const client = {getForumTopics:async () => ++requests === 1 ? stale : fresh};
  assert.deepEqual((await getTopics(client, entry, {})).topics.map(t => t.unread), [0,2]);
  assert.equal(requests, 2);
  assert.equal(entry.topics.get(20).row.readInbox, 90);

  let outdated = 0;
  const stillStale = {getForumTopics:async () => { outdated++; return stale; }};
  await assert.rejects(getTopics(stillStale, entry, {}), /счётчик/);
  assert.equal(outdated, 2);
  assert.equal(entry.topics.get(20).row.unread, 2);

  dir.client = {getForumTopics:async () => snapshot([topic(10,80,6), topic(20,90,2)])};
  assert.deepEqual((await dir.unreadTopicIds(entry)).ids, [20]);
  const newer = snapshot([new Api.ForumTopic({...topic(10,100,1),topMessage:101})]);
  assert.equal((await getTopics({getForumTopics:async () => newer}, entry, {})).topics[0].unread, 1);
});

test('чтение темы бота на телефоне не переносит границу в соседнюю тему и основной чат', async () => {
  const bot = new Api.User({id:38n, accessHash:1n, firstName:'Помощник', bot:true, botForumView:true});
  const directory = new DialogDirectory();
  const id = directory.remember({entity:bot, inputEntity:utils.getInputPeer(bot),
    dialog:new Api.Dialog({readInboxMaxId:25, topMessage:100})});
  const entry = directory.entries.get(id);
  const serverPage = {
    topics:[10,20].map(topicId => new Api.ForumTopic({id:topicId, title:'Тема '+topicId,
      topMessage:100, readInboxMaxId:50, unreadCount:4})),
    count:2, users:[], chats:[], messages:[],
  };
  const client = {getForumTopics:async () => serverPage};
  await getTopics(client, entry, {});
  const update = (maxId, topMsgId) => directory.invalidate(new Api.UpdateReadHistoryInbox({
    peer:new Api.PeerUser({userId:bot.id}), maxId, topMsgId, stillUnreadCount:0,
  }));
  update(100,10);
  assert.equal(entry.row.readInbox,25);
  assert.equal(entry.topics.get(10).row.unread,0);
  assert.equal(entry.topics.get(20).row.unread,4);
  update(75,10);
  assert.deepEqual((await getTopics(client,entry,{})).topics.map(t=>t.unread),[0,4]);
  assert.equal(entry.topics.get(10).row.readInbox,100);
  update(80);
  assert.equal(entry.row.readInbox,80);
  assert.equal(entry.topics.get(20).row.readInbox,50);
});

test('поиск передаёт запрос и курсор в Telegram и не смешивает результаты разных запросов',async()=>{
  const entry={peer,entity:group(),row:{id:utils.getPeerId(peer).toString(),forum:true}};
  const calls=[];
  const client={getForumTopics:async(target,params)=>{
    assert.equal(target,peer);
    calls.push(params);
    const ids=params.offsetTopic ? [30] : [10,20];
    return {count:3,topics:ids.map(id=>new Api.ForumTopic({id,title:'Topic '+id,date:id,topMessage:id+100})),
      messages:[],users:[],chats:[]};
  }};
  const first=await getTopics(client,entry,{},null,'team');
  assert.deepEqual(first.next,{date:20,message:120,topic:20});
  const other=await getTopics(client,entry,first.next,null,'tea');
  assert.equal(other.next.topic,30);
  const reset=await getTopics(client,entry,{},null,'team');
  assert.equal((await getTopics(client,entry,reset.next,null,'team')).next,null);
  await getTopics(client,entry,{});
  assert.deepEqual(calls.map(p=>p.search),['team','tea','team','team',undefined]);
  assert.deepEqual(calls[3],{limit:50,offsetDate:20,offsetId:120,offsetTopic:20,search:'team'});
});

test('фильтр возвращает видимые непрочитанные темы постранично в порядке Telegram и учитывает чтение с другого устройства',async()=>{
  const entry={peer,entity:group(),row:{id:utils.getPeerId(peer).toString(),forum:true,canSend:true}};
  const topic=(id,unread)=>new Api.ForumTopic({id,title:'Тема '+id,unreadCount:unread,date:100,topMessage:1000+id});
  const all=Array.from({length:122},(_,i)=>topic(i+1,i%2===0?0:1));
  all[1].hidden=true;all[0].unreadMentionsCount=1;
  const result=topics=>({topics,count:all.length,users:[],chats:[],messages:[]});
  let scans=0;
  const client={
    async getForumTopics(target,{offsetTopic}){
      assert.equal(target,peer);scans++;
      return result(offsetTopic ? all.slice(offsetTopic) : all.slice(0,100));
    },
    async invoke(rpc){
      assert.ok(rpc instanceof Api.messages.GetForumTopicsByID);assert.equal(rpc.peer,peer);
      return result([topic(600,8),...rpc.topics.map(id=>all[id-1]).reverse()]);
    },
  };
  const dir=new DialogDirectory(client);dir.entries.set(entry.row.id,entry);
  const load=after=>unreadForumTopics(client,dir,entry,after);
  const [partial,other]=await Promise.all([load(),load()]);
  assert.ok(partial.scanning);assert.deepEqual(partial,other);assert.equal(scans,1);
  const first=await load(),second=await load(first.next.topic);
  assert.equal(first.scanning,false);assert.equal(first.topics.length,50);
  assert.equal(second.next,null);assert.equal(scans,2);
  assert.deepEqual([...first.topics,...second.topics].map(t=>t.id),all.filter(t=>t.unreadCount && !t.hidden).map(t=>t.id));
  assert.equal(entry.topics.has(600),false);
  all[3].unreadCount=0;
  assert.equal((await load()).topics.some(t=>t.id===4),false);
  dir.invalidate(new Api.UpdateReadChannelDiscussionInbox({channelId:17n,topMsgId:4,readMaxId:1004}));
  assert.equal((await load()).scanning,true);
  await load();assert.equal(scans,4);
  all[0].unreadCount=1;
  dir.invalidate(new Api.UpdateNewChannelMessage({message:new Api.Message({id:3333,peerId:new Api.PeerChannel({channelId:17n})})}));
  assert.equal((await load()).topics[0].id,1);
});

test('ошибка сканирования доходит до открытого фильтра и не превращается в пустой форум',async()=>{
  const entry={peer,entity:group(),row:{id:'-1000000000017',forum:true}};
  let calls=0;
  const error=Object.assign(new Error('Ограничение запросов'),{seconds:33,errorMessage:'FLOOD_WAIT'});
  const client={getForumTopics:async()=>{calls++;throw error;}},dir=new DialogDirectory(client);
  await assert.rejects(()=>unreadForumTopics(client,dir,entry),error);
  await assert.rejects(()=>unreadForumTopics(client,dir,entry),error);
  assert.equal(calls,1);assert.ok(dir.topicRetryAt>Date.now());
});

function fixture(entity=group({creator:true})) {
  const entry={peer,entity,row:{id:'-1000000000017',canSend:true,canVoice:true}};
  const result={id:71,title:'Weekend',closed:false};
  const edits=[];
  const client={getEntity:async()=>entity,invoke:async rpc=>{
    if(rpc instanceof Api.messages.EditForumTopic){
      edits.push(rpc);result.closed=rpc.closed;return {};
    }
    assert.ok(rpc instanceof Api.messages.GetForumTopicsByID);
    assert.deepEqual(rpc.topics,[71]);
    return {topics:[new Api.ForumTopic(result)],users:[],chats:[],messages:[]};
  }};
  return {client,entry,result,edits};
}

test('владелец и администратор меняют состояние выбранной темы; повтор не отправляет вторую команду',async()=>{
  for(const entity of [group({creator:true}),group({adminRights:new Api.ChatAdminRights({manageTopics:true})}),
    new Api.User({id:17n,bot:true,botForumCanManageTopics:true})]){
    const {client,entry,edits}=fixture(entity);
    const change=closed=>setTopicClosed(client,entry,{id:71,previousName:'Weekend',closed});
    const closed=await change(true);
    assert.equal(closed.closed,true);assert.equal(entry.topics.get(71).row.canSend,false);
    assert.equal((await change(true)).closed,true);
    assert.equal((await change(false)).closed,false);assert.equal(entry.topics.get(71).row.canVoice,true);
    assert.deepEqual(edits.map(r=>[r.peer,r.topicId,r.closed,r.title]),[[peer,71,true,undefined],[peer,71,false,undefined]]);
  }
});
test('сверка темы учитывает отзыв прав, смену названия и скрытие темы другим клиентом',async()=>{
  const {client,entry,result,edits}=fixture();
  const change=()=>setTopicClosed(client,entry,{id:71,previousName:'Weekend',closed:true});
  for(const entity of [group(),group({left:true,creator:true}),group({adminRights:new Api.ChatAdminRights({pinMessages:true})}),new Api.User({id:17n,bot:true})]){
    client.getEntity=async()=>entity;
    await assert.rejects(change,{status:403});
  }
  client.getEntity=async()=>group({creator:true});result.title='Weekdays';
  await assert.rejects(change,{status:409});
  result.hidden=true;await assert.rejects(change,{status:404});assert.equal(entry.topics.has(71),false);
  result.hidden=false;result.id=72;
  assert.equal(await currentForumTopic(client,entry,71),null);
  assert.equal(entry.topics.has(72),false);assert.deepEqual(edits,[]);
});
test('закрытие во время набора сохраняет редактируемый текст и убирает отправку, повторное открытие снимает запрет',()=>{
  const state={stage:'ready',chatDirectory:true,peer:{id:'17',kind:'group',name:'Club',canSend:true,canVoice:true},
    topic:{id:71,name:'Weekend',closed:true,canManage:false},view:{name:'editor',target:'message',alphabet:'ru'},draft:'Оставь этот текст',cursor:16,
    messages:[],hiddenKeyboards:new Map(),bots:[],account:{id:'me'}};
  const editor=hudModel(state);
  assert.equal(editor.composer.draft,state.draft);assert.equal(editor.composer.hint,'Тема закрыта');
  assert.equal(editor.actions.find(a=>a.action==='submit').disabled,true);
  const keyboard=editor.actions.find(a=>a.action==='section' && a.value==='keys');
  assert.equal(keyboard.disabled,false);
  const keyboardView=hudModel({...state,view:{...state.view,section:keyboard.value}});
  assert.equal(keyboardView.actions.find(a=>a.action==='group').disabled,false);
  const menu=()=>hudModel({...state,view:{name:'commands'}}).actions;
  assert.equal(menu().some(a=>a.action==='topicStatus'),false);
  state.topic.canManage=true;assert.equal(menu().find(a=>a.action==='topicStatus').label,'Открыть тему');
  state.topic.closed=false;assert.equal(hudModel(state).actions.find(a=>a.action==='submit').disabled,false);
  const changed={...state,view:{name:'topicStatus',previousName:'Other',closed:true,id:71}};
  assert.equal(hudModel(changed).actions.find(a=>a.action==='changeTopicStatus').disabled,true);
});
