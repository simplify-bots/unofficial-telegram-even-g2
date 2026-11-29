import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {serveTestClient} from './serve-test-client.mjs';

const native=process.argv.includes('--native'),frames=process.env.G2_TOUR_FRAMES;
const group={id:'10',name:'Test conversation',username:'practice_group',kind:'group',canSend:true,canVoice:true};
const history=Array.from({length:15},(_,i)=>({id:i+1,date:1745000000+i,
  text:i===7?'Original chat position':'Practice message '+(i+1),canReact:true}));
let owner='71',ready=true,screen={},sessionReads=0,openingChat=false;
const errors=[],requests=[];
function reportScreen(){
  let previous,queue=Promise.resolve();
  function report(){
    const controls=document.querySelector('.screen-reader-controls');
    if(!controls)return;
    const body=JSON.stringify({labels:[...controls.children].map(b=>b.textContent),
      focus:controls.querySelector('[aria-current]')?.textContent,text:document.querySelector('.screen-reader-content')?.textContent,
      connected:document.querySelector('#device-status')?.textContent==='G2 display ready'});
    if(previous!==body){previous=body;queue=queue.then(()=>fetch('/fixture/screen',{method:'POST',body})).catch(()=>{});}
  }
  new MutationObserver(report).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
}
const site=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname;
    const json=data=>res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));
    if(path==='/fixture/screen'){
      let raw='';for await(const chunk of req)raw+=chunk;
      screen=JSON.parse(raw);return json(true);
    }
    if(!path.startsWith('/api/'))return await serveTestClient(res,path,native?'<script>('+reportScreen.toString()+')()</script>':'');
    const op=path.split('/').at(-1);
    requests.push([req.method,path]);
    if(op==='session' || path==='/api/auth/code'){
      sessionReads++;if(op==='code')ready=true;
      return json({stage:ready?'ready':'code',account:ready?{id:owner,name:'Tester'}:null,token:'fixture',chatDirectory:true,bots:[]});
    }
    if(op==='chats')return json({folder:'all',folders:[{id:'all',title:'All chats'}],chats:[group]});
    if(op==='resolve')return json(group);
    if(op==='history')return json({messages:history,revision:'1'});
    if(op==='read' && path==='/api/chats/10/read' && (openingChat || !native))return json({});
    if(op==='changes')return json({instance:'tour',revision:'1'});
    if(op==='assistant'){
      if(req.method==='POST'){let raw='';for await(const chunk of req)raw+=chunk;assert.equal(JSON.parse(raw).action,'check');}
      return json({enabled:false});
    }
    if(req.method!=='GET')throw Error('Unexpected write: '+path);
    return json({});
  }catch(error){errors.push(String(error));res.writeHead(500).end();}
});
site.listen(0,'127.0.0.1');await once(site,'listening');
const base='http://127.0.0.1:'+site.address().port+'/?preview=1';
let browser,sim;

