import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {guestFeatureChecks} from './guest-feature-checks.mjs';
import {guestAttestation} from '../src/catch-up-ranges.js';

const dir=fileURLToPath(new URL('../',import.meta.url)),root=await mkdtemp(join(tmpdir(),'g2-guest-check-'));
const socket=createServer();
socket.listen(0,'127.0.0.1');await once(socket,'listening');
const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
const host='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['server.mjs'],{cwd:dir,env:{...process.env,BOT_DIALOG_PORT:String(port),BOT_DIALOG_SESSION_DIR:root,
  BOT_DIALOG_PUBLIC_ORIGIN:'',BOT_DIALOG_WEBVIEW_ORIGIN:'',BOT_DIALOG_DEMO_AUDIO_SECONDS:'35',BOT_DIALOG_DEMO_MODEL_CALLS:'8'},stdio:['ignore','pipe','inherit']});
let browser;
async function call(token,path,data){
  const binary=Buffer.isBuffer(data);
  const response=await fetch(host+'/api/guest'+path,{headers:{Origin:host,...(token && {Authorization:'Bearer '+token}),
    ...(data!==undefined && {'Content-Type':binary?'application/octet-stream':'application/json'})},
    method:data===undefined?'GET':'POST',body:binary?data:JSON.stringify(data),signal:AbortSignal.timeout(180000)});
  assert.ok(response.ok,path+' '+response.status+' '+(response.ok?'':await response.text()));
  return response.headers.get('content-type')?.includes('json')?response.json():Buffer.from(await response.arrayBuffer());
}
try{
  await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('Server exited');})]);
  const guest=await call(null,'/session',{}),token=guest.token;
  assert.equal(guest.guest,true);
  const project={action:'report',listId:'main',minutes:1440,language:'en',zone:'UTC',detail:'brief'};
  const preview=await call(token,'/digest',project);
  assert.deepEqual(preview.rows.map(r=>[r.title,r.count]),[['Studio North',5],['Studio Bulletin',3]]);
  assert.equal(preview.status,'confirm');
  if(process.argv.includes('--live')){
    const audioPath='/chats/-83/audio/4/104/transcribe';
    const transcript=await call(token,audioPath,{});
    assert.ok(transcript.text?.trim());assert.equal(transcript.provider,'deepgram');
    assert.deepEqual(await call(token,audioPath,{}),transcript);
    const pcm=execFileSync('ffmpeg',['-loglevel','error','-i',join(dir,'guest-media/handoff.mp3'),'-ac','1','-ar','16000','-f','s16le','pipe:1']);
    const dictated=await call(token,'/dictate',pcm);
    assert.ok(dictated.text?.trim());
    console.log('Deepgram returned both transcripts. Remaining seconds:',(await call(token,'/providers')).usage);
    const reviewed=await call(token,'/digest',project);
    const report=await call(token,'/digest',{...project,confirmation:reviewed.confirmation,attestation:guestAttestation});
    assert.equal(report.status,'ready');assert.ok(report.summary?.includes('Studio North') && report.summary?.includes('Studio Bulletin'));
    assert.equal((await call(token,'/providers')).usage.summaries.remaining,9);
    console.log('OpenRouter returned a digest covering both sample chats.');
    await call(token,'/chats/88/send',{text:'Remember the studio reference: PINE-74.',requestId:'context-first'});
    await call(token,'/chats/88/send',{text:'What is the studio reference I just gave you?',requestId:'context-follow-up'});
    const helper=(await call(token,'/chats/88/history')).messages;
    assert.match(helper.at(-1).text,/PINE.?74/i);assert.equal(helper.at(-1).out,false);
    console.log('The guest assistant recalled the reference in a second turn.');
  }else{
    await guestFeatureChecks(call,host,token);
    browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
    for(const [width,language] of [[390,'ru'],[1280,'en']]){
      const ctx=await browser.newContext({viewport:{width,height:850},permissions:['microphone']});
      const page=await ctx.newPage(),errors=[],failed=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('response',r=>{if(r.status()>=400 && r.url().startsWith(host+'/api/guest/'))failed.push(r.status()+' '+new URL(r.url()).pathname);});
      await page.addInitScript(()=>{
        const draw=CanvasRenderingContext2D.prototype.drawImage;
        CanvasRenderingContext2D.prototype.drawImage=function(image,...args){
          if(this.canvas.parentElement?.id==='glass-preview' && args[2]===17 && args[3]===17)
            window.guestReactionBox=args;
          return draw.call(this,image,...args);
        };
      });
      await page.goto(host+'/?lang='+language);
      await page.locator('#try-guest').click();
      await page.waitForSelector('#guest-tools');
      const signInLabel=language==='ru'?'Войти в Telegram':'Sign in to Telegram';
      const signIn=page.getByRole('link',{name:signInLabel,exact:true});
      assert.ok(await signIn.isVisible());
      await signIn.click();
      await page.locator('#phone-form input[name=phone]').waitFor();
      assert.equal(await page.locator('#screen-title').textContent(),signInLabel);
      assert.equal(new URL(page.url()).searchParams.has('guest'),false);
      await page.click('#try-guest');await page.waitForSelector('#guest-tools');
      assert.equal(await page.locator('#phone-form').isVisible(),false);
      assert.equal(await page.locator('.guest-example:visible').count(),7);
      for(const fitWidth of [280,320,390,750,879,880,1280]){
        await page.setViewportSize({width:fitWidth,height:850});
        assert.ok(await page.locator('.brand-cover img').evaluate(img=>{
          const frame=img.parentElement.getBoundingClientRect(),box=img.getBoundingClientRect();
          const scale=Math.max(box.width/img.naturalWidth,box.height/img.naturalHeight);
          const x=box.left+(box.width-img.naturalWidth*scale)/2;
          const y=box.top+(box.height-img.naturalHeight*scale)/2;
          // Bounds of the title, circular outline and tagline in the 1920 × 1080 source.
          const inset=frame.height*0.05;
          return img.complete && img.naturalWidth===1920 && getComputedStyle(img).objectFit==='cover' &&
            getComputedStyle(img.parentElement).overflow==='hidden' &&
            x+580*scale>=frame.left+inset && x+1340*scale<=frame.right-inset &&
            y+149*scale>=frame.top+inset && y+793*scale<=frame.bottom-inset &&
            750*scale>=frame.width*0.55 &&
            document.documentElement.scrollWidth<=innerWidth;
        }),`Guest cover should fill its frame and preserve the artwork at ${fitWidth}px`);
      }
      await page.setViewportSize({width,height:850});
      const screen=page.locator('#glass-preview'), panel=page.locator('.preview');
      const skip=page.locator('.screen-reader-controls button').filter({hasText:language==='ru'?'Пропустить':'Skip'});
      const firstChat=page.locator('.screen-reader-controls button').filter({hasText:'Studio North'});
      await skip.or(firstChat).first().waitFor({state:'attached'});
      if(await skip.count())await skip.first().dispatchEvent('click');
      await page.waitForFunction(()=>document.querySelector('.screen-reader-controls')?.textContent.includes('Studio North'));
      assert.equal(await panel.getAttribute('data-mode'),'lens');
      assert.deepEqual(await panel.locator('[data-g2]:visible').evaluateAll(buttons=>buttons.map(b=>b.dataset.g2)),
        ['up','down','click','back','hold','menu','snapshot']);
      const canvas=screen.locator('canvas');
      const cleanFrame=await canvas.evaluate(c=>c.toDataURL());
      await page.click('[data-preview-mode=display]');
      assert.equal(await canvas.evaluate(c=>c.toDataURL()),cleanFrame);
      assert.equal(await panel.getAttribute('data-mode'),'display');
      await page.reload();
      await page.waitForFunction(()=>document.querySelector('.screen-reader-controls')?.textContent.includes('Studio North'));
      assert.equal(await panel.getAttribute('data-mode'),'display');
      await page.click('[data-preview-mode=lens]');
      const [download]=await Promise.all([page.waitForEvent('download'),page.click('[data-g2=snapshot]')]);
      const chunks=[];
      for await(const chunk of await download.createReadStream())chunks.push(chunk);
      const png=Buffer.concat(chunks);
      assert.equal(png.subarray(1,4).toString(),'PNG');
      assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[576,288]);
      assert.equal(png.toString('base64'),(await canvas.evaluate(c=>c.toDataURL())).split(',')[1]);
      await page.click('[data-g2=menu]');
      const entries=page.getByRole('menuitem');
      await entries.first().waitFor();
      await page.click('[data-g2=down]');
      assert.equal(await entries.nth(1).evaluate(b=>b===document.activeElement),true);
      await entries.nth(1).press('ArrowUp');
      assert.equal(await entries.first().evaluate(b=>b===document.activeElement),true);
      await page.click('[data-g2=back]');
      assert.equal(await page.locator('#preview-menu').isVisible(),false);
      await page.click('[data-g2=menu]');
      const digestName=language==='ru'?'Дайджесты':'Chat digests';
      await page.getByRole('menuitem',{name:digestName,exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.screen-reader-controls')?.textContent.includes('Projects'));
      const ruDemo=language==='ru';
      const editorControls=page.locator('.screen-reader-controls');
      const hudTap=async label=>{const b=editorControls.getByRole('button',{name:label,exact:true});await b.waitFor({state:'attached'});await b.dispatchEvent('click');};
      const sampleName=ruDemo?'Планы мастерской':'Workshop plans';
      const dictations=[];
      await page.route('**/api/guest/dictate',route=>{
        dictations.push({audio:route.request().postDataBuffer(),language:route.request().headers()['x-even-speech-language']});
        return route.fulfill({json:dictations.length===1?{noSpeech:true}:{text:sampleName}});
      });
      // Muting a browser track still produces correctly sized, all-zero audio blocks.
      await page.evaluate(()=>{
        const devices=navigator.mediaDevices,acquire=devices.getUserMedia.bind(devices);
        devices.getUserMedia=async options=>{
          devices.getUserMedia=acquire;
          const stream=await acquire(options);
          for(const track of stream.getAudioTracks())track.enabled=false;
          return stream;
        };
      });
      await hudTap(ruDemo?'Новая подборка':'New collection');
      const micLabel=ruDemo?'Продиктовать':'Dictate';
      await editorControls.getByRole('button',{name:micLabel,exact:true}).waitFor({state:'attached'});
      assert.equal(await editorControls.locator('[aria-current]').textContent(),micLabel);
      await page.click('[data-g2=click]');
      await page.waitForFunction(()=>/0:0[1-9]/.test(document.querySelector('.screen-reader-content').textContent));
      await hudTap(ruDemo?'Остановить запись':'Stop recording');
      const again=ruDemo?'Записать снова':'Record again';
      await editorControls.getByRole('button',{name:again,exact:true}).waitFor({state:'attached'});
      assert.match(await page.locator('.screen-reader-content').textContent(),ruDemo?/Микрофон передал тишину/:/microphone recorded silence/);
      assert.equal(dictations.length,0);
      await hudTap(again);
      await page.waitForFunction(()=>/0:0[2-9]/.test(document.querySelector('.screen-reader-content').textContent));
      await hudTap(ruDemo?'Остановить запись':'Stop recording');
      await hudTap(ruDemo?'Язык диктовки':'Dictation language');
      await hudTap('Français');
      await hudTap(ruDemo?'Распознать':'Transcribe');
      const save=editorControls.getByRole('button',{name:ruDemo?'Сохранить':'Save',exact:true});
      await save.waitFor({state:'attached'});
      assert.deepEqual(dictations.map(r=>r.language),[language,'fr']);
      assert.ok(dictations[0].audio?.length>=16000 && dictations[0].audio.some(Boolean));
      assert.deepEqual(dictations[0].audio,dictations[1].audio);
      assert.ok(await save.isEnabled());assert.equal(await save.getAttribute('aria-current'),'true');
      const savedCollection=page.waitForResponse(r=>r.url().endsWith('/guest/digest') && r.request().method()==='POST' && r.request().postDataJSON()?.action==='create');
      await save.dispatchEvent('click');
      assert.equal((await (await savedCollection).json()).name,sampleName);
      await page.unroute('**/api/guest/dictate');
      await page.click('[data-guest-picker=savedGifs]');
      await page.waitForFunction(()=>document.querySelector('.screen-reader-content')?.getAttribute('aria-label')?.match(/GIF/i));
      await page.click('[data-guest-picker=stickers]');
      await editorControls.getByRole('button',{name:'🌙',exact:true}).waitFor({state:'attached'});
      await page.click('[data-guest-chat=studio_desk_bot]');
      const ru=language==='ru',hud=page.locator('.screen-reader-controls');
      const hudButton=name=>hud.getByRole('button',{name,exact:true}).last();
      const chooseHud=async name=>{const button=hudButton(name);await button.waitFor({state:'attached'});await button.dispatchEvent('click');};
      const botScope=await page.evaluate(()=>Object.entries(sessionStorage).find(([k])=>k.endsWith(':guest'))?.[1]);
      await chooseHud(ru?'Расписание':'Schedule');
      await page.waitForFunction(()=>document.querySelector('.screen-reader-content')?.textContent.includes('14:00'));
      const attempts=[];
      await page.route('**/api/guest/chats/85/press',async route=>{
        attempts.push(Date.now());
        if(attempts.length===1)return route.fulfill({status:429,headers:{'Retry-After':'3'},json:{error:'Telegram ограничил запросы. Повтори через 3 с.'}});
        await route.continue();
      });
      await chooseHud(ru?'Выбрать время · мини-приложение':'Choose a time · mini app');
      await page.waitForFunction(label=>document.querySelector('.screen-reader-content')?.textContent.includes(label),ru?'Открываем…':'Opening…',{timeout:8000});
      const book=ru?'Получить билет':'Get my ticket';
      await hudButton(book).waitFor({state:'attached'});
      assert.equal(attempts.length,2);
      assert.ok(attempts[1]-attempts[0]>=3000);
      assert.equal(failed.shift(),'429 /api/guest/chats/85/press');
      await page.unroute('**/api/guest/chats/85/press');
      const focusedWebButton=name=>hudButton(name).and(hud.locator('[aria-current=true]')).waitFor({state:'attached'});
      await focusedWebButton('10:00');
      await page.locator('[data-g2=down]').click();
      await focusedWebButton('14:00');
      await page.locator('[data-g2=up]').click();
      await focusedWebButton('10:00');
      await screen.focus();await page.keyboard.press('ArrowDown');
      await focusedWebButton('14:00');
      await page.locator('[data-g2=click]').click();
      await chooseHud(book);
      const receipt=ru?'Твой учебный билет на мастерскую':'Your demo workshop ticket';
      await page.waitForFunction(s=>document.querySelector('.screen-reader-content')?.textContent.includes(s),receipt);
      const booked=await call(botScope,'/chats/85/history');
      assert.ok(booked.messages.at(-1).text.includes('14:00'));
      assert.equal((await call(token,'/chats/85/history')).messages.length,1);
      const {web}=await call(botScope,'/chats/85/mainapp',{});
      assert.ok(web.main.active && web.image);
      const foreign=await fetch(host+'/api/guest/browser',{method:'POST',headers:{Origin:host,Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({id:web.id,action:'frame'})});
      assert.equal(foreign.status,409);
      assert.ok((await call(botScope,'/browser',{id:web.id,action:'close'})).closed);
      const stamp=await call(botScope,'/chats/85/send',{text:'/ticket',requestId:'demo-ticket'});
      assert.deepEqual(await call(botScope,'/chats/85/send',{text:'/ticket',requestId:'demo-ticket'}),stamp);
      assert.equal((await call(botScope,'/chats/85/history')).messages.length,booked.messages.length+2);
      await page.click('[data-guest-chat=studio_bulletin]');
      await page.waitForFunction(()=>document.querySelector('.screen-reader-content')?.textContent.includes('Workshop registration'));
      await Promise.all([page.waitForResponse(r=>r.url().includes('/history?') && r.ok()), page.click('[data-guest-chat=studio_north]')]);
      await page.waitForFunction(()=>document.querySelector('.screen-reader-content')?.textContent.includes('handoff'));
      await page.waitForFunction(()=>window.guestReactionBox);
      const motion=await page.evaluate(async()=>{
        const ctx=document.querySelector('#glass-preview canvas').getContext('2d'),frames=new Set();
        for(let i=0;i<14;i++){
          const pixels=ctx.getImageData(...window.guestReactionBox).data;
          frames.add(pixels.join(','));
          await new Promise(resolve=>setTimeout(resolve,125));
        }
        return frames.size;
      });
      assert.ok(motion>=2,'The custom reaction should change on the glasses canvas');
      const controls=page.locator('.screen-reader-controls');
      await canvas.scrollIntoViewIfNeeded();
      const point=await canvas.evaluate(c=>{
        const box=c.getBoundingClientRect(),[x,y,w,h]=window.guestReactionBox;
        return {x:box.left+(x+w/2)*box.width/c.width,y:box.top+(y+h/2)*box.height/c.height};
      });
      await page.mouse.move(point.x,point.y);await page.mouse.down();
      const voiceAction=ru?'Ответить голосовым':'Reply with voice';
      try{await hudButton(voiceAction).waitFor({state:'attached',timeout:6000});}finally{await page.mouse.up();}
      assert.equal(await controls.locator('[aria-current]').textContent(),voiceAction);
      const ordered=await controls.getByRole('button').allTextContents();
      assert.ok(ordered.indexOf(voiceAction)<ordered.indexOf(ru?'Ответить':'Reply') &&
        ordered.indexOf(ru?'Ответить':'Reply')<ordered.indexOf(ru?'Реакции':'Reactions'));
      await page.click('[data-g2=click]');
      const primary=controls.locator('[data-focus-key=voiceDraftPrimary]');
      await page.waitForFunction(()=>/0:0[1-9]/.test(document.querySelector('.screen-reader-content').textContent));
      await primary.dispatchEvent('click');
      await page.waitForFunction(()=>/Отправить|Send/.test(document.querySelector('[data-focus-key=voiceDraftPrimary]')?.textContent || ''));
      const posted=page.waitForResponse(r=>r.url().includes('/voice?') && r.ok());
      await primary.dispatchEvent('click');await posted;
      const scope=await page.evaluate(()=>Object.entries(sessionStorage).find(([k])=>k.endsWith(':guest'))?.[1]);
      const voice=(await call(scope,'/chats/-83/history')).messages.at(-1);
      assert.equal(voice.replyId,5);assert.equal(voice.audio.kind,'voice');assert.ok(voice.audio.duration>=1);
      const recording=await call(scope,'/chats/-83/audio/'+voice.id+'/'+voice.audio.key+'/listen');
      assert.equal(recording.toString('ascii',0,4),'RIFF');assert.ok(recording.length>16000);
      const body={text:'Received ⭐',replyId:5,requestId:'studio-reply',customEmoji:[{documentId:'71',offset:9,length:1}]};
      const sent=await call(scope,'/chats/-83/send',body);
      assert.deepEqual(await call(scope,'/chats/-83/send',body),sent);
      const row=(await call(scope,'/chats/-83/history')).messages.at(-1);
      assert.equal(row.replyId,5);assert.equal(row.entities[0].documentId,'71');
      assert.equal((await call(token,'/chats/-83/history')).messages.length,5);
      const {items,unrestricted}=await call(scope,'/chats/-83/emoji-packs?id=58');
      assert.equal(unrestricted,true);assert.equal(items[0].free,false);
      const animation=await call(scope,'/emoji/71');assert.ok(animation.op>1);
      const reaction=await call(scope,'/chats/-83/reaction',{id:5,key:'custom:71',selected:true});
      assert.equal(reaction.summary[0].count,3);
      const gifFrames=await page.evaluate(async token=>{
        const response=await fetch('/api/guest/gifs/101/content',{headers:{Authorization:'Bearer '+token}});
        const url=URL.createObjectURL(await response.blob()),video=document.createElement('video');
        try{
          const loaded=new Promise((ok,fail)=>{video.onloadeddata=ok;video.onerror=fail;});
          video.src=url;await loaded;
          const canvas=document.createElement('canvas');canvas.width=64;canvas.height=36;
          const ctx=canvas.getContext('2d'),frames=new Set();
          for(const t of [0.1,0.6,1.3]){
            const sought=new Promise(ok=>video.onseeked=ok);video.currentTime=t;await sought;
            ctx.drawImage(video,0,0,64,36);frames.add(canvas.toDataURL());
          }
          return frames.size;
        }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
      },scope);
      assert.ok(gifFrames>=2,'The saved GIF should decode into different frames');
      await call(scope,'/chats/-83/gif',{id:'101',requestId:'studio-gif'});
      await Promise.all([page.waitForResponse(r=>r.url().includes('/history?') && r.ok()),page.click('[data-guest-chat=studio_north]')]);
      await chooseHud(ru?'Меню чата':'Chat menu');
      await chooseHud(ru?'Стикеры':'Stickers');
      await chooseHud('Studio Signals');
      if(ru && process.env.GUEST_STICKER_SCREENSHOT){
        await hudButton('💛').waitFor({state:'attached'});
        await page.locator('.preview-stage').screenshot({path:process.env.GUEST_STICKER_SCREENSHOT});
      }
      await chooseHud('💛');
      await chooseHud(ru?'В избранные':'Add to favorites');
      await hudButton(ru?'Убрать из избранных':'Remove from favorites').waitFor({state:'attached'});
      await Promise.all([page.waitForResponse(r=>r.url().includes('/media/') && r.url().includes('/311') && r.ok()),chooseHud(ru?'Отправить':'Send')]);
      const stickerRow=(await call(scope,'/chats/-83/history')).messages.at(-1);
      assert.equal(stickerRow.visual.kind,'sticker');assert.equal(stickerRow.visual.key,'311');
      assert.ok((await call(scope,'/stickers')).favoriteIds.includes('311'));
      assert.ok(!(await call(token,'/stickers')).favoriteIds.includes('311'));
      const list=await call(scope,'/digest',{action:'create',name:'Bulletin only',id:'-84'});
      const filtered=await call(scope,'/digest',{...project,listId:list.listId});
      assert.deepEqual(filtered.rows.map(row=>row.title),['Studio Bulletin']);
      assert.equal((await call(token,'/digest')).lists.length,1);
      await page.click('#guest-projects');
      await page.waitForFunction(()=>document.querySelector('.screen-reader-content')?.getAttribute('aria-label')==='Projects');
      const summary=page.locator('.screen-reader-controls button').filter({hasText:language==='ru'?'Запросить дайджест':'Get digest'}).first();
      await summary.dispatchEvent('click');
      const consent=page.locator('.screen-reader-content').filter({hasText:ru?'внешнему ИИ-сервису':'external AI service'});
      await consent.waitFor({state:'attached'});
      assert.doesNotMatch(await consent.textContent(),/OpenRouter|Deepgram/i);
      await page.locator('#provider-settings > summary').click();
      await page.waitForSelector('.allowance-label');
      const form=page.locator('.provider-form'),source=form.locator('[name=source]'),key=form.locator('[name=key]');
      for(const service of ['deepgram','openrouter']){
        await page.click('[data-service='+service+']');
        await source.selectOption('personal');
        const example=service==='deepgram'?'demo-guest-fixture':'sk-or-v1-'+'b'.repeat(64);
        await key.fill(example);
        const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/guest/providers') && r.request().method()==='POST'),
          form.locator('button[type=submit]').click()]);
        assert.equal(response.status(),200);assert.ok(!(await response.text()).includes(example));
        await page.waitForFunction(()=>document.querySelector('.provider-form [name=key]').value==='');
        const own=await call(scope,'/providers'),other=await call(token,'/providers');
        assert.ok(own[service].hasKey);assert.equal(own[service].source,'personal');assert.ok(!other[service].hasKey);
      }
      await form.locator('.remove-key').click();
      await page.waitForFunction(()=>document.querySelector('.provider-form [name=source]').value==='app');
      assert.ok(!(await call(scope,'/providers')).openrouter.hasKey);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const balance=(await call(scope,'/providers')).usage;
      await page.locator('#guest-reset').click();
      await page.waitForSelector('#guest-tools');
      assert.equal((await call(scope,'/chats/-83/history')).messages.length,5);
      assert.equal((await call(scope,'/chats/85/history')).messages.length,1);
      assert.deepEqual((await call(scope,'/stickers')).favoriteIds,['313']);
      assert.deepEqual((await call(scope,'/providers')).usage,balance);
      assert.equal((await call(scope,'/digest')).lists.length,1);
      await Promise.all([page.waitForURL(url=>!url.searchParams.has('guest')),page.click('#logout')]);
      await page.locator('#phone-form input[name=phone]').waitFor();
      assert.equal(await page.locator('#auth-error').isVisible(),false);
      const retired=await fetch(host+'/api/guest/providers',{headers:{Authorization:'Bearer '+scope}});
      assert.equal(retired.status,401);
      await page.click('#try-guest');await page.waitForSelector('#guest-tools');
      const next=await page.evaluate(()=>Object.entries(sessionStorage).find(([k])=>k.endsWith(':guest'))?.[1]);
      const returned=await call(next,'/providers');
      assert.equal(returned.owner,(await call(next,'/session',{})).account.id);
      assert.ok(!returned.deepgram.hasKey);assert.deepEqual(returned.usage,balance);
      assert.deepEqual(errors,[]);assert.deepEqual([...new Set(failed)],[]);
      await ctx.close();console.log(language+' '+width+'px: bot buttons, workshop selection, ticket, private browser, guest chats, media, digest preview, limits and reset');
    }
  }
}finally{
  await browser?.close();
  if(child.exitCode===null){const stopped=once(child,'exit');child.kill();await stopped;}
  await rm(root,{recursive:true,force:true});
}
