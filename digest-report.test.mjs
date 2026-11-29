import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Api,utils} from 'teleproto';
import {digestQueries} from './digest.mjs';
import {digestReport} from './digest-report.mjs';
import {chatSummarySource} from './catch-up-chat.mjs';
import {SummaryServiceError} from './summary-retry.mjs';
import {digestAttestation} from './src/catch-up-ranges.js';

function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`PRAGMA foreign_keys=ON;CREATE TABLE assistants(bot INTEGER PRIMARY KEY,owner INTEGER);
 CREATE TABLE reminders(bot INTEGER,owner INTEGER,source INTEGER,due INTEGER,text TEXT,status TEXT DEFAULT 'pending',changed INTEGER,PRIMARY KEY(bot,owner,source));`);
 return db;
}

test('миграция сохраняет порядок, доступ, расписание, ревизию и ожидающую доставку старого списка',t=>{
 const db=setup(t);
 db.exec(`CREATE TABLE digest_settings(owner INTEGER PRIMARY KEY,bot INTEGER REFERENCES assistants(bot) ON DELETE SET NULL,device TEXT,zone TEXT,time TEXT,language TEXT,last_day TEXT,revision INTEGER);
 CREATE TABLE digest_peers(owner INTEGER REFERENCES digest_settings(owner) ON DELETE CASCADE,id TEXT,title TEXT,kind TEXT,access TEXT,PRIMARY KEY(owner,id));
 INSERT INTO assistants VALUES(2,1);
 INSERT INTO digest_settings VALUES(1,2,'device','Europe/Paris','18:15','en','20261126',7);
 INSERT INTO digest_peers VALUES(1,'23','Second','user','99'),(1,'4','First','user','31');
 INSERT INTO reminders VALUES(2,1,-20261126,3,'Daily','pending',3),(2,1,35,4,'Personal','pending',3);`);
 for(let i=0;i<2;i++){
   const q=digestQueries(db);
   assert.deepEqual(q.visible(1),{listId:'main',name:'',revision:7,enabled:true,time:'18:15',zone:'Europe/Paris',chats:[{id:'23',title:'Second'},{id:'4',title:'First'}]});
   assert.equal(q.scheduled()[0].last_day,'20261126');assert.equal(q.peers(1)[0].access,'99');
   assert.deepEqual(db.prepare('SELECT digest_id FROM reminders ORDER BY source').all().map(r=>r.digest_id),['main',null]);
   assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }
});

function fixture(t,channelIds=[]){
 const db=setup(t),digest=digestQueries(db),account={id:'3'},now=Math.floor(Date.now()/1000);
 const input={language:'en',zone:'UTC',minutes:60};
 const make=(id,name)=>{
   const channel=channelIds.includes(id);
   const peer=channel?new Api.InputPeerChannel({channelId:BigInt(id),accessHash:5n}):new Api.InputPeerUser({userId:BigInt(id),accessHash:5n});
   return {row:{id:String(utils.getPeerId(peer)),name,kind:channel?'channel':'user'},peer};
 };
 const chats=[make(10,'Studio North'),make(11,'Design desk'),make(12,'Private')];
 const listId=digest.create(3,'Projects',chats[0]);
 digest.select(3,chats[1],true,listId);digest.select(3,chats[2],true);
 const calls=[],reads=[],lookups=[];
 const messages={
   10:[{id:3,text:'The lobby finish is approved.'},{id:2,text:'Meet on Friday?',ago:4000}],
   11:[{id:3,text:'The revised drawing is due by 3 p.m.',replyId:2},{id:2,text:'Prepare the drawing.'}],
   12:[{id:3,text:'Private discussion.'}],
 };
 const client={getMessages:async(peer,{offsetId})=>{
   reads.push(String(utils.getPeerId(peer)));if(offsetId)return [];
   const channel=peer instanceof Api.InputPeerChannel;
   const peerId=channel?new Api.PeerChannel({channelId:peer.channelId}):new Api.PeerUser({userId:peer.userId});
   return messages[peer.channelId ?? peer.userId].map(r=>new Api.Message({id:r.id,message:r.text,peerId,post:channel,date:now-(r.ago ?? (5-r.id)*10),
     replyTo:r.replyId?new Api.MessageReplyHeader({replyToMsgId:r.replyId}):undefined,...r.fields}));
 }};
 const session={account,ownerId:3,authorized:()=>client,getBot:id=>chats.find(c=>c.row.id===id)};
 const opts={session,digest,listId,resolveEntry:async id=>{lookups.push(id);return session.getBot(id);},
   getCounts:async(_,rows)=>rows.map((r,i)=>({id:r.id,unread:5+i,mentions:i,reactions:1,marked:false})),
   ask:async(body,opts)=>{
     calls.push({body,instruction:opts.instruction});
     const [scope,...input]=body.split('\n').map(line=>JSON.parse(line));
     if(scope.chats.length===1)return input[0].text;
     return JSON.stringify(Object.fromEntries(scope.chats.map(({chat})=>[chat,input.find(row=>row.chat===chat).text])));
   }};
 const run=(body=input)=>digestReport({...opts,input:body});
 const confirm=review=>({...input,confirmation:review.confirmation,attestation:digestAttestation});
 return {digest,session,opts,chats,listId,run,confirm,calls,reads,lookups,input,messages};
}

