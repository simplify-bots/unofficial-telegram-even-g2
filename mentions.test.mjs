import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {mentionCandidates,outgoingEntities} from './mentions.mjs';
import {memberInsertion,mentionSlot} from './src/mention.js';
import {editedRanges,sameRanges,trimmedRanges} from './src/emoji-text.js';
import {plainDraft} from './drafts.mjs';

const publicUser={id:'41',name:'Studio',username:'StudioSampleMember'};
const named={id:'42',name:'Два слова',username:''};
test('вставка участника учитывает курсор, выделение, почту и UTF-16',()=>{
  const text='🙂 @Studi остаток';
  const part=mentionSlot(text,5);
  assert.equal(part.query,'Studi');
  const i=memberInsertion(text,part,publicUser);
  assert.equal(text.slice(0,i.start)+i.value+text.slice(i.end),'🙂 @StudioSampleMember остаток');
  assert.deepEqual(i.range,{offset:3,length:19});
  const selected=mentionSlot('Срок: старое.',0,{start:6,end:12});
  const n=memberInsertion('Срок: старое.',selected,named);
  assert.equal(n.value,'Два слова');assert.equal(n.range.userId,'42');
  assert.equal(mentionSlot('mail@host',8).start,8);
  const moved=editedRanges([n.range],0,0,2);
  assert.equal(moved[0].offset,8);assert.deepEqual(editedRanges(moved,9,10,2),[]);
  assert.deepEqual(trimmedRanges('  Срок: Два слова.',moved),[n.range]);
  assert.equal(sameRanges([n.range],[{...n.range,userId:'41'}]),false);
});

test('поиск участников обычной группы исключает посторонних из users и учитывает username',async()=>{
  const member=new Api.User({id:41n,firstName:'Studio',username:'StudioSampleMember',accessHash:100n});
  const stranger=new Api.User({id:44n,firstName:'Studio',username:'outsider',accessHash:99n});
  const entries=new Map();
  const session={directory:()=>({entries}),authorized:()=>({invoke:async request=>{
    assert.ok(request instanceof Api.messages.GetFullChat);
    return {fullChat:{participants:new Api.ChatParticipants({participants:[{userId:41n}]})},users:[stranger,member]};
  }})};
  const source={entity:new Api.Chat({id:15n}),row:{kind:'group',canSend:true}};
  assert.deepEqual((await mentionCandidates(session,source,'@studiosampleme')).choices.map(c=>c.id),['41']);
  assert.ok(!entries.has('44'));
  await assert.rejects(mentionCandidates(session,{...source,closed:true}),{status:403});
});

test('пагинация упоминаний использует тему и позиции участников, возвращённые Telegram',async()=>{
  const users=Array.from({length:27},(_,i)=>new Api.User({id:BigInt(i+1),firstName:'Участник '+i,accessHash:100n}));
  const session={directory:()=>({entries:new Map()}),authorized:()=>({invoke:async r=>{
    assert.ok(r instanceof Api.channels.GetParticipants);assert.equal(r.filter.topMsgId,21);assert.equal(r.filter.q,'user');
    return {users,participants:users.slice(r.offset,r.offset+r.limit).map(u=>({userId:u.id}))};
  }})};
  const source={entity:new Api.Channel({id:21n,megagroup:true}),peer:new Api.InputPeerChannel({channelId:21n,accessHash:11n}),topic:21,row:{kind:'group',canSend:true}};
  const a=await mentionCandidates(session,source,'user'),b=await mentionCandidates(session,source,'user',a.next);
  assert.equal(a.choices.length,24);assert.equal(b.next,null);assert.equal(new Set([...a.choices,...b.choices].map(u=>u.id)).size,27);
});

test('идентичность двух тёзок и публичного тега сохраняется при отправке и чтении облачного черновика',async()=>{
  const text='@StudioSampleMember Ann Ann',ranges=[{offset:0,length:19},{offset:20,length:3,userId:'71'},{offset:24,length:3,userId:'72'}];
  const client={getInputEntity:async p=>new Api.InputPeerUser({userId:p.userId,accessHash:345n})};
  const result=await outgoingEntities(client,{},text,[],ranges);
  assert.equal(result[0].className,'MessageEntityMention');assert.equal(result[1].userId.userId,71n);assert.equal(result[2].userId.userId,72n);
  const incoming=result.map(e=>e.userId?new Api.MessageEntityMentionName({...e,userId:e.userId.userId}):e);
  const draft=plainDraft(new Api.DraftMessage({message:text,date:1,entities:incoming}));
  assert.ok(draft.editable);assert.deepEqual(draft.mentions,ranges);
  await assert.rejects(outgoingEntities(client,{},'🙂',[],[{offset:0,length:1,userId:'71'}]),{status:400});
  await assert.rejects(outgoingEntities(client,{},text,[],[ranges[0],ranges[0]]),{status:400});
});
