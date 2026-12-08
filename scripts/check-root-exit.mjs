import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
import {OsEventTypeList as event} from '@evenrealities/even_hub_sdk';
import {serveTestClient} from './serve-test-client.mjs';

// The v0.9.5 simulator clears the event container as soon as shutdown is requested.
// Model the host's delayed decision so cancel, confirm and late acknowledgements are covered.
function installHost() {
  let receiver, acknowledge;
  window.exitTest = {
    modes: [],
    emit(payload) { receiver(payload); },
    acknowledge(value) { acknowledge(value); },
  };
  const host = {
    _ready: true,
    async createStartUpPageContainer(page) { window.exitTest.menu = page.menuObject; return 0; },
    async rebuildPageContainer(page) { window.exitTest.menu = page.menuObject; return true; },
    async updateImageRawData() { return 'success'; },
    onEvenHubEvent(subscriber) { receiver = subscriber; return () => {}; },
    shutDownPageContainer(mode) {
      window.exitTest.modes.push(mode);
      return new Promise(resolve => { acknowledge = resolve; });
    },
  };
  Object.defineProperty(window, 'EvenAppBridge', {get: () => host, set() {}});
  window.flutter_inappwebview = {async callHandler() { return null; }};
  localStorage.setItem('even-quick-tour:71163', 'seen');
}

const server = createServer((req, res) => serveTestClient(res, new URL(req.url, 'http://localhost').pathname));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch({channel: 'chrome', headless: true});
  for (const stage of ['phone', 'ready']) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.addInitScript(installHost);
    await page.route('**/api/**', route => {
      const op = new URL(route.request().url()).pathname.split('/').pop();
      const session = {stage, account: stage==='ready' ? {id:'71163',name:'Tester'} : null, token:'fixture', chatDirectory:true,bots:[]};
      const responses = {
        session, chats:{folder:'all',folders:[],chats:[{id:'10',name:'Review chat',kind:'group',canSend:true}]},
        history:{messages:[{id:1,date:1790000010,text:'Review fixture'}],revision:'1'},
        changes:{instance:'review',revision:1}, assistant:{enabled:false},
      };
      return route.fulfill({json:responses[op] || {}});
    });
    await page.goto('http://127.0.0.1:'+server.address().port+'/?preview=1&lang=en');
    const device = page.locator('#device-status');
    await device.getByText('G2 display ready',{exact:true}).waitFor();
    const emit = (type, container='sysEvent') => page.evaluate(([key, eventType]) =>
      window.exitTest.emit({[key]:{eventType}}), [container,type]);
    const modes = () => page.evaluate(() => window.exitTest.modes);
    const acknowledge = value => page.evaluate(result => window.exitTest.acknowledge(result), value);
    const reopen = page.locator('#reopen-display');
    if (stage==='ready') {
      const selected = page.locator('.screen-reader-controls [aria-current]');
      await selected.getByText('Review chat',{exact:true}).waitFor({state:'attached'});
      await page.getByRole('button',{name:'Review chat',exact:true}).evaluate(el=>el.click());
      await page.waitForFunction(()=>document.querySelector('.screen-reader-content')?.textContent.includes('Review fixture'));
      await emit(event.DOUBLE_CLICK_EVENT,'textEvent');
      await selected.getByText('Review chat',{exact:true}).waitFor({state:'attached'});
      await page.waitForFunction(()=>window.exitTest.menu?.menuItems?.some(item=>item.itemName==='Actions'));
      await emit(event.FOREGROUND_ENTER_EVENT);
      await page.evaluate(()=>{
        const home = window.exitTest.menu.menuItems.find(item=>item.itemName==='Actions');
        window.exitTest.emit({menuItemClickEvent:{itemID:home.itemID}});
      });
      await emit(event.FOREGROUND_EXIT_EVENT);
      await selected.getByText('Back to chats',{exact:true}).waitFor({state:'attached'});
      await emit(event.DOUBLE_CLICK_EVENT);
      await selected.getByText('Review chat',{exact:true}).waitFor({state:'attached'});
      assert.deepEqual(await modes(), []);
    } else await page.locator('#phone-form').waitFor();
    await emit(event.DOUBLE_CLICK_EVENT);
    assert.deepEqual(await modes(), [1]);
    await acknowledge(true);
    assert.equal(await reopen.isVisible(), false);
    await emit(event.FOREGROUND_ENTER_EVENT);
    await emit(event.FOREGROUND_EXIT_EVENT);
    assert.equal(await reopen.isVisible(), false);
    await emit(event.DOUBLE_CLICK_EVENT, 'textEvent');
    assert.deepEqual(await modes(), [1,1]);
    await emit(event.SYSTEM_EXIT_EVENT);
    await reopen.waitFor();
    await acknowledge(true);
    await emit(event.DOUBLE_CLICK_EVENT);
    assert.deepEqual(await modes(), [1,1]);
    console.log(stage+' root: Cancel keeps the page active; Confirm closes it even before the acknowledgement.');
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