test('один запрос сочетает тексты выбранных чатов, авторов, время, ответы и текущие счётчики',async t=>{
 const f=fixture(t),review=await f.run();assert.equal(review.status,'confirm');assert.deepEqual(f.reads,['10','11']);assert.deepEqual(f.calls,[]);
 assert.deepEqual([review.count,review.included],[3,3]);assert.doesNotMatch(JSON.stringify(review),/lobby finish|revised drawing/i);
 assert.deepEqual(review.rows.map(r=>r.title),['Studio North','Design desk']);assert.equal(review.until-review.from,3600);
 const report=await f.run(f.confirm(review));assert.equal(report.status,'ready');assert.equal(f.calls.length,1);assert.equal(report.included,3);
 assert.deepEqual(report.rows.map(r=>r.unread),[5,6]);assert.match(report.summary,/drawing/);
 const data=f.calls[0].body.split('\n').map(l=>JSON.parse(l));
 assert.deepEqual(data[0].chats.map(r=>[r.title,r.unread,r.mentions,r.reactions]),[['Studio North',5,0,1],['Design desk',6,1,1]]);
 const source=data.slice(1),reply=source.find(r=>r.text.includes('3 p.m.'));
 assert.equal(source.find(r=>r.n===reply.replyTo).chat,reply.chat);
 assert.ok(source.every(r=>r.at && r.speaker));assert.doesNotMatch(f.calls[0].body,/Private discussion|Friday|accessHash/);
 assert.ok(!f.lookups.includes('12'));assert.match(f.calls[0].instruction,/distinct chats/);
 await assert.rejects(f.run(f.confirm(review)),{status:409});assert.equal(f.calls.length,1);
});

test('истёкшая, изменённая или чужая подборка не отправляет текст модели',async t=>{
 const f=fixture(t);
 let review=await f.run();
 await assert.rejects(f.run({...f.confirm(review),minutes:5}),{status:409});
 await assert.rejects(f.run({...f.confirm(review),detail:'detailed'}),{status:409});
 await assert.rejects(f.run({...f.confirm(review),attestation:'yes'}),{status:409});
 f.digest.select(3,f.chats[2],true,f.listId);await assert.rejects(f.run(f.confirm(review)),{status:409});
 review=await f.run();f.session.account={id:'3'};await assert.rejects(f.run(f.confirm(review)),{status:409});
 assert.deepEqual(f.reads,['10','11','10','11','12']);assert.deepEqual(f.calls,[]);
});

test('изменение охвата между чатами обновляет числа до анализа даже при прежней общей сумме',async t=>{
 const f=fixture(t),review=await f.run();
 f.messages[10].unshift({id:4,text:'A second update in the lobby.'});
 f.messages[11].pop();
 const revised=await f.run(f.confirm(review));
 assert.deepEqual([revised.status,revised.changed,revised.included,revised.until],['confirm',true,review.included,review.until]);
 assert.deepEqual(revised.rows.map(r=>r.included),[2,1]);
 assert.equal(f.calls.length,0);
 const report=await f.run(f.confirm(revised));
 assert.equal(report.status,'ready');assert.equal(report.included,3);assert.equal(f.calls.length,1);
});

