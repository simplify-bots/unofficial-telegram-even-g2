import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate as flush} from 'node:timers/promises';
import {Api,utils} from 'teleproto';
import {TypingActivity,publishTyping} from './typing.mjs';
import {typingPublisher} from './src/typing.js';

test('активность учитывает участника и тему и снимается при сообщении, отмене или истечении времени',()=>{
  const activity=new TypingActivity(),channelId=123n;
  const peer=utils.getPeerId(new Api.PeerChannel({channelId})).toString();
  const report=(userId,Action,topMsgId,now)=>activity.update(new Api.UpdateChannelUserTyping({
    channelId,fromId:new Api.PeerUser({userId}),action:new Action({}),topMsgId,
  }),1n,now);
  const view=(topic,now)=>activity.visible(peer,topic,id=>'User '+id,now);
  report(1n,Api.SendMessageTypingAction,12,1000);
  assert.equal(view(12,1001),null);
  report(2n,Api.SendMessageTypingAction,12,1000);
  report(3n,Api.SendMessageRecordAudioAction,12,1500);
  report(4n,Api.SendMessageChooseStickerAction,16,1700);
  assert.deepEqual(view(12,2000),{kind:'typing',name:'User 2',allTyping:false,count:2,ttlMs:5000});
  report(2n,Api.SendMessageCancelAction,12,2600);
  assert.equal(view(12,2600).kind,'voice');
  activity.sent(peer,'3',12);
  assert.equal(view(12,2601),null);
  assert.equal(view(16,7699).kind,'sticker');assert.equal(view(16,7700),null);
  report(3n,Api.SendMessageTypingAction,1,8000);
  assert.equal(view(0,8100).kind,'typing');activity.sent(peer,'3');
  assert.equal(view(1,8100),null);
});

test('личный чат и обычная группа с одинаковым числовым идентификатором не смешиваются',()=>{
  const activity=new TypingActivity(),action=new Api.SendMessageTypingAction({});
  activity.update(new Api.UpdateUserTyping({userId:7n,action}),1,10);
  activity.update(new Api.UpdateChatUserTyping({chatId:7n,fromId:new Api.PeerUser({userId:9n}),action}),1,10);
  activity.sent('-7','9');
  assert.equal(activity.visible('-7',0,null,11),null);
  assert.equal(activity.visible('7',0,null,11).count,1);
  for(let n=100;n<380;n++)activity.update(new Api.UpdateUserTyping({userId:BigInt(n),action}),1,35);
  assert.equal(activity.entries.size,256);
  assert.equal(activity.visible('7',0,null,36),null);
});

test('публикация использует права диалога, тему и ответ Telegram',async()=>{
  const requests=[],client={invoke:async r=>{requests.push(r);return true;}};
  const entry={topic:11,peer:new Api.InputPeerChat({chatId:3n}),row:{kind:'group',canSend:true,canVoice:false}};
  assert.equal(await publishTyping(client,entry,'typing'),true);
  assert.ok(requests[0] instanceof Api.messages.SetTyping);
  assert.equal(requests[0].topMsgId,11);assert.ok(requests[0].action instanceof Api.SendMessageTypingAction);
  assert.equal(await publishTyping(client,entry,'voice'),false);
  for(const kind of ['channel','saved'])assert.equal(await publishTyping(client,{...entry,row:{...entry.row,kind}},'typing'),false);
  assert.equal(await publishTyping(client,{...entry,closed:true},'typing'),false);
  await assert.rejects(publishTyping(client,entry,'toString'),{status:400});
  assert.equal(requests.length,1);
  assert.equal(await publishTyping(client,{...entry,topic:1},'cancel'),true);
  assert.equal(requests[1].topMsgId,undefined);
});

test('повторы ограничены и ожидающие операции старого аккаунта не исполняются в новом',async()=>{
  const calls=[];let owner='a',unblock;
  const publisher=typingPublisher(async(path,kind)=>{
    calls.push([owner,path,kind]);
    if(calls.length===1)await new Promise(resolve=>{unblock=resolve;});
  },()=>owner);
  publisher.pulse('one','typing',100);
  publisher.pulse('one','typing',150);
  await flush();
  publisher.pulse('two','voice',200);
  owner='b';publisher.pulse('three','typing',250);
  unblock();await flush();
  publisher.pulse('three','typing',4249);
  publisher.pulse('three','typing',4250);
  publisher.stop();await flush();
  assert.deepEqual(calls,[['a','one','typing'],['b','three','typing'],['b','three','typing'],['b','three','cancel']]);
});
