import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {sponsoredMessages,sponsoredAction,sponsoredAsset} from './sponsored.mjs';
import {adEntity,adTarget,adRef,adBubble,decorateFeed,adLinesOnScreen,exposureTracker,videoAdClock} from './src/sponsored.js';
import {visibleMessageIds,visibleInboxId} from './src/read-position.js';
const entry={row:{kind:'channel',id:'-1001'},peer:new Api.InputPeerChannel({channelId:1n,accessHash:2n})};
const other={...entry,row:{...entry.row,id:'-1002'}};
const sample=()=>new Api.SponsoredMessage({randomId:Buffer.from('ad-sample'),url:'https://t.me/example',title:'Example',message:'Open guide',
  entities:[new Api.MessageEntityTextUrl({offset:5,length:5,url:'https://example.org/guide'})],buttonText:'Open',canReport:true});
function setup(ad=sample()) {
  const calls=[];
  const client={async invoke(request){
    calls.push(request);
    if(request instanceof Api.messages.GetSponsoredMessages)return new Api.messages.SponsoredMessages({messages:[ad],chats:[],users:[]});
    if(request instanceof Api.messages.ReportSponsoredMessage){
      if(request.option.length)return new Api.channels.SponsoredMessageReportResultReported();
      return new Api.channels.SponsoredMessageReportResultChooseOption({title:'Reason',options:[new Api.SponsoredMessageReportOption({text:'Other',option:Buffer.from('other')})]});
    }
    return true;
  }};
  return {client,calls};
}

test('параллельная загрузка рекламы объединяется, открытие истории не записывает просмотр',async()=>{
  const {client,calls}=setup();
  const [a,b]=await Promise.all([sponsoredMessages(client,entry),sponsoredMessages(client,entry)]);
  assert.equal(a,b);assert.equal(calls.length,1);assert.equal(a.items[0].entities[0].url,'https://example.org/guide');
  const ref={id:a.items[0].id,action:'view'};
  await Promise.all([sponsoredAction(client,entry,null,ref),sponsoredAction(client,entry,null,ref)]);
  await sponsoredAction(client,entry,null,ref);
  assert.equal(calls.filter(c=>c instanceof Api.messages.ViewSponsoredMessage).length,1);
  await assert.rejects(sponsoredAction(client,other,null,ref),e=>e.status===410);
  await assert.rejects(sponsoredAction(setup().client,entry,null,ref),e=>e.status===410);
  await assert.rejects(sponsoredAsset(client,entry,5,ref.id,'media',true),e=>e.status===410);
  await assert.rejects(sponsoredMessages(client,{...entry,row:{kind:'user',id:'5'}}),e=>e.status===400);
  await assert.rejects(sponsoredAction(client,entry,null,null),e=>e.status===400);
});

test('кэш живёт пять минут и отбрасывает ранее выданный идентификатор при следующей выдаче',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1200000});
  const ad=sample(),{client,calls}=setup(ad);
  const [row]=(await sponsoredMessages(client,entry)).items;
  t.mock.timers.tick(299999);await sponsoredMessages(client,entry);assert.equal(calls.length,1);
  t.mock.timers.tick(1);
  await assert.rejects(sponsoredAction(client,entry,null,{id:row.id,action:'view'}),e=>e.status===410);
  ad.randomId=Buffer.from('next');const next=await sponsoredMessages(client,entry);assert.notEqual(next.items[0].id,row.id);
  assert.equal(calls.length,2);
});

test('клик использует адрес и варианты жалобы, полученные от Telegram',async()=>{
  const {client,calls}=setup(),[row]=(await sponsoredMessages(client,entry)).items,ref={id:row.id};
  const clicked=await sponsoredAction(client,entry,null,{...ref,action:'click',kind:'text',entity:0,url:'https://other.invalid'});
  assert.equal(clicked.url,'https://example.org/guide');
  assert.equal(calls.at(-1).media,false);assert.equal(calls.at(-1).fullscreen,false);
  await assert.rejects(sponsoredAction(client,entry,null,{...ref,action:'click',kind:'media'}),e=>e.status===400);
  await assert.rejects(sponsoredAction(client,entry,null,{...ref,action:'report',option:'unknown'}),e=>e.status===400);
  const report=await sponsoredAction(client,entry,null,{...ref,action:'report'});
  assert.equal(report.title,'Reason');
  assert.deepEqual(await sponsoredAction(client,entry,null,{...ref,action:'report',option:report.options[0].id}),{reported:true});
});

