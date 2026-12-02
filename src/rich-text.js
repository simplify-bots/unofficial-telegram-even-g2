const types = new Map(Object.entries({
  MessageEntityBold:1,MessageEntityItalic:2,MessageEntityCode:4,MessageEntityPre:4,
  MessageEntityUnderline:8,MessageEntityUrl:8,MessageEntityTextUrl:8,
  MessageEntityStrike:16,MessageEntitySpoiler:32,MessageEntityBlockquote:64,
}));
const clusters=new Intl.Segmenter(undefined,{granularity:'grapheme'});
const blockquote=types.get('MessageEntityBlockquote');
const quoteHighlight=1024;
function valid(e,size){return Number.isInteger(e.offset) && Number.isInteger(e.length) && e.offset>=0 && e.length>0 && e.offset<size;}
export function spoilerPreview(text='',entities=[]) {
  if(typeof text!=='string')return '';
  if(!Array.isArray(entities))return text;
  const spans=entities.filter(e=>e.className==='MessageEntitySpoiler' && valid(e,text.length)).sort((a,b)=>a.offset-b.offset);
  if(!spans.length)return text;
  let result='',cursor=0;
  for(const e of spans){
    const end=Math.min(e.offset+e.length,text.length);
    if(end<=cursor)continue;
    if(e.offset>=cursor)result+=text.slice(cursor,e.offset)+'•••';
    cursor=end;
  }
  return result+text.slice(cursor);
}
export function isSpoiled(entity,entities) {
  return entities.some(e=>e.className==='MessageEntitySpoiler' && e.offset<entity.offset+entity.length && e.offset+e.length>entity.offset);
}
export function richFont(style) {
  const size=style&128?22:style&256?20:style&512?18:19;
  return (style&2?'italic ':'')+(style&1 || style&896?700:400)+' '+size+'px '+(style&4?'monospace':'Arial, sans-serif');
}
// Telegram entity offsets and JavaScript slice both use UTF-16 units.
export function richLines(context,text,entities,width,reveal=false,passage) {
  const events=new Map([[0,[]],[text.length,[]]]);
  if(passage && valid(passage,text.length)){
    for(const [at,delta] of [[passage.offset,1],[Math.min(text.length,passage.offset+passage.length),-1]]){
      if(!events.has(at))events.set(at,[]);
      events.get(at).push([quoteHighlight,delta]);
    }
  }
  const emoji=new Map(),mentions=new Map();
  let graphemes;
  for(const e of entities){
    if(e.className==='MessageEntityCustomEmoji' && valid(e,text.length) && /^[1-9]\d{0,18}$/.test(e.documentId || '')){
      const stop=e.offset+e.length;
      graphemes??=clusters.segment(text);
      const cluster=graphemes.containing(e.offset);
      if(cluster?.index===e.offset && cluster.segment.length===e.length){
        emoji.set(e.offset,{stop,id:e.documentId});
        for(const edge of [e.offset,stop])if(!events.has(edge))events.set(edge,[]);
      }
    }
    if(e.mention && valid(e,text.length))mentions.set(e.offset,{action:e.mention,end:Math.min(text.length,e.offset+e.length)});
    const flag=e.mention ? 8 : e.className==='MessageEntityBold' && e.heading ? (e.heading===1?128:e.heading===2?256:512) : types.get(e.className);
    if(!flag || !valid(e,text.length))continue;
    for(const [at,delta] of [[e.offset,1],[Math.min(e.offset+e.length,text.length),-1]]){
      if(!events.has(at))events.set(at,[]);
      events.get(at).push([flag,delta]);
    }
  }
  const boundaries=[...events.keys()].sort((a,b)=>a-b);
  const active=new Map();
  let flags=0;
  let consumed=0;
  const lines=[{runs:[],width:0,start:0}];
  const newline=()=>lines.push({runs:[],width:0,start:consumed});
  const measure=(s,style)=>{context.font=richFont(style);return context.measureText(s).width;};
  let mention;
  function append(piece,style,measured) {
    const line=lines.at(-1),previous=line.runs.at(-1);
    if(previous?.style===style && !previous.emoji && previous.mention===mention?.action){previous.text+=piece;previous.width+=measured;}
    else line.runs.push({text:piece,style,width:measured,...(mention && {mention:mention.action})});
    line.width+=measured;
    consumed+=piece.length;
  }
  for(let i=0;i<boundaries.length-1;i++) {
    const start=boundaries[i], end=boundaries[i+1];
    for(const [flag,delta] of events.get(start)){
      const count=(active.get(flag) || 0)+delta;
      active.set(flag,count);
      if(count)flags|=flag;
      else flags&=~flag;
    }
    if(mention && start>=mention.end)mention=undefined;
    if(mentions.has(start))mention=mentions.get(start);
    const style=reveal?flags&~32:flags;
    const glyph=emoji.get(start);
    if(glyph && glyph.stop===end && !(style&32)){
      const size=style&128?24:21;
      if(lines.at(-1).width && lines.at(-1).width+size>width)newline();
      const line=lines.at(-1);line.runs.push({text:text.slice(start,end),style,width:size,emoji:glyph.id,...(mention && {mention:mention.action})});
      line.width+=size;consumed+=end-start;continue;
    }
    for(const part of text.slice(start,end).match(/\r\n|[\r\n]|[^\S\r\n]+|[^\s]+/gu) || []) {
      if(/^[\r\n]/u.test(part)){consumed+=part.length;newline();continue;}
      const size=measure(part,style);
      if(lines.at(-1).width && lines.at(-1).width+size>width)newline();
      if(size<=width){append(part,style,size);continue;}
      for(const {segment} of clusters.segment(part)) {
        const measured=measure(segment,style);
        if(lines.at(-1).width && lines.at(-1).width+measured>width)newline();
        append(segment,style,measured);
      }
    }
  }
  return lines;
}
export function paintRichLine(context,line,left,base,paintEmoji) {
  if(line.runs[0]?.style&blockquote){
    context.fillStyle='#ccc';context.fillRect(left-7,base-17,2,22);
  }
  for(const run of line.runs) {
    const {text,style,width}=run;
    if(style&(quoteHighlight|blockquote)){
      context.fillStyle=style&quoteHighlight?'#444':'#282828';
      context.fillRect(left,base-17,width,22);
    }
    if(style&32) {
      context.fillStyle='#555';context.fillRect(left,base-13,Math.max(1,width-1),14);
    } else {
      context.font=richFont(style);context.fillStyle='#fff';
      if(style&4){context.fillStyle=style&quoteHighlight?'#555':'#222';context.fillRect(left,base-16,width,20);context.fillStyle='#ddd';}
      if(!run.emoji || !paintEmoji?.(run.emoji,left,base-width+4,width))context.fillText(text,left,base);
      if(style&8)context.fillRect(left,base+2,width,1);
      if(style&16)context.fillRect(left,base-6,width,1);
    }
    left+=width;
  }
}
