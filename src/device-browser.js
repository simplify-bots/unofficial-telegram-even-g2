import {Api,utils} from 'teleproto';
import {apiURL} from '../endpoint.mjs';
import {AppError} from './app-error.js';
import {deviceBrowserPath} from './device-browser-path.js';
import {miniTheme} from './web-display.js';

export function createDeviceBrowser(origin,request=fetch){
  let active;
  async function send(input,signal){
    const timeout=AbortSignal.timeout(35000);
    const response=await request(apiURL(deviceBrowserPath,origin),{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),
      signal:signal?AbortSignal.any([signal,timeout]):timeout,credentials:'omit',redirect:'error',
    });
    const result=await response.json().catch(()=>null);
    if(!response.ok || !result)throw new AppError(response.ok?502:response.status,result?.error || 'Не удалось открыть страницу во встроенном браузере.');
    return result;
  }
  function clear(){
    const page=active;
    if(!page)return;
    active=null;
    clearInterval(page.timer);
    void send({id:page.id,action:'close'}).catch(()=>{});
  }
  async function open(client,chat,address,type,signal,botUser){
    let url=address,bot=chat.input,result;
    let mini=type!=='url';
    const peer=chat.input,themeParams=new Api.DataJSON({data:JSON.stringify(miniTheme)});
    if(type==='url'){
      const link=new URL(address);
      const parts=link.pathname.split('/').filter(Boolean);
      if(['t.me','telegram.me'].includes(link.hostname) && /^[a-z0-9_]+$/i.test(parts[0] || '') &&
        (link.searchParams.has('startapp') || parts.length===2 && /^[a-z][a-z0-9_]*$/i.test(parts[1]))){
        const entity=await client.getEntity('@'+parts[0]);
        if(entity.bot){
          bot=utils.getInputUser(entity);
          const params={peer,platform:'web',startParam:link.searchParams.get('startapp') || undefined,themeParams};
          result=await client.invoke(parts[1]?new Api.messages.RequestAppWebView({...params,
            app:new Api.InputBotAppShortName({botId:bot,shortName:parts[1]})}):new Api.messages.RequestMainWebView({...params,bot}));
          mini=true;
        }
      }
    }else{
      const botEntity=chat.row.kind==='bot'?chat.entity:botUser;
      if(!botEntity?.bot)throw new AppError(400,'Не удалось определить бота мини-приложения.');
      bot=utils.getInputUser(botEntity);
      const params={peer,bot,url:address,platform:'web',themeParams};
      result=await client.invoke(type==='simple'?new Api.messages.RequestSimpleWebView(params):
        type==='main'?new Api.messages.RequestMainWebView(params):new Api.messages.RequestWebView(params));
    }
    if(result)url=result.url;
    signal?.throwIfAborted();
    clear();
    const web=await send({action:'open',url,mini,...(mini && {botId:String(bot.userId)})},signal);
    if(web.closed)return {web};
    const page={id:web.id,timer:null};
    active=page;
    if(result?.queryId){
      page.timer=setInterval(()=>{
        void client.invoke(new Api.messages.ProlongWebView({peer,bot,queryId:result.queryId})).catch(()=>{
          if(active===page)clear();
        });
      },60000);
    }
    return {web};
  }
  async function act(input,signal){
    const page=active;
    if(!page || page.id!==input.id)throw new AppError(409,'Это окно уже закрыто.');
    const result=await send(input,signal);
    if(active===page && result.closed){active=null;clearInterval(page.timer);}
    return result;
  }
  return {open,act,clear};
}
