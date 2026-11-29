import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {Api,utils} from 'teleproto';
import {chatCatchUp,rememberCatchUpTranscript} from '../catch-up-chat.mjs';
import {catchUpExamplePage} from '../catch-up-summary.mjs';
import {catchUpAttestation,channelCatchUpAttestation} from '../src/catch-up-ranges.js';
import {requestCatchUpText} from '../openrouter.mjs';
import {SummaryServiceError} from '../summary-retry.mjs';
import {sendProgressResult} from '../transcript-response.mjs';
import {serveTestClient} from './serve-test-client.mjs';

const native=process.argv.includes('--native'),live=process.argv.includes('--live-example');
const channel=process.argv.includes('--channel');
const peer=channel?new Api.PeerChannel({channelId:83n}):new Api.PeerChat({chatId:83n});
const chatInfo={id:String(utils.getPeerId(peer)),name:channel?'Studio North Journal':'Studio North',
  kind:channel?'channel':'group',canSend:!channel,forum:!native && !channel,topMessage:2,unread:17,mentions:2,unreadReactions:3};
const desk={id:'91',name:'Workshop desk',kind:'user',canSend:true,unread:2,mentions:0,unreadReactions:1};
const lobby={id:11,name:'Lobby'},roof={id:12,name:'Roof',closed:true,unread:4,mentions:1,unreadReactions:0};
const now=Math.floor(Date.now()/1000);
const chat=[{id:2,date:now-60,text:'Can we meet on Friday?',canReact:true,out:true,entities:[],buttons:[]}];
const account={id:'7'};
const deskEntry={row:desk,peer:new Api.InputPeerUser({userId:91n,accessHash:1n})};
const entry=(topic,id=chatInfo.id)=>id===desk.id?deskEntry:{row:chatInfo,topic:topic || undefined,
  peer:channel?new Api.InputPeerChannel({channelId:83n,accessHash:1n}):new Api.InputPeerChat({chatId:83n})};
const countingRequest=new AsyncLocalStorage();
let historyReads=0,previewReads=0,modelCalls=0,singlePost=false;
const syntheticSession={account,ownerId:7,getBot:(id,topic)=>entry(topic,id),authorized:()=>({getMessages:async(target,params)=>{
  if(countingRequest.getStore())previewReads++;else historyReads++;
  if(target===deskEntry.peer)return [new Api.Message({id:1,peerId:new Api.PeerUser({userId:91n}),date:now-15,message:'The workshop opens on Friday.'})];
  if(singlePost)return [new Api.Message({id:42,peerId:peer,post:true,date:now-60,message:bulletin.en.join('\n')})];
  const topic=params.replyTo,rows=topic===12?[{id:1,date:now-30,text:'Roof access was confirmed.'}]:catchUpExamplePage(now).messages;
  return rows.map(row=>{
    const message=new Api.Message({id:row.id,date:row.date,peerId:peer,post:channel,fromId:channel?undefined:new Api.PeerUser({userId:row.author==='designer'?7n:8n}),
      message:row.text,replyTo:topic?new Api.MessageReplyHeader({forumTopic:true,replyToMsgId:topic,replyToTopId:topic}):undefined,
      media:row.audio?new Api.MessageMediaDocument({document:new Api.Document({id:234n,attributes:[new Api.DocumentAttributeAudio({voice:true,duration:4})]})}):undefined});
    if(row.audio)rememberCatchUpTranscript(account,entry(topic),message,{provider:'telegram',text:row.audio.text});
    return message;
  });
}})};
const english='The client is sick, so the sample review moved to next week. The day is still open.';
const complete='The client approved the warm finish. The drawing is due by 3 p.m., and the sample review moved to next week.';
const russian='Из-за болезни клиента встречу перенесли на следующую неделю. День ещё предстоит согласовать.';
const postPoints={en:['The client approved the warm finish.','The drawing is due by 3 p.m.','The sample review moved to next week.'],
  ru:['Заказчик утвердил отделку в тёплых тонах.','Чертёж нужен к 15:00.','Обсуждение образцов перенесли на следующую неделю.']};
