// Keep identifiers, usernames, search terms and credentials out of test reports.
const resources=new Set(['session','changes','chats','bots','stickers','assistant','digest','browser','dictate']);
const actions=new Set(['resolve','content','thumb','media','audio','listen','transcribe','avatar','voice','older',
  'dictate','profile','presence','topics','sticker','link','message-link','mainapp','attachment','find','around','visible','reaction','poll',
  'edit','pin','forward','delete','draft','read','unread','history','send','press','remember','logout','notifications','article','organize','album','typing','scheduled']);

export function diagnosticRoute(path) {
  const [,api,resource,...tail]=path.split('?')[0].split('/');
  if(api!=='api' || !resources.has(resource))return '/api/other';
  if(!tail.length)return '/api/'+resource;
  // Peer and document slots must stay masked even when a bot name matches a route name.
  if(resource==='chats' || resource==='bots'){
    if(tail.length===1 && tail[0]==='resolve')return '/api/'+resource+'/resolve';
    const action=actions.has(tail[1])?tail[1]:'other';
    return '/api/'+resource+'/:peer/'+action+(action==='audio' && ['listen','transcribe'].includes(tail[4])?'/'+tail[4]:'');
  }
  if(resource==='stickers')return '/api/stickers/:id/'+(actions.has(tail[1])?tail[1]:'other');
  return '/api/'+resource+'/'+(actions.has(tail[0])?tail[0]:'other');
}
