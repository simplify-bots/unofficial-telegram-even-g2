import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {pollSummary} from './poll-model.mjs';
import {visiblePollVotes} from './src/read-position.js';
import {checkPoll,voteInPoll,readPollVotes} from './polls.mjs';
import {chatPoll} from './src/poll.js';

const question={text:'Куда пойдём?',entities:[]},yes=Buffer.from([255]),no=Buffer.from([0,225]);
const keys=[yes,no].map(b=>b.toString('base64url'));
const answer=(name,key)=>new Api.PollAnswer({text:new Api.TextWithEntities({text:name,entities:[]}),option:key});
function fixture(pollOptions={},resultOptions={}) {
  const poll=new Api.Poll({id:900n,hash:101n,question,answers:[answer('Гулять',yes),answer('Домой',no)],...pollOptions});
  const results=new Api.PollResults({totalVoters:4,results:[new Api.PollAnswerVoters({option:yes,voters:3}),new Api.PollAnswerVoters({option:no,voters:1})],...resultOptions});
  const msg=new Api.Message({peerId:new Api.PeerUser({userId:55n}),id:7,date:200000,media:new Api.MessageMediaPoll({poll,results}),message:''});
  const entry={row:{id:'55'},peer:new Api.InputPeerUser({userId:55n,accessHash:1n})};
  const writes=[];
  const client={getMessages:async()=>[msg],invoke:async rpc=>{
    if(rpc instanceof Api.messages.SendVote){
      writes.push(rpc.options);
      for(const r of results.results)r.chosen=rpc.options.some(o=>o.equals(r.option));
    }else throw Error('Неожиданный запрос');
  }};
  const submit=(options,previous=[],extra={})=>voteInPoll(client,entry,{id:7,pollId:'900',options,previous,...extra});
  return {poll,results,msg,entry,client,writes,submit};
}
test('ответы до голосования скрыты, идентификаторы вариантов сохраняют двоичные байты',async()=>{
 const f=fixture(),empty=pollSummary(f.msg);
 assert.deepEqual(empty.choices.map(c=>c.key),keys);assert.ok(empty.choices.every(c=>c.percent===null));
 const [first,retry]=await Promise.all([f.submit([keys[1]]),f.submit([keys[1]])]);
 assert.deepEqual(first,retry);assert.equal(f.writes.length,1);assert.deepEqual(f.writes[0],[no]);
 assert.deepEqual(first.poll.choices.map(c=>c.percent),[75,25]);
 await assert.rejects(f.submit([keys[0]],[]),{status:409});assert.equal(f.writes.length,1);
 const undone=await f.submit([],[keys[1]]);assert.equal(undone.poll.voted,false);assert.equal(f.writes.length,2);
});
test('проверяются тема, сообщение, тип, повтор вариантов, допустимое количество и закрытие',async()=>{
 const f=fixture();
 await assert.rejects(f.submit(keys),{status:400});assert.throws(()=>f.submit([keys[0],keys[0]]));
 await assert.rejects(f.submit(['aA']),{status:400});
 await assert.rejects(f.submit([keys[0]],[],{pollId:'901'}),{status:409});
 f.entry.topic=8;await assert.rejects(f.submit([keys[0]]),{status:404});delete f.entry.topic;
 f.poll.closeDate=Math.floor(Date.now()/1000)-1;await assert.rejects(f.submit([keys[0]]),{status:403});
 assert.equal(f.writes.length,0);
});
test('множественный выбор передаёт реальные варианты, викторина защищает верный ответ до голосования',async()=>{
 const f=fixture({multipleChoice:true,hideResultsUntilClose:true});
 const voted=await f.submit(keys);assert.ok(voted.poll.choices.every(c=>c.chosen && c.percent===null));
 f.poll.closed=true;assert.deepEqual(pollSummary(f.msg).choices.map(c=>c.percent),[75,25]);
 const quiz=fixture({quiz:true},{solution:'Скрытый секрет',solutionEntities:[new Api.MessageEntitySpoiler({offset:8,length:6})]});
 quiz.results.results[0].correct=true;
 assert.equal(pollSummary(quiz.msg).solution,'');assert.equal(pollSummary(quiz.msg).choices[0].correct,false);
 const vote=await quiz.submit([keys[1]]);assert.ok(vote.poll.choices[0].correct);assert.equal(vote.poll.solution,'Скрытый •••');
 await assert.rejects(quiz.submit([],[keys[1]]),{status:403});
});
test('для ограниченных опросов проверяется членство и страна аккаунта без раскрытия данных голосующих',async()=>{
 const f=fixture({subscribersOnly:true,countriesIso2:['FR']});f.entry.entity=new Api.Channel({id:22n,date:190000});
 assert.equal((await checkPoll(f.client,f.entry,7)).eligible,false);
 f.entry.entity.date=10;let region='BE';f.client.invoke=async()=>({config:{value:[{key:'phone_country_iso2',value:{value:region}}]}});
 assert.equal((await checkPoll(f.client,f.entry,7)).eligible,false);
 region='FR';assert.equal((await checkPoll(f.client,f.entry,7)).eligible,true);
 f.entry.entity.left=true;await assert.rejects(f.submit([keys[0]]),{status:403});
});
test('на очках доступность вариантов и кнопка отправки следуют состоянию опроса',()=>{
 const f=fixture({multipleChoice:true});const state={pollChoices:new Map()},msg={id:7,poll:pollSummary(f.msg)};
 assert.ok(chatPoll(msg,state).actions.find(a=>a.action==='pollSubmit').disabled);
 state.pollChoices.set('900',[keys[0]]);assert.ok(chatPoll(msg,state).options[0].marked);
 assert.equal(chatPoll(msg,state).actions.find(a=>a.action==='pollSubmit').disabled,false);
 msg.poll.restricted=true;assert.ok(chatPoll(msg,state).options.every(o=>o.disabled));
 assert.equal(chatPoll(msg,state).actions[0].action,'pollCheck');
});