async function browserTour(){
  browser=await chromium.launch({channel:'chrome',chromiumSandbox:true});
  for(const [width,lang,labels] of [
    [390,'en',['Skip','Start tour','Next','Finish tour','Quick tour']],
    [1440,'en',['Skip','Start tour','Next','Finish tour','Quick tour']],
    [1440,'ru',['Пропустить','Начать обучение','Дальше','Завершить обучение','Обучение']],
    [390,'fr',['Passer','Commencer','Suivant','Terminer la visite','Visite guidée']],
  ]){
    const [skip,start,next,finish,tour]=labels;
    const context=await browser.newContext({viewport:{width,height:844},hasTouch:width<600});
    const page=await context.newPage();page.setDefaultTimeout(7000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('requestfailed',req=>{if(!req.failure()?.errorText.includes('ABORTED'))errors.push(req.url());});
    const controls=page.locator('.screen-reader-controls'),glass=page.locator('#glass-preview');
    const button=name=>controls.getByRole('button',{name,exact:true});
    const focus=async name=>{
      try{await controls.locator('[aria-current]').filter({hasText:name}).waitFor({state:'attached'});}
      catch{throw Error('Expected focus '+name+' · controls: '+await controls.textContent()+' · focused: '+await controls.locator('[aria-current]').allTextContents()+' · '+errors.join(', '));}
    };
    const choose=async name=>{await button(name).waitFor({state:'attached'});await button(name).dispatchEvent('click');};
    const key=async k=>{await glass.focus();await page.keyboard.press(k);};
    const textFits=async()=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      const overflow=await page.evaluate(()=>window.tourOverflow);assert.deepEqual(overflow,[]);
    };
    await page.addInitScript(()=>{
      // Check every actual hint line drawn, including translations, against the footer.
      window.tourOverflow=[];
      const original=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(label,x,y,...args){
        if(this.canvas.width===576 && x===17 && y>=200 && (y-200)%19===0 && this.font.includes('16px') &&
            (y>=247 || x+this.measureText(label).width>560))window.tourOverflow.push(label);
        return original.call(this,label,x,y,...args);
      };
    });
    await page.goto(base+'&lang='+lang);await focus(start);
    await choose(skip);await focus(group.name);
    await page.reload();await focus(group.name);assert.equal(await button(start).count(),0);
    await key('Escape');await choose(tour);await focus(start);await textFits();
    await choose(start);
    for(let step=1;step<=5;step++){
      await page.waitForFunction(s=>document.querySelector('.screen-reader-content')?.textContent.includes(s+' / 5'),step);
      assert.equal(await button(skip).count(),1);await textFits();
      await choose(step===5?finish:next);
    }
    await focus(tour);await key('Escape');await focus(group.name);
    await choose(group.name);const menu=({en:'Chat menu',ru:'Меню чата',fr:'Menu du chat'})[lang];
    await choose(menu);await choose(tour);await choose(start);await choose(skip);await focus(tour);
    if(width===390 && lang==='en'){
      await choose(tour);await focus(start);
      const canvas=glass.locator('canvas');await canvas.scrollIntoViewIfNeeded();
      const box=await canvas.boundingBox();
      const at=(x,y)=>({x:Math.round(box.x+x*box.width/576),y:Math.round(box.y+y*box.height/288)});
      const tap=async(x,y)=>{const pos=at(x,y);await page.touchscreen.tap(pos.x,pos.y);};
      const device=await context.newCDPSession(page);
      const touch=(type,...points)=>device.send('Input.dispatchTouchEvent',{type,touchPoints:points});
      await tap(285,265);await focus('Project team');
      await touch('touchStart',at(85,121));await touch('touchMove',at(85,55));await touch('touchEnd');
      await focus('Weekend plans');await tap(85,113);await focus('Select message');
      await tap(63,76);await focus('Shall we meet at ten?');
      await touch('touchStart',at(63,69));await focus('Reply');await touch('touchEnd');await focus('Reply');
      await tap(150,98);await focus('Message…');assert.match(await page.locator('.screen-reader-content').textContent(),/original message/);
      await choose(skip);await focus(tour);await device.detach();
    }
    await key('Escape');await button(menu).waitFor({state:'attached'});
    await context.close();console.log(width+' px · '+lang+' · first launch, skip, reload, five steps, replay, return and text bounds');
  }
  // One browser profile, two accounts. A deep link must keep its original destination.
  const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(7000);
  const controls=page.locator('.screen-reader-controls');
  const button=name=>controls.getByRole('button',{name,exact:true});
  await page.goto(base+'&lang=en&chat=practice_group');await button('Chat menu').waitFor({state:'attached'});
  await page.goto(base+'&lang=en');await button('Skip').dispatchEvent('click');
  await button(group.name).waitFor({state:'attached'});owner='72';ready=false;
  await page.reload();await page.locator('#code-form').waitFor({state:'visible'});assert.equal(await button('Start tour').count(),0);
  await page.locator('#code-form input').fill('12345');await page.locator('#code-form button[type=submit],#code-form button:not([type])').first().click();
  await button('Start tour').waitFor({state:'attached'});await button('Start tour').dispatchEvent('click');
  await page.reload();await button('Start tour').waitFor({state:'attached'});
  await button('Start tour').dispatchEvent('click');await button('Next').dispatchEvent('click');
  await button('Skip').dispatchEvent('click');await button(group.name).waitFor({state:'attached'});
  await page.reload();await button(group.name).waitFor({state:'attached'});
  owner='71';await page.reload();await button(group.name).waitFor({state:'attached'});await context.close();
  console.log('Account isolation, interrupted first tour, sign-in and direct chat launch');
}

