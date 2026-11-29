import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Api,utils} from 'teleproto';
import {DialogDirectory} from './dialogs.mjs';
import {assistantStore} from './assistant-store.mjs';
import {dailyDigests,digestClock,digestText,digestCounts} from './digest.mjs';
import {deliverReminder} from './reminders.mjs';

const owner=82,bot=34;
const target={row:{id:'-10070',name:'Проект'},peer:new Api.InputPeerChannel({channelId:70n,accessHash:2n})};
const second={row:{id:'69',name:'Личные заметки'},peer:new Api.InputPeerUser({userId:69n,accessHash:10n})};
const clock=Date.parse('2026-10-25T00:40:00Z');
const config={time:'02:30',zone:'Europe/Paris',language:'ru',bot,device:'active-device'};
function setup(t) {
 const root=mkdtempSync(join(tmpdir(),'digest-test-'));
 const store=assistantStore(18,root);
 t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
 store.prepare(owner);store.accept({bot:{id:bot,is_bot:true,username:'example_bot'},user:{id:owner}});
 return {root,store,digest:store.digest};
}
function transport(){
 return {invoke:async rpc=>{
   assert.ok(rpc instanceof Api.messages.GetPeerDialogs);
   return {dialogs:rpc.peers.map(p=>new Api.Dialog({peer:p.peer instanceof Api.InputPeerChannel?new Api.PeerChannel({channelId:p.peer.channelId}):new Api.PeerUser({userId:p.peer.userId}),
     unreadCount:4,unreadMentionsCount:2,unreadReactionsCount:1})),users:[],chats:[],messages:[{message:'лишний текст',media:'лишнее вложение'}]};
 }};
}

