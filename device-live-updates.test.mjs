import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {createLocalPreviewApi} from './src/local-preview-api.js';

test('direct updates retain service notices and typing on the device and detach on logout',async ()=>{
  let handler;
  const client={
    addEventHandler(callback){handler=callback;},
    removeEventHandler(callback){assert.equal(handler,callback);handler=null;},
  };
  const session={stage:'ready',account:{id:'17'},async bootstrap(){},authorized:()=>client,
    async logout(){this.stage='phone';this.account=null;}};
  const api=createLocalPreviewApi({session});
  const read=async(path)=>await (await api.request(path)).json();
  assert.equal((await read('/api/session')).liveChanges,true);
  handler(new Api.UpdateUserTyping({userId:8n,action:new Api.SendMessageTypingAction()}));
  assert.equal((await read('/api/changes?peer=8')).activity.kind,'typing');
  handler(new Api.UpdateUserTyping({userId:8n,action:new Api.SendMessageCancelAction()}));
  assert.equal((await read('/api/changes?peer=8')).activity,null);
  const notice=new Api.UpdateServiceNotification({type:'test',message:'Account notice',inboxDate:1700000000,entities:[]});
  handler(notice);
  await new Promise(resolve=>setImmediate(resolve));
  for(let i=0;i<20 && !(await read('/api/changes')).noticeRevision;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await read('/api/changes')).noticeRevision,1);
  const feed=await read('/api/service-notices?after=0');
  assert.equal(feed.items[0].text,'Account notice');
  assert.equal(feed.items[0].key.length,43);
  assert.deepEqual((await read('/api/service-notices?after=1')).items,[]);
  await api.request('/api/auth/logout',{method:'POST',body:'{}'});
  assert.equal(handler,null);
});