test('дайджест принимает собственные посты обоих каналов, включая посты без личной подписи',async t=>{
 const f=fixture(t,[10,11]),publisher=new Api.PeerChannel({channelId:11n});
 f.opts.sourceFor=options=>chatSummarySource({...options,consent:null});
 f.messages[11]=[
   {id:4,text:'Protected draft',fields:{noforwards:true}},
   {id:3,text:'Forwarded ad',fields:{fwdFrom:new Api.MessageFwdHeader({date:1})}},
   {id:2,text:'Friday workshop.',fields:{fromId:publisher}},
   {id:1,text:'Sunday market.'},
 ];
 const review=await f.run();
 assert.deepEqual(f.reads,f.chats.slice(0,2).map(c=>c.row.id));assert.deepEqual(f.calls,[]);
 assert.deepEqual(review.rows.map(r=>[r.status,r.count,r.included]),[['included',1,1],['included',4,2]]);
 const report=await f.run(f.confirm(review));
 assert.deepEqual(report.rows.map(r=>[r.status,r.count,r.included]),[['included',1,1],['included',4,2]]);
 assert.equal(report.channel,true);assert.equal(report.count,5);assert.equal(report.included,3);
 assert.equal(f.calls.length,1);
 const [scope,...input]=f.calls[0].body.split('\n').map(line=>JSON.parse(line));
 assert.deepEqual(scope.chats.map(r=>r.title),['Studio North','Design desk']);
 assert.deepEqual(input.filter(r=>r.chat===2).map(r=>[r.text,r.speaker]).sort(),[['Friday workshop.','channel'],['Sunday market.','channel']]);
 assert.doesNotMatch(f.calls[0].body,/Protected draft|Forwarded ad/);
 assert.match(report.summary,/Studio North —/);assert.match(report.summary,/Design desk —/);
});

test('подборка с проверяемыми согласиями включает только подтверждённых авторов канала',async t=>{
 const f=fixture(t,[11]);
 f.chats[0].row.protectedContent=true;
 f.messages[11]=[{id:2,text:'Unsigned.'},{id:1,text:'Signed.',fields:{fromId:new Api.PeerUser({userId:9n})}}];
 f.opts.sourceFor=options=>chatSummarySource({...options,consent:async(scope,rows)=>{
   assert.equal(scope.purpose,'openrouter-digest');
   if(rows.length){assert.deepEqual(scope.members,['3','9']);assert.deepEqual(rows.map(row=>row.author),['9']);}
   return true;
 }});
 const report=await f.run(f.confirm(await f.run()));
 assert.equal(report.status,'ready');assert.equal(report.included,1);
 assert.match(f.calls[0].body,/Signed\./);assert.doesNotMatch(f.calls[0].body,/Unsigned\./);
});

test('неполный ответ модели повторяется для всех источников без повторного чтения истории',async t=>{
 const f=fixture(t);
 let attempts=0;
 f.opts.ask=async()=>++attempts===1?'{"1":"Lobby."}':'{"2":"A drawing is due Friday.","1":"The lobby was approved."}';
 const report=await f.run(f.confirm(await f.run()));
 assert.equal(report.status,'ready');assert.deepEqual(f.reads,['10','11','10','11']);assert.equal(attempts,2);
 assert.equal(report.summary,'Studio North — The lobby was approved.\n\nDesign desk — A drawing is due Friday.');
});

test('при поэтапной сводке одна запись тихого канала доходит до итога рядом с активным чатом',async t=>{
 const f=fixture(t,[11]);
 f.opts.sourceFor=options=>chatSummarySource({...options,consent:null});
 f.messages[10]=Array.from({length:12},(_,i)=>({id:12-i,text:'Budget revision. '.repeat(32),ago:20+i}));
 f.messages[11]=[{id:1,text:'The concert was moved to Sunday.',ago:22}];
 f.opts.plan=()=>({bytes:2100});
 let partials=0;
 f.opts.ask=async(block,{intermediate})=>{
   if(intermediate)partials++;
   const [scope,...input]=block.split('\n').map(line=>JSON.parse(line));
   assert.deepEqual(scope.chats.map(r=>r.chat),[...new Set(input.map(r=>r.chat))].sort());
   if(!intermediate)assert.deepEqual(scope.chats.map(r=>r.chat),[1,2]);
   return JSON.stringify(Object.fromEntries(scope.chats.map(({chat})=>{
     const records=input.filter(r=>r.chat===chat).map(r=>r.text || r.notes);
     assert.ok(records.every(value=>value.includes(chat===1?'Budget':'Sunday')));
     return [chat,chat===1?'Budget revised.':'Concert on Sunday.'];
   })));
 };
 const result=await f.run(f.confirm(await f.run()));
 assert.ok(partials>1);assert.equal(result.included,13);
 assert.equal(result.summary,'Studio North — Budget revised.\n\nDesign desk — Concert on Sunday.');
});

