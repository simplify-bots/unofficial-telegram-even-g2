import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {providerStore} from '../provider-store.mjs';
import {serveTestClient} from './serve-test-client.mjs';

const root=await mkdtemp(join(tmpdir(),'g2-provider-screen-')),store=providerStore(root);
const owner=83,peer=87,id='fixture-recording';
store.credentials(owner,'deepgram').reserveDemo(75);
store.credentials(owner,'openrouter').reserveDemo(1);
store.request({id,viewer:owner,author:peer,viewerName:'Studio North',authorName:'Studio partner',kind:'round',sent:1789300000,duration:11});
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  if(!path.startsWith('/api/'))return serveTestClient(res,path);
  const send=(status,data)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));
  if(path==='/api/session')return send(200,{stage:'ready',account:{id:String(owner),name:'Studio North'},chatDirectory:true,bots:[],token:'test-session'});
  if(path==='/api/chats')return send(200,{chats:[],folders:[{id:'all',title:'All chats'}],folder:'all'});
  if(path==='/api/providers'){
    try{
      assert.equal(req.headers.authorization,'Bearer test-session');
      if(req.method==='POST'){
        const parts=[];for await(const part of req)parts.push(part);
        store.update(owner,JSON.parse(Buffer.concat(parts)));
      }
      return send(200,store.settings(owner));
    }catch(error){return send(error.status || 500,{error:error.message});}
  }
  return send(200,{});
});
let browser;
try{
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
  for(const [lang,width] of [['en',320],['en',390],['ru',390],['fr',320],['en',1440]]){
    const page=await browser.newPage({viewport:{width,height:850}});
    const errors=[],failed=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.url().startsWith(url) && r.status()>=400)failed.push(r.status());});
    await page.goto(url+'/?lang='+lang);
    const section=page.locator('#provider-settings'),form=section.locator('form');
    await section.locator(':scope > summary').click();
    const available=async()=>page.waitForFunction(()=>document.querySelector('#provider-settings fieldset')?.disabled===false);
    await available();
    const mode=form.locator('[name=mode]'),source=form.locator('[name=source]'),key=form.locator('[name=key]');
    const allowance=form.locator('.demo-allowance'),label=allowance.locator('summary');
    assert.match(await label.innerText(),/8\D+45\D+10/);
    await label.click();
    assert.match(await allowance.locator('.allowance-terms').innerText(),/00:00 UTC/);
    assert.ok(await allowance.locator('.allowance-roadmap').isVisible());
    assert.ok(await allowance.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(lang==='ru' && width===390 && process.env.G2_DEMO_ALLOWANCE_CAPTURE)
      await section.screenshot({path:process.env.G2_DEMO_ALLOWANCE_CAPTURE});
    assert.equal(await mode.inputValue(),store.mode(owner));
    await mode.selectOption('always');await source.selectOption('personal');await key.fill('local-demo-key-for-ui');
    await form.locator('[type=submit]').click();await available();
    assert.equal(store.credentials(owner,'deepgram').key,'local-demo-key-for-ui');
    assert.equal(await key.inputValue(),'');assert.equal(await key.getAttribute('type'),'password');
    assert.match(await label.innerText(),/без дневного лимита|no daily demo limit|sans quota quotidien/);
    assert.equal(await section.locator('.provider-links a:visible').count(),3);
    await section.locator('[data-service=openrouter]').click();
    assert.match(await section.locator('.provider-intro').innerText(),{en:/Chat summaries, digests/,ru:/Выжимки чатов, дайджесты/,fr:/Résumés de discussions, synthèses/}[lang]);
    assert.equal(await mode.isVisible(),false);assert.equal(await source.inputValue(),'app');
    const routerKey='sk-or-v1-'+'b'.repeat(64);
    assert.match(await label.innerText(),/9.*10/);
    assert.match(await allowance.locator('.allowance-roadmap').innerText(),/OpenRouter/);
    await source.selectOption('personal');await key.fill(routerKey);
    await form.locator('[type=submit]').click();await available();
    assert.equal(store.credentials(owner,'openrouter').key,routerKey);
    await section.locator('[data-service=deepgram]').click();
    assert.equal(await mode.inputValue(),'always');assert.equal(await source.inputValue(),'personal');
    const grants=section.locator('.recording-permissions');
    await grants.locator('summary').click();
    await grants.locator('li button').first().click();await available();
    assert.ok(store.settings(owner).recordings[0].mine);
    store.permit(peer,id,true);await grants.locator('.refresh-permissions').click();
    await grants.getByText(({en:'Both people agreed',ru:'Оба участника разрешили',fr:'Les deux personnes ont accepté'})[lang]).waitFor();
    await grants.locator('li button').click();await available();await grants.locator('summary').click();
    assert.equal(store.settings(owner).recordings[0].mine,false);
    if(width===390 && lang==='en' && process.env.G2_PROVIDER_CAPTURE){
      await mode.selectOption('fallback');await form.locator('[type=submit]').click();await available();
      await section.screenshot({path:process.env.G2_PROVIDER_CAPTURE});
    }
    const bounds=await section.evaluate(el=>{
      const rect=el.getBoundingClientRect(),canvas=document.createElement('canvas').getContext('2d');
      const overflow=[...el.querySelectorAll('button,select,input,a,summary')].filter(n=>n.getClientRects().length)
        .some(n=>n.getBoundingClientRect().right>rect.right+1 || n.getBoundingClientRect().left<rect.left-1);
      const clipped=[...el.querySelectorAll('select')].filter(n=>n.getClientRects().length).some(n=>{
        canvas.font=getComputedStyle(n).font;
        return [...n.options].some(o=>canvas.measureText(o.text).width>n.clientWidth-30);
      });
      return {overflow,clipped,width:document.documentElement.scrollWidth<=innerWidth};
    });
    assert.deepEqual(bounds,{overflow:false,clipped:false,width:true},lang+' '+width);
    await section.locator('.remove-key').click();await available();
    assert.equal(store.settings(owner).deepgram.hasKey,false);
    await source.selectOption('app');await mode.selectOption('off');await form.locator('[type=submit]').click();await available();
    assert.equal(store.mode(owner),'off');
    await page.reload();await section.locator(':scope > summary').click();await available();
    assert.equal(await mode.inputValue(),'off');assert.equal(await key.isVisible(),false);
    assert.equal(await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]).includes('local-demo-key')),false);
    if (lang==='en' && width===390) {
      await mode.selectOption('always');
      await source.selectOption('device');
      await key.fill('device-only-key-fixture');
      await form.locator('[type=submit]').click();
      await available();
      assert.equal(store.settings(owner).deepgram.hasKey,false);
      assert.equal(store.settings(owner).deepgram.source,'app');
      await page.reload();
      await section.locator(':scope > summary').click();await available();
      assert.equal(await source.inputValue(),'device');
      assert.equal(await key.inputValue(),'');
      await section.locator('.remove-key').click();await available();
      assert.equal(await source.inputValue(),'device');
      assert.equal(await key.getAttribute('required'),'');
      assert.equal(await page.evaluate(()=>JSON.stringify(Object.entries(localStorage)).includes('device-only-key-fixture')),false);
    }
    assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);
    console.log(lang+' '+width+' px · checked both providers, stored key, recording consent, removal, reload and layout');
    await page.close();
    store.update(owner,{action:'settings',owner:String(owner),service:'deepgram',source:'app',mode:'fallback',revision:store.settings(owner).deepgram.revision});
    store.update(owner,{action:'settings',owner:String(owner),service:'openrouter',source:'app',revision:store.settings(owner).openrouter.revision,clear:true});
  }
}finally{
  await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));store.close();
  await rm(root,{recursive:true,force:true});
}