async function nativeTour(){
  const port=19984,api='http://127.0.0.1:'+port+'/api/';
  const binary=createRequire(import.meta.url).resolve('@evenrealities/sim-'+process.platform+'-'+process.arch+'/bin/evenhub-simulator');
  async function until(check,label){
    for(let i=0;i<110;i++){if(errors.length)throw Error(errors[0]);if(check())return;await wait(120);}
    throw Error(label+' · '+JSON.stringify(screen));
  }
  const press=async action=>{
    assert.ok((await fetch(api+'input',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})})).ok);
    await wait(390);
  };
  const choose=async label=>{
    await until(()=>screen.labels?.includes(label),label);
    for(let i=0;i<12 && screen.focus!==label;i++)await press('down');
    assert.equal(screen.focus,label);await press('click');
  };
  const capture=async name=>{
    if(!frames)return;
    await wait(550);
    const png=Buffer.from(await (await fetch(api+'screenshot/glasses')).arrayBuffer());
    assert.equal(png.readUInt32BE(16),576);assert.equal(png.readUInt32BE(20),288);
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=black:s=576x288','-i','pipe:0','-filter_complex',
      '[0:v][1:v]overlay=shortest=1:format=rgb','-frames:v','1','-update','1','-y',join(frames,'quick-tour-'+name+'-g2.png')],{input:png});
  };
  async function launch(){
    assert.ok(!await fetch(api+'ping').then(()=>true,()=>false),'Another simulator owns the test port');
    screen={};
    sim=spawn(binary,[base+'&simulator=1&lang=en','--automation-port',String(port)],{stdio:'ignore'});
    await until(()=>screen.connected,'Display ready');
  }
  const hasFocus=label=>until(()=>screen.focus===label,label);
  await launch();await hasFocus('Start tour');await capture('welcome');await press('click');
  await hasFocus('Project team');await press('down');await hasFocus('Weekend plans');await capture('chats');
  await press('click');await hasFocus('Select message');
  await press('up');assert.match(screen.text,/What time works for you/);await press('down');
  await press('click');await hasFocus('Shall we meet at ten?');await press('down');await hasFocus('Yes, see you then!');
  await press('long_press');await hasFocus('Reply');await capture('actions');
  await press('double_click');await hasFocus('Yes, see you then!');
  await press('long_press');await choose('Reactions');await choose('❤️');assert.match(screen.text,/reaction is under/);
  await choose('Next');await hasFocus('Focus message bar');await press('long_press');await hasFocus('Message…');
  await press('down');await hasFocus('Record voice');await press('click');assert.match(screen.text,/Stop recording/);
  await capture('voice');await press('down');await choose('Chat menu');await hasFocus('Profile');
  await choose('Profile');assert.match(screen.text,/shared photos/);
  await choose('Notifications');assert.match(screen.text,/notification|mute/i);
  await choose('Catch up');assert.match(screen.text,/AI summary/);await capture('tools');
  await press('context_menu');await press('click');await hasFocus('Profile');
  await choose('Chat digests');assert.match(screen.text,/several chats/);await choose('Finish tour');await hasFocus(group.name);
  assert.ok(!requests.some(([,path])=>/^\/api\/chats\//.test(path)),'Tutorial read or wrote a Telegram conversation');
  await press('context_menu');await press('up');await press('click');await hasFocus('Start tour');
  await choose('Skip');await hasFocus(group.name);
  await press('double_click');await choose('Quick tour');await hasFocus('Start tour');await press('double_click');await hasFocus('Quick tour');
  await press('double_click');await hasFocus(group.name);
  openingChat=true;await press('click');await until(()=>screen.labels?.includes('Chat menu'),'Open chat');
  for(let i=0;i<18 && !screen.text.includes('Original chat position');i++)await press('up');
  assert.match(screen.text,/Original chat position/);
  await press('click');await until(()=>screen.focus?.startsWith('Message actions · '),'Selected message');
  const selected=screen.focus,position=screen.text;
  await press('context_menu');await press('up');await press('click');await hasFocus('Start tour');
  await choose('Skip');await hasFocus(selected);assert.equal(screen.text,position);
  assert.doesNotMatch(await(await fetch(api+'console')).text(),/\[uncaught\]|\[unhandledrejection\]/i);
  const exited=once(sim,'exit');sim.kill();await exited;sim=null;
  const first=sessionReads;await launch();await hasFocus(group.name);assert.ok(sessionReads>first);
  console.log('Even Hub Simulator · gestures, isolated practice, native Menu, Home menu, finish, skip and relaunch');
}

try{
  if(native)await nativeTour();else await browserTour();
  assert.deepEqual(errors,[]);
}finally{
  sim?.kill();await browser?.close();site.closeAllConnections();await new Promise(done=>site.close(done));
}