const bulletin={
  en:['Lobby — The client approved the warm finish. The existing lighting stays.',
    'Drawings — The revised floor plan is due Friday by 3 p.m. for the site visit.',
    'Samples — The review moved to next week. The client will confirm the date on Thursday.',
    'Delivery — The lamps will arrive separately. The carrier will confirm the time on Wednesday.'],
  ru:['Вестибюль — Заказчик утвердил тёплую отделку. Освещение останется прежним.',
    'Чертежи — Обновлённый план нужен к 15:00 в пятницу для осмотра площадки.',
    'Образцы — Встречу перенесли на следующую неделю. Заказчик уточнит дату в четверг.',
    'Доставка — Светильники привезут отдельно. Перевозчик подтвердит время в среду.'],
};
async function summarizeExample(input,options){
  return requestCatchUpText(input,{...options,fetch:async(url,init)=>{
    const response=await fetch(url,init);
    const result=await response.clone().json().catch(()=>({}));
    console.log('OpenRouter · Studio North',response.status,result.model || '',result.choices?.[0]?.finish_reason ||
      String(result.error?.message || '').replace(/sk-[a-z\d-]+/gi,'[redacted]').slice(0,240));
    return response;
  }});
}
let screen={},requests=[],hold,failures=0,denied=false,paginate=false,errors=[];
const routes=new Set();
let lastFeed;
const probe=`<script>
let prev,queue=Promise.resolve();function report(){const c=document.querySelector('.screen-reader-controls');if(!c)return;
const status=document.querySelector('#device-status')?.textContent;
const body=JSON.stringify({labels:[...c.children].map(b=>b.textContent),focus:c.querySelector('[aria-current]')?.textContent,
text:document.querySelector('.screen-reader-content')?.textContent,status,ready:status==='G2 display ready',
visibility:document.visibilityState,connection:document.querySelector('#screen-title')?.textContent});
if(body!==prev){prev=body;queue=queue.then(()=>fetch('/fixture/screen',{method:'POST',body})).catch(()=>{});}}
new MutationObserver(report).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});</script>`;
const site=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost'),op=url.pathname.split('/').at(-1);
  const json=(data,status=200)=>{if(!res.destroyed)res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));};
  const read=async()=>{let raw='';for await(const part of req)raw+=part;return JSON.parse(raw);};
  try{
    if(url.pathname==='/fixture/screen'){screen=await read();return json(true);}
    if(!url.pathname.startsWith('/api/'))return await serveTestClient(res,url.pathname,native?probe:'');
    if(native)routes.add(op);
    if(op==='session')return json({stage:'ready',chatDirectory:true,bots:[],account:syntheticSession.account,token:'fixture'});
    if(op==='resolve')return json(chatInfo);
    if(op==='chats')return json({folder:'all',folders:[{id:'all',title:'All chats'}],chats:[chatInfo,desk]});
    if(op==='topics')return json(url.searchParams.has('id')?{topic:Number(url.searchParams.get('id'))===12?roof:lobby}:{topics:[lobby,roof],next:null});
    if(op==='history'){lastFeed=url.pathname.split('/')[3];return json({revision:'1',messages:chat});}
    if(op==='changes')return json({instance:'fixture',revision:'1'});
    if(op==='catch-up'){
      const input=await read(),topic=url.searchParams.get('topic');
      assert.equal(req.method,'POST');
      assert.deepEqual(Object.keys(input).sort(),(input.confirmation?['attestation','confirmation','detail','language','minutes','zone']:['detail','language','minutes','zone']));
      const chatId=url.pathname.split('/')[3];
      assert.ok([chatInfo.id,desk.id].includes(chatId));
      requests.push({chatId,topic,...input});
      if(input.confirmation)assert.equal(input.attestation,channel && chatId===chatInfo.id?channelCatchUpAttestation:catchUpAttestation);
      const controller=new AbortController();res.once('close',()=>controller.abort());
      return await sendProgressResult(res,controller.signal,req.headers.accept==='application/x-ndjson',async onAttempt=>{
        const result=await countingRequest.run(!input.confirmation,()=>chatCatchUp({session:syntheticSession,entry:entry(Number(topic),chatId),input,onAttempt,signal:controller.signal,
          consent:denied?()=>false:null,credentials:()=>({}),ask:async(body,options)=>{
            modelCalls++;
            assert.ok(options.instruction.includes('Write a '+input.detail+' summary.'));
            if(chatId===desk.id){assert.match(body,/workshop opens/i);assert.doesNotMatch(body,/warm finish|roof access/i);return 'The workshop opens on Friday.';}
            if(live)return summarizeExample(body,options); // Only the authored rows above.
            if(failures>0){failures--;throw new SummaryServiceError('timeout');}
            if(hold && input.minutes===180){await hold.promise;return 'Outdated response.';}
            if(topic==='12')return 'Roof access was confirmed.';
            if(paginate)return (english+' ').repeat(8);
            if(channel){
              if(singlePost && input.detail==='brief')return input.language==='ru'?'• Заказчик утвердил отделку. Чертёж нужен в пятницу.':'• The client approved the finish. The drawing is due Friday.';
              return (singlePost?bulletin:postPoints)[input.language].map(point=>'- '+point).join('\n');
            }
            return input.language==='ru'?russian:input.minutes<60?english:complete;
          }}));
        if(live && result.summary)console.log('Studio North:',result.summary);
        return result;
      });
    }
    return json({});
  }catch(error){if(!error.status)errors.push(error.message);json({error:error.message},error.status || 500);}
});
site.listen(0,'127.0.0.1');await once(site,'listening');
const url='http://127.0.0.1:'+site.address().port+'/?preview=1&lang=en&chat=studio_north_demo';

