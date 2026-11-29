import {readFile} from 'node:fs/promises';
import {parseEnv} from 'node:util';

export async function managerKey() {
  if (process.env.TELEGRAM_MANAGER_TOKEN) return process.env.TELEGRAM_MANAGER_TOKEN;
  const source=await readFile(new URL('./.env.manager.local',import.meta.url),'utf8').catch(e=>{
    if(e.code==='ENOENT') return ''; throw e;
  });
  return parseEnv(source).TELEGRAM_MANAGER_TOKEN;
}

export async function botApi(key, method, parameters={}, signal) {
  const response=await fetch('https://api.telegram.org/bot'+key+'/'+method,{
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify(parameters),signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000),
  });
  const result=await response.json().catch(()=>({}));
  if (!response.ok || !result.ok) {
    const status=result.error_code || response.status;
    throw Object.assign(Error('Telegram Bot API · '+method+' · '+status),{
      status, retryAfter:Math.max(0,Number(result.parameters?.retry_after)||0)
    });
  }
  return result.result;
}

// The hosted Bot API can download files of up to 20 MB.
export async function downloadBotVoice(key,voice,signal) {
  const limit=20*1024*1024;
  const checkSize=size=>{
    if(size>limit)throw Object.assign(Error('Voice exceeds the Bot API download limit'),{code:'voice_size'});
  };
  checkSize(voice.file_size);
  const file=await botApi(key,'getFile',{file_id:voice.file_id},signal);
  checkSize(file?.file_size);
  const path=file?.file_path;
  if(typeof path!=='string' || !path.split('/').every(segment=>/^[\w-][\w.-]*$/.test(segment)))throw Error('Telegram voice file unavailable');
  const timeout=AbortSignal.timeout(45000);
  const response=await fetch('https://api.telegram.org/file/bot'+key+'/'+path,{
    signal:signal?AbortSignal.any([signal,timeout]):timeout,redirect:'error'
  });
  if(!response.ok || !response.body){await response.body?.cancel();throw Error('Telegram voice download failed');}
  const reader=response.body.getReader();
  const chunks=[];
  let size=0;
  try {
    checkSize(Number(response.headers.get('content-length')));
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      checkSize(size);
      chunks.push(value);
    }
    if(!size)throw Error('Telegram returned an empty voice file');
  } catch(error){await reader.cancel().catch(()=>{});throw error;}
  finally{reader.releaseLock();}
  const type=({'.mp3':'audio/mpeg','.m4a':'audio/mp4','.mp4':'audio/mp4'})[path.slice(path.lastIndexOf('.')).toLowerCase()] || 'audio/ogg';
  return {bytes:Buffer.concat(chunks,size),type:['audio/ogg','audio/mpeg','audio/mp4'].includes(voice.mime_type)?voice.mime_type:type};
}