test('прочтение голосов относится к показанному опросу и сверяет результаты перед квитанцией',async()=>{
 for(const grouped of [false,true]){
   const {entry,poll,results,msg,client}=fixture({}, {hasUnreadVotes:true});
   if(grouped){
     entry.topic=25;entry.peer=new Api.InputPeerChannel({channelId:9n,accessHash:4n});entry.row.id='-1009';
     msg.peerId=new Api.PeerChannel({channelId:9n});
     msg.replyTo=new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:25});
   }
   const reads=[];
   client.invoke=async rpc=>{
     if(rpc instanceof Api.messages.GetForumTopicsByID){
       assert.ok(grouped);assert.deepEqual(rpc.topics,[25]);assert.equal(rpc.peer,entry.peer);
       return {topics:[new Api.ForumTopic({id:14,unreadPollVotesCount:88}),new Api.ForumTopic({id:25,unreadPollVotesCount:7})]};
     }
     if(rpc instanceof Api.messages.GetPeerDialogs){
       assert.ok(!grouped);assert.equal(rpc.peers[0].peer,entry.peer);
       return {dialogs:[new Api.Dialog({peer:msg.peerId,unreadPollVotesCount:7})]};
     }
     assert.ok(grouped ? rpc instanceof Api.channels.ReadMessageContents : rpc instanceof Api.messages.ReadMessageContents);
     if(grouped)assert.equal(rpc.channel.channelId,9n);
     reads.push(rpc.id);results.hasUnreadVotes=false;
     return grouped?true:{pts:8,ptsCount:1};
   };
   const visible={id:msg.id,pollId:String(poll.id),version:pollSummary(msg).unreadVotes};
   if(grouped){
     await assert.rejects(readPollVotes(client,{...entry,topic:24},visible),{status:404});
   }
   await assert.rejects(readPollVotes(client,entry,{...visible,pollId:'88'}),{status:404});
   results.totalVoters++;
   const newer=await readPollVotes(client,entry,visible);assert.ok(newer.poll.unreadVotes);
   assert.notEqual(newer.poll.unreadVotes,visible.version);assert.deepEqual(reads,[]);
   visible.version=newer.poll.unreadVotes;
   assert.deepEqual(await readPollVotes(client,entry,visible),{unreadPollVotes:7});
   assert.deepEqual(await readPollVotes(client,entry,visible),{unreadPollVotes:7});
   assert.deepEqual(reads,[[msg.id]]);assert.equal(entry.row.unreadPollVotes,7);
 }
});
test('длинный заголовок опроса и соседняя реплика за границей кадра сохраняют отметку новых голосов',()=>{
 const bubble=(id,y,h,answerY)=>({message:{id,poll:{id:'p'+id,unreadVotes:'v'+id}},y,bottom:y+h,
   controls:[{pollOption:true,y:answerY,h:36}]});
 const rows=[bubble(7,0,600,465),bubble(9,620,160,670)];
 assert.deepEqual(visiblePollVotes(rows,0,203),[]);
 assert.deepEqual(visiblePollVotes(rows,270,203),[]);
 assert.deepEqual(visiblePollVotes(rows,300,203),[{id:7,pollId:'p7',version:'v7'}]);
 assert.deepEqual(visiblePollVotes(rows,620,203),[{id:9,pollId:'p9',version:'v9'}]);
});