async function checkQuickDigest(browser){
  const location=new URL(url);location.searchParams.delete('chat');
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(6000);
  const glass=page.locator('#glass-preview'),controls=page.locator('.screen-reader-controls');
  const button=label=>controls.getByRole('button',{name:label,exact:true});
  const tap=label=>button(label).dispatchEvent('click');
  const ready=label=>button(label).waitFor({state:'attached'});
  const focused=label=>page.waitForFunction(want=>document.querySelector('.screen-reader-controls [aria-current]')?.textContent===want,label,{timeout:6000});
  const sees=label=>page.waitForFunction(want=>document.querySelector('.screen-reader-content')?.textContent.includes(want),label,{timeout:6000});
  const paths=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>paths.push(new URL(r.url()).pathname));
  async function holdRow(){
    await glass.press('Shift+F10');await focused('Quick digest');await glass.press('Enter');
  }
  async function frame(name){
    if(!channel || !process.env.G2_QUICK_DIGEST_FRAMES)return;
    const png=await glass.locator('canvas').evaluate(c=>c.toDataURL('image/png').split(',')[1]);
    await writeFile(join(process.env.G2_QUICK_DIGEST_FRAMES,name),Buffer.from(png,'base64'));
  }
  async function readBulletin(locale){
    const next=locale==='ru'?'Следующая часть выжимки':'Next part of summary';
    const previous=locale==='ru'?'Предыдущая часть выжимки':'Previous part of summary';
    const part=locale==='ru'?'Часть выжимки':'Summary page';
    const before=modelCalls,points=[];
    const content=page.locator('.screen-reader-content p');
    let number=1;
    for(;number<=bulletin[locale].length;number++){
      await sees(part+' · '+number+' / ');
      points.push(...await content.filter({hasText:/^• /}).allTextContents());
      await frame('digest-format-'+locale+'-'+number+'.png');
      if(!await button(next).count())break;
      await tap(next);
    }
    assert.deepEqual(points,bulletin[locale].map(p=>'• '+p));
    for(let target=number-1;target>=1;target--){
      await tap(previous);await sees(part+' · '+target+' / ');
    }
    await sees('• '+bulletin[locale][0]);
    assert.equal(modelCalls,before);
  }
  try{
    await page.goto(location.href);await tap('Skip');await tap(desk.name);
    await ready('Chat menu');await glass.press('Escape');await focused(desk.name);
    await glass.press('ArrowUp');await focused(chatInfo.name);
    paths.length=0;
    const reads=historyReads,calls=modelCalls;
    const preflight=Promise.withResolvers();
    await page.route('**/catch-up*',async route=>{await preflight.promise;await route.continue();},{times:1});
    try{
      await holdRow();if(!channel)await tap('Roof');
      await sees('Counting messages');await glass.press('Enter');await sees('Counting messages');
    }finally{preflight.resolve();}
    await focused('Confirm and summarize');await sees(channel?chatInfo.name:chatInfo.name+' · Roof');
    assert.equal(requests.at(-1).chatId,chatInfo.id);assert.equal(requests.at(-1).topic,channel?null:'12');
    assert.equal(requests.at(-1).minutes,60);
    assert.equal(requests.at(-1).detail,'brief');
    await glass.press('ArrowUp');await focused('Brief summary');await glass.press('Enter');
    await ready('Detailed summary');
    assert.equal(await button('Brief summary').getAttribute('aria-pressed'),'true');
    await frame('summary-style-en.png');
    await glass.press('ArrowDown');await focused('Detailed summary');await glass.press('Enter');await focused('Confirm and summarize');
    await glass.press('ArrowUp');await focused('Detailed summary');
    await glass.press('ArrowUp');await focused('Change range');await glass.press('Enter');
    singlePost=channel;
    await tap('Custom time');await tap('+ 1 minute');await tap('Use this range');await focused('Confirm and summarize');
    await sees(channel?'For analysis: 1 of 1 post':'For analysis: 1 of 1 message');
    assert.equal(historyReads,reads);assert.equal(modelCalls,calls);
    await glass.press('Enter');await sees(channel?'The client approved':'Roof access was confirmed');
    await focused(channel?'Open channel':'Open chat');
    assert.equal(requests.at(-1).detail,'detailed');
    if(channel){await readBulletin('en');singlePost=false;}
    const totalLabel=channel?'Chat total':'Topic total';
    await sees(totalLabel+' · Unread '+(channel?17:4));await sees('New reactions '+(channel?3:0));
    assert.equal(historyReads,reads+1);assert.equal(modelCalls,calls+1);
    await tap('Detailed summary');await ready('Brief summary');await focused('Detailed summary');
    assert.equal(await button('Detailed summary').getAttribute('aria-pressed'),'true');
    await glass.press('Enter');await focused('Detailed summary');await sees(totalLabel);
    assert.equal(historyReads,reads+1);assert.equal(modelCalls,calls+1);
    await glass.press('Escape');if(!channel){await ready('Roof');await glass.press('Escape');}
    await focused(chatInfo.name);await glass.press('ArrowDown');await focused(desk.name);
    await holdRow();await sees(desk.name);await sees('Last used · 1 hour 1 minute');await focused('Confirm and summarize');
    assert.equal(requests.at(-1).chatId,desk.id);assert.equal(requests.at(-1).topic,null);
    await glass.press('Enter');await sees('The workshop opens on Friday.');await sees('Chat total · Unread 2');
    const prior=requests.at(-1).confirmation;
    await page.reload();await focused(chatInfo.name);await glass.press('ArrowDown');await holdRow();
    await sees('Last used · 1 hour 1 minute');await tap('Detailed summary');await tap('Brief summary');
    await tap('Change range');await tap('6 hours');
    await focused('Confirm and summarize');await glass.press('Escape');await focused(desk.name);await holdRow();
    await sees('Last used · 1 hour 1 minute');await focused('Confirm and summarize');
    assert.equal(requests.at(-1).confirmation,undefined);
    assert.equal(requests.at(-1).detail,'detailed');
    await glass.press('Enter');await sees('The workshop opens on Friday.');
    assert.ok(requests.at(-1).confirmation && requests.at(-1).confirmation!==prior);
    assert.ok(!paths.some(path=>/\/(digest|history|read|organize)$/.test(path)),paths.join(', '));
    await focused('Open chat');
    const deskFeed=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/chats/'+desk.id+'/history');
    await glass.press('Enter');await deskFeed;await ready('Chat menu');
    singlePost=channel;
    location.searchParams.set('lang','ru');await page.goto(location.href);await focused(chatInfo.name);
    await glass.press('Shift+F10');await focused('Быстрый дайджест');await frame('quick-digest-menu-ru.png');await glass.press('Enter');
    if(!channel)await tap('Roof');
    await sees('Последний период · 1 час 1 минута');await focused('Подтвердить и начать анализ');
    await frame('quick-digest-review-ru.png');
    if(channel){
      await tap('Подробная сводка');await ready('Краткая сводка');await focused('Подробная сводка');await frame('summary-style-ru.png');
      await tap('Подробная сводка');await tap('Подтвердить и начать анализ');
      await sees('Проверен 1 пост · В выжимке 1');await frame('quick-digest-points-ru.png');await readBulletin('ru');
      const beforeStyle=modelCalls;
      await tap('Подробная сводка');await tap('Краткая сводка');await focused('Подтвердить и начать анализ');
      assert.equal(modelCalls,beforeStyle);assert.equal(requests.at(-1).minutes,61);
      await glass.press('Enter');await sees('Чертёж нужен в пятницу.');await sees('Проверен 1 пост · В выжимке 1');
      await frame('brief-result-ru.png');assert.equal(await button('Следующая часть выжимки').count(),0);singlePost=false;
      await focused('Открыть канал');
      const channelFeed=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/chats/'+chatInfo.id+'/history');
      await glass.press('Enter');await channelFeed;await sees(chatInfo.name);
    }
    // Switch the synthetic login in the same browser storage.
    syntheticSession.account={id:'8'};syntheticSession.ownerId=8;
    await page.reload();await tap('Пропустить');await focused(chatInfo.name);await glass.press('Shift+F10');
    await focused('Быстрый дайджест');await glass.press('Enter');if(!channel)await tap('Roof');
    await focused('Подтвердить и начать анализ');assert.equal(requests.at(-1).minutes,60);
    assert.equal(requests.at(-1).detail,'brief');
    await page.evaluate(()=>{
      const prior=Object.keys(localStorage).find(key=>key.endsWith(':period:7:chat'));
      localStorage.setItem(prior.replace(':period:7:',':period:8:'),'720');
    });
    await page.reload();await focused(chatInfo.name);await glass.press('Shift+F10');await focused('Быстрый дайджест');await glass.press('Enter');
    if(!channel)await tap('Roof');
    await sees('Последний период · 12 часов');await focused('Подтвердить и начать анализ');assert.equal(requests.at(-1).detail,'brief');
    assert.equal(historyReads,reads+(channel?5:3));assert.equal(modelCalls,calls+(channel?5:3));
    if(channel){
      await tap('Изменить период');await tap('7 дней');
      const readsBeforeRetry=historyReads,callsBeforeRetry=modelCalls;
      failures=2;await tap('Подтвердить и начать анализ');
      await sees('Повторная попытка 2 из 3');await sees('Повторная попытка 3 из 3');await frame('quick-digest-retry-ru.png');
      // The eighth post is a recording. Its saved transcript belongs to the first test account.
      await sees('Проверено 8 постов · В выжимке 7');await sees(postPoints.ru[0]);
      assert.equal(historyReads,readsBeforeRetry+1);assert.equal(modelCalls,callsBeforeRetry+3);
      failures=2;await tap('Изменить период');await tap('7 дней');await tap('Подтвердить и начать анализ');
      await sees('Повторная попытка 2 из 3');await glass.press('Escape');await focused(chatInfo.name);
      await delay(1200);assert.equal(modelCalls,callsBeforeRetry+4);failures=0;
    }
    console.log('Quick digest · directory gestures, '+(channel?'channel':'closed forum topic')+', independent chat, counters, cancel, reload, separate accounts and no collection or read mutations');
  }finally{singlePost=false;syntheticSession.account=account;syntheticSession.ownerId=7;await page.close();}
}

