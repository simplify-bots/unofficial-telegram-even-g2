import assert from 'node:assert/strict';
import test from 'node:test';
import {Api,utils} from 'teleproto';
import {summarizePost} from './message-tools.mjs';
import {serializeMessage} from './telegram.mjs';
import {hudModel} from './src/hud.js';
import {setLanguage} from './src/i18n.js';

const peer=new Api.InputPeerChannel({channelId:62n,accessHash:1n});
const entry={peer,row:{id:String(utils.getPeerId(peer)),kind:'channel',name:'Studio North Journal'}};
const input={id:23,language:'en',editDate:null};
function post(options={}){
  return new Api.Message({peerId:new Api.PeerChannel({channelId:62n}),id:23,date:1750000000,
    post:true,summaryFromLanguage:'en',message:'The revised drawing is due by three.',...options});
}

test('Telegram summarizes only the selected channel post by peer, ID and interface language',async()=>{
  for(const language of ['en','ru','fr']){
    let reads=0,calls=0;
    const client={getMessages:async(p,params)=>{reads++;assert.equal(p,peer);assert.deepEqual(params,{ids:[23]});return [post()];},
      invoke:async rpc=>{
        calls++;assert.ok(rpc instanceof Api.messages.SummarizeText);
        assert.equal(rpc.peer,peer);assert.equal(rpc.id,23);assert.equal(rpc.toLang,language);assert.equal(rpc.text,undefined);
        return new Api.TextWithEntities({text:'Deadline: three.',entities:[new Api.MessageEntitySpoiler({offset:10,length:5})]});
      }};
    assert.deepEqual(await summarizePost(client,entry,{...input,language}),{id:23,editDate:null,text:'Deadline: •••.'});
    assert.equal(reads,2);assert.equal(calls,1);
  }
});

test('a missing Telegram hint, another peer, protected posts and spoilers cannot trigger the summary operation',async()=>{
  for(const options of [{post:false},{summaryFromLanguage:undefined},{noforwards:true},{media:new Api.MessageMediaPhoto({ttlSeconds:2})},
    {media:new Api.MessageMediaPhoto({spoiler:true})},{entities:[new Api.MessageEntitySpoiler({offset:0,length:3})]}]){
    const message=post(options);assert.equal(serializeMessage(message).canSummarize,undefined);
    await assert.rejects(summarizePost({getMessages:async()=>[message],invoke:assert.fail},entry,input),{status:409});
  }
  await assert.rejects(summarizePost({getMessages:async()=>[post({peerId:new Api.PeerChannel({channelId:63n})})],invoke:assert.fail},entry,input),{status:404});
  for(const scope of [{...entry,topic:1},{...entry,row:{...entry.row,protectedContent:true}},{...entry,row:{...entry.row,kind:'group'}}])
    await assert.rejects(summarizePost({getMessages:assert.fail,invoke:assert.fail},scope,input),{status:403});
  await assert.rejects(summarizePost({},entry,{...input,language:'unknown'}),{status:400});
});

test('a changed or deleted original and an empty provider result never produce an attributed summary',async()=>{
  await assert.rejects(summarizePost({getMessages:async()=>[post({editDate:44})],invoke:assert.fail},entry,input),{status:409});
  for(const [latest,status] of [[post({editDate:44}),409],[post({message:'Changed within the same second.'}),409],[undefined,404]]){
    const reads=[post(),latest];
    const client={getMessages:async()=>[reads.shift()],invoke:async()=>({text:'Old result'})};
    await assert.rejects(summarizePost(client,entry,input),{status});
  }
  await assert.rejects(summarizePost({getMessages:async()=>[post()],invoke:async()=>({text:'  '})},entry,input),{status:409});
});

test('the post shows its summary in place and drops it when the language, source or peer changes',()=>{
  setLanguage('en');
  try{
    const message=serializeMessage(post()),brief={id:23,sourceText:message.text,editDate:null,language:'en',expanded:true,text:'Drawing due by three.'};
    const state={stage:'ready',chatDirectory:true,peer:entry.row,active:entry.row.id,view:{name:'feed'},messages:[message],stack:[],hiddenKeyboards:new Map()};
    const bubble=(postBrief,overrides={})=>hudModel({...state,view:{name:'feed',postBrief},...overrides}).chat.messages[0];
    const action=b=>b.articleRows[0]?.actions[0];
    assert.equal(action(bubble(null)).label,'Summarize post');
    assert.equal(action(bubble({...brief,request:true,expanded:false})).disabled,true);
    assert.equal(action(bubble(brief)).label,'Show original');assert.equal(bubble(brief).body,'Telegram AI summary\nDrawing due by three.');
    assert.equal(bubble({...brief,language:'ru'}).body,message.text);
    assert.equal(bubble(brief,{messages:[{...message,text:'A different deadline.'}]}).body,'A different deadline.');
    assert.equal(action(bubble(brief,{peer:{...entry.row,kind:'group'}})),undefined);
    assert.equal(action(bubble(brief,{peer:{...entry.row,protectedContent:true}})),undefined);
  }finally{setLanguage('ru');}
});
