import { lookup } from 'node:dns/promises';
import { createServer, request as httpRequest } from 'node:http';
import { BlockList, connect, isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { miniButtonRows, miniButtonRowHeight } from './src/web-display.js';
import {createFormEditor} from './web-field.mjs';
import {openWebSelect} from './web-select.mjs';
import {adaptMiniLayout, miniLayoutStyle} from './mini-layout.mjs';

const privateIPs = new BlockList();
for (const [addr, bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],
  ['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]) privateIPs.addSubnet(addr,bits);

export function webURL(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || (url.port && !['80','443'].includes(url.port))) {
    throw Error('Поддерживаются публичные ссылки HTTP и HTTPS.');
  }
  return url;
}

// Pin each outbound connection to a checked public address, including redirects and subresources.
async function destination(host) {
  const address = isIP(host) ? host : (await lookup(host, { family: 4 })).address;
  if (isIP(address) !== 4 || privateIPs.check(address)) throw Error('Недоступный адрес.');
  return address;
}
async function webProxy() {
  const sockets = new Set();
  const proxy = createServer(async (req, res) => {
    try {
      const url = webURL(req.url);
      if (url.protocol !== 'http:') throw Error();
      const ip = await destination(url.hostname);
      const headers = { ...req.headers, host: url.host };
      delete headers['proxy-authorization']; delete headers['proxy-connection'];
      const outbound = httpRequest({ host: ip, port: url.port || 80, path: url.pathname + url.search, method: req.method, headers }, remote => {
        res.writeHead(remote.statusCode, remote.headers); remote.pipe(res);
      });
      outbound.on('error', () => res.destroy()); req.pipe(outbound);
    } catch { res.writeHead(403); res.end(); }
  });
  proxy.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  proxy.on('connect', async (req, socket, head) => {
    try {
      const url = new URL('https://' + req.url);
      if (url.username || url.password || url.pathname !== '/' || (url.port && url.port !== '443')) throw Error();
      const remote = connect(443, await destination(url.hostname));
      socket.on('close', () => remote.destroy()); socket.on('error', () => remote.destroy());
      remote.on('error', () => socket.destroy());
      remote.on('connect', () => {
        if (socket.destroyed) return remote.destroy();
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) remote.write(head);
        socket.pipe(remote); remote.pipe(socket);
      });
    } catch { socket.destroy(); }
  });
  await new Promise((resolve,reject) => { proxy.once('error',reject); proxy.listen(0,'127.0.0.1',resolve); });
  return { url:'http://127.0.0.1:' + proxy.address().port, close() { for (const s of sockets) s.destroy(); proxy.close(); } };
}

const W = 576, H = 226;
const navigationInterrupted = error => /Execution context was destroyed|Cannot find context with specified id/i.test(error.message);

function waitForScrollPaint() {
  return new Promise(resolve => {
    let frame;
    function finish() {
      cancelAnimationFrame(frame);
      clearTimeout(deadline);
      document.removeEventListener('scroll', afterScroll, true);
      resolve();
    }
    function afterScroll() {
      cancelAnimationFrame(frame);
      // The compositor needs a paint between scrolling the old pixels and capturing the new ones.
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish); });
    }
    const deadline = setTimeout(finish, 400);
    document.addEventListener('scroll', afterScroll, {capture:true, passive:true});
    afterScroll();
  });
}