test('подборка считает альбомы в каждом чате один раз и выбирает формат по типу источников',async t=>{
 const f=fixture(t),date=Math.floor(Date.now()/1000)-20;
 f.chats[0].row.kind='channel';
 f.chats[1].row.kind='channel';
 f.opts.sourceFor=({entry})=>({authorize:async()=>true,read:async()=>({messages:[
   {id:3,date,text:'',albumId:'77'},
   {id:2,date,text:entry.row.id==='10'?'The first gallery opens Friday.':'The second gallery opens Sunday.',albumId:'77',publishedAsChannel:true},
   {id:1,date,text:''}
 ],next:null})});
 const instructions=[];
 f.opts.ask=async(_,options)=>{
   instructions.push(options.instruction);
   return JSON.stringify({1:'First gallery opens Friday.',2:'Second gallery opens Sunday.'});
 };
 const style={detail:'detailed'};
 const channels=await f.run({...f.confirm(await f.run({...f.input,...style})),...style});
 assert.equal(channels.channel,true);
 assert.deepEqual([channels.count,channels.included,channels.skipped],[4,2,2]);
 assert.deepEqual(channels.rows.map(r=>[r.kind,r.count,r.included]),[['channel',2,1],['channel',2,1]]);
 assert.equal(channels.summary,'• Studio North — First gallery opens Friday.\n• Design desk — Second gallery opens Sunday.');
 assert.match(instructions[0],/broadcast posts/);assert.match(instructions[0],/distinct chats/);
 assert.match(instructions[0],/Write a detailed summary/);
 f.chats[1].row.kind='group';
 const mixed=await f.run(f.confirm(await f.run()));
 assert.ok(!mixed.channel);assert.equal(mixed.summary,'Studio North — First gallery opens Friday.\n\nDesign desk — Second gallery opens Sunday.');
 assert.doesNotMatch(instructions[1],/broadcast posts/);
 assert.match(instructions[1],/Write a brief summary/);
});

test('счётчики остаются видны при закрытом чате, недоступном тексте или сбое модели',async t=>{
 const f=fixture(t);
 f.chats[0].row.protectedContent=true;
 const review=await f.run();assert.equal(review.rows[0].status,'restricted');assert.match(review.rows[0].reason,/защита контента/);
 f.chats[0].row.protectedContent=false; // Newly available data wasn't in the confirmed scope.
 f.opts.ask=async()=>{throw new SummaryServiceError('busy',120000);};
 const failed=await f.run(f.confirm(review));assert.equal(failed.status,'aiError');assert.match(failed.error,/временно недоступен/);
 assert.equal(failed.retryAfter,120);
 assert.equal(failed.rows[0].unread,5);assert.equal(failed.rows[0].status,'restricted');assert.equal(failed.rows[0].reason,review.rows[0].reason);assert.deepEqual(f.reads,['11','11']);
 f.chats.forEach(c=>c.row.protectedContent=true);
 const stats=await f.run();assert.equal(stats.status,'noSources');assert.equal(stats.rows[1].reactions,1);assert.equal(stats.confirmation,undefined);
});

test('отзыв выбора во время анализа отбрасывает ответ, сбой счётчиков не подставляет нули',async t=>{
 const f=fixture(t);
 f.opts.getCounts=async()=>{throw Error('offline');};
 let review=await f.run();let result=await f.run(f.confirm(review));
 assert.equal(result.status,'ready');assert.equal(result.rows[0].countsUnavailable,true);assert.equal(result.rows[0].unread,undefined);
 f.opts.ask=async()=>{f.digest.select(3,f.chats[1],false,f.listId);return 'Stale';};
 review=await f.run();await assert.rejects(f.run(f.confirm(review)),{status:409});
});

test('нерасшифрованная запись, ограничение периода и объём каждого чата видны рядом с общим итогом',async t=>{
 const f=fixture(t),now=Math.floor(Date.now()/1000);
 f.opts.plan=()=>({bytes:160000});
 f.opts.sourceFor=({entry})=>({authorize:async()=>true,read:async before=>{
   if(entry.row.id==='11')return {messages:[{id:1,date:now-5,audio:{text:''},text:'',author:'11'}],next:null};
   const first=before?before-1:1002;
   const messages=Array.from({length:Math.min(first,25)},(_,i)=>({id:first-i,date:now-5-i,text:'Approved item '+(first-i),author:'10'}));
   return {messages,next:messages.at(-1)?.id>1?messages.at(-1).id:null};
 }});
 const result=await f.run(f.confirm(await f.run()));
 assert.equal(result.status,'ready');assert.equal(result.count,1001);assert.equal(result.included,1000);assert.ok(result.partial);
 assert.equal(result.missingVoice,1);assert.equal(result.rows[1].status,'noText');
 assert.equal(result.rows[1].unread,6);assert.equal(result.rows[0].count,1000);
 assert.match(result.summary,/^Studio North — /);
 assert.doesNotMatch(f.calls[0].body,/Design desk/); // A chat with no eligible text contributes local counts only.
});
