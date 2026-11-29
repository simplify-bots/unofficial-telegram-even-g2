// Only consume routes whose Telegram action we can reproduce. Other links keep their original parameters.
const hosts=new Set(['t.me','telegram.me','telegram.dog']);
const reserved=new Set(['addemoji','addlist','addstickers','addtheme','apps','auth','bg','boost','c','confirmphone','contact','giftcode','invoice','iv','joinchat','login','m','msg','newbot','nft','proxy','setlanguage','share','socks','stars','tonsite']);
const handle=/^[a-z][a-z0-9_]{0,31}$/i;
function messageId(value){
  return /^[1-9]\d{0,9}$/.test(value) && Number(value)<=2147483647 ? Number(value) : null;
}
export function telegramChatLink(address) {
  let url;
  try{url=new URL(address);}catch{return null;}
  if(url.username || url.password || url.port || url.hash)return null;
  const query=url.searchParams;
  let username,channel,post,thread,allowed;
  if(url.protocol==='tg:'){
    if(url.pathname && url.pathname!=='/')return null;
    if(url.hostname==='resolve')username=query.get('domain');
    else if(url.hostname==='privatepost')channel=query.get('channel');
    else return null;
    post=query.get('post');thread=query.get('thread');
    allowed=[url.hostname==='resolve'?'domain':'channel','post','thread','single','start','profile'];
  }else{
    if(!['https:','http:'].includes(url.protocol))return null;
    const subdomain=url.hostname.endsWith('.t.me') ? url.hostname.slice(0,-5) : null;
    if(!hosts.has(url.hostname) && (!subdomain || !handle.test(subdomain)))return null;
    const path=url.pathname.replace(/^\//,'').replace(/\/$/,'').split('/');
    if(subdomain && subdomain!=='www'){if(path.length===1 && !path[0])path.pop();path.unshift(subdomain);}
    if(path[0]==='s' && path.length>1)path.shift();
    if(path[0]==='c'){path.shift();channel=path.shift();}
    else username=path.shift();
    if(path.length>2 || path.some(p=>!p))return null;
    if(path.length===2)thread=path.shift();
    post=path.shift();
    if(query.has('thread')){
      if(thread && thread!==query.get('thread'))return null;
      thread=query.get('thread');
    }
    allowed=['thread','single','start','profile'];
  }
  for(const key of query.keys())if(!allowed.includes(key) || query.getAll(key).length!==1)return null;
  if(username && (!handle.test(username) || reserved.has(username.toLowerCase())))return null;
  if(!username && (!/^[1-9]\d{0,13}$/.test(channel || '') || !post))return null;
  if((post!=null && !messageId(post)) || (thread!=null && !messageId(thread)) || (thread && !post))return null;
  const start=query.has('start') ? query.get('start') : null, profile=query.has('profile');
  if((start!==null && (!username || post || profile || !/^[\w-]{0,64}$/.test(start))) || (profile && post) || (query.has('single') && !post))return null;
  return {username:username || null,channel:channel || null,post:post?Number(post):null,thread:thread?Number(thread):null,
    start,profile};
}
