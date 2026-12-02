import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {serveTestClient} from './serve-test-client.mjs';
import {telegramAppConfigPath} from '../device-telegram-config.mjs';
import {deviceBrowserPath,deviceBrowserSessions} from '../device-browser.mjs';

const port=Number(process.env.EVEN_PREVIEW_PORT || 5184);
const localOrigin='http://127.0.0.1:'+port;
const production='https://g2.simplify-bots.com';
const useHostedTelegramConfig=process.env.EVEN_PREVIEW_USE_HOSTED_TELEGRAM_CONFIG==='1';
const deviceBrowser=deviceBrowserSessions();
const forwardedRequestHeaders=['accept','accept-language','authorization','content-type','range','x-even-username','x-even-speech-language'];
const forwardedResponseHeaders=['accept-ranges','content-disposition','content-range','content-type','retry-after','x-even-text-color','x-content-type-options'];

const ui=String.raw`<script>
  const current=new URL(location.href);
  const params=current.searchParams;
  if(params.get('chat')==='dictation_demo'){
    params.delete('chat');
    params.set('guest','1');
  }
  if(params.get('guest')!=='1' && params.get('localTelegram')!=='1'){
    params.set('localTelegram','1');
    if(!params.has('chat'))params.set('chat','me');
  }
  params.set('preview','1');
  if(current.href!==location.href)history.replaceState(history.state,'',current);

  document.querySelector('#provider-settings select[name=source] option[value=personal]')?.remove();
  const standardSignIn=document.querySelector('#device-telegram-link');
  if(standardSignIn)standardSignIn.style.display='none';
  const localTelegram=params.get('guest')!=='1';
  const notice=document.createElement('p');
  notice.textContent=localTelegram
    ? 'Локальный Telegram. Вход и чаты подключаются напрямую. В «Голос и ИИ» можно выбрать прямой OpenRouter и свой Deepgram.'
    : 'Полная гостевая демонстрация без входа. Здесь доступны учебные чаты, «Избранное», боты и форум.';
  const direct=new URL('/?localTelegram=1&chat=me&preview=1',current);
  const demo=new URL('/?guest=1&preview=1',current);
  for(const name of ['simulator','lang','diagnostics']){
    if(params.has(name))for(const url of [direct,demo])url.searchParams.set(name,params.get(name));
  }
  const link=document.createElement('a');
  link.href=(localTelegram?demo:direct).href;
  link.textContent=localTelegram?'Открыть гостевую демонстрацию':'Открыть локальный Telegram';
  link.style.cssText='margin-left:0.5rem;color:inherit;font-weight:650';
  notice.append(' ',link);
  notice.style.cssText='max-width:680px;margin:12px auto;padding:10px 16px;font:14px/1.5 system-ui;color:#24513a;background:#e7f2eb;border-radius:8px';
  document.body.prepend(notice);
</script>`;

function json(response,data,status=200) {
  response.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
  response.end(JSON.stringify(data));
}

async function requestBody(request,limit){
  const chunks=[];
  let length=0;
  for await (const chunk of request){
    length+=chunk.length;
    if(length>limit)throw Object.assign(Error('Запрос слишком велик.'),{status:413});
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,length).toString('utf8');
}

async function proxyHosted(request,response,url){
  const method=request.method;
  if(!['GET','POST'].includes(method))return json(response,{error:'Метод недоступен.'},405);
  const headers=new Headers({Origin:production});
  for(const name of forwardedRequestHeaders){
    const value=request.headers[name];
    if(typeof value==='string')headers.set(name,value);
  }
  let body;
  if(method==='POST'){
    if(url.pathname==='/api/guest/providers'){
      body=await requestBody(request,4096);
      let settings;
      try{settings=JSON.parse(body);}catch{return json(response,{error:'Некорректные настройки.'},400);}
      if(!settings || settings.source!=='app' || Object.hasOwn(settings,'key')){
        return json(response,{error:'Для личных ключей открой локальный Telegram.'},400);
      }
    }else body=Readable.toWeb(request);
  }
  const controller=new AbortController();
  response.once('close',()=>controller.abort());
  const upstream=await fetch(production+url.pathname+url.search,{
    method,headers,body,redirect:'error',credentials:'omit',
    signal:AbortSignal.any([controller.signal,AbortSignal.timeout(180000)]),
    ...(body && typeof body!=='string' && {duplex:'half'}),
  });
  const output={'Cache-Control':'no-store'};
  for(const name of forwardedResponseHeaders){
    const value=upstream.headers.get(name);
    if(value!==null)output[name]=value;
  }
  response.writeHead(upstream.status,output);
  if(upstream.body)await pipeline(Readable.fromWeb(upstream.body),response);
  else response.end();
}

const server=createServer(async (request,response)=>{
  try{
    if(request.headers.host!=='127.0.0.1:'+port || (request.headers.origin && request.headers.origin!==localOrigin)){
      return json(response,{error:'Предпросмотр доступен только на этом Mac.'},403);
    }
    const url=new URL(request.url,localOrigin);
    if(url.pathname.startsWith('/api/guest/'))return await proxyHosted(request,response,url);
    if(url.pathname===deviceBrowserPath && request.method==='POST'){
      const body=await requestBody(request,16384);
      let input;
      try {input=JSON.parse(body);}catch{return json(response,{error:'Некорректный запрос.'},400);}
      if(!input || typeof input!=='object' || Array.isArray(input))return json(response,{error:'Некорректный запрос.'},400);
      try {return json(response,await deviceBrowser(input));}
      catch(error){return json(response,{error:error.message},error.status || 502);}
    }
    if(url.pathname===telegramAppConfigPath && request.method==='GET'){
      if(useHostedTelegramConfig)return await proxyHosted(request,response,url);
      return json(response,{credentials:null});
    }
    if(url.pathname.startsWith('/api/'))return json(response,{error:'Этот маршрут недоступен в локальном предпросмотре.'},404);
    return await serveTestClient(response,url.pathname,ui);
  }catch(error){
    if(response.destroyed)return;
    if(!response.headersSent){
      json(response,{error:error.status===413?error.message:'Локальный предпросмотр не получил ответ от сервера демонстрации.'},error.status || 502);
    }else response.destroy();
  }
});

server.listen(port,'127.0.0.1',()=>console.log(localOrigin+'/?guest=1&preview=1&lang=ru&diagnostics=1'));
