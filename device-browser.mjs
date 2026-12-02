import {createPublicKey,verify} from 'node:crypto';
import {AppError} from './src/app-error.js';
import {deviceBrowserPath} from './src/device-browser-path.js';
import {WebReader,webURL} from './web-reader.mjs';

export {deviceBrowserPath};
const telegramKey=createPublicKey({type:'spki',format:'der',
  key:Buffer.from('302a300506032b6570032100e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d','hex')});
const actions=new Set(['frame','close','zoom','appearance','up','down','next','prev','enter','tap','back',
  'main','secondary','popup','choice','beginField','commitField','cancelField','fieldActive']);

export function verifyMiniAppLaunch(url,botId,now=Math.floor(Date.now()/1000),key=telegramKey){
  if(typeof botId!=='string' || !/^[1-9]\d{0,18}$/.test(botId))return false;
  const fragment=new URLSearchParams(url.hash.slice(1));
  const values=[...fragment.getAll('tgWebAppData'),...url.searchParams.getAll('tgWebAppData')];
  if(values.length!==1)return false;
  const data=new URLSearchParams(values[0]),params=new Map(data);
  if(params.size!==[...data].length)return false;
  const signedAt=Number(params.get('auth_date')),signature=params.get('signature') || '';
  if(!Number.isSafeInteger(signedAt) || signedAt>now+30 || now-signedAt>180 || !/^[\w-]{86}={0,2}$/.test(signature))return false;
  params.delete('hash');params.delete('signature');
  const text=botId+':WebAppData\n'+[...params.keys()].sort().map(name=>name+'='+params.get(name)).join('\n');
  return verify(null,Buffer.from(text),key,Buffer.from(signature,'base64url'));
}

export function deviceBrowserSessions(makeReader=()=>new WebReader(),limit=3){
  const sessions=new Map();
  let opening=0;
  return async input=>{
    if(input.action==='open'){
      if(typeof input.url!=='string' || input.url.length>12000 || typeof input.mini!=='boolean')throw new AppError(400,'Не удалось открыть ссылку.');
      let url;
      try {url=webURL(input.url);} catch {throw new AppError(400,'Поддерживаются публичные ссылки HTTP и HTTPS.');}
      const signedData=new URLSearchParams(url.hash.slice(1)).has('tgWebAppData') || url.searchParams.has('tgWebAppData');
      if(signedData && (!input.mini || !verifyMiniAppLaunch(url,input.botId)))throw new AppError(403,'Telegram не подтвердил запуск Mini App. Открой её ещё раз.');
      for(const [id,reader] of sessions)if(!reader.page || reader.page.isClosed())sessions.delete(id);
      if(sessions.size+opening>=limit)throw new AppError(429,'Браузер занят. Попробуй через минуту.');
      const reader=makeReader();
      opening++;
      try{
        const frame=await reader.open(url.href,{mini:input.mini});
        if(!frame.closed)sessions.set(frame.id,reader);
        return {...frame,mini:input.mini};
      }catch{throw new AppError(502,'Не удалось открыть страницу во встроенном браузере.');}
      finally{opening--;}
    }
    if(!actions.has(input.action))throw new AppError(400,'Неизвестное действие браузера.');
    const reader=sessions.get(input.id);
    if(!reader)throw new AppError(409,'Это окно уже закрыто.');
    try {
      const result=await reader.act(input.action,input);
      if(result.closed)sessions.delete(input.id);
      return result;
    }catch{
      sessions.delete(input.id);
      await reader.close().catch(()=>{});
      throw new AppError(502,'Не удалось открыть страницу во встроенном браузере.');
    }
  };
}
