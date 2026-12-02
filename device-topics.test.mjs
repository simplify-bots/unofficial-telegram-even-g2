import assert from 'node:assert/strict';
import test from 'node:test';
import {Api,utils} from 'teleproto';
import {createLocalPreviewApi} from './src/local-preview-api.js';

test('direct forums keep topic histories and outgoing replies scoped to the current topic',async ()=>{
  const forum=new Api.Channel({id:9n,title:'Forum',accessHash:42n,megagroup:true,forum:true,creator:true});
  const peerId=new Api.PeerChannel({channelId:9n});
  const topic=(id,title,closed=false)=>new Api.ForumTopic({id,title,closed,date:1700000000,topMessage:id+100,unreadCount:2});
  const topics=[topic(12,'Projects'),topic(16,'Closed',true)];
  const message=(id,thread)=>new Api.Message({id,peerId,date:1700000000,message:'Message '+id,
    replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:thread})});
  const first=message(113,12),second=message(117,16);
  const writes=[];
  const client={
    async getEntity(){return forum;},
    async getInputEntity(entity){return utils.getInputPeer(entity);},
    async getForumTopics(){return {topics,count:2,messages:[first,second]};},
    async getMessages(_peer,{ids,replyTo}){
      assert.equal(replyTo ?? 12,12);
      return ids?[first,second].filter(row=>ids.includes(row.id)):[second,first];
    },
    async invoke(request){
      if(request instanceof Api.messages.GetForumTopicsByID)return {topics:topics.filter(row=>request.topics.includes(row.id)),messages:[]};
      writes.push(request);
      return {};
    }
  };
  const api=createLocalPreviewApi({session:{account:{id:'1'},authorized:()=>client}});
  const post=(path,input)=>api.request(path,{method:'POST',body:JSON.stringify(input)});
  const entry=await(await post('/api/chats/resolve',{username:'projectforum'})).json();
  const path='/api/chats/'+entry.id+'/';
  const {topics:list}=await(await api.request(path+'topics')).json();
  assert.deepEqual(list.map(({id,closed})=>[id,closed]),[[12,false],[16,true]]);
  const history=await(await api.request(path+'history?topic=12')).json();
  assert.deepEqual(history.messages.map(row=>row.id),[first.id]);
  const wrong=await post(path+'send?topic=12',{text:'Wrong topic',replyId:second.id});
  assert.equal(wrong.status,404);
  const closed=await post(path+'send?topic=16',{text:'Closed topic'});
  assert.equal(closed.status,403);
  const valid=await post(path+'send?topic=12',{text:'Scoped reply',replyId:first.id,requestId:'4'.repeat(32)});
  assert.equal(valid.status,200);
  assert.equal(writes.length,1);
  assert.ok(writes[0] instanceof Api.messages.SendMessage);
  assert.equal(writes[0].replyTo.replyToMsgId,first.id);
  assert.equal(writes[0].replyTo.topMsgId,12);
});
