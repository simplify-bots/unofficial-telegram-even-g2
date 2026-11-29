// Keep start/cancel in order if the user switches chats while a request is in flight.
export function typingPublisher(publish,getSession=()=>undefined){
  let active,chain=Promise.resolve(),timer;
  const queue=(path,kind,session)=>{chain=chain.then(()=>{if(getSession()===session)return publish(path,kind);}).catch(()=>{});};
  function stop(){
    clearTimeout(timer);
    if(active)queue(active.path,'cancel',active.session);
    active=null;
  }
  return {
    pulse(path,kind,now=Date.now()){
      const session=getSession();
      if(active && (active.path!==path || active.session!==session))stop();
      if(!active || active.kind!==kind || now-active.last>=4000){
        queue(path,kind,session);active={path,kind,last:now,session};
      }
      clearTimeout(timer);timer=setTimeout(stop,5500);
    },
    stop,
  };
}
