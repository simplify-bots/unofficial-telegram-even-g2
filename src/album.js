// Telegram distinguishes a photo sent as a file from a photo in a media mosaic.
export function albumKind(message){
  if(!message?.albumId || message.expiring)return null;
  const attachment=message.attachment?.kind || message.card?.kind;
  if(attachment==='music')return 'music';
  if(attachment==='file' || message.visual?.kind==='filePhoto')return 'file';
  return ['photo','video'].includes(message.visual?.kind) ? 'visual' : null;
}

// A Telegram album can arrive across two history pages. Keep each source message addressable.
export function groupAlbums(messages){
  const result=[];
  let interleaved=false;
  // In a busy topic a reply can appear between two files from the same send.
  const stacks=new Map(),membership=new Map();
  for(const m of messages){
    const kind=albumKind(m);
    if(kind!=='file' && kind!=='music')continue;
    const key=JSON.stringify([m.albumId,kind,!!m.out,m.albumTopic || 1,m.albumSender,
      m.forwardHeader?.peer,m.forwardHeader?.author,m.forwardHeader?.disabled]);
    if(!stacks.has(key))stacks.set(key,[]);
    const stack=stacks.get(key);
    stack.push(m);membership.set(m,stack);
  }
  for(let start=0;start<messages.length;){
    const first=messages[start],stack=membership.get(first);
    if(stack && stack[0]!==first){start++;continue;}
    const group=stack || [first],kind=albumKind(first);
    let end=start+1;
    if(kind==='visual'){
      while(end<messages.length){
        const next=messages[end];
        if(next.albumId!==first.albumId || next.out!==first.out || next.albumSender!==first.albumSender ||
          next.albumTopic!==first.albumTopic || next.unreadStart ||
          next.forwardHeader?.peer!==first.forwardHeader?.peer || next.forwardHeader?.author!==first.forwardHeader?.author ||
          next.forwardHeader?.disabled!==first.forwardHeader?.disabled ||
          albumKind(next)!==kind || new Date(next.date*1000).toDateString()!==new Date(first.date*1000).toDateString())break;
        group.push(next);end++;
      }
    }
    const captions=group.filter(m=>m.hasCaption);
    const owner=stack?first:captions[0] || first;
    const reacted=group.filter(m=>m.reactions?.length);
    const reactionSource=stack && !group.some(m=>m.savedTags) ? first : reacted[0] || first;
    const separateReactions=reacted.length>1 || (reacted.length===1 && reactionSource.savedTags && reactionSource!==owner);
    const quotes=group.map(m=>m.quote).filter(Boolean);
    const differentQuotes=quotes.some(q=>q.id!==quotes[0].id || q.author!==quotes[0].author || q.text!==quotes[0].text);
    if(group.length<2 || differentQuotes || (!stack && captions.length>1 && captions.some(m=>m.passage)) ||
      (separateReactions && (!stack || group.some(m=>m.savedTags)))){
      if(stack){
        for(const member of stack)membership.delete(member);
        result.push(first);
      }else result.push(...group);
    }else{
      if(stack && messages[start+stack.length-1]!==stack.at(-1))interleaved=true;
      result.push({...owner,quote:quotes[0],visual:null,card:null,phoneAction:null,documentAction:null,quickReaction:null,albumKind:kind,
        reactionOwnerId:reactionSource.id,reactions:reactionSource.reactions,reactionPicker:reactionSource.reactionPicker,savedTags:reactionSource.savedTags,
        body:stack || captions.length>1 ? '' : owner.body,captionAbove:kind==='visual' && group.some(m=>m.captionAbove),
        unreadStart:group.some(m=>m.unreadStart),receipt:group.at(-1).receipt,
        highlight:group.some(m=>m.highlight),
        rows:group.flatMap(m=>[
          ...m.rows.map(row=>row.map(a=>({...a,slot:m.id+':'+a.slot}))),
          ...(captions.length>1 && !stack?(m.rich || []).filter(e=>e.mention).map(e=>[e.mention]):[]),
        ]),
        album:stack ? group.map(m=>({id:m.id,image:m.visual,card:m.card,phoneAction:m.phoneAction,documentAction:m.documentAction,
          body:m.hasCaption?m.body.slice(m.textStart || 0):'',
          rich:(m.rich || []).map(e=>({...e,offset:e.offset-(m.textStart || 0)})),
          passage:m.passage && {...m.passage,offset:m.passage.offset-(m.textStart || 0)}})) : group.map(m=>({id:m.id,image:m.visual,phoneAction:m.phoneAction})),
        albumAuthor:stack && first.textStart ? first.body.slice(0,first.textStart-1):'',
        firstId:first.id,lastId:group.at(-1).id});
    }
    start=end;
  }
  // Do not acknowledge an intervening incoming message until its own bubble is read.
  if(interleaved){
    const seen=new Set();
    let cursor=0;
    return result.map(m=>{
      for(const member of m.album || [m])seen.add(member.id);
      let readThrough=0;
      while(cursor<messages.length && seen.has(messages[cursor].id)){
        const next=messages[cursor++];
        if(!next.out && !next.sponsored && !next.deviceNotice)readThrough=next.id;
      }
      return {...m,readThrough};
    });
  }
  return result;
}

export function albumTiles(items,width){
  const gap=3,tiles=[];
  if(items.length===3){
    if(items[0].image.width>=items[0].image.height){
      const half=Math.floor((width-gap)/2),top=128,lower=75;
      return [{...items[0],x:0,y:0,w:width,h:top},{...items[1],x:0,y:top+gap,w:half,h:lower},
        {...items[2],x:half+gap,y:top+gap,w:width-half-gap,h:lower}];
    }
    const left=Math.round(width*.58),right=width-left-gap;
    return [{...items[0],x:0,y:0,w:left,h:159},{...items[1],x:left+gap,y:0,w:right,h:78},
      {...items[2],x:left+gap,y:81,w:right,h:78}];
  }
  const rows=Math.ceil(items.length/(items.length>4?3:2)),height=items.length===2?141:items.length<=4?86:79;
  for(let row=0,offset=0;row<rows;row++){
    const columns=Math.ceil((items.length-offset)/(rows-row)),space=width-gap*(columns-1);
    for(let col=0;col<columns;col++){
      const x=Math.floor(col*space/columns);
      tiles.push({...items[offset++],x:x+col*gap,y:row*(height+gap),w:Math.floor((col+1)*space/columns)-x,h:height});
    }
  }
  return tiles;
}

export function albumMembers(messages, albumId){
  return messages.filter(m=>m.albumId===albumId && ['photo','video'].includes(m.visual?.kind)).sort((a,b)=>a.id-b.id);
}

export function canForwardMessage(message){
  return !!message && !message.protectedContent && !message.expiring;
}

export function messageBubble(layout,id){
  return layout?.bubbles.find(b=>b.message.id===id || b.message.album?.some(item=>item.id===id));
}
