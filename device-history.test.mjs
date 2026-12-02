import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {createLocalPreviewApi} from './src/local-preview-api.js';
import {messagePreview} from './src/message-preview.js';

const peerId=new Api.PeerUser({userId:1n});
const thumb=new Api.PhotoSizeProgressive({type:'m',w:160,h:160,sizes:[3]});
const clip=new Api.DocumentAttributeVideo({roundMessage:true,duration:7.1,w:240,h:240});
const voice=new Api.DocumentAttributeAudio({voice:true,duration:2,waveform:Buffer.from([16,32])});
const doc=(id,attr)=>new Api.MessageMediaDocument({document:new Api.Document({
  id:BigInt(id),size:3n,mimeType:attr===voice?'audio/ogg':'video/mp4',
  attributes:[attr],...(attr===clip && {thumbs:[thumb]}),
})});
const message=(id,extra)=>new Api.Message({id,peerId,date:1700000000,message:'',...extra});
const rows=[
  message(4,{media:doc(104,voice),mediaUnread:true}),
  message(5,{media:doc(105,clip)}),
  message(6,{message:'🎙 Вступление\nВажная цитата',entities:[new Api.MessageEntityBlockquote({offset:14,length:13})],
    replyTo:new Api.MessageReplyHeader({replyToMsgId:4,quoteText:'Совет',quoteOffset:0})}),
  message(7,{media:doc(107,clip),ttlPeriod:5}),
  message(8,{media:doc(108,voice),peerId:new Api.PeerUser({userId:2n})}),
];

async function setup(overrides={}){
  const calls=[];
  const client={
    async getInputEntity(){return new Api.InputPeerSelf();},
    async getMessages(_peer,{ids}){return ids?rows.filter(row=>ids.includes(row.id)):rows.slice(0,4).reverse();},
    async downloadMedia(row,options){calls.push([row.id,options.thumb]);return new Uint8Array(options.thumb?[255,216,255]:[1,2,3]);},
    async invoke(rpc){calls.push([rpc.className,rpc.id]);},
    ...overrides,
  };
  const session={account:{id:'1'},authorized:()=>client};
  const api=createLocalPreviewApi({session,dictationRequest:()=>assert.fail('Recordings should go directly to Telegram')});
  const opened=await api.request('/api/chats/resolve',{method:'POST',body:'{"username":"me"}'});
  assert.equal(opened.status,200);
  return {request:(path, options)=>api.request('/api/chats/1/'+path,options),calls};
}

test('direct history keeps voice, round video and quote formatting in Saved Messages',async ()=>{
  const {request,calls}=await setup();
  const {messages}=await (await request('history')).json();
  assert.deepEqual(messages.map(row=>row.id),[4,5,6]);
  const [voiceRow,roundRow,quote]=messages;
  assert.equal(voiceRow.audio.kind,'voice');
  assert.equal(voiceRow.audio.duration,2);
  assert.ok(voiceRow.audio.waveform.length>0);
  assert.equal(roundRow.audio.kind,'round');
  assert.equal(roundRow.visual.kind,'round');
  assert.equal(roundRow.visual.thumb,true);
  assert.equal(quote.text,rows[2].message);
  assert.deepEqual(quote.entities,[{className:'MessageEntityBlockquote',offset:14,length:13}]);
  assert.equal(quote.replyId,4);
  assert.equal(quote.quoteText,'Совет');
  assert.equal(quote.quoteOffset,0);
  const {messages:[original]}=await (await request('visible?ids=4,7,8')).json();
  assert.equal(original.audio.kind,'voice');
  assert.equal(original.id,4);
  assert.notEqual(messagePreview(original),'Сообщение');
  assert.deepEqual(calls,[]);
});

test('the device loads voice, round video and its thumbnail directly with the matching message and media IDs',async ()=>{
  const {request,calls}=await setup();
  for(const [path,type] of [
    ['audio/4/104/listen','audio/ogg'],['media/5/105?preview=1','image/jpeg'],['media/5/105?play=1','video/mp4'],
  ]){
    const response=await request(path);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('Content-Type'),type);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()),new Uint8Array(type==='image/jpeg'?[255,216,255]:[1,2,3]));
  }
  assert.deepEqual(await (await request('audio/4/104/played',{method:'POST'})).json(),{played:true});
  for(const path of ['audio/4/105/listen','media/4/104','media/7/107','audio/8/108/listen'])
    assert.equal((await request(path)).status,404);
  assert.deepEqual(calls,[[4,undefined],[5,'m'],[5,undefined],['messages.ReadMessageContents',[4]]]);
});

test('direct transcription works for both recording types and respects the Telegram limit',async ()=>{
  const invoked=[];
  let handler;
  const {request,calls}=await setup({
    addEventHandler(next){assert.equal(handler,undefined);handler=next;},
    removeEventHandler(next){assert.equal(handler,next);handler=undefined;},
    async invoke(rpc){
      assert.equal(rpc.className,'messages.TranscribeAudio');
      assert.ok(rpc.peer instanceof Api.InputPeerSelf);
      invoked.push(rpc.msgId);
      if(invoked.length===3)throw Object.assign(Error('quota'),{errorMessage:'FLOOD_WAIT_120'});
      const text=rpc.msgId===4?'Голосовая запись':'Круглое видео';
      handler({msgId:rpc.msgId,peer:peerId,transcriptionId:42n,text,pending:false});
      return {pending:true,transcriptionId:42n};
    },
  });
  const post=path=>request(path,{method:'POST'});
  const voice=await post('audio/4/104/transcribe');
  const round=await post('audio/5/105/transcribe');
  assert.deepEqual(await voice.json(),{text:'Голосовая запись',provider:'telegram'});
  assert.deepEqual(await round.json(),{text:'Круглое видео',provider:'telegram'});
  assert.equal((await post('audio/5/999/transcribe')).status,404);
  assert.equal((await post('audio/7/107/transcribe')).status,404);
  assert.equal((await post('audio/8/108/transcribe')).status,404);
  const limit=await post('audio/4/104/transcribe');
  assert.equal(limit.status,422);
  assert.match((await limit.json()).error,/лимит/);
  assert.deepEqual(invoked,[4,5,4]);
  assert.deepEqual(calls,[]);
  assert.equal(handler,undefined);
});