export function miniHost(theme) {
  const emit = (type, data = {}) => window.Telegram?.WebView?.receiveEvent(type, data);
  const state = { main: null, secondary: null, back: false, close: false };
  let popup = null;
  let recentPopups = [];
  let tabBoundary;
  function prepareTabBoundary() {
    if (!state.main?.active && !state.secondary?.active) {
      tabBoundary?.remove(); tabBoundary=null; return;
    }
    if (!document.documentElement) return;
    if (!tabBoundary) {
      tabBoundary=document.createElement('span');
      tabBoundary.tabIndex=0;
      tabBoundary.style.cssText='position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
    }
    if(document.documentElement.lastElementChild!==tabBoundary)document.documentElement.append(tabBoundary);
  }
  Object.defineProperty(window,'__evenMiniTabs',{value:Object.freeze({
    prepare:prepareTabBoundary, get atEnd(){return !!tabBoundary && document.activeElement===tabBoundary;}
  })});
  function setupButton(key, data) {
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    if (!data?.is_visible || !text) state[key] = null;
    else {
      const previous = state[key];
      state[key] = {
        text, active:data.is_active !== false, progress:data.is_progress_visible === true,
        position:key === 'secondary' && ['top','bottom','right'].includes(data.position) ? data.position : 'left',
        token:previous?.text === text ? previous.token : Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
      };
    }
    if(tabBoundary)prepareTabBoundary();
  }
  function showPopup(data) {
    if (popup || !data || typeof data.message !== 'string' || !data.message.trim() || data.message.length > 256) return;
    const {title = '', buttons = [{type:'close'}]} = data;
    if (typeof title !== 'string' || title.length > 64 || !Array.isArray(buttons) || !buttons.length || buttons.length > 3) return;
    const choices = [];
    for (const button of buttons) {
      if (!button || typeof button !== 'object') return;
      const {type = 'default', id = '', text = ''} = button;
      if (!['default','destructive','ok','close','cancel'].includes(type) || typeof id !== 'string' || id.length > 64) return;
      if (typeof text !== 'string' || text.length > 64 || (['default','destructive'].includes(type) && !text.trim())) return;
      choices.push(Object.freeze({id,type,text}));
    }
    const now = Date.now();
    recentPopups = recentPopups.filter(at => now - at < 3000);
    if (recentPopups.length >= 3) return;
    recentPopups.push(now);
    const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    popup = Object.freeze({title,message:data.message,buttons:Object.freeze(choices),token});
  }
  function answerPopup({token, index}) {
    if (!popup || popup.token !== token) return;
    if (index !== undefined && (!Number.isInteger(index) || !popup.buttons[index])) return;
    const response = index === undefined ? {} : {button_id:popup.buttons[index].id};
    popup = null;
    emit('popup_closed', response);
  }
  Object.defineProperty(window,'__evenMiniPopup',{value:Object.freeze({get current(){return popup;},answer:answerPopup})});
  window.addEventListener?.('resize', () => emit('viewport_changed',{height:innerHeight,is_state_stable:true,is_expanded:true}));
  window.__evenMini = state;
  window.TelegramWebviewProxy = { postEvent(name, raw) {
    let data;
    try { data = JSON.parse(raw || '{}'); } catch { return; }
    if (name === 'web_app_open_popup') { showPopup(data); return; }
    if (name === 'web_app_request_theme') emit('theme_changed', { theme_params: theme });
    if (name === 'web_app_request_viewport' || name === 'web_app_expand') emit('viewport_changed', { height: innerHeight, is_state_stable:true, is_expanded:true });
    if (name === 'web_app_request_safe_area') emit('safe_area_changed', { top:0, bottom:0, left:0, right:0 });
    if (name === 'web_app_request_content_safe_area') emit('content_safe_area_changed', { top:0, bottom:0, left:0, right:0 });
    if (name === 'web_app_setup_main_button') setupButton('main',data);
    if (name === 'web_app_setup_secondary_button') setupButton('secondary',data);
    if (name === 'web_app_setup_back_button') state.back = !!data.is_visible;
    if (name === 'web_app_close') state.close = true;
    if (name === 'web_app_open_link' && /^https?:\/\//i.test(data.url)) location.assign(data.url);
    if (name === 'web_app_open_tg_link' && /^\/(?!\/)/.test(data.path_full)) location.assign('https://t.me' + data.path_full);
    if (name === 'web_app_request_write_access') emit('write_access_requested', {status:'cancelled'});
    if (name === 'web_app_request_phone') emit('phone_requested', {status:'cancelled'});
  } };
}

export const miniTheme = { bg_color:'#000000', text_color:'#ffffff', hint_color:'#aaaaaa', link_color:'#d4d4d4',
  button_color:'#c2c2c2', button_text_color:'#000000', secondary_bg_color:'#181818', header_bg_color:'#000000',
  section_bg_color:'#141414', section_header_text_color:'#ffffff', accent_text_color:'#eeeeee', subtitle_text_color:'#aaaaaa' };

const contrastStyle = `
  @media (forced-colors: active) {
    :root { color-scheme: dark; }
    button, select, textarea, input:not([type=hidden]), [role=button], [role=tab] {
      outline: 1px solid ButtonText; outline-offset: -1px;
    }
    [aria-selected=true], [aria-pressed=true], :focus-visible {
      outline: 2px solid Highlight; outline-offset: -2px;
    }
  }`;

export class WebReader {
  contrast = true;
  zoom = 1;
  id = randomUUID();
  activity = Date.now();
  historySessions = new WeakMap();
  formEditors = new WeakMap();
  parentPages = new WeakMap();
  parentOf(page) {
    let parent=this.parentPages.get(page);
    while(parent?.isClosed())parent=this.parentPages.get(parent);
    return parent;
  }
  async hasPreviousPage(page) {
    if(!this.historySessions.has(page))
      this.historySessions.set(page,page.context().newCDPSession(page));
    const session=await this.historySessions.get(page);
    const {entries,currentIndex}=await session.send('Page.getNavigationHistory');
    return /^https?:\/\//i.test(entries[currentIndex-1]?.url ?? '');
  }
  async open(address, { mini = false, prolong, localRoute } = {}) {
    const url = webURL(address);
    this.mini = mini;
    this.proxy = await webProxy();
    try {
      this.chrome = await chromium.launch({ channel: 'chrome', executablePath:process.env.BOT_DIALOG_CHROME_PATH, chromiumSandbox: true, proxy: { server: this.proxy.url, bypass:'<-loopback>' },
        args:['--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] });
      this.context = await this.chrome.newContext({ viewport:{width:W,height:H}, locale:'ru-RU', colorScheme:'dark', forcedColors:'active', reducedMotion:'reduce',
        acceptDownloads:false, serviceWorkers:'block', permissions:[] });
      await this.context.route('**/*', localRoute ?? (route => {
        const protocol = new URL(route.request().url()).protocol;
        return ['http:','https:'].includes(protocol) ? route.continue() : route.abort();
      }));
      if (mini) await this.context.addInitScript(miniHost, miniTheme);
      this.page = await this.context.newPage();
      this.context.on('page', child => {
        if (child === this.page) return;
        this.parentPages.set(child,this.page);
        this.page = child;
        child.on('close', () => { if (this.page === child) this.page = this.parentOf(child); });
      });
      const entryPage = this.page;
      await entryPage.goto(url.href,{waitUntil:'domcontentloaded',timeout:25000});
      if (mini) this.miniOrigin = new URL(entryPage.url()).origin;
      this.timer = setInterval(() => {
        if (Date.now()-this.activity > 90000) { void this.close(); return; }
        if (prolong) void prolong().catch(() => this.close());
      },60000); this.timer.unref();
      return await this.frame();
    } catch (error) { await this.close(); throw error; }
  }

  async frame() {
    this.activity = Date.now();
    for (let attempt=0;attempt<3;attempt++) {
      const page=this.page;
      if(!page || page.isClosed())return {closed:true};
      let navigated=false;
      const onNavigation=frame=>{if(frame===page.mainFrame())navigated=true;};
      page.on('framenavigated',onNavigation);
      try {
        const result=await this.captureFrame(page);
        if(result.closed || (!navigated && this.page===page))return result;
      } catch(error) {
        if(this.page===page && !page.isClosed() && !navigated && !navigationInterrupted(error))throw error;
      } finally {
        page.off('framenavigated',onNavigation);
      }
      await this.page?.waitForLoadState('domcontentloaded',{timeout:1800}).catch(()=>{});
    }
    if(!this.page || this.page.isClosed())return {closed:true};
    return {id:this.id,host:new URL(this.page.url()).hostname,title:'',image:null,loading:true,popup:null,choice:null,
      focusRect:null,focusLabel:'',selectable:false,editing:false,main:null,secondary:null,canGoBack:false,zoom:this.zoom,contrast:this.contrast};
  }

  async captureFrame(page) {
    const buttons = this.mini ? await page.evaluate(() => ({
      main:window.__evenMini?.main ?? null, secondary:window.__evenMini?.secondary ?? null
    })) : {main:null,secondary:null};
    const contentHeight = H - miniButtonRows(buttons).length * miniButtonRowHeight;
    const viewport = {width:Math.round(W/this.zoom), height:Math.round(contentHeight/this.zoom)};
    const current = page.viewportSize();
    if (current.width !== viewport.width || current.height !== viewport.height) await page.setViewportSize(viewport);
    const adapted = this.mini && (!this.miniOrigin || new URL(page.url()).origin === this.miniOrigin) &&
      await page.evaluate(adaptMiniLayout, this.contrast ? miniLayoutStyle : null);
    const ui = await page.evaluate(({mini,adapted}) => {
      // A discrete reading gesture should stop at the edge of the article without a rubber-band frame.
      const rootStyle = document.documentElement?.style;
      if (!mini && rootStyle && rootStyle.overscrollBehaviorY !== 'none') rootStyle.overscrollBehaviorY = 'none';
      let target = document.activeElement;
      while (target?.shadowRoot?.activeElement) target=target.shadowRoot.activeElement;
      const inButtonBar=mini && !!window.__evenMiniTabs?.atEnd;
      const rect = !inButtonBar && target && target !== document.body && target.getBoundingClientRect();
      const mediaRects = [], clips = new Map();
      for (const el of document.querySelectorAll('img,video,canvas,picture svg')) {
        let {left,top,right,bottom} = el.getBoundingClientRect();
        left=Math.max(0,left); top=Math.max(0,top); right=Math.min(innerWidth,right); bottom=Math.min(innerHeight,bottom);
        if (right-left<=8 || bottom-top<=8) continue;
        // A carousel may extend far beyond its scrollport. Only pixels inside the
        // actually visible portion of the picture should get the G2 photo treatment.
        if (adapted) for (let parent=el.parentElement; parent && right>left && bottom>top; parent=parent.parentElement) {
          if (!clips.has(parent)) {
            const {overflowX,overflowY}=getComputedStyle(parent);
            clips.set(parent,overflowX==='visible' && overflowY==='visible' ? null :
              {rect:parent.getBoundingClientRect(),x:overflowX!=='visible',y:overflowY!=='visible'});
          }
          const clip=clips.get(parent);
          if (clip?.x) { left=Math.max(left,clip.rect.left); right=Math.min(right,clip.rect.right); }
          if (clip?.y) { top=Math.max(top,clip.rect.top); bottom=Math.min(bottom,clip.rect.bottom); }
        }
        if (right>left && bottom>top) mediaRects.push({x:left,y:top,w:right-left,h:bottom-top});
        if (mediaRects.length===64) break;
      }
      const focusLabel = rect && (target.getAttribute('aria-label') ||
        (target instanceof HTMLSelectElement ? Array.from(target.selectedOptions,o=>o.label).join(', ') : !target.isContentEditable && target.innerText) || '').trim().slice(0,70);
      const canGoBack = mini && !!window.__evenMini?.back;
      return { mediaRects, focusLabel, selectable:!!rect && target instanceof HTMLSelectElement, canGoBack, inButtonBar,
        focusRect: rect ? {x:rect.x,y:rect.y,w:rect.width,h:rect.height} : null, closed:mini && window.__evenMini?.close, popup:mini ? window.__evenMiniPopup?.current ?? null : null };
    }, {mini:Boolean(this.mini),adapted:Boolean(adapted)});
    if (ui.closed) { await this.close(); return {closed:true}; }
    ui.choice=await this.selectAction(page,{action:ui.popup?'dismiss':'read'});
    ui.fieldKey=await this.formAction(page,{action:'describe'});
    ui.editing=!!ui.fieldKey;
    ui.canGoBack=ui.canGoBack || !!this.parentOf(page) || await this.hasPreviousPage(page);
    // The compact layout defines its own control edges. Keep the actual focus visible
    // without drawing extra rectangles around the input, its label and every icon.
    const style = adapted ? ':focus-visible { outline: 2px solid Highlight !important; outline-offset: -2px; }' : contrastStyle;
    const image = await page.screenshot({type:'png', style: this.contrast ? style : undefined, timeout:5000});
    const focus=this.nativeFocus;
    const focusedButton=ui.inButtonBar && focus?.page===page && buttons[focus.key]?.active && buttons[focus.key].token===focus.token ? focus.key : null;
    if(!focusedButton)this.nativeFocus=null;
    if (ui.focusRect) {
      const r = ui.focusRect;
      ui.focusRect = { x:r.x*W/viewport.width, y:r.y*contentHeight/viewport.height, w:r.w*W/viewport.width, h:r.h*contentHeight/viewport.height };
    }
    return { id:this.id, host:new URL(page.url()).hostname, title:await page.title(), loading:false, zoom:this.zoom, contrast:this.contrast, adapted:!!adapted, imageType:'image/png', image:image.toString('base64'), contentHeight, ...buttons, ...ui, focusedButton };
  }

  async formAction(page,request,retryDescribe=true) {
    let handle=this.formEditors.get(page);
    if(!handle){
      handle=page.evaluateHandle(createFormEditor);
      this.formEditors.set(page,handle);
    }
    try {
      return await (await handle).evaluate((act,input)=>act(input),request);
    } catch(error) {
      if(this.formEditors.get(page)===handle)this.formEditors.delete(page);
      if(!navigationInterrupted(error) && !/JSHandle is disposed|context they were created/i.test(error.message))throw error;
      if(request.action==='describe' && retryDescribe && !page.isClosed())return this.formAction(page,request,false);
      return request.action==='describe'?null:{issue:'changed'};
    }
  }

  async selectAction(page,request) {
    const active=this.select;
    if(!active)return null;
    try{
      if(active.page===page && request.action!=='dismiss'){
        const value=await active.handle.evaluate((act,input)=>act(input),request);
        if(value)return value;
      }
    }catch(error){
      if(!active.page.isClosed() && !navigationInterrupted(error) && !/JSHandle is disposed|context they were created/i.test(error.message))throw error;
    }
    if(this.select===active)this.select=null;
    await active.handle.dispose().catch(()=>{});
    return null;
  }

  async openSelect(page,point) {
    const handle=await page.evaluateHandle(openWebSelect,point);
    try {
      if(!await handle.evaluate(value=>typeof value==='function'))return false;
      this.select={page,handle};
      return true;
    } finally {
      if(this.select?.handle!==handle)await handle.dispose().catch(()=>{});
    }
  }

  async moveFocus(page, forward) {
    const tab=forward?'Tab':'Shift+Tab';
    if (!this.mini) { await page.keyboard.press(tab); return; }
    const buttons=await page.evaluate(()=>{
      window.__evenMiniTabs?.prepare();
      return {main:window.__evenMini?.main,secondary:window.__evenMini?.secondary};
    });
    const order=miniButtonRows(buttons).flat().filter(key=>buttons[key].active);
    const current=this.nativeFocus;
    const index=current?.page===page && buttons[current.key]?.token===current.token ? order.indexOf(current.key) : -1;
    let next=index>=0 ? order[index+(forward?1:-1)] : undefined;
    if (!next) {
      this.nativeFocus=null;
      await page.keyboard.press(tab);
      // Chrome can insert its own address bar between the last and first page control.
      if(order.length && await page.evaluate(()=>!document.hasFocus()))await page.keyboard.press(tab);
      if(order.length && await page.evaluate(()=>window.__evenMiniTabs?.atEnd))next=forward?order[0]:order.at(-1);
    }
    if(next)this.nativeFocus={page,key:next,token:buttons[next].token};
  }

  async act(action, input = {}) {
    if (!this.page || this.page.isClosed()) return {closed:true};
    const page = this.page;
    if (action === 'frame') return this.frame();
    if(action==='fieldActive'){
      this.activity=Date.now();
      return {id:this.id};
    }
    if(['beginField','commitField','cancelField'].includes(action)){
      const blocked=this.mini && await page.evaluate(()=>!!window.__evenMiniPopup?.current);
      const command={beginField:'begin',commitField:'commit',cancelField:'cancel'}[action];
      const fieldResult=blocked && command!=='cancel' ? {issue:'changed'} :
        await this.formAction(page,{action:command,token:input.token,text:input.text});
      return {...await this.frame(),fieldResult};
    }
    try {
      await this.applyAction(page,action,input);
    } catch(error) {
      // A click or popup callback can already have taken effect in the previous document.
      if(this.page===page && !page.isClosed() && !navigationInterrupted(error))throw error;
    }
    return this.frame();
  }

  async pressMiniButton(page, key, token) {
    if (!this.mini) return;
    await page.evaluate(({key,token})=>{
      const button=window.__evenMini?.[key];
      if(!window.__evenMiniPopup?.current && button?.active && button.token===token)
        window.Telegram?.WebView?.receiveEvent(key+'_button_pressed',{});
    },{key,token});
  }

  async applyAction(page, action, input) {
    if (action === 'popup') {
      if(this.mini) await page.evaluate(answer => window.__evenMiniPopup?.answer(answer), input);
      return;
    }
    if (this.mini && await page.evaluate(() => !!window.__evenMiniPopup?.current)) return;
    if(action==='choice'){await this.selectAction(page,{...input,action:input.command});return;}
    if(this.select && action!=='close')return;
    if (['up','down','tap','back'].includes(action)) this.nativeFocus=null;
    switch (action) {
      case 'close': await this.close(); return {closed:true};
      case 'zoom': {
        const levels = [1, 0.8, 1.25];
        this.zoom = levels[(levels.indexOf(this.zoom) + 1) % levels.length];
        break;
      }
      case 'appearance':
        this.contrast = !this.contrast;
        await page.emulateMedia({forcedColors: this.contrast ? 'active' : 'none', colorScheme:'dark'});
        break;
      case 'up': case 'down': {
        const {width, height} = page.viewportSize();
        const step = this.mini ? 145 / this.zoom : Math.round(height / 3);
        await page.mouse.move(width / 2, height / 2);
        await page.mouse.wheel(0, action === 'up' ? -step : step);
        await page.evaluate(waitForScrollPaint);
        break;
      }
      case 'next': case 'prev': await this.moveFocus(page,action==='next'); break;
      case 'enter':
        if(this.nativeFocus?.page===page)await this.pressMiniButton(page,this.nativeFocus.key,this.nativeFocus.token);
        else if(!await this.openSelect(page))await page.keyboard.press('Enter');
        break;
      case 'tap': {
        if (!Number.isFinite(input.x) || !Number.isFinite(input.y)) throw Error('Некорректные координаты.');
        const viewport = page.viewportSize();
        const x=Math.max(0,Math.min(W-1,input.x))*viewport.width/W,y=Math.max(0,Math.min(H-1,input.y))*viewport.height/H;
        if(!await this.openSelect(page,{x,y}))await page.mouse.click(x,y);
        break;
      }
      case 'type': throw Error('Открой поле ещё раз в обновлённом приложении.');
      case 'main': case 'secondary': await this.pressMiniButton(page,action,input.token); break;
      case 'back': {
        if (this.mini && await page.evaluate(() => !!window.__evenMini?.back)) await page.evaluate(() => window.Telegram?.WebView?.receiveEvent('back_button_pressed',{}));
        else if (await this.hasPreviousPage(page)) await page.goBack({waitUntil:'domcontentloaded',timeout:8000});
        else if (this.parentOf(page)) await page.close();
        else await this.close();
        break;
      }
      default: throw Error('Неизвестное действие браузера.');
    }
  }
  async close() {
    clearInterval(this.timer);
    this.nativeFocus=null;
    await this.selectAction(null,{action:'dismiss'});
    await this.chrome?.close().catch(()=>{});
    this.proxy?.close(); this.proxy = null; this.page = null;
  }
}