test('ссылки Telegram распознаются строго по имени узла, а внешним ссылкам нужно подтверждение',()=>{
  assert.equal(adTarget('https://sub.telegram.org/a').trusted,true);
  assert.equal(adTarget('https://telegram.org.example.org/a').trusted,false);
  assert.equal(adTarget('https://t.me@outside.example/'),null);
  assert.equal(adTarget('javascript:void(0)'),null);
  const ad={text:'@demo',entities:[{className:'MessageEntityMention',offset:0,length:5}]};
  assert.equal(adEntity(ad,0).url,'https://t.me/demo');
});

test('объявления канала появляются после публикаций, у бота отдельная полоса, квитанции принимают только ID сообщений',()=>{
  const ad={id:'x',peer:'-1001',title:'Sponsor',text:'Example',url:'https://t.me/demo',entities:[]};
  const state={active:ad.peer,peer:{kind:'channel'},sponsors:{peer:ad.peer,shown:0,expires:Date.now()+5000,items:[ad]}};
  const chat=()=>({messages:[{id:5}]});
  const first=chat();decorateFeed(first,state);assert.deepEqual(first.messages,[{id:5}]);assert.ok(first.nextSponsor);
  state.sponsors.shown=1;const second=chat();decorateFeed(second,state);assert.equal(second.messages[1].id,'ad:x');
  const bubbles=second.messages.map((message,i)=>({message,y:10+i*20,bottom:30+i*20}));
  assert.deepEqual(visibleMessageIds(bubbles,0,100),[5]);assert.equal(visibleInboxId(bubbles,0,100),5);
  const history=chat();history.newer=true;decorateFeed(history,state);assert.equal(history.messages.length,1);
  state.peer.kind='bot';const bot=chat();decorateFeed(bot,state);assert.equal(bot.botAd,ad);assert.equal(bot.messages.length,1);
  assert.equal(adBubble(ad).openAd.value.kind,'button');
});

test('учитываются только целиком показанные строки и заголовок, повтор кадра не создаёт второй показ',async()=>{
  const viewed=[],tracker=exposureTracker(async ref=>viewed.push(ref.id));
  const ad={id:'x',peer:'1'},ref=adRef(ad);
  const layout={contentTop:41,viewport:204,height:500,bubbles:[{message:{sponsored:ad},y:5,headerSpace:36,mediaHeight:0,
    lines:Array(12),lineOffsets:Array.from({length:12},(_,i)=>i*22)}]};
  const a=adLinesOnScreen(layout,0),b=adLinesOnScreen(layout,110);
  tracker.present(a);tracker.present(a);await new Promise(setImmediate);assert.deepEqual(viewed,[]);
  tracker.present(b);tracker.present(b);await new Promise(setImmediate);assert.deepEqual(viewed,['x']);
  tracker.reset();tracker.present([{ref,count:0,visible:[-1]}]);tracker.reset();await new Promise(setImmediate);
  assert.deepEqual(viewed,['x']);
});

test('таймер видеоплеера учитывает воспроизведение, выдерживает паузу, переключение и явное закрытие',()=>{
  const clock=videoAdClock();clock.load({startDelay:3,betweenDelay:2,items:[{id:'first',minDuration:2,maxDuration:5},{id:'next',minDuration:1,maxDuration:3}]});
  let ms=0;const play=(path,time)=>clock.sample({path,time},ms+=1000);
  play('v1',0);play('v1',1);clock.sample(null,ms+=1000);ms+=9000;play('v1',1);
  assert.equal(play('v1',2),null);assert.equal(play('v1',3).ad.id,'first');assert.equal(clock.dismiss(),false);
  play('v2',0);play('v2',1);assert.equal(play('v2',2).canHide,true);assert.equal(clock.dismiss(),true);
  assert.equal(play('v2',3),null);assert.equal(play('v2',4).ad.id,'next');
  play('v2',100);assert.equal(clock.overlay().canHide,false); // seek
  play('v2',101);play('v2',102);assert.equal(play('v2',103),null);
});
