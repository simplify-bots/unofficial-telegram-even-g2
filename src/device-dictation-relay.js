import {apiURL} from '../endpoint.mjs';

// The existing guest quota applies. Keep this bearer independent of any Telegram account.
export function deviceGuestRelay(origin,request=fetch){
  let token, pending;
  async function getToken(){
    if(token)return token;
    pending ??= (async()=>{
      const response=await request(apiURL('/api/guest/session',origin),{
        method:'POST',headers:{'Content-Type':'application/json'},body:'{}',
        redirect:'error',credentials:'omit',signal:AbortSignal.timeout(10000),
      });
      if(!response.ok)return response;
      const guest=await response.json();
      if(!guest.guest || typeof guest.token!=='string')throw Error('Сервер диктовки не открыл гостевую сессию.');
      return token=guest.token;
    })().finally(()=>{pending=undefined;});
    return pending;
  }
  return async (path,{body,headers,signal})=>{
    for(let attempt=0;attempt<2;attempt++){
      signal?.throwIfAborted();
      const bearer=await getToken();
      if(typeof bearer!=='string')return bearer.clone();
      signal?.throwIfAborted();
      const response=await request(apiURL(path,origin),{
        method:'POST',headers:{...headers,Authorization:'Bearer '+bearer},body,signal,
        redirect:'error',credentials:'omit',
      });
      if(response.status!==401 || attempt===1)return response;
      if(token===bearer)token=undefined;
      await response.body?.cancel();
    }
  };
}

export function deviceDictationRelay(origin,request){
  const relay=deviceGuestRelay(origin,request);
  return (fragment,options)=>relay('/api/guest/dictate'+(fragment?'?fragment=1':''),options);
}