test('сводка читает только выбранные счётчики и исключает сообщения, вложения и ключи доступа',async t=>{
 const {digest}=setup(t);
 digest.select(owner,target,true);digest.select(owner,second,true);
 assert.deepEqual(digest.visible(owner).chats.map(c=>Object.keys(c)),[['id','title'],['id','title']]);
 const rows=await digestCounts(transport(),digest.peers(owner));
 assert.equal(rows[0].unread,4);assert.equal(rows[0].mentions,2);assert.equal(rows[0].reactions,1);
 assert.equal(rows[0].title,target.row.name);assert.equal(rows[1].title,second.row.name);
 assert.doesNotMatch(JSON.stringify(rows),/лишн|access/);
 assert.match(digestText(rows,'fr'),/non lus 4/);assert.deepEqual(digest.visible(owner+1).chats,[]);
});
test('подборка показывает актуальное фото ранее сохранённого канала при добавлении, замене и удалении аватарки',async()=>{
 const first=9007199254740993n,downloads=[];
 let photoId=first;
 const makeChannel=()=>new Api.Channel({id:70n,title:'Новости',accessHash:2n,broadcast:true,
   photo:photoId?new Api.ChatPhoto({photoId,dcId:1}):new Api.ChatPhotoEmpty()});
 const id=String(utils.getPeerId(makeChannel())),peers=[{id,title:'Новости',kind:'channel',access:'2'}];
 const client={
   invoke:async()=>({dialogs:[new Api.Dialog({peer:new Api.PeerChannel({channelId:70n})})],users:[],chats:[makeChannel()]}),
   downloadProfilePhoto:async(entity,{isBig})=>{
     assert.equal(isBig,false);
     const version=String(entity.photo.photoId);downloads.push(version);return Buffer.from(version);
   },
 };
 const directory=new DialogDirectory(client);
 for(photoId of [first,first,first+1n,null]){
   const [row]=await digestCounts(client,peers,directory);
   assert.equal(row.kind,'channel');assert.equal(row.photo,photoId?.toString() ?? null);
   const image=await directory.photo(directory.entries.get(id));
   assert.equal(image?.toString() ?? null,row.photo);
 }
 assert.deepEqual(downloads,[String(first),String(first+1n)]);
 assert.ok(!Object.hasOwn((await digestCounts(client,peers))[0],'photo'));
});
test('таймер отправляет один дневной отчёт через повтор часа, перезапуск и повтор опроса',async t=>{
 const {digest,store,root}=setup(t);digest.select(owner,target,true);
 digest.configure(owner,config,Date.parse('2026-10-24T23:51:00Z'));
 assert.equal(digestClock(config.time,config.zone,clock).day,'20261025');
 const sessions={recognizes:()=>true,loadReference:async()=>({token:'test'})};
 let calls=0;
 const restore=async()=>({session:{ownerId:owner,authorized:()=>{calls++;return transport();}}});
 const runner=dailyDigests(digest,sessions,restore);
 await Promise.all([runner(clock),runner(clock)]);await runner(clock+3600000);
 assert.equal(calls,1);assert.deepEqual(store.reminders(bot,owner),[]);
 const restarted=assistantStore(18,root);t.after(()=>restarted.close());
 await dailyDigests(restarted.digest,sessions,restore)(clock+4800000);
 let sent=[];await deliverReminder({store:restarted,bot,owner,now:clock+4900000,send:async(id,msg)=>sent.push([id,msg])});
 assert.equal(sent.length,1);assert.equal(sent[0][0],owner);assert.match(sent[0][1],/^Сводка чатов/);
 assert.equal(await deliverReminder({store,bot,owner,now:clock+4900100,send:async()=>{throw Error();}}),false);
});
test('смена выбора во время расчёта отзывает результат, истечение входа останавливает доставку',async t=>{
 const {digest,store}=setup(t);
 digest.select(owner,target,true);digest.configure(owner,config,clock-86400000);
 const task=Promise.withResolvers();
 const saved={recognizes:()=>true,loadReference:async()=>({})};
 const runner=dailyDigests(digest,saved,async()=>({session:{ownerId:owner,authorized:()=>({invoke:async()=>{await task.promise;return {users:[],chats:[],dialogs:[],messages:[]};}})}}));
 const waiting=runner(clock);await Promise.resolve();
 digest.select(owner,second,true);task.resolve();await waiting;
 assert.equal(store.claimReminder(bot,owner,clock),undefined);
 await dailyDigests(digest,{recognizes:()=>true,loadReference:async()=>null},()=>{throw Error();})(clock);
 assert.equal(digest.visible(owner).enabled,false);
 assert.equal(digest.visible(owner).chats.length,2);
});
test('отзыв личного бота снимает расписание и очищает отправку предыдущему владельцу',t=>{
 const {digest,store}=setup(t);digest.select(owner,target,true);digest.configure(owner,config,clock-86400000);
 assert.ok(digest.enqueue(digest.state(owner),'20261025','Тест',clock));
 store.revoke(owner);assert.equal(digest.visible(owner).enabled,false);
 assert.equal(store.claimReminder(bot,owner,clock),undefined);
});
test('недоступная беседа отделяется от доступных, сбой сети не выдаётся за отсутствие сообщений',async t=>{
 const {digest}=setup(t);digest.select(owner,target,true);digest.select(owner,second,true);
 const rows=digest.peers(owner), client=transport(), invoke=client.invoke;
 client.invoke=async rpc=>{if(rpc.peers.some(p=>p.peer instanceof Api.InputPeerChannel))throw Object.assign(Error(),{errorMessage:'CHANNEL_PRIVATE'});return invoke(rpc);};
 const result=await digestCounts(client,rows);assert.ok(result[0].unavailable);assert.equal(result[1].unread,4);
 client.invoke=async()=>{throw Error('offline');};await assert.rejects(digestCounts(client,rows),/offline/);
 assert.throws(()=>digestClock('25:00','UTC'));assert.throws(()=>digestClock('12:00','Unknown/Place'));
});