let browser,sim;
try{
  if(!native){
    browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
    for(const width of [390,1440]){
      const page=await browser.newPage({viewport:{width,height:844}});
      page.on('pageerror',e=>errors.push(e.message));
      const controls=page.locator('.screen-reader-controls'),content=page.locator('.screen-reader-content');
      const button=name=>controls.getByRole('button',{name,exact:true});
      const tap=async name=>{await button(name).waitFor({state:'attached'});await button(name).dispatchEvent('click');};
      const sees=text=>page.waitForFunction(value=>document.querySelector('.screen-reader-content')?.textContent.includes(value),text);
      const back=async()=>{await page.locator('#glass-preview').focus();await page.keyboard.press('Escape');};
      await page.goto(url);
      if(channel){
        const reads=historyReads,calls=modelCalls;
        await tap('Chat menu');await tap('Catch up');await tap('Change range');await tap('1 day');await sees('each author’s explicit consent');
        assert.equal(historyReads,reads);assert.equal(modelCalls,calls);
        await tap('Confirm and summarize');await sees('Reviewed 8 posts · Included 8');
        for(const point of postPoints.en)await sees('• '+point);
        chatInfo.protectedContent=true;
        await tap('Change range');await tap('1 day');await sees('content protection is on');
        assert.deepEqual(await controls.getByRole('button').allTextContents(),['← Back']);
        assert.equal(historyReads,reads+1);assert.equal(modelCalls,calls+1);chatInfo.protectedContent=false;
        assert.deepEqual(errors,[]);await page.close();console.log(width+' px · broadcast review, summary and protected channel');continue;
      }
      await tap('Lobby');await tap('Chat menu');await tap('Catch up');await tap('Change range');
      const reads=historyReads,calls=modelCalls,start=requests.length;
      await button('Custom time').waitFor({state:'attached'});
      assert.equal(await button('Messages').count(),0);
      await tap('Custom time');await tap('− 1 hour');await sees('0 minutes');
      assert.equal(await button('Use this range').count(),0);assert.equal(requests.length,start);
      await tap('+ 1 minute');await sees('1 minute');await tap('+ 1 hour');await sees('1 hour 1 minute');
      await tap('+ 1 day');await sees('1 day 1 hour 1 minute');await tap('− 1 day');await sees('1 hour 1 minute');
      await tap('Use this range');await sees('each participant');assert.equal(requests.at(-1).minutes,61);
      assert.deepEqual(await controls.getByRole('button').allTextContents(),['← Back','Change range','Brief summary','Confirm and summarize']);
      assert.equal(requests.at(-1).topic,'11');assert.equal(historyReads,reads);assert.equal(modelCalls,calls);
      await tap('Change range');await tap('Custom time');await sees('1 hour 1 minute');await tap('+ 1 hour');
      await back();await back();await sees('1 hour 1 minute');await tap('Confirm and summarize');await sees(complete);
      assert.equal(requests.length,start+2);assert.equal(historyReads,reads+1);assert.equal(modelCalls,calls+1);
      await tap('Change range');await tap('15 minutes');await tap('Confirm and summarize');await sees(english);await sees('Reviewed 4 messages · Included 4');
      await tap('Change range');hold=Promise.withResolvers();await tap('3 hours');await tap('Confirm and summarize');await sees('Summarizing');
      await tap('Change range');await tap('15 minutes');await tap('Confirm and summarize');await sees(english);
      hold.resolve();hold=null;await delay(120);assert.ok(!(await content.textContent()).includes('Outdated'));
      const beforeTimeout=historyReads;
      failures=3;await tap('Change range');await tap('15 minutes');await tap('Confirm and summarize');
      await sees('Retrying · 2 of 3');await sees('Retrying · 3 of 3');await sees('The AI service timed out');
      assert.equal(historyReads,beforeTimeout+1);
      assert.ok(!(await content.textContent()).includes(english));
      await tap('Retry');await sees('each participant');paginate=true;
      await tap('Confirm and summarize');await tap('Next part of summary');await tap('Previous part of summary');paginate=false;
      const beforeRestrictedReads=historyReads,beforeRestrictedCalls=modelCalls;
      await tap('Change range');denied=true;await tap('15 minutes');await sees('Consent for this summary could not be verified');
      assert.deepEqual(await controls.getByRole('button').allTextContents(),['← Back']);
      assert.equal(historyReads,beforeRestrictedReads);assert.equal(modelCalls,beforeRestrictedCalls);denied=false;
      for(let i=0;i<7 && !await button('Roof').count();i++){await back();await delay(80);}
      await tap('Roof');await tap('Chat menu');await tap('Catch up');await sees('Last used · 15 minutes');
      await tap('Change range');await tap('12 hours');await sees('Roof');
      await tap('Confirm and summarize');await sees('Roof access was confirmed.');assert.equal(requests.at(-1).topic,'12');
      assert.ok(!(await content.textContent()).includes(english));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.close();console.log(width+' px · range, summary, pagination, cancellation, retry, consent and topic isolation');
    }
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.on('pageerror',e=>errors.push(e.message));
    const controls=page.locator('.screen-reader-controls');
    const tap=async name=>{const button=controls.getByRole('button',{name,exact:true});await button.waitFor({state:'attached'});await button.dispatchEvent('click');};
    const sees=value=>page.waitForFunction(text=>document.querySelector('.screen-reader-content')?.textContent.replace(/\s+/gu,' ').includes(text),value);
    await page.goto(url.replace('lang=en','lang=ru'));
    if(!channel)await tap('Lobby');
    for(const label of ['Меню чата','Кратко','Изменить период','Свой период','+ 1 минута','Применить период'])await tap(label);
    await sees(channel?'Я получил явное согласие каждого автора':'Я получил отдельное согласие каждого участника');
    assert.deepEqual(await controls.getByRole('button').allTextContents(),['← Назад','Изменить период','Краткая сводка','Подтвердить и начать анализ']);
    assert.equal(requests.at(-1).minutes,61);await sees('1 час 1 минута');
    await tap('Подтвердить и начать анализ');
    if(channel){
      await sees('Проверено 7 постов · В выжимке 7');
      for(const point of postPoints.ru)await sees('• '+point);
    }else await sees(russian);
    assert.equal(requests.at(-1).language,'ru');
    await page.close();console.log('390 px · Russian custom duration, scoped confirmation and summary');
    if(!live)await checkQuickDigest(browser);
  }else{
    const port=channel?19975:19973,api='http://127.0.0.1:'+port+'/api/';
    assert.ok(!await fetch(api+'ping').then(()=>true,()=>false),'Test simulator port is in use');
    const binary=process.env.G2_TEST_SIMULATOR_BINARY || createRequire(import.meta.url).resolve('@evenrealities/sim-'+process.platform+'-'+process.arch+'/bin/evenhub-simulator');
    sim=spawn(binary,[url+'&simulator=1','--automation-port',String(port)],{stdio:'ignore'});
    const until=async(check,label)=>{
      for(let i=0;i<(live && label==='Eight-message summary'?760:180);i++){
        if(errors.length)throw Error(label+': '+errors[0]);
        if(label==='Eight-message summary' && screen.labels?.includes('Retry'))throw Error(screen.text);
        if(check())return;
        await delay(140);
      }
      const consoleText=await fetch(api+'console').then(r=>r.text()).catch(()=>'Simulator unavailable');
      throw Error(label+' '+JSON.stringify(screen)+' '+[...routes].join(',')+' '+consoleText.slice(-2000));
    };
    const press=async action=>{assert.ok((await fetch(api+'input',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})})).ok);await delay(400);};
    const select=async label=>{
      await until(()=>screen.labels?.includes(label),label);
      for(let i=0;i<24 && screen.focus!==label;i++){
        const previous=screen.focus;
        await press(screen.labels.indexOf(label)<screen.labels.indexOf(previous)?'up':'down');
      }
      assert.equal(screen.focus,label,JSON.stringify(screen));await press('click');
    };
    const frame=async name=>{
      if(!process.env.G2_CATCH_UP_FRAMES)return;
      await delay(650);
      const png=Buffer.from(await(await fetch(api+'screenshot/glasses')).arrayBuffer());
      assert.equal(png.readUInt32BE(16),576);assert.equal(png.readUInt32BE(20),288);
      execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=black:s=576x288','-i','pipe:0','-filter_complex','[0:v][1:v]overlay=shortest=1:format=rgb',
        '-frames:v','1','-update','1','-y',join(process.env.G2_CATCH_UP_FRAMES,name)],{input:png});
    };
    await until(()=>screen.ready && screen.labels?.includes('Chat menu'),'Open chat');
    // The bridge can connect before it has delivered the first selectable chat frame.
    for(let attempt=0;attempt<4 && !screen.focus;attempt++)await press('long_press');
    await until(()=>!!screen.focus,'Focus the chat controls');
    await select('Chat menu');await select('Catch up');await select('Change range');
    await until(()=>screen.labels?.includes('Custom time'),'Time presets');
    assert.ok(!screen.labels.includes('Messages'));await frame('catch-up-time-range-g2.png');
    await select('Custom time');await select('+ 1 hour');await select('+ 1 minute');
    await until(()=>screen.text?.includes('2 hours 1 minute'),'Custom duration');
    await frame('catch-up-custom-time-g2.png');
    await select('Use this range');await until(()=>screen.focus==='Confirm and summarize','Review');
    if(channel)assert.ok(screen.text.includes('each author’s explicit consent'));
    assert.deepEqual(screen.labels,['← Back','Change range','Brief summary','Confirm and summarize']);
    assert.equal(modelCalls,0);assert.equal(historyReads,0);assert.ok(previewReads>0);await frame('catch-up-confirm-g2.png');
    await select('Confirm and summarize');
    await until(()=>screen.text?.includes(channel?'Reviewed 8 posts · Included 8':'Reviewed 8 messages · Included 8'),'Eight-message summary');
    await frame('catch-up-summary-g2.png');
    let displayed=screen.text;
    while(screen.labels.includes('Next part of summary')){
      const prior=screen.text;
      await select('Next part of summary');await until(()=>screen.text!==prior,'Read next segment');
      displayed+=' '+screen.text;
    }
    assert.match(displayed,/warm/i);assert.match(displayed,/3\s*(p|o)|15:00|three/i);assert.match(displayed,/week/i);
    assert.equal(requests.filter(request=>request.confirmation).length,1);
    assert.equal(historyReads,1);
    if(live)assert.ok(modelCalls>=1 && modelCalls<=3,'A summary block allows at most three attempts');
    else assert.equal(modelCalls,1);
    await select('Change range');await until(()=>screen.labels.includes('Custom time'),'Return to duration picker');
    for(let step=0;step<6 && !screen.labels.includes(chatInfo.name);step++)await press('double_click');
    await until(()=>screen.focus===chatInfo.name,'Focus the source in the directory');
    await press('long_press');await until(()=>screen.focus==='Quick digest','Focus Quick digest');
    await press('click');await until(()=>screen.focus==='Confirm and summarize','Review the source');
    await press('click');
    await until(()=>screen.focus===(channel?'Open channel':'Open chat'),'Focus the source when the result is ready');
    lastFeed=null;await press('click');await until(()=>screen.labels.includes('Chat menu') && lastFeed===chatInfo.id,'Return to the summarized conversation');
    assert.doesNotMatch(await(await fetch(api+'console')).text(),/\[uncaught\]|\[unhandledrejection\]/i);
    console.log('Even Hub Simulator · time presets, custom duration, scoped confirmation, summary and return');
  }
  assert.deepEqual(errors,[]);
}finally{
  hold?.resolve();sim?.kill();await browser?.close();site.closeAllConnections();await new Promise(resolve=>site.close(resolve));
}
