import assert from 'node:assert/strict';
import test from 'node:test';
import {Api,extensions} from 'teleproto';
import {savedHistory} from './saved-dialogs.mjs';
import {changeSavedTag,savedTags,tagReaction} from './saved-tags.mjs';
import {savedTagModel} from './src/saved-dialogs.js';
const peer=new Api.PeerUser({userId:99n});
const entry=()=>({row:{kind:'saved',id:'99'},peer:new Api.InputPeerSelf(),entity:new Api.User({id:99n,self:true})});
function mock(premium=true){
  const message=new Api.Message({peerId:peer,id:81,date:100,message:'Saved'});
  const tag=(emoji,count,title)=>new Api.SavedReactionTag({reaction:tagReaction(emoji),count,title});
  const index=[tag('👍',1,'Потом'),tag('🔥',4,'Важное')],calls=[];
  const client={getMe:async()=>({premium}),getMessages:async()=>[message],invoke:async req=>{
    calls.push(req);
    if(req instanceof Api.messages.GetSavedReactionTags)return {tags:index};
    if(req instanceof Api.messages.GetDefaultTagReactions)return {reactions:[tagReaction('🔥'),tagReaction('❤️')]};
    if(req instanceof Api.messages.SendReaction){assert.ok(req.peer instanceof Api.InputPeerSelf);assert.equal(req.msgId,81);
      message.reactions=new Api.MessageReactions({reactionsAsTags:true,results:req.reaction.map((reaction,chosenOrder)=>new Api.ReactionCount({reaction,count:1,chosenOrder}))});return {};}
    if(req instanceof Api.messages.UpdateSavedReactionTag){index.find(t=>t.reaction.emoticon===req.reaction.emoticon).title=req.title;return true;}
    throw Error(req.className);
  }};return {client,message,calls};
}
test('каталог и сетка показывают реальные названия, сначала частые метки и затем неповторяющиеся рекомендуемые',async()=>{
  const {client}=mock();const data=await savedTags(client,entry(),{id:81});
  assert.deepEqual(data.options.map(t=>t.key),['🔥','👍','❤️']);
  const model=savedTagModel({...data,name:'savedFilter',text:'',previous:['🔥']});
  assert.deepEqual(model.actions.filter(a=>a.checked).map(a=>a.label),['🔥 Важное']);assert.ok(model.actions.some(a=>a.action==='renameTag'));
  assert.equal(model.actions.at(-1).disabled,false);
});
test('рисунок пользовательской метки находится по точному идентификатору из ответа Telegram',async()=>{
  const {client}=mock(),id=6000000000000000001n;
  const reaction=new extensions.BinaryReader(new Api.ReactionCustomEmoji({documentId:id}).getBytes()).tgReadObject();
  client.invoke=async rpc=>{
    assert.ok(rpc instanceof Api.messages.GetSavedReactionTags);
    return {tags:[{reaction,title:'Art',count:1}]};
  };
  client.getCustomEmojiDocuments=async ids=>{
    assert.deepEqual(ids,[id]);
    return [new Api.Document({id:reaction.documentId,attributes:[new Api.DocumentAttributeCustomEmoji({alt:'🎨'})]})];
  };
  assert.deepEqual((await savedTags(client,entry(),{})).options,[{key:'custom:'+id,title:'Art',count:1,emoji:'🎨'}]);
});
test('изменение меток сохраняет весь набор и не повторяет присвоение после повтора или конкурентной доставки',async()=>{
  const {client,calls}=mock(),chat=entry();const edit={action:'toggle',id:81,key:'🔥',previous:[],selected:true};
  await Promise.all([changeSavedTag(client,chat,edit),changeSavedTag(client,chat,edit)]);
  assert.equal(calls.filter(r=>r instanceof Api.messages.SendReaction).length,1);
  await assert.rejects(changeSavedTag(client,chat,{...edit,key:'👍'}),{status:409});
  let result=await changeSavedTag(client,chat,{...edit,key:'👍',previous:['🔥']});assert.deepEqual(result.summary.map(r=>r.key),['🔥','👍']);
  result=await changeSavedTag(client,chat,{...edit,selected:false,previous:['🔥','👍']});assert.deepEqual(result.summary.map(r=>r.key),['👍']);
});
test('старые реакции, бесплатный аккаунт и другие диалоги защищены от изменения',async()=>{
  const {client,message,calls}=mock(),chat=entry(),edit={action:'toggle',id:81,key:'🔥',previous:[],selected:true};
  message.reactions=new Api.MessageReactions({results:[new Api.ReactionCount({reaction:tagReaction('👍'),count:1,chosenOrder:0})]});
  assert.equal((await savedTags(client,chat,{id:81})).legacy,true);
  await assert.rejects(changeSavedTag(client,chat,edit),{status:409});
  await assert.rejects(changeSavedTag(mock(false).client,chat,edit),{status:403});
  await assert.rejects(changeSavedTag(client,{...chat,row:{kind:'bot'}},edit),{status:403});
  assert.equal(calls.some(r=>r instanceof Api.messages.SendReaction),false);
});
test('название допускает 12 символов Unicode и может быть снято, устаревшее изменение не перезаписывает чужую правку',async()=>{
  const {client,calls}=mock(),chat=entry();const input={action:'rename',key:'🔥',title:'🎉'.repeat(12),previousTitle:'Важное'};
  await changeSavedTag(client,chat,input);await changeSavedTag(client,chat,input);
  await assert.rejects(changeSavedTag(client,chat,{...input,title:'Правка'}),{status:409});
  await assert.rejects(changeSavedTag(client,chat,{...input,title:'🎉'.repeat(13)}),{status:400});
  await changeSavedTag(client,chat,{...input,title:'',previousTitle:input.title});
  assert.deepEqual(calls.filter(r=>r instanceof Api.messages.UpdateSavedReactionTag).map(r=>r.title),[input.title,undefined]);
});
test('совместный текстовый и многометочный поиск использует только self и сохраняет источник на следующей странице',async()=>{
  const chats=entry(),source=new Api.InputPeerUser({userId:123n,accessHash:9n});
  const client={getInputEntity:async id=>{assert.equal(id,123n);return source;},invoke:async req=>{
    assert.ok(req instanceof Api.messages.Search && req.peer instanceof Api.InputPeerSelf);assert.equal(req.savedPeerId,source);
    assert.equal(req.offsetId,333);assert.equal(req.q,'запись');assert.deepEqual(req.savedReaction.map(r=>r.className),['ReactionEmoji','ReactionCustomEmoji']);
    return {messages:[new Api.Message({id:22,peerId:peer,savedPeerId:new Api.PeerUser({userId:123n}),message:'Ок',date:66}),new Api.Message({id:12,peerId:new Api.PeerUser({userId:5n}),date:16,message:'Другой'})]};
  }};
  assert.deepEqual((await savedHistory(client,chats,{source:'123',text:'запись',before:333,reactions:['🔥','custom:501'].map(tagReaction)})).messages.map(m=>m.id),[22]);
  for(const bad of ['','paid','custom:0','custom:9223372036854775808'])assert.throws(()=>tagReaction(bad),{status:400});
});