test('повторный выбор и повторное сохранение расписания сохраняют уже подготовленную доставку',t=>{
 const {digest,store}=setup(t);digest.select(owner,target,true);digest.configure(owner,config,clock-86400000);
 const before=digest.state(owner);
 assert.ok(digest.enqueue(before,'20261025','Повтор',clock));
 digest.select(owner,target,true);digest.select(owner,second,false);digest.configure(owner,config,clock);
 assert.equal(digest.state(owner).revision,before.revision);
 assert.equal(store.claimReminder(bot,owner,clock).text,'Повтор');
});
test('до 12 выбранных чатов на владельца, повтор и удаление на границе',t=>{
 const {digest}=setup(t);
 const chat=i=>({row:{id:String(i),name:'Чат '+i},peer:new Api.InputPeerUser({userId:BigInt(i),accessHash:1n})});
 for(let i=1;i<=12;i++)digest.select(owner,chat(i),true);
 digest.select(owner,chat(12),true);
 assert.throws(()=>digest.select(owner,chat(13),true),/12/);
 digest.select(owner,chat(4),false);digest.select(owner,chat(13),true);
 assert.equal(digest.visible(owner).chats.length,12);
});

test('подборки принадлежат владельцу, один чат входит в несколько, выбор и доставка независимы',async t=>{
 const {digest,store}=setup(t);
 digest.select(owner,second,true);
 const projects=digest.create(owner,'Projects',target),personal=digest.create(owner,'Personal',target);
 assert.notEqual(projects,personal);
 assert.deepEqual(digest.catalog(owner).map(l=>l.chats.map(c=>c.id)),[[second.row.id],[target.row.id],[target.row.id]]);
 assert.throws(()=>digest.visible(owner+1,projects),{status:404});
 assert.throws(()=>digest.select(owner+1,target,true,projects),{status:404});
 assert.throws(()=>digest.create(owner,' projects '),{status:409});
 assert.throws(()=>digest.create(owner,' '.repeat(3)),{status:400});
 for(const list of [projects,personal])digest.configure(owner,config,clock-86400000,list);
 const run=dailyDigests(digest,{recognizes:()=>true,loadReference:async()=>({})},async()=>({session:{ownerId:owner,authorized:transport}}));
 await run(clock);await run(clock);
 digest.select(owner,target,false,personal);
 assert.equal(digest.visible(owner,personal).enabled,false);
 assert.equal(digest.visible(owner,projects).enabled,true);
 const sent=[];
 for(let i=0;i<3;i++)await deliverReminder({store,bot,owner,now:clock,send:async(_,text)=>sent.push(text)});
 assert.equal(sent.length,1);assert.match(sent[0],/Projects/);
 digest.rename(owner,projects,'Studio');assert.equal(digest.visible(owner,projects).name,'Studio');
 digest.remove(owner,projects);assert.equal(digest.contains(owner,target.row.id),false);
 assert.equal(digest.visible(owner).chats.length,1);assert.throws(()=>digest.remove(owner,'main'),{status:400});
});

test('две подборки, назначенные на одну минуту, доставляются по разу даже после повторного открытия хранилища',async t=>{
 const {digest,store,root}=setup(t);
 const slots=['Work','Travel'].map(label=>digest.create(owner,label,target));
 slots.forEach(id=>digest.configure(owner,config,clock-86400000,id));
 const reopened=assistantStore(18,root);t.after(()=>reopened.close());
 const sessions={recognizes:()=>true,loadReference:async()=>({})};
 const restore=async()=>({session:{ownerId:owner,authorized:transport}});
 await Promise.all([dailyDigests(digest,sessions,restore)(clock),dailyDigests(reopened.digest,sessions,restore)(clock)]);
 const sent=[];
 for(let i=0;i<3;i++)await deliverReminder({store,bot,owner,now:clock,send:async(_,text)=>sent.push(text)});
 assert.equal(sent.length,2);assert.ok(sent.some(s=>s.includes('Work')));assert.ok(sent.some(s=>s.includes('Travel')));
});
