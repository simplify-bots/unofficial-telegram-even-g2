import {tMessageLimit} from './i18n.js';
import {channelSummaryPoints,summaryLeader,summaryParagraphs} from './channel-summary.js';
import {fitFolderTitle} from './folder-title.js';
import {rowPreview,rowReceipt} from './message-preview.js';
import {t, language} from './i18n.js';
import {richLines,paintRichLine,spoilerPreview} from './rich-text.js';
import {draftViewport} from './composer.js';
import {groupAlbums,albumTiles,messageBubble} from './album.js';
import {drawPhoto,simulatorGreen} from './photo-tones.js';
import {adImage,adLabel,adRef} from './sponsored.js';
import {miniButtonRowHeight} from './web-display.js';
import {documentBounds,readerFrame} from './document-reader.js';
export const displayWidth = 576;
export const displayHeight = 288;
const headerHeight = 41;
const footerTop = 245;
export const chatHeight = footerTop - headerHeight;
const lineHeight = 22;
const formats = new Map();
function formatDate(kind, value) {
  const locale=language(),key=locale+kind;
  if(!formats.has(key)) {
    const options={time:{hour:'2-digit',minute:'2-digit'},day:{day:'numeric',month:'long',year:'numeric'},weekday:{weekday:'short'},
      short:{day:'numeric',month:'short'},shortYear:{day:'numeric',month:'short',year:'numeric'}};
    formats.set(key,new Intl.DateTimeFormat(locale, options[kind]));
  }
  return formats.get(key).format(value);
}
const font = (size, weight = 400) => `${weight} ${size}px Arial, sans-serif`;
const pillFont = font(15, 600);
const reactionFont = '600 14px "G2 Emoji", Arial, sans-serif';

function reactionCount(count){
  if(count<1000)return String(count);
  const locale=language(),key='reaction-count-'+locale;
  if(!formats.has(key))formats.set(key,new Intl.NumberFormat(locale,{maximumFractionDigits:1}));
  const [scale,unit]=count>=999950000?[1e9,'B']:count>=999950?[1e6,'M']:[1000,'K'];
  return formats.get(key).format(count/scale)+unit;
}

function shade(level) {
  const value = level * 17;
  return `rgb(${value},${value},${value})`;
}

function rect(context, x, y, width, height, radius, fill, border) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  if (fill !== null) {
    context.fillStyle = shade(fill);
    context.fill();
  }
  if (border !== undefined) {
    context.strokeStyle = shade(border);
    context.lineWidth = 1;
    context.stroke();
  }
}

function text(context, value, x, y, level = 15) {
  context.fillStyle = shade(level);
  context.fillText(value, x, y);
}

function trimLabel(context, label, width) {
  if (context.measureText(label).width <= width) return label;
  if (context.measureText('…').width > width) return '';
  const characters = Array.from(label);
  let end = characters.length;
  while (end > 0 && context.measureText(characters.slice(0, end).join('') + '…').width > width) end--;
  return characters.slice(0, end).join('').trimEnd() + '…';
}

function activityBadges(context, row, right, y) {
  for (const [count, glyph] of [[row.mentions,'@'],[row.unreadReactions,'♥'],[row.unreadPollVotes,'▥']]) {
    if (!count) continue;
    rect(context,right-17,y,17,17,8,7);
    context.font=font(13,700);context.textAlign='center';
    text(context,glyph,right-8.5,y+13,0);
    context.textAlign='left';right-=21;
  }
  return right;
}

function wrap(context, value, width) {
  const lines = [];
  for (const paragraph of value.split(/\r\n|\n|\r/u)) {
    let line = '';
    for (const token of paragraph.match(/\S+\s*|\s+/gu) ?? []) {
      if (line && context.measureText(line + token.trimEnd()).width > width) {
        lines.push(line.trimEnd());
        line = '';
      }
      if (context.measureText(token.trimEnd()).width <= width) {
        line += token;
        continue;
      }
      for (const character of token) {
        if (line && context.measureText(line + character).width > width) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

function fileAlbumRows(context,message,x,y,width){
  const controls=[];
  let top=y+6+(message.albumAuthor?21:0);
  for(const [index,member] of message.album.entries()){
    const {id,image}=member;
    const card=member.card || {kind:'file',title:t('Файл'),detail:''};
    const fileAction=member.documentAction || member.phoneAction;
    context.font=font(17,600);
    const titles=wrap(context,card.title,width-72);
    const headingHeight=Math.max(46,8+titles.length*20+(card.detail?17:0))+(fileAction?19:0);
    const caption=member.body?richLines(context,member.body,member.rich,width-28,false,member.passage):[];
    const h=headingHeight+caption.length*lineHeight;
    const action=image?.hidden ? {label:t('Показать спойлер'),action:'spoiler',value:id}
      : image?.kind==='filePhoto' ? {label:t('Открыть фото'),action:'view',value:{name:'media',mediaPost:id,image}}
      : fileAction ? {...fileAction} : {label:t('Действия с сообщением'),action:'messageContext',value:id};
    action.description=[card.title,action.label].join(' · ');
    controls.push({key:'media:'+id,ownerId:id,fileRow:{card,titles,caption,headingHeight,index,thumbnail:card.thumbnail || image?.thumbnail},
      action,x:x+6,y:top,w:width-12,h});
    const mentions=new Map();
    for(const [i,line] of caption.entries()){
      let left=x+14;
      for(const run of line.runs){
        if(run.mention){
          const part={x:left,y:top+headingHeight+i*lineHeight,w:run.width,h:lineHeight};
          if(!mentions.has(run.mention))mentions.set(run.mention,{...part,key:run.mention.value.key,ownerId:id,action:run.mention,mentionParts:[]});
          mentions.get(run.mention).mentionParts.push(part);
        }
        left+=run.width;
      }
    }
    controls.push(...mentions.values());
    top+=h+2;
  }
  return {controls,height:top-y};
}

export function layoutChat(context, messages, pinBanner=null,botAd=null) {
  const maxWidth = 448;
  let y = 8;
  let previousDay;
  const bubbles = groupAlbums(messages).map(message => {
    const day=message.sponsored?previousDay:formatDate('day',new Date(message.date*1000));
    const divider=day===previousDay?null:day;
    if(divider)y+=26;
    if(message.unreadStart)y+=23;
    previousDay=day;
    if (message.service) {
      context.font = font(15);
      const event = message.pinnedEvent;
      const padding = event ? 48 : 24;
      const lines = event
        ? [message.service, event.text].map(line => trimLabel(context, line.replace(/\s+/gu, ' ').trim().slice(0, 220), maxWidth - padding))
        : wrap(context, message.service, maxWidth - padding);
      const width = Math.min(maxWidth, Math.ceil(Math.max(...lines.map(line => context.measureText(line).width))) + padding);
      const height = lines.length * 18 + 8;
      const x = Math.floor((displayWidth - width) / 2);
      const controls = [];
      if (event && !event.missing) {
        controls.push({ key:message.id+':pin-event', x, y, w:width, h:height,
          action:{ label:t('Закреплённое сообщение'), description:lines.join(' · '), action:'openHistoryMessage',
            value:{id:event.target, fromPinEvent:message.id} } });
      }
      const layout = { message, divider, lines, x, y, width, height, bottom:y+height, controls };
      y = layout.bottom + 8;
      return layout;
    }
    context.font = font(19);
    const hasArticleRows=!!message.articleRows?.length;
    const styled=message.body && (message.rich?.length || hasArticleRows || message.article || message.passage || message.audio?.transcriptStart!=null)
      ? richLines(context,message.body,message.rich || [],maxWidth-28,message.showSpoilers,message.passage) : null;
    const lines = styled || (message.body ? wrap(context, message.body, maxWidth - 28) : []);
    const measured = Math.max(0, ...lines.map(line => styled?line.width:context.measureText(line).width));
    const reactions=message.reactions || [];
    let chips=reactions.slice(0,5).map(r=>{
      const suffix=message.savedTags?(r.tagTitle?' '+r.tagTitle:''):' '+reactionCount(r.count);
      const customId=r.key?.startsWith('custom:')?r.key.slice(7):null;
      const glyph=customId && r.tagTitle && r.label?.endsWith(' '+r.tagTitle)?r.label.slice(0,-r.tagTitle.length-1):r.label;
      const alt=customId && glyph!=='✧'?glyph:null;
      const name=customId?(alt || t('Эмодзи из набора')):r.label;
      return {r,label:customId?name+suffix:message.savedTags?r.label:r.label+suffix,customId,alt,suffix};
    });
    if(reactions.length>5)chips.push({label:'+'+(reactions.length-5)});
    context.font=reactionFont;
    for(const chip of chips){
      chip.w=Math.ceil(chip.customId || chip.r?.key==='paid'?18+context.measureText(chip.suffix).width:context.measureText(chip.label).width)+14;
    }
    if(message.savedTags || message.album){
      let used=12,visible=[];
      for(const chip of chips){if(used+chip.w+4>maxWidth-(message.album ? 140 : 50))break;visible.push(chip);used+=chip.w+4;}
      if(visible.length<chips.length){const extra='+'+(reactions.length-visible.length);visible.push({label:extra,w:context.measureText(extra).width+14});}
      chips=visible;
    }
    const reactionWidth=chips.reduce((sum,c)=>sum+c.w+4,12);
    const compactMedia=['round','sticker'].includes(message.visual?.kind);
    const audio=message.audio;
    const audioRow=audio && message.rows.find(row=>row.some(a=>a.slot==='transcript'));
    const rows=audioRow?message.rows.filter(row=>row!==audioRow):message.rows;
    const card=message.card;
    const stacked=message.albumKind==='file' || message.albumKind==='music';
    context.font=font(17,600);
    const cardWidth=card ? Math.max(245,...[card.title,...card.detail.split('\n')].map(s=>Math.ceil(context.measureText(s).width)+74)) : 0;
    const quoteWidth=message.quote ? Math.min(382,Math.max(184,Math.ceil(context.measureText(message.quote.text.slice(0,62)).width)+34)) : 0;
    const forward=message.forwardHeader;
    const forwardWidth=forward ? Math.max(context.measureText(forward.label).width,context.measureText(forward.author).width)+42 : 0;
    const fileAlbumWidth=stacked && Math.min(maxWidth,Math.max(262,quoteWidth,forwardWidth,reactionWidth+158,...message.album.map(m=>
      m.body ? maxWidth : Math.max(context.measureText(m.card?.title || '').width,context.measureText(m.card?.detail || '').width)+76)));
    const width=stacked ? Math.ceil(fileAlbumWidth) : audio || message.album || message.poll || rows.length || hasArticleRows || message.visual && !card && !compactMedia ? maxWidth
      : Math.min(maxWidth,Math.max(cardWidth,quoteWidth,Math.ceil(forwardWidth),compactMedia?164:106,Math.ceil(measured)+28,reactionWidth));
    const forwardHeight=forward ? (forward.author?39:24) : 0;
    const headerSpace = forwardHeight + (message.quote ? 49 : message.sponsored ? 36 : 0);
    const boxY = y;
    y += headerSpace;
    const inset=message.senderAvatar ? 36 : 0;
    const x = message.out ? displayWidth - 14 - width - inset : 14 + inset;
    const roundNote=audio?.kind==='round';
    const voiceHeight=audio?.waveform?.length ? 82 : 62;
    const cardLines=[];
    if(card){
      if(card.title!==card.label)cardLines.push({text:card.label,size:12,level:7,step:16});
      context.font=font(17,600);
      for(const line of wrap(context,card.title,width-73))cardLines.push({text:line,size:17,level:14,step:21,bold:true});
      context.font=font(15);
      if(card.detail)for(const line of wrap(context,card.detail,width-73))cardLines.push({text:line,size:15,level:9,step:19});
    }
    const cardHeight=card ? Math.max(43,cardLines.reduce((sum,line)=>sum+line.step,8)) : 0;
    const fileRows=stacked?fileAlbumRows(context,message,x,y,width):null;
    const tiles=message.album && !stacked?albumTiles(message.album,width-16):[];
    const mediaHeight=fileRows ? fileRows.height : tiles.length ? Math.max(...tiles.map(t=>t.y+t.h))+4 :
      audio ? (roundNote?108:voiceHeight) : card ? cardHeight : message.visual ? Math.max(60,Math.min(160,Math.round((width-16)*message.visual.height/message.visual.width))) : 0;
    const captionAbove=message.captionAbove && lines.length>0 && (tiles.length>0 || ['photo','video','gif'].includes(message.visual?.kind));
    const textOffset=captionAbove ? 0 : mediaHeight;
    const mediaControls=fileRows?.controls ?? tiles.flatMap((tile,i)=>{
      const play=tile.phoneAction,strip=play?27:0,left=x+8+tile.x,top=y+6+tile.y;
      const preview={key:'media:'+tile.id,ownerId:tile.id,image:tile.image,albumTile:true,x:left,y:top,w:tile.w,h:tile.h-strip,
      action:{label:tile.image.hidden?t('Показать спойлер'):t(tile.image.kind==='video'?'Смотреть видео':'Открыть фото'),
        description:t(tile.image.hidden?'Показать спойлер':tile.image.kind==='video'?'Видео':'Фото')+' · '+(i+1)+'/'+tiles.length,
        action:tile.image.hidden?'spoiler':'view',value:tile.image.hidden?tile.id:{name:'albumMedia',id:tile.id,albumId:message.albumId}},
      };
      if(!play)return [preview];
      return [preview,{key:tile.id+':listen',ownerId:tile.id,x:left,y:top+tile.h-strip+1,w:tile.w,h:strip-1,
        action:{...play,description:play.label+' · '+(i+1)+'/'+tiles.length}}];
    });
    if(message.visual?.kind==='gif' && message.visual.path && !message.visual.hidden && !message.sponsored){
      mediaControls.push({key:message.id+':gifPlayback',gifPlayback:true,x:x+width-46,y:y+10,w:32,h:28,
        action:{label:t('Приостановить GIF'),action:'toggleMedia',value:message.visual.path}});
    }
    const controls=[...mediaControls];
    if(message.quote){
      const q=message.quote;
      controls.unshift({key:message.id+':original',quote:q,x:x+8,y:boxY+forwardHeight+6,w:width-16,h:40,
        action:{label:q.author,description:q.author+' · '+q.text,action:'openHistoryMessage',value:{id:q.id,fromReply:q.fromReply ?? message.id},disabled:!q.id || q.missing}});
    }
    if(forward)controls.unshift({key:message.id+':from',forward:true,x:x+7,y:boxY+3,w:width-14,h:forwardHeight-2,action:forward});
    if(message.sponsored)controls.unshift({key:message.id+':title',adHeader:true,x:x+6,y:boxY+3,w:width-12,h:30,action:message.openAd});
    const lineOffsets=[];
    let textHeight=stacked?6:15;
    function addRow(row,left,top,w){
      const gap=4,space=w-gap*(row.length-1);
      row.forEach((action,index)=>{
        const edge=Math.floor(space*index/row.length);
        controls.push({key:action.action==='mentionProfile'?action.value.key:message.id+':'+action.slot,action,x:left+edge+gap*index,y:top,w:Math.floor(space*(index+1)/row.length)-edge,h:30});
      });
    }
    const mentions=new Map();
    let group=0;
    for(let i=0;i<=lines.length;i++){
      while(hasArticleRows && group<message.articleRows.length && (i===lines.length || message.articleRows[group].at<=lines[i].start)){
        const row=message.articleRows[group++], rowWidth=width-16;
        const top=y+textOffset+textHeight-5;
        if(row.image){
          const h=Math.max(60,Math.min(150,Math.round(rowWidth*row.image.height/row.image.width)));
          const action=row.actions[0];
          controls.push({key:message.id+':'+action.slot,action,image:row.image,assetIndex:row.assetIndex,x:x+8,y:top,w:rowWidth,h});
          textHeight+=h+4;
        }else{
          addRow(row.actions,x+8,top,rowWidth);textHeight+=34;
        }
      }
      if(i<lines.length){
        lineOffsets.push(textHeight-15);
        let left=x+14;
        for(const run of lines[i].runs || []){
          if(run.mention){
            const part={x:left,y:y+textOffset+textHeight-10,w:run.width,h:22};
            let target=mentions.get(run.mention);
            if(!target){
              target={...part,key:run.mention.value.key,action:run.mention,mentionParts:[]};
              controls.push(target);mentions.set(run.mention,target);
            }
            const last=target.mentionParts.at(-1);
            if(last?.y===part.y)last.w+=part.w;
            else target.mentionParts.push(part);
          }
          left+=run.width;
        }
        textHeight+=lineHeight;
      }
    }
    const mediaOffset=captionAbove ? textHeight-8 : 0;
    if(mediaOffset)for(const control of mediaControls)control.y+=mediaOffset;
    if(audioRow){
      if(audio.seekAction){
        context.font=font(14,600);
        const w=Math.ceil(context.measureText(audio.duration).width)+18;
        controls.push({key:message.id+':seek',action:audio.seekAction,chip:true,x:x+width-(audio.speedAction?64:10)-w,y:y+4,w,h:23});
      }
      if(audio.speedAction)controls.push({key:message.id+':speed',action:audio.speedAction,
        chip:true,x:x+width-58,y:y+4,w:48,h:23});
      const ax=roundNote?x+128:x+12;
      const aw=width-(ax-x)-12;
      const ay=y+(roundNote?39:voiceHeight-29);
      const actions = roundNote && audioRow.length === 3
        ? [audioRow[0], audioRow[2], audioRow[1]] : audioRow;
      for(const [i,action] of actions.entries()){
        const replyPair = roundNote && audioRow.length === 3 && action.slot !== 'listen';
        const columns = roundNote ? (replyPair ? 2 : 1) : audioRow.length;
        const w = Math.floor((aw - (columns - 1) * 6) / columns);
        const col = roundNote ? Number(action.slot === 'reply') : i;
        const row = Number(roundNote && action.slot === 'listen');
        controls.push({key:message.id+':'+action.slot,action,x:ax+col*(w+6),y:ay+row*33,w,h:29});
      }
    }
    let pollHeight=0,pollHeading=[],pollSolution=[];
    if(message.poll){
      const poll=message.poll;
      context.font=font(17,600);
      pollHeading=wrap(context,poll.question,width-28);
      pollHeight=pollHeading.length*21+25;
      for(const option of poll.options){
        context.font=font(15,500);
        const labelLines=wrap(context,option.label,width-81);
        const h=labelLines.length*18+14;
        controls.push({key:message.id+':vote:'+option.key,pollOption:true,lines:labelLines,
          x:x+8,y:y+textHeight+pollHeight,w:width-16,h,action:option});
        pollHeight+=h;
      }
      if(poll.solution){
        context.font=font(14);
        pollSolution=wrap(context,poll.solution,width-28);pollHeight+=pollSolution.length*17+8;
      }
      for(const action of poll.actions){
        controls.push({key:message.id+':'+action.action,x:x+8,y:y+textHeight+pollHeight,w:width-16,h:28,action});
        pollHeight+=31;
      }
      pollHeight+=8;
    }
    const fileAction=message.documentAction || message.phoneAction;
    if(fileAction){
      const spacing=captionAbove?8:0;
      addRow([fileAction],x+10,y+mediaHeight+textHeight-6+spacing,width-20);
      textHeight+=32+spacing;
    }
    const height=mediaHeight+textHeight+pollHeight+24+(chips.length && !message.album ? 25 : 0);
    let chipX=x+8;
    const reactionId=message.reactionOwnerId ?? message.id;
    for(const chip of chips){
      const active=message.reactionPicker && chip.r?.key!=='paid';
      const description=chip.r && !message.savedTags && chip.r.count>=1000?chip.label.slice(0,-chip.suffix.length)+' '+chip.r.count:chip.label;
      const action=message.savedTags ? {label:chip.label,action:chip.r?'filterOneTag':'savedTagPicker',value:chip.r?chip.r.key:reactionId} : chip.r && active?{label:chip.label,action:'toggleReaction',value:{id:reactionId,key:chip.r.key,selected:!chip.r.chosen},
        description:description+' · '+(chip.r.chosen?t('Убрать реакцию'):t('Добавить реакцию'))}
        :{label:chip.label,description,action:'reactionPicker',value:reactionId,disabled:!active};
      if(message.album)action.description=[t('Альбом'),action.description || action.label].join(' · ');
      controls.push({ownerId:reactionId,key:reactionId+':reaction:'+(chip.r?.key || 'more'),chip:true,chosen:chip.r?.chosen,
        customId:chip.customId,emojiAlt:chip.alt,paid:chip.r?.key==='paid',chipSuffix:chip.suffix,
        x:chipX,y:y+height-(message.album ? 25 : 44),w:chip.w,h:21,action});
      chipX+=chip.w+4;
    }
    if(stacked && message.reactionPicker && !message.savedTags){
      const label=t('Реакции на альбом');
      controls.push({key:reactionId+':addReaction',ownerId:reactionId,addReaction:true,x:chipX,y:y+height-28,w:30,h:27,
        action:{label,description:[label,t(message.albumKind==='music'?'Музыка':'Файлы'),message.album.length].join(' · '),action:'reactionPicker',value:reactionId}});
    }else if(message.quickReaction){
      const fileBounds=card?.kind==='file' || card?.kind==='music' ? {x:x+8,y:y+6,w:width-16,h:cardHeight} : null;
      const iconY=fileBounds ? fileBounds.y+Math.round((fileBounds.h-30)/2) : y+height-32;
      controls.push({key:message.id+':addReaction',addReaction:true,action:message.quickReaction,fileBounds,
        x:message.out?x-36:x+width+4,y:iconY,w:32,h:30});
    }
    let buttonY = y + height + 5;
    for (const row of rows) {
      addRow(row,x,buttonY,width);
      buttonY += 34;
    }
    const bottom = rows.length ? buttonY - 4 : y + height;
    const layout = { message, divider, x, y:boxY, width, height:height+headerSpace, headerSpace, bottom, lines, lineOffsets, styled, controls, mediaHeight, mediaOffset, textOffset, cardLines, pollHeading, pollSolution };
    y = bottom + 12;
    return layout;
  });
  const contentTop=headerHeight+(pinBanner ? 37 : 0)+(botAd ? 43 : 0);
  return { bubbles, height: bubbles.length ? y - 2 : 0, contentTop, viewport:footerTop-contentTop };
}

function peerTitle(context,name,x,y,width,badge,level=15,muted=false) {
  const warning=badge==='scam'?'SCAM':badge==='fake'?'FAKE':null;
  const space=warning?43:badge==='verified'?21:0;
  const label=trimLabel(context,name,width-space-(muted?19:0));
  text(context,label,x,y,level);
  const left=x+context.measureText(label).width+5;
  if(muted){
    context.save();context.translate(left+space,y-14);
    context.strokeStyle=shade(6);context.lineWidth=1.4;context.lineCap='round';context.lineJoin='round';
    context.stroke(new Path2D('M4 4Q6 1 9 3Q11 4 11 7v2 M3 7v2l-1 2h7 M6 13q1 1 2 0 M1 1l12 12'));
    context.restore();
  }
  if(!space)return;
  context.save();
  if(warning){
    rect(context,left,y-13,37,15,4,null,11);
    context.font=font(11,700);context.textAlign='center';text(context,warning,left+18.5,y-1,13);
  }else{
    context.translate(left+7,y-6);
    context.fillStyle=shade(13);context.beginPath();
    for(let i=0;i<16;i++){
      const angle=i*Math.PI/8,r=i%2?6:7.6;
      const px=r*Math.cos(angle),py=r*Math.sin(angle);
      if(i)context.lineTo(px,py);else context.moveTo(px,py);
    }
    context.closePath();context.fill();
    context.strokeStyle=shade(0);context.lineWidth=1.6;context.lineCap='round';context.lineJoin='round';
    context.beginPath();context.moveTo(-3.4,0);context.lineTo(-1,2.2);context.lineTo(3.5,-2.6);context.stroke();
  }
  context.restore();
}

function header(context, title, subtitle, available=542, badge) {
  context.fillStyle = shade(0);
  context.fillRect(0, 0, displayWidth, headerHeight);
  context.fillStyle = shade(2);
  context.fillRect(0, headerHeight - 1, displayWidth, 1);
  context.font = font(subtitle?17:19, 700);
  peerTitle(context,title,16,subtitle?18:27,available,badge);
  if(subtitle) {context.font=font(12);text(context,trimLabel(context,subtitle,available),16,34,6);}
}

function pill(context, button, selected, variant) {
  const { x, y, w, h, action } = button;
  const { disabled, label, mark } = action;
  const tone = action.tone;
  const primary = variant === 'primary';
  const fill = primary ? 3 : ({ primary: 2, success: 3, danger: 4 }[tone] ?? 0);
  const border = primary ? 8 : variant === 'inline' && tone ? 5 : 2;
  rect(context, x + .5, y + .5, w - 1, h - 1, 7, selected ? 9 : fill, selected ? 15 : border);
  context.save();
  context.beginPath();
  context.rect(x, y, w, h);
  context.clip();
  context.font = primary ? font(17,700) : pillFont;
  context.textAlign = variant === 'composer' ? 'left' : 'center';
  const xText = variant === 'composer' ? x + 12 : x + (w - (mark ? 14 : 0)) / 2;
  const labelWidth = Math.max(0, w - (mark ? 32 : 14) - (tone ? 12 : 0));
  const lines = variant === 'inline' ? wrap(context, label, labelWidth) : [label];
  const color = selected ? 0 : disabled ? 3 : 15;
  if (lines.length === 1) {
    text(context, trimLabel(context, label, labelWidth), xText, y + Math.floor(h / 2) + 5, color);
  } else {
    text(context, lines[0], xText, y + 13, color);
    text(context, trimLabel(context, lines.slice(1).join(' '), labelWidth), xText, y + 26, color);
  }
  if (mark && w >= 33) {
    const right = x + w - 5;
    context.strokeStyle = shade(selected ? 0 : 8);
    context.lineWidth = 1.5;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    if (mark === 'window') {
      context.roundRect(right - 8, y + 4, 7.5, 7, 1.6);
      context.moveTo(right - 7, y + 6); context.lineTo(right - 1, y + 6);
    } else if (mark === 'dropdown') {
      const yMiddle=y+h/2;
      context.moveTo(right-13,yMiddle-2);context.lineTo(right-9,yMiddle+2);context.lineTo(right-5,yMiddle-2);
    } else if (mark === 'copy') {
      context.roundRect(right - 6, y + 7, 6, 6, 1);
      context.moveTo(right - 8, y + 10); context.lineTo(right - 8, y + 4); context.lineTo(right - 3, y + 4);
    } else {
      context.moveTo(right - 7, y + 11); context.lineTo(right, y + 4);
      context.lineTo(right - 5.5, y + 4); context.moveTo(right, y + 4); context.lineTo(right, y + 9.5);
    }
    context.stroke();
  }
  if (tone && w >= 40) {
    const cx = x + 7, cy = y + h / 2;
    context.strokeStyle = shade(selected ? 0 : 8);
    context.lineWidth = 1.5;
    context.beginPath();
    if (tone === 'danger') {
      context.moveTo(cx, cy - 4); context.lineTo(cx, cy + 1);
      context.moveTo(cx, cy + 3); context.lineTo(cx, cy + 4);
    } else if (tone === 'success') {
      context.moveTo(cx - 2, cy); context.lineTo(cx, cy + 2); context.lineTo(cx + 4, cy - 3);
    } else {
      context.moveTo(cx, cy - 4); context.lineTo(cx, cy + 4);
    }
    context.stroke();
  }
  context.restore();
}

function toolbarControls(model,layout,scrollTop) {
  const { composer, commands, keyboard, voice, voiceDraft } = model.chat;
  if (voiceDraft) return [
    {key:'voiceDraftCancel',x:14,y:252,w:94,h:30,action:voiceDraft.cancel},
    {key:'voiceDraftPrimary',x:453,y:252,w:109,h:30,action:voiceDraft.primary},
  ];
  const below=layout.height-layout.viewport-scrollTop;
  const latest=model.chat.latest;
  const showLatest=latest && (latest.action==='backToReply' || model.chat.newer || below>=(latest.badge?3:54));
  const jump=showLatest && {...latest,description:latest.badge
    ? latest.label+' · '+t('Непрочитанные сообщения')+' · '+latest.badge : latest.label};
  const extras = Object.entries({ dismissReply:model.chat.dismissReply,latest:jump,voice, keyboard, commands }).filter(([, action]) => action);
  const gap=6;
  const buttons=extras.map(([key,action])=>{
    const icon=action.action==='record' || key==='commands' || key==='latest' && !action.badge;
    return {key,action,w:key==='keyboard' ? 128 : icon ? 36 : 62};
  });
  const composerWidth=548-buttons.reduce((total,button)=>total+button.w+gap,0);
  let x=14;
  return [{key:'compose',action:composer,w:composerWidth},...buttons].map(button=>{
    const control={...button,x,y:252,h:30};
    x+=button.w+gap;
    return control;
  });
}

export function fixedChatTargets(layout, model, scrollTop) {
  const footer=toolbarControls(model,layout,scrollTop).filter(c=>!c.action.disabled).map(c=>({key:c.key,footer:true}));
  if (model.chat.voiceDraft) return footer;
  const targets=[];
  if(model.chat.savedSources)targets.push({key:'saved:sources'},{key:'saved:filter'});
  if(model.chat.pollVotes)targets.push({key:'pollVotes'});
  if(model.chat.botAd)targets.push({key:'ad:bar'},{key:'ad:options'});
  if(model.chat.pinBanner)targets.push({key:'pin:open'},{key:'pin:list'});
  return [...targets,...footer];
}

function bubbleTarget(bubble) {
  return {key:'message:'+bubble.message.id,y:bubble.y,h:bubble.bottom-bubble.y,wholeMessage:true};
}

function bubbleControls(bubble,includeDisabled=false) {
  const controls=includeDisabled ? bubble.controls : bubble.controls.filter(c=>!c.action.disabled);
  const header=c=>c.forward || c.quote || c.adHeader;
  const media=bubble.message.visual ? [{key:'media:'+bubble.message.id,y:bubble.y+(bubble.headerSpace || 0)+bubble.mediaOffset+6,h:bubble.mediaHeight}] : [];
  const content=[...media,...controls.filter(c=>!header(c))];
  if(bubble.mediaOffset)content.sort((a,b)=>a.y-b.y);
  return [...controls.filter(header),...content];
}

function reactionControl(control){
  return ['reactionPicker','toggleReaction','filterOneTag','savedTagPicker'].includes(control.action?.action);
}

function orderedMessageItems(bubble) {
  if(!bubble)return [];
  const items=bubbleControls(bubble,true).filter(c=>!c.addReaction);
  // Enter the content first, even when the recording has a quoted reply or a round video.
  const priority=c=>{
    if(c.action?.action==='readAudio')return 0;
    if(['listenAudio','openDocument'].includes(c.action?.action) && !bubble.message.album)return 1;
    if(reactionControl(c))return 4;
    return c.quote || c.forward ? 3 : 2;
  };
  return items.sort((a,b)=>priority(a)-priority(b));
}

export function messageItems(bubble) {
  return orderedMessageItems(bubble).filter(c=>!c.action?.disabled && !reactionControl(c));
}

function pinnedPhotoTarget(layout,chat,top) {
  if(!chat.pinBanner || !chat.pinnedPhotoId)return;
  const bubble=messageBubble(layout,chat.pinnedPhotoId);
  if(bubble && bubble.bottom>top && bubble.y<top+layout.viewport){
    return bubbleControls(bubble).find(c=>c.key==='media:'+chat.pinnedPhotoId);
  }
}

export function focusTargets(layout, model, scrollTop=layout.height) {
  const fixed=fixedChatTargets(layout,model,scrollTop);
  if(model.chat.voiceDraft)return fixed;
  const content=layout.bubbles.flatMap(b=>model.chat.itemsOnly?bubbleControls(b):[bubbleTarget(b),...bubbleControls(b)]);
  return [...fixed.filter(c=>!c.footer),...content,...fixed.filter(c=>c.footer)];
}

// A swipe follows the current kind of selection. Fixed UI stays reachable at every scroll offset.
export function chatFocusStep(layout,model,top,key,direction) {
  if(model.chat.itemsOnly){
    const targets=focusTargets(layout,model,top),i=targets.findIndex(c=>c.key===key);
    return targets[(i+direction+targets.length)%targets.length];
  }
  const fixed=fixedChatTargets(layout,model,top);
  const photo=pinnedPhotoTarget(layout,model.chat,top);
  if(photo)fixed.splice(fixed.findIndex(c=>c.key==='pin:open')+1,0,photo);
  const fixedIndex=fixed.findIndex(c=>c.key===key);
  if(fixedIndex>=0 && key==='compose' && direction<0){
    const bottom=top+layout.viewport;
    const bubble=layout.bubbles.findLast(b=>b.bottom>top && b.y<bottom);
    if(bubble){
      const target=bubbleTarget(bubble);
      // Keep the reading position unless only a sliver of the message is on screen.
      const visible=Math.min(bottom,bubble.bottom)-Math.max(top,bubble.y);
      return visible>=16 ? {key:target.key} : target;
    }
  }
  if(fixedIndex>=0)return fixed[(fixedIndex+direction+fixed.length)%fixed.length];
  const owner=layout.bubbles.findIndex(b=>key==='message:'+b.message.id || key==='media:'+b.message.id || b.controls.some(c=>c.key===key));
  if(owner<0)return;
  if(key.startsWith('message:')){
    const next=layout.bubbles[owner+direction];
    return next && bubbleTarget(next);
  }
  const items=orderedMessageItems(layout.bubbles[owner]);
  const i=items.findIndex(c=>c.key===key);
  if(i>=0){
    for(let j=i+direction;items[j];j+=direction)if(!items[j].action?.disabled)return items[j];
  }
  return bubbleTarget(layout.bubbles[owner]);
}

export function heldMessage(layout,top,selected,point) {
  if(!layout?.bubbles.length)return null;
  if(!point && selected){
    const owner=layout.bubbles.find(b=>selected==='message:'+b.message.id || selected==='media:'+b.message.id || b.controls.some(c=>c.key===selected));
    return owner?.controls.find(c=>c.key===selected)?.ownerId ?? owner?.message.id ?? null;
  }
  const contentTop=layout.contentTop ?? headerHeight, viewport=layout.viewport ?? chatHeight;
  const offset=contentTop-top+Math.max(0,viewport-layout.height);
  if(point && (point.y<contentTop || point.y>=footerTop))return null;
  const y=(point?.y ?? (contentTop+footerTop)/2)-offset;
  const visible=layout.bubbles.filter(b=>b.y+offset<footerTop && b.bottom+offset>contentTop);
  if(point){
    const shortcut=visible.find(b=>b.controls.some(c=>c.addReaction && point.x>=c.x && point.x<c.x+c.w && y>=c.y && y<c.y+c.h));
    if(shortcut)return shortcut.message.id;
    const bubble=visible.find(b=>y>=b.y && y<b.bottom && point.x>=b.x && point.x<b.x+b.width);
    return bubble?.controls.find(c=>c.ownerId && point.x>=c.x && point.x<c.x+c.w && y>=c.y && y<c.y+c.h)?.ownerId ?? bubble?.message.id ?? null;
  }
  const distance=b=>Math.max(b.y-y,0,y-b.bottom);
  const centered=visible.reduce((best,b)=>!best || distance(b)<distance(best)?b:best,null);
  return centered?.controls.find(c=>c.fileRow && y>=c.y && y<c.y+c.h)?.ownerId ?? centered?.message.id ?? null;
}

export function selectableChatHit(hit) {
  return !hit.action.disabled && (hit.fullyVisible || hit.wholeMessage && hit.h>0 || (hit.mediaTarget || hit.fileCardTarget) && hit.h>=16);
}

function centeredPinnedPhoto(hits,id,middle) {
  return id && hits.find(h=>h.key==='media:'+id && h.mediaTarget && selectableChatHit(h) && h.y<=middle && h.y+h.h>middle);
}

export function initialChatTarget(layout,top,hits,pinTrail,pinnedPhotoId) {
  const available=hits.filter(selectableChatHit);
  const voicePrimary=available.find(hit=>hit.key==='voiceDraftPrimary');
  if (voicePrimary) return voicePrimary;
  const messageId=heldMessage(layout,top,null);
  const middle=(layout.contentTop ?? headerHeight)+(layout.viewport ?? chatHeight)/2;
  const distance=h=>Math.max(h.y-middle,middle-h.y-h.h,0);
  const nearest=items=>items.reduce((best,item)=>!best || distance(item)<distance(best)?item:best,null);
  const pinnedPhoto=centeredPinnedPhoto(available,pinnedPhotoId,middle);
  if(pinnedPhoto)return pinnedPhoto;
  const nextPin=pinTrail && available.find(h=>h.key==='pin:open');
  if(nextPin)return nextPin;
  const body=nearest(available.filter(h=>h.wholeMessage));
  if(body)return body;
  const local=available.filter(h=>!h.toolbar && (h.messageId===messageId || h.ownerId===messageId));
  const media=nearest(local.filter(h=>h.mediaTarget));
  const file=nearest(local.filter(h=>h.fileRow));
  if(file && distance(file)===0)return file;
  if(media && !local.some(h=>!h.mediaTarget && !h.gifPlayback && distance(h)===0))return media;
  return nearest(local) || nearest(available.filter(h=>!h.toolbar)) ||
    available.find(h=>h.key==='compose') || available[0];
}

export function scrollForTarget(target, top, viewport, height) {
  if (target?.y == null) return top;
  // Keep the filename visible when moving between adjacent document reactions.
  if(target.fileBounds && target.fileBounds.h<=viewport-6)target=target.fileBounds;
  const max = Math.max(0, height - viewport);
  if(target.h>=viewport-6 && (target.wholeMessage || target.image || target.key?.startsWith('media:'))){
    const visible=Math.min(top+viewport,target.y+target.h)-Math.max(top,target.y);
    return visible>=16 ? top : Math.max(0,Math.min(max,target.y-3));
  }
  if (target.y < top + 3) return Math.max(0, target.y - 3);
  if (target.y + target.h > top + viewport - 3) return Math.min(max, target.y + target.h - viewport + 3);
  return top;
}

export function visibleChatText(layout,scrollTop) {
  const result=[];
  const contentTop=layout.contentTop ?? headerHeight, viewport=layout.viewport ?? chatHeight;
  const offset=contentTop-scrollTop+Math.max(0,viewport-layout.height);
  const visible=(y,h)=>y<footerTop && y+h>contentTop;
  for(const bubble of layout.bubbles){
    const {message,lines}=bubble,boxY=bubble.y+offset,y=boxY+(bubble.headerSpace || 0);
    if(boxY>=footerTop)break;
    if(!visible(boxY,bubble.height))continue;
    const parts=[];
    for(const control of bubble.controls){
      if(!visible(control.y+offset,control.h))continue;
      if(control.forward)parts.push([control.action.label,control.action.author].filter(Boolean).join(' · '));
      if(control.quote)parts.push(control.quote.author+' · '+control.quote.text);
    }
    const mediaLabels=bubble.controls.filter(c=>c.albumTile && visible(c.y+offset,c.h)).map(c=>c.action.description);
    if(message.albumAuthor && visible(y+5,20))parts.push(message.albumAuthor);
    for(const row of bubble.controls.filter(c=>c.fileRow)){
      const {card,headingHeight,caption}=row.fileRow,top=row.y+offset;
      if(visible(top,headingHeight))parts.push([card.title,card.detail].filter(Boolean).join(' · '));
      caption.forEach((line,i)=>{
        if(visible(top+headingHeight+i*lineHeight,lineHeight))parts.push(line.runs.map(r=>r.style&32?'•••':r.text).join(''));
      });
    }
    let cardY=y+11;
    for(const line of bubble.cardLines || []){
      if(visible(cardY,line.step))parts.push(line.text);
      cardY+=line.step;
    }
    if(message.audio && visible(y+8,26)){
      const round=message.audio.kind==='round';
      const pending=message.out ? (round?'Собеседник ещё не посмотрел':'Собеседник ещё не прослушал')
        : (round?'Ещё не просмотрено':'Ещё не прослушано');
      parts.push([message.audio.title,message.audio.duration,message.audio.unread && t(pending)].filter(Boolean).join(' · '));
    }
    else if(message.visual && visible(y+bubble.mediaOffset+6,bubble.mediaHeight))mediaLabels.push(message.visual.hidden?t('Под спойлером'):t(
      {gif:'GIF',photo:'Фото',filePhoto:'Фото',sticker:'Стикер',round:'Видеокружок',video:'Видео'}[message.visual.kind] || 'Вложение'));
    if(!bubble.mediaOffset)parts.push(...mediaLabels);
    for(const [i,line] of lines.entries()){
      const baseline=message.service?y+18+i*18:y+bubble.textOffset+23+bubble.lineOffsets[i];
      if(!visible(baseline-(message.service?15:19),message.service?18:22))continue;
      const str=bubble.styled ? line.runs.map(run=>run.style&32?'•••':run.text).join('') : line;
      if(str.trim())parts.push(str.trim());
    }
    if(bubble.mediaOffset)parts.push(...mediaLabels);
    if(message.poll){
      const start=y+15+lines.length*lineHeight;
      bubble.pollHeading.forEach((line,i)=>{if(visible(start+i*21,21))parts.push(line);});
      if(visible(start+bubble.pollHeading.length*21,16))parts.push(message.poll.meta);
      for(const c of bubble.controls){
        if(c.pollOption && visible(c.y+offset,c.h))parts.push(c.action.label+(c.action.percent!=null?' '+c.action.percent+'%':''));
      }
    }
    if(parts.length)result.push((message.out?t('Вы')+' · ':'')+parts.join(' '));
  }
  return result;
}

function paintAttachmentIcon(context,reader,kind,path,x,y,size){
  const thumb=path && reader.get({kind:'photo',path}).element;
  context.save();
  if(thumb?.naturalWidth){
    context.beginPath();context.roundRect(x,y,size,size,6);context.clip();
    drawPhoto(context,thumb,x,y,size,size,thumb.naturalWidth,thumb.naturalHeight,true);
  }else{
    rect(context,x+2,y+2,size-4,size-4,kind==='music' || kind==='contact'?size/2-2:8,2);
    context.translate(x+(size-24)/2,y+(size-24)/2);context.lineWidth=1.6;
    context.lineJoin='round';context.lineCap='round';context.strokeStyle=shade(10);
    context.stroke(new Path2D(({file:actionIcons.document,music:actionIcons.music,contact:actionIcons.profile})[kind] || actionIcons.location));
  }
  context.restore();
}

function paintBubble(context, bubble, offset, selectedKey, hits, reader, contentTop) {
  const { message, lines, x, y, width, height, controls } = bubble;
  const selected=selectedKey==='message:'+message.id;
  const boxY = y + offset, screenY = boxY + (bubble.headerSpace || 0);
  if (message.service) {
    context.save();
    const link = controls[0];
    const focused = link && link.key === selectedKey;
    rect(context, x, screenY, width, height, Math.min(13, height / 2), selected || focused ? 3 : 1, focused ? 12 : undefined);
    context.font = font(15);
    context.textAlign = 'center';
    lines.forEach((line, i) => text(context, line, displayWidth / 2, screenY + 18 + i * 18,
      message.pinnedEvent && i === 0 ? 11 : link ? 9 : 6));
    if (link) {
      const mid = screenY + height / 2;
      context.beginPath();
      context.moveTo(x+width-16,mid-4);
      context.lineTo(x+width-12,mid);
      context.lineTo(x+width-16,mid+4);
      context.strokeStyle = shade(focused ? 15 : 8);
      context.lineWidth = 2;
      context.stroke();
      const top = Math.max(contentTop,screenY), bottom = Math.min(footerTop,screenY+height);
      if (bottom > top) hits.push({...link,messageId:message.id,y:top,h:bottom-top,fullyVisible:bottom-top===height});
    }
    context.restore();
    return;
  }
  if (boxY < footerTop && boxY + height > contentTop) {
    if(selected || message.audio || message.quote || message.forwardHeader || !['sticker','round'].includes(message.visual?.kind) || message.highlight){
      rect(context,x+.5,boxY+.5,width-1,height-1,10,selected?2:message.out?1:0,message.highlight?8:message.out?3:2);
    }
    if (message.visual) {
      const y = screenY + bubble.mediaOffset + 6;
      const top = Math.max(contentTop,y), bottom = Math.min(footerTop,y+bubble.mediaHeight);
      if (top < bottom) {
        const mediaWidth=message.audio?.kind==='round'?bubble.mediaHeight:width-16;
        if(!message.card)drawMedia(context,message.visual,reader,x+8,y,mediaWidth,bubble.mediaHeight,!!message.audio);
        const key='media:'+message.id;
        if(key===selectedKey) rect(context,x+9,top+1,mediaWidth-2,bottom-top-2,5,null,10);
        const image=message.visual;
        const label={gif:'Открыть GIF',sticker:'Открыть стикер',round:'Смотреть кружок',video:'Смотреть видео',photo:'Открыть фото',filePhoto:'Открыть фото'}[image.kind];
        const action=message.mediaAction || (image.hidden?{label:t('Показать спойлер'),action:'spoiler',value:message.id}:
          {label:t(label),description:image.fileName,action:'view',value:message.albumId && ['photo','video'].includes(image.kind)
            ? {name:'albumMedia',id:message.id,albumId:message.albumId}
            : {name:'media',mediaPost:message.id,image:image.fullPath?{...image,path:image.fullPath,playing:true,animated:true}:image}});
        hits.push({key,messageId:message.id,mediaTarget:true,x:x+8,y:top,w:mediaWidth,h:bottom-top,fullyVisible:bottom-top===bubble.mediaHeight,action});
      }
    }
    if(message.audio){
      const note=message.audio,round=note.kind==='round',ax=x+(round?128:13);
      const timeRight=x+width-(note.speedAction?66:14);
      context.font=font(13);const timeWidth=context.measureText(note.duration).width;
      context.font=font(16,600);text(context,trimLabel(context,note.title,timeRight-timeWidth-ax-(note.seekAction?32:18)),ax,screenY+(round?25:22),12);
      context.font=font(13);context.textAlign='right';
      if(note.unread){
        const dot=timeRight-(note.seekAction?24:10)-timeWidth;
        rect(context,dot,screenY+(round?17:14),6,6,3,12);
      }
      if(!note.seekAction)text(context,note.duration,timeRight,screenY+(round?25:22),8);
      context.textAlign='left';
      if(!round && note.waveform?.length){
        const gap=3,barWidth=Math.max(2,Math.min(6,Math.floor((width-26)/note.waveform.length)-gap));
        for(const [i,amp] of note.waveform.entries()){
          const h=Math.max(2,Math.round(amp*19/31));
          rect(context,ax+i*(barWidth+gap),screenY+37-h/2,barWidth,h,2,note.progress==null?8:i/note.waveform.length<note.progress?13:3);
        }
      }
    }
    if(message.card){
      paintAttachmentIcon(context,reader,message.card.kind,message.card.thumbnail || message.visual?.thumbnail,x+10,screenY+9,39);
      let top=screenY+11;
      for(const line of bubble.cardLines){
        context.font=font(line.size,line.bold?600:400);
        text(context,line.text,x+55,top+line.size,line.level);
        top+=line.step;
      }
    }
    if(message.albumAuthor){context.font=font(14,600);text(context,trimLabel(context,message.albumAuthor,width-24),x+12,screenY+20,10);}
    context.font=font(19);
    const first = message.articleRows?.length ? 0 : Math.max(0, Math.floor((contentTop - screenY - bubble.textOffset - 21) / lineHeight));
    const last = Math.min(lines.length, Math.ceil((footerTop - screenY - bubble.textOffset) / lineHeight));
    for (let index = first; index < last; index++) {
      const baseline=screenY+bubble.textOffset+23+bubble.lineOffsets[index];
      if(baseline<contentTop)continue;
      if(baseline-20>footerTop)break;
      if(bubble.styled)paintRichLine(context,lines[index],x+14,baseline,(id,left,top,size)=>paintEmoji(context,reader,id,left,top,size));
      else text(context,lines[index],x+14,baseline,15);
    }
    context.font = font(12);
    if(message.poll){
      const poll=message.poll,top=screenY+15+lines.length*lineHeight;
      context.font=font(17,600);
      bubble.pollHeading.forEach((line,i)=>text(context,line,x+13,top+13+i*21,14));
      context.font=font(13);text(context,poll.meta,x+13,top+bubble.pollHeading.length*21+12,7);
      const last=controls.findLast(c=>c.pollOption);
      if(last && bubble.pollSolution?.length){
        context.font=font(14);
        bubble.pollSolution.forEach((line,i)=>text(context,line,x+13,last.y+offset+last.h+17+i*17,10));
      }
      if(poll.total!==null){context.font=font(12);text(context,t('Всего голосов')+' · '+poll.total,x+13,boxY+height-9,6);}
    }
    context.textAlign = 'right';
    if(!message.sponsored){
      const time=(message.edited?t('изм. '):'')+formatDate('time',new Date(message.date*1000));
      text(context,time,x+width-12-(message.receipt?19:0),boxY+height-9,5);
    }
    if(message.receipt)paintReceipt(context,message.receipt,x+width-11,boxY+height-12);
    context.textAlign = 'left';
  }
  for (const control of controls) {
    if(control.mentionParts){
      for(const part of control.mentionParts){
        const y=part.y+offset,top=Math.max(y,contentTop),bottom=Math.min(y+part.h,footerTop);
        if(bottom<=top)continue;
        if(control.key===selectedKey)rect(context,part.x-2,y-1,part.w+4,part.h+1,4,null,11);
        hits.push({key:control.key,action:control.action,messageId:message.id,x:part.x-1,y:top,w:part.w+2,h:bottom-top,fullyVisible:bottom-top===part.h});
      }
      continue;
    }
    const controlY = control.y + offset;
    if (controlY + control.h <= contentTop || controlY >= footerTop) continue;
    if(control.gifPlayback){
      const paused=reader.paused(control.action.value),focused=control.key===selectedKey;
      const cx=control.x+control.w/2,cy=controlY+control.h/2;
      rect(context,cx-13,cy-13,26,26,13,focused?12:0,focused?15:7);
      context.fillStyle=shade(focused?0:14);
      if(paused){
        context.beginPath();context.moveTo(cx-3,cy-6);context.lineTo(cx+6,cy);context.lineTo(cx-3,cy+6);context.fill();
      }else{context.fillRect(cx-5,cy-5,3,10);context.fillRect(cx+2,cy-5,3,10);}
      const top=Math.max(controlY,contentTop),bottom=Math.min(controlY+control.h,footerTop);
      hits.push({...control,messageId:message.id,y:top,h:bottom-top,fullyVisible:bottom-top===control.h,
        action:{...control.action,label:t(paused?'Продолжить GIF':'Приостановить GIF')}});
      continue;
    }
    if(control.adHeader){
      const ad=message.sponsored,accent=ad.accent==null?9:8+(ad.accent%6);
      if(control.key===selectedKey)rect(context,control.x,controlY,control.w,control.h,5,2,10);
      if(message.adPhoto)drawMedia(context,message.adPhoto,reader,control.x+2,controlY+1,28,28,false,true);
      const left=control.x+(message.adPhoto?36:6);
      context.font=font(15,700);text(context,trimLabel(context,adLabel(ad)+' · '+ad.title,control.w-(left-control.x)-8),left,controlY+20,accent);
    }else if(control.forward){
      const {author,label,disabled}=control.action,left=control.x+7;
      if(control.key===selectedKey)rect(context,control.x+.5,controlY+.5,control.w-1,control.h-1,5,2,8);
      context.font=font(13,500);text(context,label,left,controlY+14,8);
      if(author){
        context.font=font(16,600);
        text(context,trimLabel(context,author,control.w-(disabled?14:32)),left,controlY+32,disabled?9:13);
      }
      if(!disabled){context.font=font(16);text(context,'›',control.x+control.w-15,controlY+(author?30:15),10);}
    }else if (control.quote) {
      const focused=selectedKey===control.key, left=control.x+12, available=control.w-20;
      rect(context,control.x+.5,controlY+.5,control.w-1,control.h-1,5,focused?4:2,focused?13:undefined);
      rect(context,control.x+2,controlY+4,3,control.h-8,1,focused?15:9);
      context.font=font(13,700);text(context,trimLabel(context,control.quote.author,available),left,controlY+16,13);
      context.font=font(15);text(context,trimLabel(context,control.quote.text.replace(/\s+/gu,' '),available),left,controlY+33,12);
    } else if(control.fileRow){
      const {card,titles,caption,headingHeight,index,thumbnail}=control.fileRow;
      const left=control.x+50,top=controlY+4;
      if(index){context.fillStyle=shade(2);context.fillRect(left,controlY-1,control.w-55,1);}
      if(selectedKey===control.key)rect(context,control.x+.5,controlY+.5,control.w-1,headingHeight-1,6,2,8);
      if(controlY+headingHeight>contentTop){
        paintAttachmentIcon(context,reader,card.kind,thumbnail,control.x+3,top,39);
        context.font=font(17,600);
        titles.forEach((line,i)=>text(context,line,left,top+16+i*20,14));
        context.font=font(14);text(context,trimLabel(context,card.detail,control.w-55),left,top+16+titles.length*20,8);
        if(['listenAudio','openDocument'].includes(control.action.action)){
          context.font=font(14,600);text(context,control.action.label,left,controlY+headingHeight-5,14);
        }
      }
      caption.forEach((line,i)=>{
        const base=controlY+headingHeight+i*lineHeight+17;
        if(base>=contentTop && base-20<footerTop)paintRichLine(context,line,x+14,base,(id,l,t,s)=>paintEmoji(context,reader,id,l,t,s));
      });
    } else if(control.image){
      drawMedia(context,control.image,reader,control.x,controlY,control.w,control.h,false,control.albumTile);
      if(selectedKey===control.key){
        const x=control.x,y=controlY,w=control.w,h=control.h;
        rect(context,x+1,y+1,w-2,h-2,4,null,0);
        rect(context,x+2,y+2,w-4,h-4,4,null,15);
        rect(context,x+w-24,y+5,18,18,9,0,15);
        context.font=font(14,700);context.textAlign='center';text(context,'↗',x+w-15,y+19,15);context.textAlign='left';
      }
    }else if(control.pollOption){
      const selected=selectedKey===control.key,opt=control.action,cx=control.x+12,cy=controlY+13;
      if(selected)rect(context,control.x+.5,controlY+.5,control.w-1,control.h-1,6,1,8);
      rect(context,cx-7,cy-7,14,14,7,opt.marked?9:0,opt.marked?12:5);
      if(opt.marked){context.font=font(12,700);text(context,'✓',cx-5,cy+4,0);}
      context.font=font(15,500);
      control.lines.forEach((line,i)=>text(context,line,control.x+26,controlY+18+i*18,12));
      const right=control.x+control.w-9;
      if(opt.percent!==null){
        context.font=font(13,600);context.textAlign='right';text(context,(opt.correct?'✓ ':'')+opt.percent+'%',right,controlY+17,10);context.textAlign='left';
        const barWidth=control.w-36,barY=controlY+control.h-5;
        rect(context,control.x+26,barY,barWidth,3,1,2);
        if(opt.percent>0)rect(context,control.x+26,barY,Math.max(2,barWidth*opt.percent/100),3,1,opt.marked?10:5);
      }
    }else if(control.addReaction){
      const focused=selectedKey===control.key;
      if(focused)rect(context,control.x+.5,controlY+.5,control.w-1,control.h-1,10,2,12);
      context.save();context.translate(control.x+4,controlY+3);context.lineWidth=1.7;
      context.strokeStyle=shade(focused?15:selected?9:3);context.lineCap='round';context.lineJoin='round';
      context.stroke(new Path2D('M14 3.5a9 9 0 1 0 6.5 9 M7.5 10v.8 M13 10v.8 M7.5 14q3.2 3.8 6.5 0 M19 2v6 M16 5h6'));
      context.restore();
    }else if(control.chip) {
      const selected=selectedKey===control.key;
      const ink=selected?0:12;
      rect(context,control.x+.5,controlY+.5,control.w-1,control.h-1,10,selected?9:control.chosen?3:1,selected?15:control.chosen?5:2);
      context.font=['audioSpeed','audioSeek'].includes(control.action.action)?font(14,600):reactionFont;
      if(control.customId || control.paid){
        if(control.paid){
          paintPaidReaction(context,control.x+6,controlY+2,ink);
          reader.animate?.();
        }else if(!paintEmoji(context,reader,control.customId,control.x+6,controlY+2,17,{color:shade(ink),previewWhileLoading:true})){
          text(context,control.emojiAlt || '…',control.x+6,controlY+15,ink);
        }
        text(context,control.chipSuffix,control.x+24,controlY+15,ink);
      }else{
        context.textAlign='center';
        text(context,control.action.label,control.x+control.w/2,controlY+15,ink);context.textAlign='left';
      }
    } else pill(context, { ...control, y: controlY }, selectedKey === control.key, 'inline');
    const top = Math.max(controlY, contentTop);
    const bottom = Math.min(controlY + control.h, footerTop);
    hits.push({ ...control, messageId:message.id, mediaTarget:!!control.image || !!control.fileRow && control.action.action==='view',
      fileCardTarget:!!control.fileRow, y: top, h: bottom - top, fullyVisible: bottom - top === control.h });
  }
}

function paintMessageFocus(context,bubble,offset,selectedKey,hits,contentTop){
  const {message,x,width}=bubble,boxY=bubble.y+offset;
  const body=bubbleTarget(bubble),top=Math.max(contentTop,boxY),bottom=Math.min(footerTop,bubble.bottom+offset);
  if(selectedKey===body.key){
    // Outline the visible portion even when a single post is taller than the display.
    rect(context,x-2,top+.5,width+4,Math.max(1,bottom-top-1),7,null,15);
    rect(context,x-4,top+Math.max(0,(bottom-top-18)/2),3,Math.min(18,bottom-top),1,15);
  }
  const hasItems=messageItems(bubble).length>0;
  const label=t(hasItems?'Внутри сообщения':'Действия с сообщением'),hint=message.album?.[0]?.card?.title || message.card?.title || spoilerPreview(message.body,message.rich) || message.service || message.audio?.title;
  const action=message.sponsored ? {label:adLabel(message.sponsored),action:'sponsorOptions',value:adRef(message.sponsored)}
    : {label,description:[label,hint?.replace(/\s+/gu,' ').slice(0,75)].filter(Boolean).join(' · '),action:hasItems?'messageItems':'messageContext',value:message.id};
  hits.push({...body,messageId:message.id,x,y:top,w:width,h:bottom-top,fullyVisible:top===boxY && bottom===bubble.bottom+offset,action});
}

function paintLatest(context,control,focused) {
  const {x,y,w,h,action}=control;
  const right=x+w-1, cy=y+h/2;
  const badge=action.badge;
  const cx=badge?x+17:x+w/2;
  rect(context,cx-14,cy-14,28,28,14,focused?9:0,focused?15:6);
  context.save();
  context.strokeStyle=shade(focused?0:14);
  context.lineWidth=2;context.lineCap='round';context.lineJoin='round';
  context.beginPath();
  context.moveTo(cx,cy-5);context.lineTo(cx,cy+5);
  context.moveTo(cx-4,cy+1);context.lineTo(cx,cy+5);context.lineTo(cx+4,cy+1);
  context.stroke();
  if(badge){
    context.font=font(12,650);
    const width=Math.max(20,Math.ceil(context.measureText(badge).width)+8);
    rect(context,right-width,cy-11,width,20,10,10);
    context.textAlign='center';text(context,badge,right-width/2,cy+3,0);
  }
  context.restore();
}

function paintToolbarIcon(context,{x,y,w,h,action},focused,icon) {
  const cx=x+w/2,cy=y+h/2;
  rect(context,cx-14,cy-14,28,28,14,focused?10:0,focused?15:action.disabled?2:5);
  context.save();
  context.translate(cx-12,cy-12);
  context.lineCap='round';context.lineJoin='round';context.lineWidth=1.9;
  context.strokeStyle=shade(focused?0:action.disabled?4:15);
  context.stroke(new Path2D(actionIcons[icon]));
  context.restore();
}

export function paintChat(context, model, layout, scrollTop, selectedKey, reader, avatar) {
  const hits = [];
  const contentTop=layout.contentTop ?? headerHeight, viewport=layout.viewport ?? chatHeight;
  const offset = contentTop - scrollTop + Math.max(0, viewport - layout.height);
  context.save();
  context.beginPath();
  context.rect(0, contentTop, displayWidth, viewport);
  context.clip();
  if (!layout.bubbles.length) {
    context.font = font(17);
    text(context, model.chat.empty, 18, contentTop + 34, 10);
  }
  for (const bubble of layout.bubbles) {
    const markerY=bubble.y+offset-23;
    if(bubble.message.unreadStart && markerY<footerTop && markerY+20>contentTop){
      context.save();context.fillStyle=shade(1);context.fillRect(0,markerY,displayWidth,19);
      context.font=font(12,600);context.textAlign='center';text(context,t('Непрочитанные сообщения'),displayWidth/2,markerY+14,7);context.restore();
    }
    const dividerY=bubble.y+offset-25-(bubble.message.unreadStart?23:0);
    if(bubble.divider && dividerY<footerTop && dividerY+21>contentTop){
      context.save();context.font=font(13,600);context.textAlign='center';
      const width=context.measureText(bubble.divider).width+22;
      rect(context,(displayWidth-width)/2,dividerY,width,20,10,1);
      text(context,bubble.divider,displayWidth/2,dividerY+14,7);context.restore();
    }
    if (bubble.bottom + offset <= contentTop) continue;
    if (bubble.y + offset >= footerTop) break;
    const sender=bubble.message.senderAvatar;
    if(sender){
      const x=bubble.message.out ? bubble.x+bubble.width+20 : bubble.x-20;
      paintSheetPortrait(context,sender,sender.name,avatar,x,bubble.y+offset+16,14,2);
    }
    paintBubble(context, bubble, offset, selectedKey, hits, reader, contentTop);
    if(!model.chat.itemsOnly && !model.chat.voiceDraft)paintMessageFocus(context,bubble,offset,selectedKey,hits,contentTop);
  }
  const maxScroll = Math.max(0, layout.height - viewport);
  if (maxScroll) {
    const thumb = Math.max(14, Math.round(viewport * viewport / layout.height));
    const top = contentTop + Math.round((viewport - thumb) * scrollTop / maxScroll);
    rect(context, 571, top, 2, thumb, 1, 3);
  }
  context.restore();
  header(context,model.title,model.subtitle,model.chat.savedSources?295:model.chat.pollVotes?410:542,model.identityBadge);
  if(model.chat.pollVotes){
    const action=model.chat.pollVotes,selected=selectedKey==='pollVotes';
    rect(context,431,5,133,30,15,selected?8:1,selected?14:4);
    context.save();context.translate(443,11);context.scale(.7,.7);context.strokeStyle=shade(selected?0:11);context.lineWidth=2;
    context.stroke(new Path2D(actionIcons.pollVotes));context.restore();
    context.save();context.font=font(15,600);context.textAlign='center';text(context,action.label,510,25,selected?0:12);context.restore();
    hits.push({key:'pollVotes',x:431,y:4,w:133,h:32,action,toolbar:true,fullyVisible:true});
  }
  if(model.chat.savedSources){
    for(const control of [{key:'saved:sources',action:model.chat.savedSources,x:323,w:135},{key:'saved:filter',action:model.chat.savedFilter,x:465,w:96}]){
      Object.assign(control,{y:5,h:30});pill(context,control,selectedKey===control.key,'toolbar');
      hits.push({...control,fullyVisible:true,toolbar:true});
    }
  }
  if(model.chat.pinBanner){
    const {label,summary,count,position,open,list}=model.chat.pinBanner;
    const allPins=t('Все закрепы'),top=headerHeight,h=37;
    context.font=font(14,600);
    const listWidth=Math.ceil(context.measureText(allPins).width)+42,listX=displayWidth-listWidth;
    rect(context,0,top,displayWidth,h,0,1);
    if(selectedKey==='pin:open')rect(context,5,top+2,listX-9,h-4,6,3,11);
    if(selectedKey==='pin:list')rect(context,listX+1,top+2,listWidth-5,h-4,6,3,11);
    else rect(context,listX,top+7,1,h-14,0,4);
    const marks=position ? Math.min(count,4) : 1;
    const active=marks>1 ? Math.round((count-position)*(marks-1)/(count-1)) : 0;
    const step=(h-10)/marks;
    for(let i=0;i<marks;i++)rect(context,13,Math.round(top+5+i*step),3,Math.floor(step)-(marks>1?1:0),1,i===active?12:5);
    context.font=font(12,700);text(context,trimLabel(context,label,listX-36),23,top+14,10);
    context.font=font(15);text(context,trimLabel(context,summary,listX-36),23,top+31,14);
    context.save();context.translate(listX+8,top+9);context.strokeStyle=shade(11);context.lineWidth=1.6;
    context.stroke(new Path2D('M2 4h15 M2 9h15 M2 14h10'));context.restore();
    context.font=font(14,600);text(context,allPins,listX+31,top+23,selectedKey==='pin:list'?15:12);
    rect(context,0,top+h-1,displayWidth,1,0,3);
    hits.unshift({key:'pin:open',x:0,y:top,w:listX,h,action:open,fullyVisible:true,toolbar:true},
      {key:'pin:list',x:listX,y:top,w:displayWidth-listX,h,action:list,fullyVisible:true,toolbar:true});
  }
  if(model.chat.botAd){
    const ad=model.chat.botAd,h=43,y=contentTop-h,right=displayWidth-43;
    const photo=adImage(ad,'avatar'),width=right-(photo?44:12)-15;
    rect(context,0,y,displayWidth,h,0,1);
    if(selectedKey==='ad:bar')rect(context,4,y+1,right-8,h-2,5,2,10);
    if(selectedKey==='ad:options')rect(context,right,y+1,41,h-2,5,2,10);
    rect(context,12,y+6,3,h-12,1,ad.accent==null?8:8+ad.accent%6);
    const title=adLabel(ad)+' · '+ad.title, raw=ad.text.replace(/\s+/gu,' ').trim();
    context.font=font(14,700);const line1=trimLabel(context,title,width);text(context,line1,22,y+16,12);
    context.font=font(15);const line2=trimLabel(context,raw,width);text(context,line2,22,y+35,11);
    if(photo)drawMedia(context,photo,reader,right-38,y+5,32,32,false,true);
    context.font=font(18,700);text(context,'⋯',right+8,y+24,10);
    rect(context,0,contentTop-1,displayWidth,1,0,3);
    hits.unshift({key:'ad:bar',x:0,y,w:right,h,toolbar:true,fullyVisible:true,
      exposure:line1===title && line2===raw?{ref:adRef(ad),count:0,visible:[-1]}:null,
      action:{label:title,description:title+' · '+line2,action:'sponsorClick',value:adRef(ad)}},
      {key:'ad:options',x:right,y,w:displayWidth-right,h,toolbar:true,fullyVisible:true,
        action:{label:t('Об объявлении'),action:'sponsorOptions',value:adRef(ad)}});
  }
  context.fillStyle = shade(0);
  context.fillRect(0, footerTop, displayWidth, displayHeight - footerTop);
  context.fillStyle = shade(2);
  context.fillRect(0, footerTop, displayWidth, 1);
  if (model.chat.voiceDraft) {
    hits.length = 0;
    const { duration, recording, status, waveform } = model.chat.voiceDraft;
    rect(context,116,252,329,30,12,1,4);
    if (recording) rect(context,126,264,7,7,4,14);
    context.font=font(13,650);
    text(context,trimLabel(context,status,106),recording?140:126,272,11);
    text(context,duration,250,272,14);
    const pending = waveform.slice(-28);
    for (let i=0;i<28;i++) {
      const level = pending[i] || 0;
      const h = 2 + Math.round(level / 31 * 16);
      rect(context,297+i*5,267-Math.floor(h/2),3,h,1,i<pending.length?12:4);
    }
  }
  for (const control of toolbarControls(model,layout,scrollTop)) {
    if(control.key==='latest')paintLatest(context,control,selectedKey===control.key);
    else if(control.action.action==='record')paintToolbarIcon(context,control,selectedKey===control.key,'voiceReply');
    else if(control.key==='commands')paintToolbarIcon(context,control,selectedKey===control.key,'more');
    else pill(context, control, selectedKey === control.key, control.key === 'compose' ? 'composer' : 'toolbar');
    const selected=control.key==='compose' && hits.find(hit=>hit.messageId && hit.key===selectedKey);
    const fromBanner=control.key==='compose' && selectedKey==='pin:open' && pinnedPhotoTarget(layout,model.chat,scrollTop);
    if(control.key==='compose' && !control.action.disabled && (!selectedKey || selected || fromBanner)){
      let hint=t(!selected ? 'Удержание · панели' : !selected.wholeMessage ? 'Удержание · действия' :
        selected.action.action==='messageItems' ? 'Нажатие · кнопки' : 'Нажатие · действия');
      if(fromBanner)hint='↓ '+t('Фото');
      else if(selected?.mediaTarget && selected.key==='media:'+model.chat.pinnedPhotoId)hint=t('Нажатие')+' · '+selected.action.label;
      else if(!selectedKey && centeredPinnedPhoto(hits,model.chat.pinnedPhotoId,contentTop+viewport/2))hint=t('Нажатие')+' · '+t('Выбрать фото');
      context.save();
      context.font=font(13);
      const hintWidth=context.measureText(hint).width;
      context.font=font(16,650);
      if(context.measureText(control.action.label).width+hintWidth+40<control.w){
        context.font=font(13);context.textAlign='right';
        text(context,hint,control.x+control.w-10,control.y+20,6);
      }
      context.restore();
    }
    hits.push({ ...control, fullyVisible: true, toolbar: true });
  }
  return hits;
}

const actionIcons = {
  quickTour:'M12 6c-3-3-7-3-10-2v14c3-1 7-1 10 2 3-3 7-3 10-2V4c-3-1-7-1-10 2z M12 6v14',
  bioDown:'M12 4v15m-6-6 6 6 6-6',bioUp:'M12 20V5m-6 6 6-6 6 6',
  sharedPhotos:'M3 4h18v16H3z M4 16l5-5 4 4 3-3 5 5 M15 8a1 1 0 1 0 .01 0',
  sharedFiles:'M6 2h8l5 5v15H6z M14 2v6h5 M9 12h7 M9 16h6',
  sharedLinks:'M9 14l6-6 M7 11l-2 2a4 4 0 0 0 6 6l3-3 M10 8l3-3a4 4 0 0 1 6 6l-2 2',
  sharedMusic:'M9 17V5l11-3v13 M9 17a3 3 0 1 1-3-3h3 M20 15a3 3 0 1 1-3-3h3',
  messageItems:'M3 4h18v13H9l-5 4v-4H3z M7 8h10 M7 12h6',
  more:'M5 11a1 1 0 1 0 .01 0z M12 11a1 1 0 1 0 .01 0z M19 11a1 1 0 1 0 .01 0z',
  savedSources:'M4 4h13v16l-6.5-4L4 20z M20 6v15',
  quietHours:'M20 15a9 9 0 0 1-11-12 9 9 0 1 0 11 12z',
  reactionAuthors:'M9 3a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7 M2 21v-2a7 7 0 0 1 14 0v2 M15 4a3 3 0 0 1 0 6 M18 13a5 5 0 0 1 4 5v2',
  savedGifs:'M4 3h16a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M10 8l6 4-6 4z',
  pollVotes:'M2 3v18h20 M6 16V9h3v7z M12 16V4h3v12z M18 16v-5h3v5z',
  catchUp:'M4 4h16v12H9l-5 4z M8 8h8 M8 12h5',
  directoryApp:'M4 4h16v16H4z M4 8h16',
  folder:'M2 6h7l2 2h11v12H2z M2 6V4h7l2 2h9',
  closeApp:'M10 3H4v18h6 M8 12h13m-5-5 5 5-5 5',
  scheduled:'M12 2a10 10 0 1 1-.1 0 M12 6v6l4 3',
  dialogRead:'M3 13l4 4 9-10 M11 15l2 2 9-10',
  dialogUnread:'M3 8l9 6 6-4 M21 13v7H3V6h10 M21 5a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  dialogArchive:'M2 4h20v4H2z M4 8v12h16V8 M12 10v7m-3-3 3 3 3-3',
  dialogUnarchive:'M2 4h20v4H2z M4 8v12h16V8 M12 17v-7m-3 3 3-3 3 3',
  document:'M6 2h8l5 5v15H6z M14 2v6h5 M9 12h7 M9 16h5',
  music:'M9 17V6l11-3v11 M9 9l11-3 M9 17a3.5 2.5 0 1 1-7 0 3.5 2.5 0 1 1 7 0 M20 14a3.5 2.5 0 1 1-7 0 3.5 2.5 0 1 1 7 0',
  location:'M12 22s8-8 8-13a8 8 0 0 0-16 0c0 5 8 13 8 13z M15 9a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  notifications:'M5 16l2-3V9a5 5 0 0 1 10 0v4l2 3v1H5z M10 20q2 2 4 0',
  quickReply:'M13 2 4 14h7l-1 8 10-13h-8z',
  voiceReply:'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 11v1a7 7 0 0 0 14 0v-1 M12 19v3 M8 22h8',
  replyMessage:'M10 5 3 12l7 7v-5c6 0 9 1 12 5-1-8-5-10-12-10z',
  selectQuote:'M9 5C5 7 3 10 3 14v4h6v-6H5 M20 5c-4 2-6 5-6 9v4h6v-6h-4',
  forwardPicker:'M14 5l7 7-7 7v-5c-6 0-9 1-12 5 1-8 5-10 12-10z',
  editSent:'M5 15 16 4l4 4L9 19l-6 2z M14 6l4 4',
  copyMessage:'M8 7h12v14H8z M5 17H3V3h12v2',
  copyMessageLink:'M8 9l3-3a5 5 0 0 1 7 7l-2 2 M16 15l-3 3a5 5 0 0 1-7-7l2-2 M8 16l8-8',
  reactionPicker:'M12 20C9 17 2 13 2 8c0-5 7-7 10-2c3-5 10-3 10 2c0 5-7 9-10 12z',
  pinDialog:'M9 3h9l-2 4v5l3 3H7l3-3V7z M13 15v7',
  confirmDelete:'M4 6h16 M9 6V3h6v3 M6 7l1 14h10l1-14 M10 10v7 M14 10v7',
  selectFromMessage:'M8 12l3 3 6-7 M3 12a9 9 0 1 1 18 0a9 9 0 1 1-18 0',
  digest:'M3 5h18v15H3z M7 9h3v4H7z M13 9h5 M13 12h5 M7 16h11',
  mentions:'M16 17v-9 M16 12a4 4 0 1 0-8 0a4 4 0 1 0 8 0 M16 16q5 3 5-4a9 9 0 1 0-5 8',
  reactions:'M12 20C9 17 2 13 2 8c0-5 7-7 10-2c3-5 10-3 10 2c0 5-7 9-10 12z',
  historySearch:'M15 15l6 6 M18 10a8 8 0 1 1-16 0a8 8 0 1 1 16 0',
  pins:'M9 3h9l-2 4v5l3 3H7l3-3V7z M13 15v7',
  recent:'M3 4h18v13h-9l-6 4v-4H3z M7 8h10 M7 12h7',
  profile: 'M16 10a4 4 0 1 1 -8 0a4 4 0 1 1 8 0 M4 21c0-7 16-7 16 0',
  pickAttachment:'M16 6l-8.5 8.5a3 3 0 0 0 4.2 4.2l8-8a5 5 0 0 0-7.1-7.1L4.2 12a7 7 0 0 0 9.9 9.9l6.8-6.8',
  stickers: 'M5 3h14q2 0 2 2v8l-8 8H5q-2 0-2-2V5q0-2 2-2z M13 21v-6q0-2 2-2h6',
  latest: 'M5 7l7 7 7-7 M5 13l7 7 7-7',
  bots: 'M3 4h18v12H9l-6 5z M7 8h10 M7 12h6',
  closeTopic: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
  reopenTopic: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 7.5-2 M12 14v3',
};

function paintActionIcon(context,action,x,y,size,level){
  const path=actionIcons[action.icon || action.action];
  if(!path)return;
  context.save();context.translate(x,y);context.scale(size/24,size/24);
  context.strokeStyle=shade(level);context.lineWidth=1.8;context.lineJoin='round';context.lineCap='round';
  context.stroke(new Path2D(path));context.restore();
}

function paintSheetPortrait(context,peer,fallback,avatar,x,y,radius,background=4){
  context.save();context.beginPath();context.arc(x,y,radius,0,Math.PI*2);context.clip();
  const picture=peer?.photo && avatar?.(peer);
  if(picture)drawPhoto(context,picture,x-radius,y-radius,2*radius,2*radius);
  else{
    context.fillStyle=shade(background);context.fillRect(x-radius,y-radius,2*radius,2*radius);
    if(peer?.kind==='saved')paintActionIcon(context,{action:'savedSources'},x-10,y-10,20,13);
    else{
      context.font=font(radius<=13?12:radius,600);context.textAlign='center';
      text(context,avatarInitials(peer?.name || fallback) || '/',x,y+4,12);
    }
  }
  context.restore();
}

function paintChatActions(context,{sheet,actions},index,avatar){
  const {hasProfile,primaryCount,parent}=sheet.chatActions;
  const profileCount=hasProfile?1:0,toolsStart=profileCount+primaryCount;
  const last=actions.length-1,close=actions[last];
  const y=primaryCount?38:sheet.count?74:136;
  const hits=[{x:0,y:0,w:displayWidth,h:y,action:close,index:last}];
  rect(context,2,y,572,displayHeight-y+14,16,0,3);
  rect(context,269,y+5,38,3,2,4);
  const headerSelected=hasProfile && index===0;
  if(headerSelected)rect(context,12,y+11,496,36,9,2,7);
  paintSheetPortrait(context,sheet.peer,sheet.title,avatar,35,y+29,15);
  const heading=parent?'# '+sheet.title:sheet.title;
  context.font=font(17,600);text(context,trimLabel(context,heading,422),60,y+27,14);
  const subtitle=parent || (sheet.peer?.username?'@'+sheet.peer.username:hasProfile?actions[0].label:'');
  context.font=font(12);text(context,trimLabel(context,subtitle,422),60,y+42,8);
  if(hasProfile){
    context.font=font(20);text(context,'›',490,y+35,headerSelected?14:6);
    hits.push({x:12,y:y+10,w:498,h:38,index:0,action:actions[0]});
  }
  rect(context,529,y+14,32,29,12,index===last?4:1,index===last?12:4);
  context.font=font(21);context.textAlign='center';text(context,'×',545,y+35,index===last?15:10);context.textAlign='left';
  hits.push({x:520,y:y+9,w:48,h:40,index:last,action:close});

  const primaryY=y+53;
  if(primaryCount)rect(context,12,primaryY,552,50,10,1,3);
  for(let column=0;column<primaryCount;column++){
    const i=profileCount+column,action=actions[i],selected=index===i;
    const w=552/primaryCount,x=12+column*w,cx=x+w/2;
    if(selected)rect(context,x+2,primaryY+2,w-4,46,8,3,10);
    else if(column && index!==i-1)rect(context,x,primaryY+8,1,34,0,3);
    paintActionIcon(context,action,cx-11,primaryY+4,22,selected?15:10);
    context.font=font(14,selected?600:400);context.textAlign='center';context.fillStyle=shade(selected?15:12);
    context.fillText(action.label,cx,primaryY+42,w-10);context.textAlign='left';
    hits.push({x,y:primaryY,w,h:50,index:i,action});
  }

  const withCommands=sheet.count>0,toolsWidth=withCommands?320:552;
  const columns=withCommands?2:3,cellWidth=toolsWidth/columns;
  const bodyY=primaryCount?primaryY+58:y+54;
  const gridY=withCommands?bodyY+16:bodyY+2;
  const bottom=sheet.error?264:281;
  const rows=Math.max(1,Math.ceil((sheet.quickCount-toolsStart)/columns));
  const rowHeight=Math.min(37,Math.floor((bottom-gridY)/rows));
  if(withCommands){
    context.font=font(12,600);text(context,t('Действия'),18,bodyY+9,8);
    rect(context,338,bodyY,1,bottom-bodyY,0,3);
  }
  for(let i=toolsStart;i<sheet.quickCount;i++){
    const action=actions[i],selected=i===index,position=i-toolsStart;
    const col=position%columns,row=Math.floor(position/columns);
    const x=12+col*cellWidth,top=gridY+row*rowHeight,cy=top+rowHeight/2;
    if(selected)rect(context,x+1,top+1,cellWidth-3,rowHeight-2,7,3,9);
    else if(row>0)rect(context,x+8,top,cellWidth-16,1,0,2);
    const ink=action.disabled?4:selected?15:11;
    paintActionIcon(context,action,x+8,cy-9,18,ink);
    context.font=font(14,selected?600:400);context.fillStyle=shade(ink);
    context.fillText(action.label,x+34,cy+5,cellWidth-40);
    hits.push({x,y:top,w:cellWidth,h:rowHeight,index:i,action});
  }
  if(withCommands){
    const shown=Math.min(3,sheet.count),at=index-sheet.quickCount;
    const start=at>=0 && at<sheet.count?Math.max(0,at-shown+1):0;
    context.font=font(12,600);text(context,t(sheet.peer?.kind==='group'?'Команды ботов':'Команды бота'),348,bodyY+9,9);
    if(sheet.count>shown){
      context.textAlign='right';text(context,(start+1)+'–'+(start+shown)+' / '+sheet.count,558,bodyY+9,7);context.textAlign='left';
    }
    const stride=Math.min(37,Math.floor((bottom-gridY)/shown));
    for(let n=start;n<start+shown;n++){
      const i=sheet.quickCount+n,action=actions[i];
      const hit={x:343,y:gridY+(n-start)*stride,w:220,h:stride,index:i,action};
      paintCommand(context,hit,i===index,action.commandPortrait || (sheet.peer?.kind==='bot'?sheet.peer:undefined),avatar);
      hits.push(hit);
    }
  }
  if(sheet.error){context.font=font(12);text(context,t('Не удалось загрузить команды'),18,279,8);}
  return hits;
}

export function paintChatSheet(context, model, index, layout, top, reader, avatar) {
  const sheet = model.sheet;
  if(sheet.home){
    if(sheet.page.directory)paintDirectory(context,sheet.page,homeFocusIndex(sheet.page,sheet.home),avatar,reader);
    else paintMenu(context,sheet.page,homeFocusIndex(sheet.page,sheet.home),reader);
  }else if(sheet.directory){
    const row=sheet.directory.actions.findIndex(action=>action.chat?.id===sheet.focusId);
    paintDirectory(context,sheet.directory,row,avatar,reader);
  }else{
    context.save();
    // Leave a strip of the conversation above the sheet's own peer header.
    if(sheet.chatActions)context.translate(0,-headerHeight);
    paintChat(context,{title:sheet.chatTitle || sheet.title,chat:sheet.background},layout,top,null,reader,avatar);
    context.restore();
  }
  context.fillStyle = 'rgba(0,0,0,.72)'; context.fillRect(0,0,displayWidth,displayHeight);
  if(sheet.keyboardRows)return paintReplyKeyboard(context,model,index);
  if(sheet.chatActions)return paintChatActions(context,model,index,avatar);
  const columns=sheet.quickCount>5 ? Math.max(4,Math.ceil(sheet.quickCount/2)) : sheet.quickCount;
  const twoRows=sheet.quickCount>columns;
  const extraHeight=twoRows ? 48 : 0;
  const h = 119+extraHeight;
  const y = displayHeight - h;
  rect(context, 0, y, displayWidth, h + 12, 15, 0, 2);
  rect(context, 266, y + 5, 44, 3, 2, 3);
  context.font = font(17, 600); text(context, trimLabel(context, sheet.title, 485), 17, y + 30, 13);
  const last = model.actions.length - 1, close = model.actions[last];
  if (index === last) rect(context,529,y+9,33,26,7,null,7);
  context.font = font(22); text(context,'×',539,y+30,8);
  const hits = [{x:0,y:0,w:576,h:y,action:close,index:last},{x:521,y:y+4,w:50,h:35,action:close,index:last}];
  const w = Math.floor(548 / Math.max(1,columns));
  let focusedLabel;
  for (const [i, action] of model.actions.slice(0,sheet.quickCount).entries()) {
    const rowOffset=Math.floor(i/columns)*48;
    const x=14+(i%columns)*w, cx=x+w/2, rowY=y+rowOffset;
    const selected=i===index;
    const available=w-8;
    const label=action.shortLabel || action.label;
    let labelSize=13;
    // Keep line breaks and icon positions stable as focus moves between tiles.
    context.font=font(labelSize);
    if(context.measureText(label).width>available){
      labelSize=12;
      context.font=font(labelSize);
    }
    let lines=[label];
    if(/\s/u.test(label) && context.measureText(label).width>available){
      const wrapped=wrap(context,label,available);
      lines=wrapped.length===2?wrapped:[trimLabel(context,label,available)];
    }
    if(selected && lines.join(' ')!==action.label)focusedLabel=action.label;
    if(selected)rect(context,x+2,rowY+38,w-4,47,9,null,5);
    const paired=lines.length===2;
    const size=paired?19:24,iconTop=rowY+(paired?39:48);
    paintActionIcon(context,action,cx-size/2,iconTop,size,selected?14:7);
    context.font=font(labelSize,selected?600:400);
    context.textAlign='center';
    context.fillStyle=shade(selected?13:7);
    lines.forEach((line,n)=>context.fillText(line,cx,rowY+(paired?70+13*n:81),available));
    context.textAlign='left';
    hits.push({x,y:y+37+rowOffset,w,h:48,action,index:i});
  }
  if(sheet.status) {
    context.font=font(12);text(context,sheet.status,17,279,7);
  } else if(focusedLabel){
    context.font=font(14);text(context,trimLabel(context,focusedLabel,540),17,279,12);
  }
  return hits;
}

function paintReplyKeyboard(context,model,index) {
  const {keyboardRows,caption,title}=model.sheet;
  const maxRows=4, stride=38, visible=Math.min(maxRows,keyboardRows.length);
  const close=model.actions.length-1, y=displayHeight-48-visible*stride;
  rect(context,0,y,displayWidth,displayHeight-y+12,12,0,3);
  rect(context,266,y+5,44,3,2,4);
  context.font=font(15,600);
  text(context,trimLabel(context,[title,caption].filter(Boolean).join(' · '),487),14,y+30,12);
  if(index===close)rect(context,521,y+9,42,26,7,null,9);
  context.font=font(17);text(context,'⌄',536,y+26,10);
  const hits=[{x:0,y:0,w:displayWidth,h:y,action:model.actions[close],index:close},
    {x:515,y:y+4,w:56,h:38,action:model.actions[close],index:close}];
  let offset=0;
  const starts=keyboardRows.map(n=>{const start=offset;offset+=n;return start;});
  const selected=starts.findLastIndex(start=>start<=index);
  const first=Math.max(0,Math.min(selected-2,keyboardRows.length-visible));
  for(let row=first;row<first+visible;row++){
    const count=keyboardRows[row], cell=551/count;
    for(let col=0;col<count;col++){
      const n=starts[row]+col,hit={x:12+Math.round(col*cell),y:y+39+(row-first)*stride,
        w:Math.round((col+1)*cell)-Math.round(col*cell)-4,h:34,action:model.actions[n],index:n};
      pill(context,hit,n===index,'inline');hits.push(hit);
    }
  }
  if(visible<keyboardRows.length){
    const track=visible*stride,scale=track/keyboardRows.length;
    rect(context,568,y+39+Math.round(first*scale),3,Math.round(visible*scale),1,7);
  }
  return hits;
}

export function homeFocusIndex(page,focus) {
  const index=page.actions.findIndex(a=>a.action===focus.action && a.value===focus.value);
  return index<0 ? Math.max(0,Math.min(focus.index,page.actions.length-1)) : index;
}

function paintCommand(context,hit,selected,portrait,avatar) {
  const {action,x,y,w,h}=hit;
  const cy=y+h/2, radius=Math.min(13,Math.floor(h/2)-2);
  if(selected)rect(context,x,y,w,h,7,3);
  else rect(context,x+40,y+h-1,w-45,1,0,2);
  const cx=x+radius+6;
  paintSheetPortrait(context,portrait,action.commandBot || '/',avatar,cx,cy,radius,selected?6:3);
  const left=cx+radius+9,right=x+w-9;
  let width=right-left;
  if(action.commandBot){
    context.font=font(13);context.textAlign='right';
    const handle=trimLabel(context,'@'+action.commandBot,width*0.58);
    text(context,handle,right,cy-1,selected?11:8);
    width-=context.measureText(handle).width+12;
  }
  context.textAlign='left';context.font=font(15,600);
  text(context,trimLabel(context,action.label.split('@')[0],width),left,cy-1,selected?15:12);
  context.font=font(12);text(context,trimLabel(context,action.commandDescription || '',right-left),left,cy+12,selected?11:8);
}

function composerColumns(context, row, fontSize) {
  const gap = 5;
  const available = 552 - gap * (row.length - 1);
  const equal = available / row.length;
  let widths = row.map(() => equal);
  if (row.some(key => key.action === 'submit')) {
    // Size the action row once for either focus state. Letter groups keep equal columns.
    context.font = font(fontSize, 600);
    const needed = row.map(key => Math.ceil(context.measureText(key.label).width) + (key.icon?26:8));
    const spare = available - needed.reduce((sum, width) => sum + width, 0);
    if (spare >= 0 && needed.some(width => width > equal)) {
      widths = needed.map(width => width + spare / row.length);
    }
  }
  let left = 12;
  return widths.map(width => {
    const x = Math.round(left);
    left += width + gap;
    return {x, w: Math.round(left) - gap - x};
  });
}

function paintComposer(context,model,focusedIndex,reader,avatar) {
  const {recipient, draft, cursor} = model.composer;
  context.fillStyle=shade(0);context.fillRect(0,0,displayWidth,displayHeight);
  context.font=font(16,600);
  text(context,trimLabel(context,recipient || model.title,380),14,23,12);
  const key=model.actions[focusedIndex];
  const hint=model.composer.hint || (model.composer.selectionText && '✎ '+model.composer.selectionText) ||
    (!key?.disabled && key?.holdHint) || (recipient && (model.composer.fieldHost || t('Сообщение')));
  if (hint) {
    context.font=font(12);context.textAlign='right';
    text(context,trimLabel(context,hint,174),560,22,7);context.textAlign='left';
  }
  context.font=font(17);
  const measure=value=>context.measureText(value).width;
  const review=model.composer.section==='dictationReview';
  const composing=model.composer.section==='compose';
  const checks=review ? model.actions.filter(action=>action.action==='reviewWord') : [];
  const selected=review && model.actions[focusedIndex];
  const readAt=selected?.action==='reviewWord' ? selected.value.start : cursor;
  const rows=model.rows;
  const composeLines=Math.max(2,Math.min(4,Math.floor((242-rows.length*35)/23)));
  const visible=draftViewport(draft,readAt,521,measure,review?6:composing?composeLines:2);
  // Give the extra suggestion row space while a short draft fits on one line.
  const compact=visible.length===1 && rows.length>=8 && rows.some(row=>row.some(key=>key.action==='completePhrase' || key.action==='completeWord'));
  const draftHeight=review?Math.max(51,visible.length*23+14):composing?composeLines*23+14:compact?38:60;
  rect(context,12,32,552,draftHeight,11,0,3);
  if (!draft) text(context,trimLabel(context,model.composer.placeholder || t(model.composer.fieldHost?'Ввести текст':'Сообщение…'),510),30,63,5);
  visible.forEach((line,i)=>{
    const y=draft ? 56+i*23 : 63;
    const from=Math.max(line.start,cursor),to=Math.min(line.end,cursor+model.composer.selectionText.length);
    if(to>from){
      const x=24+measure(draft.slice(line.start,from));
      rect(context,x,y-16,measure(draft.slice(from,to))+2,20,2,4);
    }
    const ranges=(model.composer.customEmoji || []).filter(r=>r.offset>=line.start && r.offset+r.length<=line.end);
    let written=line.start;
    for(const r of ranges){
      text(context,draft.slice(written,r.offset),24+measure(draft.slice(line.start,written)),y,12);
      const glyph=draft.slice(r.offset,r.offset+r.length),left=24+measure(draft.slice(line.start,r.offset)),size=Math.min(19,measure(glyph));
      if(!paintEmoji(context,reader,r.documentId,left,y-size+3,size))text(context,glyph,left,y,12);
      written=r.offset+r.length;
    }
    text(context,draft.slice(written,line.end),24+measure(draft.slice(line.start,written)),y,12);
    if(!review && line.caret)rect(context,24+measure(draft.slice(line.start,cursor)),y-15,2,19,1,9);
    for(const check of checks){
      const start=Math.max(line.start,check.value.start),end=Math.min(line.end,check.value.end);
      if(start>=end)continue;
      const x=24+measure(draft.slice(line.start,start));
      rect(context,x,y+3,measure(draft.slice(start,end)),check===selected?2:1,0,check===selected?14:8);
    }
  });
  const keysTop=review?186:composing?draftHeight+39:compact?77:99;
  const rowHeight=Math.min(42, Math.floor((282-keysTop)/rows.length));
  const keyHeight=rowHeight-4, keyFontSize=Math.min(16,keyHeight-7);
  let index=0;
  return rows.flatMap((row,r)=>composerColumns(context,row,keyFontSize).map(({x,w},c)=>{
    const action=row[c],y=action.action==='reviewWord'?Math.min(keysTop,draftHeight+39):keysTop+r*rowHeight;
    const key={action,index:index++,x,y,w,h:keyHeight};
    const focused=key.index===focusedIndex;
    if(action.action==='completeCommand' && model.composer.section==='botCommands'){
      paintCommand(context,key,focused,action.commandPortrait,avatar);return key;
    }
    const secondary=['alphabet','case','erase','section','back','group'].includes(action.action) && !Number.isInteger(action.value);
    const prominent=action.action==='submit' && !action.disabled;
    rect(context,x,y,key.w,key.h,6,focused?8:prominent?3:secondary?0:1,focused?9:secondary?2:3);
    const iconSize=action.icon?Math.min(16,key.h-4):0;
    const labelWidth=key.w-(action.action==='completePhrase'?33:8)-(iconSize?iconSize+3:0);
    context.font=font(keyFontSize,focused||prominent?600:400);
    // The highlight already shows focus. Keep the regular face if bold would hide more text.
    if(focused && !prominent && context.measureText(action.label).width>labelWidth)
      context.font=font(keyFontSize);
    const label=trimLabel(context,action.label,labelWidth);
    if(action.action==='completePhrase'){
      const cy=Math.round(y+key.h/2),ink=focused?0:12;
      context.strokeStyle=shade(ink);context.lineWidth=1.5;context.beginPath();
      context.moveTo(x+10,cy-5);context.lineTo(x+18,cy-5);context.lineTo(x+18,cy+5);
      context.lineTo(x+14,cy+2);context.lineTo(x+10,cy+5);context.closePath();context.stroke();
      context.textAlign='left';
      text(context,label,x+25,cy+5,ink);
      return key;
    }
    const ink=action.disabled?3:focused?0:12;
    if(iconSize){
      const left=x+(key.w-iconSize-3-context.measureText(label).width)/2;
      paintActionIcon(context,action,left,y+(key.h-iconSize)/2,iconSize,ink);
    }
    context.textAlign='center';
    text(context,label,x+(key.w+(iconSize?iconSize+3:0))/2,y+key.h/2+5,ink);
    context.textAlign='left';return key;
  }));
}

function paintWordPicker(context, model, focused) {
  header(context, model.title);
  context.font = font(20);
  const lines = [[]];
  let x = 18, offset = 0, currentLine = 0;
  const right = displayWidth - 18;
  const newline = () => { lines.push([]); x = 18; };
  function append(value, index) {
    for (const token of value.match(/\n|[^\S\n]+|[^\s]+/gu) || []) {
      if (token === '\n') { newline(); continue; }
      const label = trimLabel(context, token, right - 20);
      const width = context.measureText(label).width;
      if (x + width > right && x > 18) newline();
      if (x === 18 && !label.trim()) continue;
      if (index === focused) currentLine = lines.length - 1;
      lines.at(-1).push({ label, x, w:width, index });
      x += width;
    }
  }
  for (const [index, action] of model.actions.entries()) {
    if (action.action !== 'word' && action.action !== 'quoteWord') continue;
    const {start, end} = action.value;
    append(model.wordPicker.slice(offset, start));
    append(model.wordPicker.slice(start, end), index);
    offset = end;
  }
  append(model.wordPicker.slice(offset));
  const backIndex = model.actions.length - 1;
  const first = Math.min(Math.max(0, lines.length - 5), Math.max(0, (focused === backIndex ? lines.length : currentLine) - 2));
  const hits = [];
  const anchor = model.rangeAnchor;
  const edge = model.actions[focused]?.value;
  for (const [row, runs] of lines.slice(first, first + 5).entries()) {
    const y = 58 + row * 34;
    if(anchor && edge){
      const from=Math.min(anchor.start,edge.start),to=Math.max(anchor.end,edge.end);
      const selected=runs.filter(run=>{
        const range=model.actions[run.index]?.value;
        return range && range.start>=from && range.end<=to;
      });
      if(selected.length){
        const left=selected[0].x,last=selected.at(-1);
        rect(context,left-2,y-2,last.x+last.w-left+4,27,4,3);
      }
    }
    for (const run of runs) {
      const active = run.index !== undefined && run.index === focused;
      if (active) rect(context, run.x - 2, y - 3, run.w + 4, 29, 5, 8);
      text(context, run.label, run.x, y + 18, active ? 0 : 12);
      if (run.index !== undefined) hits.push({ action:model.actions[run.index], index:run.index, x:run.x-2, y:y-3, w:run.w+4, h:29 });
    }
  }
  const back = { action:model.actions[backIndex], index:backIndex, x:14, y:247, w:119, h:31 };
  pill(context,back,focused === backIndex,'inline');
  hits.push(back);
  return hits;
}

function paintAttachment(context,model,focused){
  const panel=model.uploadPanel,hits=[];
  header(context,model.title,model.subtitle,460);
  function button(action,x,y,w,h,variant='toolbar'){
    const index=model.actions.indexOf(action),hit={action,index,x,y,w,h};
    pill(context,hit,index===focused,variant);hits.push(hit);
  }
  button(model.actions.find(a=>a.action==='back'),465,5,101,29);
  if(panel.reply){
    rect(context,14,46,3,19,1,11);
    context.font=font(15,600);text(context,trimLabel(context,'↳ '+panel.reply,535),23,61,10);
  }
  if(panel.picking){
    context.font=font(21,600);
    wrap(context,model.body,498).forEach((line,i)=>text(context,line,25,129+i*28,13));
    return hits;
  }
  const rowY=panel.reply?71:49,side=panel.reply?42:59;
  rect(context,14,rowY,side,side,8,1,3);
  if(panel.thumbnail){
    context.save();context.beginPath();context.roundRect(14,rowY,side,side,8);context.clip();
    drawPhoto(context,panel.thumbnail,14,rowY,side,side);context.restore();
  }else{
    context.save();context.translate(14+(side-24)/2,rowY+(side-24)/2);context.strokeStyle=shade(10);context.lineWidth=1.8;
    context.stroke(new Path2D(actionIcons.document));context.restore();
  }
  const textX=14+side+12;
  context.font=font(19,600);text(context,trimLabel(context,model.body,(panel.many?460:562)-textX),textX,panel.reply?89:76,14);
  context.font=font(14);text(context,[panel.detail,panel.asFile && t('Без сжатия')].filter(Boolean).join(' · '),textX,panel.reply?109:100,8);
  for(const action of model.actions){
    if(action.action==='attachmentStep'){
      button(action,action.value<0?470:520,panel.reply?73:56,42,39);
    }else if(action.action==='attachmentMode'){
      const x=action.value?292:14;
      button(action,x,120,270,35);
      if(action.checked)rect(context,x+24,152,222,2,1,14);
    }else if(action.action==='attachmentSpoiler'){
      button(action,389,168,173,37);
      if(action.checked)rect(context,411,201,128,2,1,14);
    }else if(action.action==='editor'){
      button(action,14,168,panel.asFile?548:367,37,'composer');
      if(panel.caption){context.font=font(14);text(context,trimLabel(context,panel.caption,panel.asFile?540:346),18,229,9);}
    }else if(action.action==='attachmentCaptionPosition'){
      button(action,374,209,188,30);
    }else if(action.action==='sendAttachment'){
      button(action,14,244,548,35);
    }
  }
  return hits.sort((a,b)=>a.index-b.index);
}

function paintDocument(context,model,index){
  const doc=model.readerPage,pdf=doc.kind==='pdf',page=doc.count?doc.page+' / '+doc.count:pdf?'PDF':'TXT';
  const {width,height}=readerFrame,left=12,top=43;
  context.save();
  context.strokeStyle=shade(12);context.lineWidth=1.5;
  context.beginPath();context.moveTo(14,9);context.lineTo(25,9);context.lineTo(31,15);
  context.lineTo(31,30);context.lineTo(14,30);context.closePath();context.stroke();
  context.beginPath();context.moveTo(24,9);context.lineTo(24,16);context.lineTo(31,16);context.stroke();
  context.font=font(15,600);const countWidth=context.measureText(page).width;
  context.textAlign='right';text(context,page,561,26,11);
  context.textAlign='left';context.font=font(19,700);
  text(context,trimLabel(context,model.title,504-countWidth),43,27);
  rect(context,0,38,displayWidth,1,0,4);
  if(doc.tools){
    context.font=font(16,600);text(context,t('Параметры чтения'),15,69,12);
    const hits=model.actions.map((action,i)=>({index:i,action,x:12+(i%2)*279,y:82+Math.floor(i/2)*46,w:273,h:39}));
    hits.forEach(hit=>pill(context,hit,hit.index===index,'toolbar'));
    context.restore();return hits;
  }
  context.save();context.beginPath();context.rect(left,top,width,height);context.clip();
  let position=0;
  if(doc.canvas){
    const {w,h,maxY}=documentBounds(doc.canvas,doc.zoom);
    const y=top+Math.max(0,Math.floor((height-h)/2))-doc.y;
    context.drawImage(doc.canvas,left-doc.x,y,w,h);
    if(!doc.original){
      context.globalCompositeOperation='difference';context.fillStyle='white';context.fillRect(left,y,width,h);
    }
    position=maxY?doc.y/maxY:0;
  }else if(model.body){
    context.font=font(18,600);text(context,trimLabel(context,model.body,width-16),left+8,138,13);
  }else{
    context.font='19px monospace';
    (doc.rows || []).forEach((line,i)=>text(context,line,left,top+18+i*23,14));
  }
  context.restore();
  rect(context,0,252,displayWidth,1,0,3);
  if(doc.count)rect(context,0,252,Math.max(3,Math.round(displayWidth*(doc.page-1+position)/doc.count)),1,0,9);
  context.font=font(15,600);
  if(doc.status==='ready' || doc.status==='error' && doc.count>1)
    text(context,doc.hint+(doc.canvas?'  ·  '+Math.round(doc.zoom*100)+'%':''),13,277,11);
  const hit={x:369,y:257,w:195,h:27,index:0,action:model.actions[0]};
  pill(context,hit,true,'toolbar');
  context.restore();return [hit];
}

function paintQuickTour(context,model,index){
  const {tour,actions}=model,hits=[];
  const hit=(value,x,y,w,h)=>{
    const i=actions.findIndex(a=>a.value===value);
    const box={x,y,w,h,index:i,action:actions[i]};
    hits.push(box);
    return box;
  };
  const focused=box=>box.index===index;
  const button=(value,x,y,w,h)=>{
    const box=hit(value,x,y,w,h);pill(context,box,focused(box));return box;
  };
  const centered=(label,x,y,level)=>{
    context.save();context.textAlign='center';text(context,label,x,y,level);context.restore();
  };
  const tiles=(items,y,h)=>{
    const width=Math.floor(544/items.length);
    items.forEach((a,i)=>{
      const x=16+i*width,box=hit(a.value,x,y,width-4,h),active=focused(box);
      rect(context,x,y,box.w,h,9,active?3:0,active?15:3);
      const size=h<50?17:24;
      paintActionIcon(context,a,x+(box.w-size)/2,y+(h<50?4:8),size,active?15:10);
      context.font=font(h<50?14:15,600);centered(a.label,x+box.w/2,y+h-(h<50?5:9),active?15:11);
    });
  };
  const bubble=(label,out,box,y,selected=false)=>{
    context.font=font(16,600);
    const w=Math.ceil(context.measureText(label).width)+30,x=out?551-w:25;
    rect(context,x,y,w,32,9,selected?4:out?2:0,selected?15:5);
    text(context,label,x+15,y+21,15);
    if(box)Object.assign(box,{x,y,w,h:32});
  };
  context.save();
  paintActionIcon(context,{action:'quickTour'},15,10,20,12);
  context.font=font(18,650);text(context,model.title,43,26);
  if(tour.step){
    context.font=font(15,600);text(context,tour.step+' / '+tour.total,218,25,11);
    for(let i=0;i<tour.total;i++)rect(context,268+i*16,18,12,3,1,i<tour.step?13:3);
  }
  button('skip',441,5,121,31);
  rect(context,0,40,576,1,0,3);
  const samples=actions.filter(a=>!['skip','back','next'].includes(a.value));
  if(tour.scene==='welcome'){
    for(const [i,[icon,label]] of [['bots','Чаты'],['voiceReply','Голосовое сообщение'],['historySearch','Поиск']].entries()){
      const x=96+i*192;
      paintActionIcon(context,{action:icon},x-15,56,30,13);
      context.font=font(15,600);centered(t(label),x,111,11);
    }
  }else if(tour.scene==='chats'){
    samples.forEach((a,i)=>{
      const y=46+i*47,box=hit(a.value,14,y,548,42);
      if(focused(box))rect(context,box.x,y,box.w,box.h,8,3,12);
      paintSheetPortrait(context,null,a.label,null,39,y+21,15,5);
      context.font=font(17,600);text(context,a.label,65,y+27,focused(box)?15:10);
    });
  }else if(tour.scene==='read'){
    if(!tour.detail)hit('select',15,48,546,91);
    tour.messages.forEach((label,i)=>{
      const id=tour.offset+i,box=tour.detail && hit('message'+id,0,0,0,0);
      bubble(label,id!==1,box,54+i*43,!!box && focused(box));
    });
  }else if(tour.scene==='actions'){
    const box=hit('context',0,0,0,0);
    bubble(tour.message,false,box,64,focused(box));
    if(tour.reaction){
      rect(context,25,100,49,25,12,5);
      context.font=reactionFont;centered(tour.reaction+' 1',50,118,15);
    }
  }else if(tour.scene==='sheet' || tour.scene==='emoji'){
    context.font=font(14,600);text(context,tour.message,18,61,10);
    if(tour.scene==='sheet')tiles(samples,71,64);
    else samples.forEach((a,i)=>{
      const x=16+i*166,box=hit(a.value,x,72,155,61);
      rect(context,x,72,155,61,9,focused(box)?3:0,focused(box)?15:4);
      context.font='25px "G2 Emoji", Arial, sans-serif';centered(a.label,x+77,110,15);
    });
  }else if(tour.scene==='compose'){
    context.font=font(15,600);text(context,tour.detail==='reply'?'↳ '+tour.message:tour.team,18,64,11);
    const bar=tour.detail?null:hit('bar',14,79,548,53);
    if(bar && focused(bar))rect(context,14,79,548,53,9,null,6);
    const write=bar?{x:19,y:85,w:417,h:41,action:{label:t('Написать…')}}:hit('write',19,85,417,41);
    pill(context,write,!bar && focused(write),'composer');
    for(const [i,[key,icon]] of [['voice','voiceReply'],['more','more']].entries()){
      const x=440+i*61,box=bar?{x,y:84,w:58,h:42,action:{}}:hit(key,x,84,58,42);
      paintToolbarIcon(context,box,!bar && focused(box),icon);
    }
  }else if(tour.scene==='menu'){
    const toolRow=(box,label)=>{
      if(focused(box))rect(context,box.x,box.y,box.w,box.h,6,3,15);
      paintActionIcon(context,box.action,box.x+6,box.y+4,18,11);
      context.font=font(15,600);text(context,label || box.action.label,box.x+32,box.y+18,focused(box)?15:11);
    };
    toolRow(hit('profile',15,43,546,26),tour.team+'  ›');
    tiles(samples.filter(a=>!['profile','digest'].includes(a.value)),71,42);
    toolRow(hit('digest',16,116,258,25));
  }
  rect(context,1,145,574,154,12,0,5);
  rect(context,269,149,38,2,1,5);
  context.font=font(20,650);text(context,model.subtitle,16,177);
  context.font=font(16);wrap(context,model.body,542).forEach((line,i)=>text(context,line,17,200+i*19,12));
  if(tour.step)button('back',14,247,126,34);
  button('next',tour.step?150:14,247,tour.step?412:548,34);
  context.restore();
  return hits;
}

export function paintMenu(context,model,focusedIndex,reader,avatar,lastFocusedEmoji) {
  if(model.tour)return paintQuickTour(context,model,focusedIndex);
  if(model.readerPage)return paintDocument(context,model,focusedIndex);
  if(model.seekPanel){
    const {at,duration,waveform}=model.seekPanel;
    header(context,model.title,model.subtitle);
    context.textAlign='center';context.font=font(34,600);
    text(context,model.body,displayWidth/2,102,15);
    const x=26,w=displayWidth-2*x,y=157,marker=x+w*at/duration;
    if(waveform?.length){
      const width=w/waveform.length;
      for(const [i,amp] of waveform.entries()){
        const h=Math.max(3,amp*44/31);
        rect(context,x+i*width,y-h/2,Math.max(1,width-2),h,1,x+i*width<=marker?10:4);
      }
    }else{
      rect(context,x,y-1,w,3,1,4);
      if(marker>x)rect(context,x,y-1,marker-x,3,1,11);
    }
    rect(context,marker-3,y-28,6,56,3,15);
    context.font=font(16);text(context,t('Свайпом выбери момент'),displayWidth/2,220,9);
    context.textAlign='left';
    return bottomButtons(context,model.actions,focusedIndex);
  }
  if(model.deletePanel){
    const {details,scope,previews,more}=model.deletePanel;
    header(context,model.title);
    context.font=font(17,600);text(context,trimLabel(context,model.subtitle,542),17,68,13);
    const summary=[details,scope].filter(Boolean).join(' · ');
    context.font=font(16);const lines=wrap(context,summary,540);
    lines.slice(0,2).forEach((line,i)=>text(context,line,17,98+21*i,10));
    const y=lines.length>1?135:117;
    if(previews.length){
      rect(context,15,y,546,previews.length===1?58:80,9,1,3);
      rect(context,25,y+10,2,previews.length===1?37:57,1,9);
      context.font=font(16);
      if(previews.length===1)wrap(context,previews[0],510).slice(0,2).forEach((line,i)=>text(context,line,37,y+25+i*20,13));
      else previews.forEach((line,i)=>text(context,trimLabel(context,line,508),37,y+28+i*29,13));
      if(more){context.font=font(13);text(context,'+'+more,21,y+98,8);}
    }
    const gap=7,width=(546-gap*(model.actions.length-1))/model.actions.length;
    return model.actions.map((action,index)=>{
      const hit={x:15+index*(width+gap),y:243,w:width,h:36,index,action};
      pill(context,hit,index===focusedIndex,'toolbar');return hit;
    });
  }
  if(model.forwardPreview){
    const preview=model.forwardPreview,hits=[];
    header(context,model.title,undefined,421);
    context.font=font(17,600);
    text(context,trimLabel(context,preview.chat,545),16,65,13);
    if(preview.topic){
      context.font=font(15,500);text(context,trimLabel(context,'# '+preview.topic,545),16,85,9);
    }
    const top=preview.topic?95:76;
    rect(context,14,top,548,180-top,10,2,4);
    rect(context,25,top+9,2,162-top,1,9);
    context.font=font(13,600);text(context,trimLabel(context,preview.author || '',409),37,top+22,10);
    context.textAlign='right';text(context,preview.position,546,top+22,8);context.textAlign='left';
    context.font=font(17);
    const lines=wrap(context,preview.text,503),y=top+(preview.author?45:40);
    const capacity=Math.max(1,Math.floor((173-y)/20)+1);
    lines.slice(0,capacity).forEach((line,i)=>text(context,i===capacity-1?trimLabel(context,lines.slice(i).join(' '),503):line,37,y+20*i,14));
    const options=model.actions.filter(a=>a.action==='forwardOption'),width=(548-6*(options.length-1))/options.length;
    for(const [index,action] of model.actions.entries()){
      let hit;
      switch(action.action){
        case 'forwardStep':hit={x:action.value<0?14:84,y:239,w:64,h:39};break;
        case 'forwardOption':hit={x:14+options.indexOf(action)*(width+6),y:191,w:width,h:34};break;
        case 'applyForward':{
          const left=model.actions[0].action==='forwardStep'?159:14;
          hit={x:left,y:239,w:562-left,h:39};break;
        }
        case 'back':hit={x:451,y:5,w:113,h:30};break;
      }
      Object.assign(hit,{action,index});
      const visible=action.action==='forwardStep'?{...hit,action:{...action,label:action.value<0?'‹':'›'}}:hit;
      pill(context,visible,index===focusedIndex,'toolbar');hits.push(hit);
    }
    return hits;
  }
  if(model.editConflict){
    const panel=model.editConflict,hits=[];
    header(context,model.title,undefined,412);
    function passage(x,y,label,value,mine){
      rect(context,x,y,486,67,10,mine?2:0,mine?4:3);
      rect(context,x+9,y+11,2,44,1,mine?9:5);
      context.font=font(13,600);text(context,label,x+20,y+19,9);
      context.font=font(17);
      const lines=wrap(context,value || t('Пустая подпись'),450);
      text(context,lines[0] || '',x+20,y+39,14);
      if(lines.length>1)text(context,trimLabel(context,lines.slice(1).join(' '),450),x+20,y+58,14);
    }
    passage(12,48,t('Версия Telegram'),panel.remoteExcerpt ?? panel.remote,false);
    passage(78,121,t('Моя правка'),panel.localExcerpt ?? panel.local,true);
    context.font=font(14);
    wrap(context,panel.hint,544).slice(0,2).forEach((line,i)=>text(context,line,16,211+17*i,9));
    const choices=Math.max(1,model.actions.length-1),w=(546-(choices-1)*8)/choices;
    model.actions.forEach((action,index)=>{
      const hit=action.action==='back'?{x:451,y:5,w:113,h:30}:{x:15+index*(w+8),y:244,w,h:36};
      Object.assign(hit,{action,index});pill(context,hit,index===focusedIndex,'toolbar');hits.push(hit);
    });
    return hits;
  }
  if(model.uploadPanel)return paintAttachment(context,model,focusedIndex);
  if(model.catchUp)return paintCatchUp(context,model,focusedIndex);
  if(model.standardEmoji){
    const hits=[],cols=5,pageSize=15, emojis=model.actions.filter(a=>a.action==='insertEmoji');
    const focused=model.actions[focusedIndex];
    const anchor=focused?.action==='insertEmoji'?focused.value:lastFocusedEmoji;
    const pos=emojis.findIndex(emoji=>emoji.value===anchor);
    const start=Math.floor(Math.max(0,pos)/pageSize)*pageSize;
    header(context,model.title);
    for(const [index,action] of model.actions.entries()){
      const selected=index===focusedIndex;
      if(action.action!=='insertEmoji'){
        const x=action.action==='back'?425:182;
        const hit={x,y:4,w:action.action==='back'?140:232,h:32,index,action};
        pill(context,hit,selected,'toolbar');hits.push(hit);continue;
      }
      const offset=emojis.indexOf(action)-start;
      if(offset<0 || offset>=pageSize)continue;
      const x=9+(offset%cols)*112,y=49+Math.floor(offset/cols)*77;
      const hit={x,y,w:107,h:71,index,action};hits.push(hit);
      if(selected)rect(context,x+.5,y+.5,106,70,9,1,12);
      context.save();context.textAlign='center';context.font='500 35px "G2 Emoji", sans-serif';
      text(context,action.value,x+54,y+37,selected?15:12);
      context.font=font(13,selected?600:400);text(context,trimLabel(context,action.caption,102),x+54,y+59,selected?12:8);
      context.restore();
    }
    return hits;
  }
  if(model.notificationPanel){
    const {name,scope,status,muted}=model.notificationPanel;
    header(context,model.title);
    const hits=[];
    context.save();context.translate(20,57);context.scale(1.5,1.5);context.strokeStyle=shade(muted?6:13);
    context.lineWidth=1.7;context.lineCap='round';context.lineJoin='round';
    context.stroke(new Path2D(actionIcons.notifications));
    if(muted){context.beginPath();context.moveTo(3,3);context.lineTo(21,21);context.stroke();}
    context.restore();
    context.font=font(17,600);text(context,trimLabel(context,name || scope,480),74,73,13);
    context.font=font(15);text(context,scope+' · '+status,74,97,8);
    for(let i=0;i<4;i++){
      const hit={index:i,action:model.actions[i],x:16+(i%2)*276,y:122+Math.floor(i/2)*48,w:268,h:40};
      pill(context,hit,i===focusedIndex,'toolbar');hits.push(hit);
    }
    const back={index:4,action:model.actions[4],x:16,y:242,w:544,h:34};
    pill(context,back,focusedIndex===4,'toolbar');hits.push(back);
    return hits;
  }
  if(model.dictation){
    const {duration,label,error,recording,recipient,waveform=[]}=model.dictation;
    header(context,model.title,recipient);
    context.save();context.textAlign='center';
    context.font=font(42,600);text(context,duration,288,104,recording?14:9);
    context.font=font(16,600);text(context,trimLabel(context,label,530),288,135,9);
    if(recording){
      for(let i=0;i<32;i++){
        const level=waveform.at(i-32) || 0,height=2+level;
        rect(context,193+6*i,174-height/2,4,height,2,level?12:4);
      }
    }
    if(error){
      context.font=font(15);
      wrap(context,error,534).slice(0,3).forEach((line,i)=>text(context,line,288,170+i*19,11));
    }
    context.restore();
    return bottomButtons(context,model.actions,focusedIndex);
  }
  if(model.quietHours){
    const {enabled,start,end}=model.quietHours;
    header(context,model.title,model.body);
    const control=(index,x,y,w,h)=>({index,action:model.actions[index],x,y,w,h});
    const toggle=control(0,14,48,548,43);
    if(focusedIndex===0)rect(context,14.5,48.5,547,42,8,1,8);
    context.font=font(17,600);text(context,toggle.action.label,24,75,12);
    rect(context,506,58,42,22,11,enabled?6:1,enabled?9:5);
    rect(context,enabled?528:509,61,16,16,8,enabled?14:6);
    const hits=[toggle];
    for(const [i,time] of [start,end].entries()){
      const index=i+1,x=14+278*i;
      const hit=control(index,x,100,270,78);
      rect(context,x+.5,100.5,269,77,9,index===focusedIndex?2:0,index===focusedIndex?9:2);
      context.font=font(13);text(context,t(i?'Окончание':'Начало'),x+14,124,7);
      context.font=font(30,600);text(context,time,x+13,160,14);
      hits.push(hit);
    }
    for(const button of [control(3,14,185,548,33),control(4,14,241,269,33),control(5,292,241,270,33)]){
      pill(context,button,button.index===focusedIndex,'toolbar');hits.push(button);
    }
    return hits;
  }
  if(model.clockEditor){
    const {hour,minute,zone,day}=model.clockEditor;
    header(context,model.title,zone);
    context.save();
    context.textAlign='center';
    for(const [index,value] of [hour,minute].entries()){
      const center=149+index*278;
      rect(context,center-130,day?86:63,260,day?65:88,14,1,2);
      context.font=font(day?46:54,600);
      text(context,value,center,day?135:126,14);
    }
    context.font=font(26);text(context,':',288,day?126:112,6);
    if(day){context.font=font(18,600);text(context,trimLabel(context,day,322),288,71,12);}
    context.restore();
    const hits=[];
    function key(index,x,y,w,h){
      const button={index,action:model.actions[index],x,y,w,h};
      pill(context,button,index===focusedIndex,'inline');
      hits.push(button);
    }
    const offset=day?2:0;
    if(day){key(0,19,48,100,31);key(1,457,48,100,31);}
    for(let i=0;i<2;i++)key(offset+i,19+i*133,161,127,35);
    for(let i=0;i<4;i++)key(offset+i+2,297+i*66,161,62,35);
    key(offset+6,19,233,260,36);key(offset+7,297,233,260,36);
    return hits;
  }
  if(model.tagPanel){
    const hits=[],filter=model.tagPanel.filter;
    function button(index,x,y,w,h,variant='toolbar'){
      const control={index,action:model.actions[index],x,y,w,h};pill(context,control,index===focusedIndex,variant);hits.push(control);
    }
    header(context,model.title,model.body,415);button(0,462,6,100,28);
    if(filter)button(1,14,46,548,30,'composer');
    const first=filter?2:1, tags=model.actions.slice(first).filter(a=>a.tag);
    const start=Math.max(0,Math.min(Math.ceil(tags.length/2)-3,Math.floor((focusedIndex-first)/2)-1))*2;
    for(const [i,item] of tags.slice(start,start+6).entries()){
      const index=first+start+i,x=14+(i%2)*278,y=(filter?84:55)+Math.floor(i/2)*45;
      const control={index,action:item,x,y,w:270,h:39};
      rect(context,x,y,270,39,12,focusedIndex===index?3:item.checked?2:0,focusedIndex===index?11:item.checked?7:3);
      context.font=font(19);text(context,item.tag.emoji,x+13,y+26,item.disabled?5:13);
      context.font=font(15,600);text(context,trimLabel(context,item.tag.title,157),x+44,y+25,item.disabled?5:12);
      context.textAlign='right';context.font=font(14);text(context,[item.tag.count || '',item.checked?'✓':''].filter(Boolean).join('  '),x+255,y+25,9);context.textAlign='left';
      hits.push(control);
    }
    if(!tags.length){context.font=font(16);text(context,t('Нет меток'),21,130,6);}
    const footer=first+tags.length,count=model.actions.length-footer;
    for(let n=0;n<count;n++)button(footer+n,14+n*(554/count),246,554/count-6,34);
    return hits;
  }
  if(model.reactionGrid) {
    const close={index:0,action:model.actions[0],x:displayWidth-51,y:0,w:51,h:40};
    let packs;
    if(model.actions[1]?.action==='emojiPacks'){
      const action=model.actions[1];
      context.font=pillFont;
      const width=Math.min(displayWidth/2,Math.max(128,Math.ceil(context.measureText(action.label).width)+24));
      packs={index:1,action,x:close.x-8-width,y:5,w:width,h:30};
    }
    const headerRight=(packs ?? close).x-8;
    header(context,model.title,model.body,headerRight-16);
    rect(context,close.x+5,6,35,27,10,0,focusedIndex===0?8:2);
    context.font=font(18);text(context,'×',close.x+17,26,9);
    const hits=[close];
    if(packs){pill(context,packs,focusedIndex===1);hits.push(packs);}
    const first=hits.length;
    const columns=6, rows=3;
    const start=Math.max(0,Math.floor((focusedIndex-first)/columns)-rows+1)*columns;
    for(const [i,action] of model.actions.slice(first+start,first+start+rows*columns).entries()){
      const index=start+i+first, x=12+i%columns*92, y=47+Math.floor(i/columns)*69;
      const active=index===focusedIndex, choice=action.value;
      rect(context,x,y,87,63,11,active?2:0,active?14:choice.chosen?6:1);
      context.font='500 28px "G2 Emoji", sans-serif';context.textAlign='center';
      if(!choice.key.startsWith('custom:') || !paintEmoji(context,reader,choice.key.slice(7),x+29,y+6,29,{frozen:true}))
        text(context,choice.label,x+43,y+33,14);
      context.font=font(12,active?600:400);
      text(context,trimLabel(context,action.caption,79),x+43,y+53,active?14:9);
      context.textAlign='left';
      if(choice.count){context.font=font(10,600);text(context,choice.count>99?'99+':String(choice.count),x+5,y+13,9);}
      if(choice.chosen){context.font=font(12,700);text(context,'✓',x+69,y+15,12);}
      hits.push({index,action,x,y,w:87,h:63});
    }
    const focused=model.actions[focusedIndex];
    if(focused?.action==='chooseReaction'){
      context.font=font(14,600);
      const detail=[focused.caption,focused.value.count || null,focused.value.recent?t('Недавние'):null,
        t(focused.value.chosen?'Убрать реакцию':'Добавить реакцию')].filter(Boolean).join(' · ');
      text(context,trimLabel(context,detail,478),16,278,12);
      context.textAlign='right';text(context,(focusedIndex-first+1)+' / '+(model.actions.length-first),560,278,8);context.textAlign='left';
    }
    return hits;
  }
  if (model.wordPicker !== undefined) return paintWordPicker(context, model, focusedIndex);
  if (model.composer) return paintComposer(context,model,focusedIndex,reader,avatar);
  header(context, model.title, model.rows ? model.body : undefined);
  if (model.rows) {
    let offset = 0;
    const rows = model.rows.map(row => {
      const entries = row.map(action => ({ action, index: offset++ }));
      return entries;
    });
    const current = rows.findIndex(row => row.some(entry => entry.index === focusedIndex));
    return rows.slice(Math.max(0, current - 5), Math.max(0, current - 5) + 6).flatMap((row, rowIndex) => {
      const available = displayWidth - 28 - (row.length - 1) * 6;
      return row.map((entry, column) => {
        const button = {
          ...entry, x: 14 + Math.floor(available * column / row.length) + 6 * column,
          y: 48 + rowIndex * 38, w: Math.floor(available * (column + 1) / row.length) - Math.floor(available * column / row.length), h: 32,
        };
        pill(context, button, entry.index === focusedIndex, 'inline');
        return button;
      });
    });
  }
  context.font = font(17);
  const lines = model.body ? wrap(context, model.body, 540).slice(0, 5) : [];
  for (const [index, line] of lines.entries()) text(context, line, 16, 65 + index * 20, 13);
  const top = lines.length ? 58 + lines.length * 20 : 48;
  const rowHeight = 33;
  const visible = Math.floor((displayHeight - top - 5) / rowHeight);
  const start = Math.max(0, focusedIndex - visible + 1);
  return model.actions.slice(start, start + visible).map((action, index) => {
    const control = { action, index: start + index, x: 12, y: top + index * rowHeight, w: 550, h: 29 };
    const focused = control.index === focusedIndex;
    if (focused) {
      rect(context, control.x, control.y, control.w, control.h, 6, null, 3);
      rect(context, control.x, control.y + 7, 3, control.h - 14, 1, 9);
    }
    context.font = font(17, focused ? 600 : 400);
    text(context, trimLabel(context, action.label, 522), 24, control.y + 20, action.disabled ? 3 : focused ? 14 : 8);
    return control;
  });
}

export function framePixels(context) {
  const image = context.getImageData(0, 0, displayWidth, displayHeight);
  const values = new Uint8Array(displayWidth * displayHeight);
  for (let index = 0; index < values.length; index++) {
    const at = index * 4;
    const level = Math.round((image.data[at] * .2126 + image.data[at + 1] * .7152 + image.data[at + 2] * .0722) / 17);
    values[index] = level * 17;
    image.data[at] = 0;
    image.data[at + 1] = simulatorGreen[level];
    image.data[at + 2] = 0;
  }
  return { image, values };
}

function paintReceipt(context,receipt,right,base) {
  context.save();
  context.strokeStyle=shade(receipt==='read'?10:6);context.lineWidth=1.5;
  context.lineCap='round';context.lineJoin='round';
  context.beginPath();context.moveTo(right-13,base);context.lineTo(right-10,base+3);context.lineTo(right-3,base-4);
  if(receipt==='read'){context.moveTo(right-6,base+2);context.lineTo(right-5,base+3);context.lineTo(right+2,base-4);}
  context.stroke();context.restore();
}

export function chatDate(seconds,now=new Date()) {
  if (!seconds) return '';
  const value = new Date(seconds * 1000);
  // Compare local calendar dates, including days crossing the daylight-saving boundary.
  const day=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
  const age=(day(now)-day(value))/86400000;
  if(age<=0)return formatDate('time',value);
  if(age<=7)return formatDate('weekday',value);
  return formatDate(value.getFullYear()===now.getFullYear()?'short':'shortYear',value);
}

function paintRowTime(context,row,stamp,right,baseline) {
  context.font=font(13);context.textAlign='right';text(context,stamp,right,baseline,5);context.textAlign='left';
  const width=context.measureText(stamp).width,receipt=rowReceipt(row);
  if(receipt)paintReceipt(context,receipt,right-width-6,baseline-5);
  return width+(receipt?21:0);
}

// A tag takes the third line of the same 55-pixel chat row. Telegram assigns seven accent colors.
const tagShades = [4, 6, 3, 5, 7, 2, 4];
function paintFolderTags(context, tags, y, right, reader) {
  let x = 69;
  context.font = font(12, 600);
  for (const [i, folder] of tags.entries()) {
    const label = fitFolderTitle(folder.title, folder.titleEmoji, s => context.measureText(s).width, 119, 11);
    const width = Math.ceil(label.width) + 12;
    const remaining = tags.length - i;
    const reserve = remaining > 1 ? context.measureText('+' + (remaining - 1)).width + 12 : 0;
    if (x + width + reserve > right) {
      text(context, '+' + remaining, x + 2, y + 11, 8);
      break;
    }
    rect(context, x + .5, y + .5, width - 1, 13, 4, 0, tagShades[folder.color] ?? 3);
    let left = x + 6;
    for (const part of label.parts) {
      if (!part.id || !paintEmoji(context, reader, part.id, left, y + 1, 11, {frozen:folder.titleFrozen})) {
        text(context, part.text, left, y + 11, 15);
      }
      left += part.width;
    }
    x += width + 4;
  }
}

export function paintDirectory(context, model, index, avatar,reader) {
  const { folder, folders, query, hint } = model.directory;
  const foldersById = new Map(folders.map(f => [f.id, f]));
  const hits = [];
  const selected = (x, y, w, h) => rect(context, x + .5, y + .5, w - 1, h - 1, 6, null, 5);
  context.font = font(21, 700);
  if(model.directory.back) {
    const back=model.directory.back;
    hits.push({x:0,y:0,w:42,h:32,action:back});
    context.strokeStyle=shade(9);context.lineWidth=2;
    context.beginPath();context.moveTo(24,8);context.lineTo(15,17);context.lineTo(24,26);context.stroke();
  }
  text(context, model.title, model.directory.back?45:15, 26);
  context.font = font(14, 600);
  const controls = [{ x: 479, y: 2, w: 40, h: 31 }, { x: 526, y: 2, w: 40, h: 31 }];
  for (const [i, bounds] of controls.entries()) {
    hits.push({ ...bounds, action: model.actions[i], index: i });
    if (i === index) selected(bounds.x, bounds.y, bounds.w, bounds.h);
    const cx = bounds.x + 20;
    context.save(); context.lineWidth = 1.8; context.lineJoin = 'round'; context.lineCap = 'round';
    context.strokeStyle = shade(i === index ? 14 : 7); context.beginPath();
    if (i === 0) {
      context.moveTo(cx - 6, 9); context.lineTo(cx + 6, 9); context.lineTo(cx + 6, 25);
      context.lineTo(cx, 21); context.lineTo(cx - 6, 25); context.closePath();
    } else {
      context.arc(cx - 2, 16, 6, 0, 2 * Math.PI); context.moveTo(cx + 2.5, 20.5); context.lineTo(cx + 8, 26);
    }
    context.stroke(); context.restore();
  }
  if (query) {
    hits.push({ index: 2, x: 7, y: 35, w: 560, h: 28, action: model.actions[2] });
    if (index === 2) selected(6, 35, 562, 28);
    text(context, trimLabel(context, query, 480), 16, 55, 8);
    text(context, '×', 548, 55, 9);
  } else {
    context.save();
    context.beginPath(); context.rect(0, 34, displayWidth, 32); context.clip();
    const badges = folders.map(f => f.unread && !f.indexing ? (f.unread > 99 ? '99+' : String(f.unread)) : '');
    const badgeWidths = badges.map(label => label ? Math.max(18, Math.ceil(context.measureText(label).width) + 8) : 0);
    const labels=folders.map(f=>fitFolderTitle(f.title,f.titleEmoji,s=>context.measureText(s).width));
    const widths=labels.map((label,i)=>Math.ceil(label.width)+24+(badgeWidths[i]?badgeWidths[i]+4:0));
    const current = folders.findIndex(f => f.id === folder);
    const left = widths.slice(0, Math.max(0, current)).reduce((a, b) => a + b, 0);
    const width = widths.reduce((a, b) => a + b, 16);
    const shift = Math.max(0, Math.min(width - displayWidth, left + (widths[current] || 0) / 2 - displayWidth / 2));
    let x = 8 - shift;
    for (const [i, f] of folders.entries()) {
      const w = widths[i];
      if (x < displayWidth && x + w > 0) {
        const active = f.id === folder;
        if (active && index === 2) rect(context, x + 2, 35, w - 4, 25, 8, null, 4);
        let tx=x+10;
        for(const part of labels[i].parts){
          if(!part.id || !paintEmoji(context,reader,part.id,tx,39,17,{frozen:f.titleFrozen}))text(context,part.text,tx,54,active?14:5);
          tx+=part.width;
        }
        if (badges[i]) {
          const bx = x + w - badgeWidths[i] - 9;
          rect(context, bx, 40, badgeWidths[i], 17, 8, f.muted ? 3 : 7);
          context.save(); context.textAlign = 'center'; context.font = font(12, 600);
          text(context, badges[i], bx + badgeWidths[i] / 2, 53, 0); context.restore();
        }
        if (active) rect(context, x + 9, 61, w - 18, 3, 1, index === 2 ? 14 : 8);
        hits.push({ x, y: 34, w, h: 30, action: { label: f.title, description: badges[i] ? f.title + ' · ' + badges[i] : f.title, action: 'folder', value: f.id } });
      }
      x += w;
    }
    context.restore();
  }
  context.fillStyle = shade(1);
  context.fillRect(0, 65, displayWidth, 1);
  // A bot and its Open button are two gesture stops on the same visual row.
  const rowIndices = [];
  for (let i = 3; i < model.actions.length; i++) {
    if (model.actions[i].action !== 'directoryApp') rowIndices.push(i);
  }
  const selectedRow = model.actions[index]?.action === 'directoryApp' ? index - 1 : index;
  const start = Math.max(0, rowIndices.indexOf(selectedRow) - 3);
  if (!model.actions.some(a => a.chat)) {
    context.font = font(14); text(context, trimLabel(context, hint, 525), 18, 280, 5);
  }
  for (const [i, rowIndex] of rowIndices.slice(start, start + 4).entries()) {
    const y = 67 + i * 55;
    const action = model.actions[rowIndex];
    const focused = index === rowIndex;
    const chat = action.chat;
    hits.push({ action, index: rowIndex, x: 4, y, w: 567, h: 54 });
    if (focused) {
      rect(context, 4, y + 1, 565, 52, 7, 1);
      rect(context, 5, y + 13, 3, 28, 1, 9);
    }
    if (!chat) {
      context.font = font(16, 600); text(context, action.label, 20, y + 32, 8); continue;
    }
    context.save();
    context.beginPath(); context.arc(38, y + 27, 21, 0, Math.PI * 2); context.clip();
    const bitmap = chat.photo && avatar(chat);
    if (bitmap) drawPhoto(context,bitmap, 17, y + 6, 42, 42);
    else {
      context.fillStyle = shade(2); context.fillRect(17, y + 6, 42, 42);
      context.font = font(15, 700); context.textAlign = 'center';
      const initials = avatarInitials(chat.name);
      if (chat.kind === 'saved') {
        context.beginPath(); context.moveTo(32, y + 18); context.lineTo(44, y + 18); context.lineTo(44, y + 36);
        context.lineTo(38, y + 31); context.lineTo(32, y + 36); context.closePath(); context.strokeStyle = shade(10); context.stroke();
      } else text(context, initials, 38, y + 32, 11);
    }
    context.restore();
    const stamp = chatDate(chat.date);
    const timeWidth=paintRowTime(context,chat,stamp,552,y+20);
    const grouped = chat.kind === 'community';
    const nameLeft = grouped ? 86 : 69;
    if (grouped) {
      context.strokeStyle = shade(9); context.lineWidth = 1.6;
      context.beginPath(); context.moveTo(70,y+12); context.lineTo(76,y+17); context.lineTo(70,y+22); context.stroke();
    }
    const tags = (chat.folderTags || []).map(id => foldersById.get(id)).filter(Boolean);
    context.font = font(17, 600); peerTitle(context,chat.name,nameLeft,y+(tags.length?17:22),541-nameLeft-timeWidth,chat.identityBadge,14,chat.muted);
    let end = 552;
    if (chat.unread || chat.unreadMark) {
      const n = chat.unreadPending ? '' : chat.unread > 999 ? '999+' : String(chat.unread || '');
      context.font = font(12, 700);
      const w = Math.max(n ? 21 : 10, context.measureText(n).width + 12);
      rect(context, end - w, y + 28, w, 17, 8, chat.muted ? 3 : 8);
      context.textAlign = 'center'; text(context, n, end - w / 2, y + 41, 0); context.textAlign = 'left'; end -= w + 8;
    } else if (chat.pinned) {
      context.save(); context.translate(end - 7, y + 36); context.rotate(.55);
      context.fillStyle = shade(4); context.fillRect(-4,-5,8,2); context.fillRect(-2,-3,4,6);
      context.fillRect(-5,2,10,2); context.fillRect(0,4,1,5); context.restore(); end -= 22;
    }
    end=activityBadges(context,chat,end,y+28);
    const app = model.actions[rowIndex + 1];
    if (app?.action === 'directoryApp') {
      const active = index === rowIndex + 1;
      context.font = font(13,600);
      const w = Math.ceil(context.measureText(app.label).width) + 20;
      const x = end - w;
      rect(context,x,y+25,w,23,11,active?12:2,active?14:5);
      text(context,app.label,x+10,y+41,active?0:12);
      hits.push({action:app,index:rowIndex+1,x:x-2,y:y+22,w:w+4,h:29});
      end = x - 8;
    }
    context.font = font(tags.length ? 14 : 15);
    text(context, trimLabel(context, rowPreview(chat) || ({ community:t('Чаты сообщества'), bot:t('Бот'), group:t('Группа'), channel:t('Канал'), saved:t('Сохранённые сообщения') }[chat.kind] || t('Личный чат')), end - 69), 69, y + (tags.length ? 34 : 43), 5);
    if (tags.length) paintFolderTags(context, tags, y + 38, end, reader);
    context.fillStyle = shade(1); context.fillRect(69, y + 54, 485, 1);
  }
  return hits;
}

function paintPinnedRows(context,model,index,hits,viewportId){
  const reading=index>=2?index:model.actions.findIndex(action=>action.detail && action.detail.id===viewportId);
  const start=Math.max(2,Math.min((reading>=2?reading:model.actions.length-1)-1,model.actions.length-3));
  if(model.actions.length===2){
    context.save();context.textAlign='center';context.font=font(16);
    text(context,trimLabel(context,model.emptyLabel,displayWidth-32),displayWidth/2,165,8);context.restore();
  }
  const rows=model.actions.slice(start,start+3);
  for(const [offset,action] of rows.entries()){
    const i=start+offset,y=55+(3-rows.length+offset)*77,focused=i===index;
    hits.push({index:i,action,x:0,y,w:displayWidth,h:76});
    const row=action.detail;
    if(!row){
      pill(context,{x:15,y:y+12,w:displayWidth-30,h:38,action},focused,'toolbar');
      continue;
    }
    const maxText=423,stamp=chatDate(row.date);
    context.font=font(16);
    const lines=wrap(context,row.preview.slice(0,300),maxText);
    const shown=lines.slice(0,2);
    if(lines.length>2)shown[1]=trimLabel(context,shown[1]+'…',maxText);
    const bodyWidth=Math.max(...shown.map(line=>context.measureText(line).width));
    context.font=font(13,600);
    const name=trimLabel(context,row.name,maxText-100);
    const headerWidth=context.measureText(name).width+context.measureText(stamp).width+22;
    const w=Math.ceil(Math.max(156,headerWidth,bodyWidth))+26,x=row.out?displayWidth-13-w:13;
    const h=shown.length>1?68:51,top=y+3;
    rect(context,x,top,w,h,10,row.checked?3:row.out?2:0,focused?13:row.checked?8:3);
    if(focused)rect(context,row.out?x+w+5:x-9,top+(h-28)/2,3,28,1,15);
    text(context,name,x+13,top+18,10);
    context.save();context.textAlign='right';context.font=font(12);
    text(context,stamp,x+w-12,top+18,8);context.restore();
    context.font=font(16);
    shown.forEach((line,n)=>text(context,line,x+13,top+40+n*19,14));
    if(model.pinnedList.selecting){
      const cx=row.out?x-18:x+w+18,cy=top+h/2;
      rect(context,cx-10,cy-10,20,20,10,row.checked?12:0,row.checked?12:5);
      if(row.checked){
        context.save();context.strokeStyle=shade(0);context.lineWidth=2;context.beginPath();
        context.moveTo(cx-5,cy);context.lineTo(cx-1,cy+4);context.lineTo(cx+6,cy-5);context.stroke();context.restore();
      }
    }
  }
  return hits;
}

export function paintForum(context, model, index, avatar, reader, pinnedViewportId) {
  const filter=model.topicFilter;
  const firstRow=filter ? 4 : 2;
  const focusInset=3, labelInset=12;
  const actionFont=font(14,600);
  context.font=actionFont;
  const labelGutter=2*(focusInset+labelInset);
  const actionWidth=model.headerAction
    ? Math.min(displayWidth/2,Math.max(64,Math.ceil(context.measureText(model.headerAction).width)+labelGutter))
    : filter?266:displayWidth-46;
  const actionX=model.headerAction?displayWidth-actionWidth:46;
  const hits = [
    { index: 0, action: model.actions[0], x: 0, y: 0, w: 46, h: 52 },
    { index: 1, action: model.actions[1], x: actionX, y: 0, w: actionWidth, h: 52 },
  ];
  if(filter){
    hits.push({index:2,action:model.actions[2],x:358,y:0,w:158,h:52},
      {index:3,action:model.actions[3],x:312,y:0,w:46,h:52},
      {index:1,action:model.actions[1],x:516,y:0,w:60,h:52});
  }
  if (index < 2) {
    const { x, w } = hits[index];
    rect(context, x + focusInset, 2, w - 2*focusInset, 48, 9, null, 3);
  }
  context.lineWidth = 2;
  context.strokeStyle = shade(9);
  context.beginPath(); context.moveTo(26, 17); context.lineTo(17, 26); context.lineTo(26, 35); context.stroke();
  const titleX=model.pinnedList?90:52;
  const titleWidth=model.headerAction?actionX-titleX-10:filter?252:452;
  if(model.pinnedList){
    paintSheetPortrait(context,model.forum,model.subtitle,avatar,64,26,16);
  }
  context.font = font(19, 600);
  peerTitle(context,model.title,titleX,24,titleWidth,model.identityBadge,14);
  context.font = font(13);
  text(context, trimLabel(context,model.subtitle || t('Темы группы'),titleWidth), titleX+1, 42, model.pinnedList?8:5);
  if(model.headerAction) {
    context.save();context.font=actionFont;context.textAlign='center';
    text(context,trimLabel(context,model.headerAction,actionWidth-labelGutter),actionX+actionWidth/2,31,model.actions[1].disabled?4:11);
    context.restore();
  } else {
  context.save();
  context.beginPath(); context.arc(544, 26, 18, 0, Math.PI * 2); context.clip();
  const photo = model.forum.photo && avatar(model.forum);
  if (photo) drawPhoto(context,photo, 526, 8, 36, 36);
  else {
    rect(context, 526, 8, 36, 36, 0, 2);
    context.font = font(16, 600); context.textAlign = 'center';
    text(context, Array.from(model.title)[0], 544, 32, 11);
  }
  context.restore();
  }
  rect(context, 0, 52, displayWidth, 1, 0, 1);
  if(model.pinnedList)return paintPinnedRows(context,model,index,hits,pinnedViewportId);
  if(filter){
    if(index===3)rect(context,315,5,40,42,9,null,9);
    context.save();context.translate(324,15);context.strokeStyle=shade(index===3?15:10);
    context.lineWidth=2;context.stroke(new Path2D(actionIcons.historySearch));context.restore();
    const label=t(filter.query?'Закрыть поиск':'Непрочитанные');
    context.font=font(14,600);
    const w=Math.min(150,Math.ceil(context.measureText(label).width)+30);
    const x=510-w;
    rect(context,x,11,w,30,15,filter.active?3:0,index===2?13:filter.active?7:3);
    if(filter.active){
      context.strokeStyle=shade(13);context.lineWidth=1.8;
      context.beginPath();context.moveTo(x+8,26);context.lineTo(x+11,29);context.lineTo(x+17,22);context.stroke();
    }
    context.textAlign='center';text(context,trimLabel(context,label,w-22),x+w/2+(filter.active?5:0),31,filter.active || index===2?15:9);
    context.textAlign='left';
  }
  if (model.actions.length === firstRow || model.actions[firstRow]?.action==='retryTopics') {
    context.font = font(16); context.textAlign = 'center';
    text(context, trimLabel(context,model.emptyLabel || (model.loading ? t('Загружаем темы…') : t('Нет доступных тем')),550), 288, 155, 6);
    context.textAlign = 'left';
  }
  const start = Math.max(firstRow, index - 3);
  for (const [offset, action] of model.actions.slice(start, start + 4).entries()) {
    const y = 54 + offset * 58;
    const focused = index === start + offset;
    hits.push({ action, index: start + offset, x: 0, y, w: displayWidth, h: 57 });
    if (focused) rect(context, 4, y + 13, 3, 31, 1, 10);
    if (action.action !== 'topic' && !action.detail) {
      context.font = font(16, 600); text(context, action.label, 65, y + 33, 8); continue;
    }
    const topic = action.detail || action.value;
    context.save();
    context.textAlign = 'center';
    const icon = topic.icon || (topic.id === 1 ? '#' : Array.from(topic.name)[0]?.toUpperCase());
    const photo=topic.photo && avatar(topic);
    if(action.portrait){
      paintSheetPortrait(context,action.portrait,action.label,avatar,33,y+27,20);
    }else if(action.action==='emojiPack'){
      if(!topic.count || !paintStickerAsset(context,reader,topic.coverPath,11,y+5,44,{frozen:true})){
        rect(context,15,y+10,36,36,9,1,3);
        context.font=font(16,600);text(context,avatarInitials(topic.name) || '◇',33,y+33,8);
      }
    }else if(photo){
      context.beginPath();context.arc(33,y+27,20,0,Math.PI*2);context.clip();
      drawPhoto(context,photo,13,y+7,40,40);
    }else if(!topic.iconId || !paintEmoji(context,reader,topic.iconId,16,y+9,34)){
      context.strokeStyle = shade(focused ? 8 : 4); context.lineWidth = 1.5;
      context.beginPath(); context.moveTo(27, y + 41); context.lineTo(20, y + 44);
      context.lineTo(20, y + 37); context.quadraticCurveTo(14, y + 33, 15, y + 24);
      context.quadraticCurveTo(17, y + 11, 33, y + 11); context.quadraticCurveTo(50, y + 11, 51, y + 26);
      context.quadraticCurveTo(51, y + 41, 33, y + 41); context.closePath();
      if(topic.iconColor && !topic.iconId){
        const rgb=topic.iconColor;
        const luminance=.2126*(rgb>>>16 & 255)+.7152*(rgb>>>8 & 255)+.0722*(rgb & 255);
        context.fillStyle=shade(2+Math.round(luminance/64));context.fill();
      }
      context.stroke();
      context.font = font(17, 600); text(context, icon || '#', 33, y + 32, 12);
    }
    context.restore();
    const stamp = topic.dateLabel || chatDate(topic.date);
    const timeWidth=paintRowTime(context,topic,stamp,560,y+23);
    context.font = font(17, 600); text(context, trimLabel(context, topic.name, 486 - timeWidth), 65, y + 23, focused ? 15 : 11);
    let right = 560;
    if (topic.unread) {
      const n = topic.unread > 999 ? '999+' : String(topic.unread);
      context.font = font(12, 600); const w = Math.max(19, context.measureText(n).width + 12);
      rect(context, right - w, y + 30, w, 17, 8, 7);
      context.textAlign = 'center'; text(context, n, right - w / 2, y + 43, 0); context.textAlign = 'left';
      right -= w + 7;
    }
    right=activityBadges(context,topic,right,y+30);
    if(topic.durationLabel){
      context.save();
      context.font=font(14,600);
      context.textAlign='right';
      text(context,topic.durationLabel,right,y+44,focused?13:9);
      right-=Math.ceil(context.measureText(topic.durationLabel).width)+12;
      context.restore();
    }
    const preview = [topic.closed && t('Закрыта'), topic.pinned && t('Закреплена'),
      topic.previewInfo || topic.previewService ? rowPreview(topic) : topic.preview && (topic.sender ? topic.sender + ': ' : '') + topic.preview].filter(Boolean).join(' · ');
    context.font = font(15); text(context, trimLabel(context, preview, right - 65), 65, y + 44, 6);
    rect(context, 65, y + 57, displayWidth - 65, 1, 0, 1);
  }
  return hits;
}

function avatarInitials(name) {
  return (name.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) || [])
    .slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
}

export function paintPeople(context,model,index,avatar,reader){
  const firstRow=model.people.search?2:1;
  const hits=[],first=Math.max(firstRow,index-3);
  header(context,model.title,model.subtitle,model.people.search?352:451);
  if(model.people.search){
    const search={index:1,action:model.actions[1],x:389,y:5,w:94,h:30};
    pill(context,search,index===1,'toolbar');hits.push(search);
  }
  const back={index:0,action:model.actions[0],x:488,y:5,w:79,h:30};
  pill(context,back,index===0,'toolbar');hits.push(back);
  if(!model.actions.some(a=>a.person)){
    context.font=font(16);text(context,trimLabel(context,model.people.empty,540),17,150,8);
  }
  for(let i=first;i<Math.min(model.actions.length,first+4);i++){
    const action=model.actions[i],person=action.person,y=45+(i-first)*60;
    hits.push({index:i,action,x:0,y,w:displayWidth,h:59});
    if(index===i)rect(context,4,y+2,568,54,9,2);
    if(!person){
      context.font=font(16,600);text(context,action.label,69,y+34,12);continue;
    }
    const bitmap=person.photo && avatar(person);
    context.save();context.beginPath();context.arc(36,y+27,20,0,Math.PI*2);context.clip();
    if(bitmap)drawPhoto(context,bitmap,16,y+7,40,40);
    else{
      rect(context,16,y+7,40,40,0,3);
      context.textAlign='center';context.font=font(17,600);
      text(context,avatarInitials(person.name),36,y+33,12);
    }
    context.restore();
    const reactions=person.reactions || [],visible=reactions.slice(0,4),extra=reactions.length-visible.length;
    const right=556-(extra?38:0)-32*visible.length;
    context.font=font(18,600);text(context,trimLabel(context,person.name,right-80),68,y+25,14);
    if(model.people.search && (person.username || person.subtitle)){
      context.font=font(14);text(context,trimLabel(context,person.subtitle || '@'+person.username,right-80),68,y+44,8);
    }else if(person.date){
      const date=new Date(person.date*1000);
      context.font=font(14);text(context,formatDate('short',date)+' · '+formatDate('time',date),68,y+44,8);
    }
    visible.forEach(({key,label},n)=>{
      const left=right+n*32;
      if(key.startsWith('custom:') && paintEmoji(context,reader,key.slice(7),left,y+15,24))return;
      context.font='500 24px "G2 Emoji", sans-serif';text(context,label,left,y+36,13);
    });
    if(extra){context.font=font(14,600);text(context,'+'+extra,524,y+34,9);}
    rect(context,68,y+58,491,1,0,1);
  }
  return hits;
}

function paintCatchUp(context,model,focus){
  const panel=model.catchUp,actions=model.actions,hits=[];
  function chip(index,x,y,w,h){
    const a=actions[index],on=index===focus && !a.disabled;
    rect(context,x,y,w,h,8,on?10:a.selected?3:0,on?15:a.disabled?1:a.selected?7:3);
    context.save();context.textAlign='center';context.font=font(a.caption?20:15,on || a.selected?650:500);
    text(context,trimLabel(context,a.caption || a.label,w-12),x+w/2,y+h/2+5,on?0:a.disabled?4:13);
    context.restore();hits.push({index,action:a,x,y,w,h});
  }
  function button(key,x,y,w,h){
    const index=actions.findIndex(a=>a.key===key);
    if(index>=0)chip(index,x,y,w,h);
  }
  header(context,model.title,model.subtitle,496);
  rect(context,533,6,32,28,8,focus===0?10:0,focus===0?15:3);
  context.save();context.font=font(19);context.textAlign='center';text(context,'←',549,26,focus===0?0:11);context.restore();
  hits.push({index:0,action:actions[0],x:525,y:0,w:51,h:39});
  if(panel.screen==='style'){
    actions.slice(1).forEach((option,i)=>{
      const index=i+1,y=57+i*90,on=focus===index;
      rect(context,12,y,551,76,9,on?10:0,on?15:4);
      context.beginPath();context.arc(35,y+25,8,0,Math.PI*2);
      context.strokeStyle=shade(on?0:option.checked?15:8);context.lineWidth=1.5;context.stroke();context.lineWidth=1;
      if(option.checked){
        context.beginPath();context.arc(35,y+25,4,0,Math.PI*2);context.fillStyle=shade(on?0:15);context.fill();
      }
      context.font=font(18,650);text(context,option.label,55,y+30,on?0:15);
      context.font=font(14);wrap(context,option.hint,490).forEach((line,n)=>text(context,line,55,y+51+n*17,on?0:12));
      hits.push({index,action:option,x:12,y,w:551,h:76});
    });
    return hits;
  }
  if(panel.screen==='range'){
    context.font=font(15,600);text(context,t('За последние…'),16,65,10);
    context.save();context.textAlign='right';context.font=font(13);text(context,tMessageLimit(panel.digest?'До {n} сообщений из чата':'До {n} сообщений'),559,65,8);context.restore();
    const presets=actions.filter(a=>a.action==='catchUpSelect');
    presets.forEach((a,i)=>chip(i+1,12+i%4*139,77+Math.floor(i/4)*47,134,38));
    button('custom',12,232,551,43);
    return hits;
  }
  if(panel.screen==='custom'){
    context.font=font(16,650);text(context,panel.duration,17,65,14);
    context.save();context.textAlign='right';context.font=font(13);text(context,t('От 1 минуты до 30 дней'),558,65,8);context.restore();
    panel.units.forEach(({name,value,step},i)=>{
      const y=78+i*46;
      context.font=font(16);text(context,name,23,y+24,12);
      button('step'+(-step),300,y,64,36);
      context.save();context.textAlign='center';context.font=font(20,650);text(context,String(value),426,y+26,15);context.restore();
      button('step'+step,490,y,64,36);
      rect(context,19,y+41,538,1,0,2);
    });
    button('continue',12,232,551,43);
    return hits;
  }
  const hasStyle=actions.some(a=>a.key==='style'),durationWidth=hasStyle?223:374;
  context.font=font(17,650);
  if(context.measureText(panel.duration).width<=durationWidth)text(context,panel.duration,16,67,14);
  else{
    if(panel.lastUsed){context.font=font(12);text(context,panel.lastUsed,16,55,9);}
    context.font=font(15,600);
    text(context,trimLabel(context,panel.compactDuration,durationWidth),16,panel.lastUsed?72:67,14);
  }
  button('range',hasStyle?246:398,45,hasStyle?145:165,32);
  button('style',398,45,165,32);
  if(panel.statement){
    context.font=font(15);text(context,trimLabel(context,panel.interval,panel.scopeLabel?319:542),16,92,10);
    if(panel.scopeLabel){context.save();context.textAlign='right';text(context,trimLabel(context,panel.scopeLabel,224),558,92,10);context.restore();}
    if(panel.coverage){context.font=font(16,650);text(context,trimLabel(context,panel.coverage,540),16,113,15);}
    const divider=panel.coverage?120:103;
    rect(context,16,divider,544,1,0,3);
    if(panel.chatNames){context.font=font(14,650);text(context,trimLabel(context,panel.chatNames,540),17,divider+17,10);}
    const start=divider+(panel.chatNames?38:25);
    context.font=font(16);wrap(context,panel.statement,542).forEach((line,i)=>text(context,line,17,start+i*18,15));
    context.font=font(13);text(context,panel.providerHint,17,222,10);
    button('confirm',12,232,panel.digest?325:551,43);
    if(panel.digest)button('byChat',345,232,218,43);
  }else{
    if(panel.coverage){context.font=font(15,650);text(context,panel.coverage,17,98,14);}
    if(panel.stats){context.font=font(13);text(context,trimLabel(context,panel.stats,542),17,panel.coverage?117:98,10);}
    if(panel.summary){
      for(const line of panel.lines){
        if(line.bullet){
          context.beginPath();context.arc(20,line.y-6,2.5,0,2*Math.PI);
          context.fillStyle=shade(13);context.fill();
        }
        paintRichLine(context,line,panel.channel?34:17,line.y);
      }
    }else{
      const y=panel.coverage && panel.stats?143:panel.coverage || panel.stats?124:117;
      context.font=font(17);wrap(context,panel.status || '',542).forEach((line,i)=>text(context,line,17,y+i*22,12));
    }
  }
  if(panel.digest && panel.screen==='result')button('byChat',12,248,171,31);
  button('openChat',12,248,174,31);
  if(panel.digest)button('retry',194,248,170,31);else button('retry',12,232,275,43);
  if(panel.total>1){
    button('previous',421,248,41,31);
    context.save();context.textAlign='center';context.font=font(13);text(context,panel.position,492,269,9);context.restore();
    button('next',523,248,41,31);
  }
  if(panel.notes && !panel.statement){
    context.font=font(13);
    if(panel.digest || actions.some(a=>a.key==='openChat'))text(context,trimLabel(context,panel.notes,540),17,234,10);
    else wrap(context,panel.notes,panel.total>1?395:542).forEach((line,i)=>text(context,line,17,256+i*16,10));
  }
  return hits;
}

export function layoutCatchUp(context,model){
  const panel=model.catchUp;
  const top=panel.coverage && panel.stats?143:panel.coverage || panel.stats?122:99;
  const bottom=panel.notes && (panel.digest || model.actions.some(a=>a.key==='openChat'))?215:234;
  const leading=22,paragraphGap=6,capacity=Math.floor((bottom-top)/leading)+1;
  const locale=language();
  const paragraphs=panel.channel?channelSummaryPoints(panel.summary,locale):summaryParagraphs(panel.summary,locale);
  const pages=[{lines:[],paragraphs:[]}];
  context.save();
  for(const paragraph of paragraphs){
    const label=summaryLeader(paragraph);
    const emphasis=label?[{className:'MessageEntityBold',offset:0,length:label.length}]:[];
    const lines=richLines(context,paragraph,emphasis,panel.channel?526:542);
    let offset=0;
    while(offset<lines.length){
      const page=pages.at(-1),previous=page.lines.at(-1);
      const y=previous?previous.y+leading+paragraphGap:top;
      const room=Math.floor((bottom-y)/leading)+1,remaining=lines.length-offset;
      // Move a complete point to a fresh page, or leave at least two lines together when splitting it.
      if(previous && remaining>room && (remaining<=capacity || room<2)){
        pages.push({lines:[],paragraphs:[]});
        continue;
      }
      let take=Math.min(room,remaining);
      if(take>2 && remaining-take===1)take--;
      const bullet=panel.channel && offset===0;
      for(let i=0;i<take;i++)page.lines.push({...lines[offset+i],y:y+i*leading,bullet:bullet && i===0});
      const part=paragraph.slice(lines[offset].start,lines[offset+take]?.start).trim();
      page.paragraphs.push((bullet?'• ':'')+part);
      offset+=take;
      if(offset<lines.length)pages.push({lines:[],paragraphs:[]});
    }
  }
  context.restore();
  const total=pages.length;
  const page=Math.max(0,Math.min(panel.page ?? 0,total-1));
  const actions=[...model.actions];
  if(total>1)actions.push(
    {action:'catchUpPage',key:'previous',value:Math.max(0,page-1),label:t('Предыдущая часть выжимки'),caption:'‹',disabled:page===0},
    {action:'catchUpPage',key:'next',value:Math.min(total-1,page+1),label:t('Следующая часть выжимки'),caption:'›',disabled:page===total-1}
  );
  const position=total>1?(page+1)+' / '+total:'';
  return {...model,actions,catchUp:{...panel,page,total,position,...pages[page]}};
}

const bioMargin = 17;
const bioArrowWidth = 28;
const bioArrowGap = 4;

export function layoutProfileBio(context, model) {
  const width = displayWidth - 2 * bioMargin;
  const bioLinesPerPage = model.actions.some(a=>a.action==='mainApp') ? 2 : 4;
  context.save();
  context.font = font(16);
  let lines = wrap(context, model.body, width);
  if (lines.length > bioLinesPerPage) {
    // A middle page can have both arrows on the same line as its final word.
    lines = wrap(context, model.body, width - 2 * (bioArrowWidth + bioArrowGap));
  }
  context.restore();
  const pages = [];
  for (let i = 0; i < lines.length; i += bioLinesPerPage) {
    const part = lines.slice(i, i + bioLinesPerPage);
    if (part.some(line => line.trim())) pages.push(part);
  }
  const page = Math.max(0, Math.min(model.profilePage ?? 0, pages.length - 1));
  const arrows = [];
  if(page>0)arrows.push({action:'profilePage',step:-1,value:page-1,icon:'bioUp',label:t('Предыдущая часть описания')});
  if(page+1<pages.length)arrows.push({action:'profilePage',step:1,value:page+1,icon:'bioDown',label:t('Следующая часть описания')});
  const actions = [...model.actions];
  const portrait = actions.findIndex(action => action.action === 'profilePhotos');
  actions.splice(portrait < 0 ? 1 : portrait + 1, 0, ...arrows);
  return {...model, profilePage:page, body:(pages[page] ?? []).join('\n'), actions};
}

export function paintProfile(context, model, index, avatar) {
  header(context,model.title);
  const info=model.profile,back=model.actions.findIndex(a=>a.action==='back');
  const photoIndex=model.actions.findIndex(a=>a.action==='profilePhotos');
  const entries=model.actions.map((action,i)=>({action,index:i}));
  const launcher=entries.find(hit=>hit.action.action==='mainApp');
  const hits=[];
  if(back>=0){
    const hit={x:488,y:5,w:79,h:30,index:back,action:model.actions[back]};
    pill(context,hit,index===back,'toolbar');hits.push(hit);
  }
  const photo=info.photo && avatar(info);
  context.save();context.beginPath();context.arc(53,88,35,0,Math.PI*2);context.clip();
  if(photo)drawPhoto(context,photo,18,53,70,70,undefined,undefined,true);
  else {
    context.fillStyle=shade(2);context.fillRect(18,53,70,70);
    context.font=font(24,700);context.textAlign='center';text(context,avatarInitials(info.name),53,96);
  }
  context.restore();
  if(photoIndex>=0){
    if(index===photoIndex){
      context.save();
      context.strokeStyle=shade(10);context.lineWidth=1.5;
      context.beginPath();context.arc(53,88,38.5,0,2*Math.PI);context.stroke();
      context.restore();
    }
    hits.push({x:12,y:47,w:84,h:80,action:model.actions[photoIndex],index:photoIndex});
  }
  context.font=font(20,700);peerTitle(context,info.name,104,81,455,info.identityBadge);
  context.font=font(15);text(context,trimLabel(context,model.sub,455),104,105,7);
  context.font=font(16);
  const lines=model.body.split('\n');
  const baseline=row=>(launcher?141:144)+row*17;
  lines.forEach((line,i)=>text(context,line,bioMargin,baseline(i)));
  const last=Math.max(0,lines.findLastIndex(line=>line.trim()));
  let arrowX=bioMargin+Math.ceil(context.measureText(lines[last]).width)+bioArrowGap;
  for(const entry of entries.filter(hit=>hit.action.action==='profilePage')){
    const hit={...entry,x:arrowX,y:baseline(last)-17,w:bioArrowWidth,h:22};
    const focused=hit.index===index,cx=hit.x+hit.w/2,cy=hit.y+hit.h/2;
    rect(context,cx-10,cy-10,20,20,10,focused?12:1,focused?15:7);
    paintActionIcon(context,entry.action,cx-8,cy-8,16,focused?0:15);
    hits.push(hit);
    arrowX+=bioArrowWidth+bioArrowGap;
  }
  if(launcher){
    const hit={...launcher,x:10,y:166,w:displayWidth-20,h:33};
    pill(context,hit,index===hit.index,'primary');hits.push(hit);
  }
  const bar=entries.filter(hit=>hit!==launcher && hit.index!==back && hit.index!==photoIndex && hit.action.action!=='profilePage' && !hit.action.sharedSection);
  bar.forEach((item,i)=>{
    const step=(displayWidth-20+5)/bar.length,x=Math.round(i*step);
    const hit={...item,x:10+x,y:203,w:Math.round((i+1)*step)-x-5,h:30};
    pill(context,hit,index===hit.index,'toolbar');hits.push(hit);
  });
  const sections=entries.filter(hit=>hit.action.sharedSection);
  const icons={photos:'sharedPhotos',files:'sharedFiles',links:'sharedLinks',music:'sharedMusic',gifs:'savedGifs',voice:'voiceReply'};
  rect(context,0,240,displayWidth,1,0,3);
  sections.forEach((item,i)=>{
    const width=(displayWidth-12)/sections.length;
    const hit={...item,x:Math.round(6+i*width),y:244,w:Math.floor(width)-3,h:40};
    const focus=index===hit.index,cx=hit.x+hit.w/2;
    if(focus)rect(context,hit.x,hit.y,hit.w,hit.h,7,2,10);
    paintActionIcon(context,{icon:icons[item.action.sharedSection]},cx-9,246,18,focus?15:9);
    context.save();context.textAlign='center';context.font=font(14,focus?700:500);
    text(context,trimLabel(context,item.action.label,hit.w-7),cx,279,focus?15:11);context.restore();
    hits.push(hit);
  });
  return hits.sort((a,b)=>a.index-b.index);

}
function bottomButtons(context, actions, index) {
  const width = Math.floor((displayWidth - 20) / actions.length);
  return actions.map((action,i) => {
    const hit = {x:10+i*width,y:252,w:width-4,h:29,action,index:i};
    pill(context,hit,i===index,'toolbar');return hit;
  });
}
function gridBack(context,action,focused){
  header(context,'');
  if(focused)rect(context,6,3,34,33,7,2,12);
  context.save();context.strokeStyle=shade(focused?15:10);context.lineWidth=2.5;
  context.lineCap='round';context.lineJoin='round';context.beginPath();context.moveTo(25,11);
  context.lineTo(16,20);context.lineTo(25,29);context.stroke();context.restore();
  return {x:5,y:3,w:36,h:34,index:0,action};
}
export function paintGallery(context, model, index, reader) {
  const hits=[gridBack(context,model.actions[0],index===0)];
  context.font=font(19,700);text(context,model.title,47,27);
  model.actions.slice(1,3).forEach((action,i)=>{
    const x=i===0?165:325,w=i===0?152:55,active=action.value===model.gallery.mode;
    if(index===i+1)rect(context,x,4,w,31,7,1,9);
    context.font=font(15,active?700:400);text(context,action.label,x+11,25,active?14:6);
    if(active)rect(context,x+10,35,Math.min(129,context.measureText(action.label).width+3),2,1,10);
    hits.push({x,y:3,w,h:36,index:i+1,action});
  });
  const tiles=model.actions.filter(a=>a.tile);
  if(!tiles.length){context.font=font(16);text(context,model.gallery.empty,14,101,9);}
  else if(model.gallery.status){
    context.save();context.textAlign='right';context.font=font(13);
    text(context,model.gallery.status,565,25,9);context.restore();
  }
  reader.retainThumbnails(model.gallery.neighbors);
  tiles.forEach((action,i)=>{
    const {tile}=action,x=9+(i%3)*188,y=45+Math.floor(i/3)*121,w=182,h=116;
    const focused=index===i+3;
    context.save();context.beginPath();context.rect(x+2,y+2,w-4,h-4);context.clip();
    rect(context,x,y,w,h,0,1);
    const media=tile.path && reader.get({path:tile.path,kind:'photo'});
    if(media?.element){
      const bitmap=media.element, bw=bitmap.naturalWidth || bitmap.width, bh=bitmap.naturalHeight || bitmap.height;
      if(bw && bh)drawPhoto(context,bitmap,x,y,w,h,bw,bh,true);
    }else{
      context.font=font(17,600);context.textAlign='center';
      text(context,tile.hidden?t('Показать спойлер'):tile.type,x+w/2,y+45,7);
      context.textAlign='left';
    }
    rect(context,x,y+h-21,w,21,0,0);
    context.font=font(12,600);text(context,tile.day,x+7,y+h-6,8);
    context.textAlign='right';text(context,tile.hidden?'•••':tile.type,x+w-7,y+h-6,10);
    context.restore();
    rect(context,x+.5,y+.5,w-1,h-1,4,null,focused?13:3);
    if(focused)rect(context,x+2,y+2,3,h-4,1,12);
    hits.push({x,y,w,h,index:i+3,action});
  });
  return hits;
}

export function paintEmojiPack(context,model,index,reader){
  const {columns,rows,start,total,index:position,neighbors}=model.emojiGrid;
  const hits=[gridBack(context,model.actions[0],index===0)];
  context.save();
  context.font=font(14);
  const count=position?position+' / '+total:String(total),countWidth=context.measureText(count).width;
  context.textAlign='right';text(context,count,560,26,8);
  context.textAlign='left';context.font=font(19,700);
  text(context,trimLabel(context,model.title,498-countWidth),47,27,14);
  if(!total){context.font=font(16);text(context,t('Нет эмодзи'),16,91,7);}
  reader.retainThumbnails(neighbors);
  model.actions.slice(1).forEach((action,i)=>{
    const x=10+(i%columns)*139,y=45+Math.floor(i/columns)*80,w=134,h=74,focused=index===i+1;
    if(focused)rect(context,x+.5,y+.5,w-1,h-1,9,2,13);
    if(!paintEmoji(context,reader,action.emoji.id,x+(w-60)/2,y+7,60)){
      context.font='500 34px "G2 Emoji", sans-serif';context.textAlign='center';
      text(context,action.label,x+w/2,y+49,12);context.textAlign='left';
    }
    if(action.restriction){context.font=font(12,600);text(context,action.restriction==='limit'?'−':'★',x+w-19,y+16,7);}
    hits.push({x,y,w,h,index:i+1,key:'emoji:'+action.emoji.id,action});
  });
  const totalRows=Math.ceil(total/columns);
  if(totalRows>rows){
    const height=232,thumb=Math.max(10,Math.round(height*rows/totalRows));
    const offset=Math.round((height-thumb)*(start/columns)/(totalRows-rows));
    rect(context,571,45,2,height,1,2);rect(context,571,45+offset,2,thumb,1,9);
  }
  context.restore();
  return hits;
}

export function paintStickers(context,model,index,avatar,reader) {
  header(context,model.title);
  const hits=[],collection=model.stickerCollection,tabCount=collection?.tabCount || 0;
  if(collection){
    if(collection.pages>1){
      context.font=font(14);context.textAlign='right';text(context,(collection.page+1)+' / '+collection.pages,558,26,7);context.textAlign='left';
    }
    const width=Math.floor(548/tabCount);
    for(const [i,action] of model.actions.slice(0,tabCount).entries()){
      const x=14+i*width,label=action.label;
      const selected=index===i;
      if(selected)rect(context,x+2,43,width-4,28,7,null,10);
      context.font=font(15,action.checked?650:450);context.textAlign='center';
      text(context,trimLabel(context,label,width-20),x+width/2,62,action.checked?14:8);
      context.textAlign='left';
      if(action.checked)rect(context,x+11,72,width-22,2,1,12);
      hits.push({x,y:41,w:width,h:34,index:i,action});
    }
    context.font=font(13);
    if(collection.moreLeft)text(context,'‹',3,61,7);
    if(collection.moreRight)text(context,'›',565,61,7);
  }
  let count=0;
  for(const action of model.actions.slice(tabCount)){
    if(!action.sticker)break;
    const i=tabCount+count,x=12+(count%4)*139;
    const h=collection?77:90,y=(collection?80:47)+Math.floor(count/4)*(h+6);
    count++;
    hits.push({x,y,w:131,h,action,index:i});
    rect(context,x+.5,y+.5,130,h-1,9,index===i?1:0,index===i?8:2);
    const bitmap=action.sticker?.thumb && avatar({id:'sticker/'+action.sticker.id,photo:'thumb'});
    if(bitmap){
      const size=h-12;drawPhoto(context,bitmap,x+(131-size)/2,y+6,size,size);
    }else if(action.sticker?.visual && !action.sticker.thumb){
      const visual={...action.sticker.visual,frozen:true,path:'/api/stickers/'+action.sticker.id+'/content'};
      drawMedia(context,visual,reader,x+25,y+4,81,h-8);
    }else{context.font=font(32);text(context,action.label,x+48,y+h/2+10);}
  }
  if(!count){context.font=font(16);text(context,collection?.empty || t('Нет эмодзи'),16,collection?138:85,7);}
  const footer=tabCount+count;
  return [...hits,...bottomButtons(context,model.actions.slice(footer),index-footer).map(hit=>({...hit,index:hit.index+footer}))];
}

const webIcons = {
  browse:'M4 3l13 8-6 2-3 6z', zoom:'M5 18l4-12h2l4 12 M7 14h6 M17 8h6 M20 5v6',
  contrast:'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0 M12 3v18 M15 5v14 M18 7v10',
  previous:'M11 4l-8 8 8 8 M4 12h11q6 0 6 7', chat:'M3 4h18v13H9l-6 4z M7 9h10 M7 13h6', open:'M6 18L19 5 M11 5h8v8'
};
function paintMiniButtons(context, rows, top, selected = -1) {
  const hits = [];
  for (const row of rows) {
    const width = 556 / row.length;
    for (const [column,action] of row.entries()) {
      const index=hits.length, x=10+column*width, w=width-4, focused=selected===index;
      const primary=action.value==='main', ink=focused?0:action.disabled?5:14;
      rect(context,x+.5,top+1,w-1,28,7,focused?9:action.disabled?0:primary?3:1,focused?14:action.disabled?2:primary?7:4);
      context.font=font(16,600);context.textAlign='center';
      text(context,trimLabel(context,action.label,w-(action.progress?46:18)),x+w/2-(action.progress?9:0),top+20,ink);
      context.textAlign='left';
      if(action.progress) {
        context.save();context.strokeStyle=shade(ink);context.lineWidth=2;
        context.beginPath();context.arc(x+w-17,top+15,5,0.1*Math.PI,1.65*Math.PI);context.stroke();context.restore();
      }
      hits.push({x,y:top,w,h:30,index,action});
    }
    top+=miniButtonRowHeight;
  }
  return hits;
}
function webPanel(context, model, index) {
  const rows=model.nativeRows, count=rows.flat().length, closeIndex=model.actions.length-1;
  const tiles = model.actions.slice(count,-1), close = model.actions[closeIndex];
  const columns = Math.ceil(tiles.length / 2), width = Math.floor(548 / columns);
  const nativeHeight=rows.length*miniButtonRowHeight, y=145-nativeHeight;
  context.fillStyle = 'rgba(0,0,0,.48)'; context.fillRect(0,0,576,y);
  rect(context,1,y,574,155+nativeHeight,14,0,3);
  rect(context,269,y+4,38,2,1,3);
  context.font=font(16,600); text(context,t('Параметры страницы'),16,y+26,12);
  if (index===closeIndex) rect(context,529,y+6,34,25,7,null,7);
  context.font=font(20);text(context,'×',539,y+25,8);
  const hits=[...paintMiniButtons(context,rows,y+33,index),
    {x:0,y:0,w:576,h:y,action:close,index:closeIndex},{x:521,y:y+1,w:53,h:33,action:close,index:closeIndex}];
  for (const [i, action] of tiles.entries()) {
    const x=14+(i%columns)*width, top=y+nativeHeight+35+Math.floor(i/columns)*51, selected=i+count===index;
    rect(context,x,top,width-6,46,7,selected?1:0,selected?8:2);
    context.save(); context.translate(x+10,top+12); context.strokeStyle=shade(selected?12:6);
    context.lineWidth=1.6;context.lineCap='round';context.lineJoin='round';
    context.stroke(new Path2D(webIcons[action.icon]));context.restore();
    context.font=font(15,600);text(context,trimLabel(context,action.label,width-51),x+41,top+20,selected?15:9);
    context.font=font(12);text(context,trimLabel(context,action.detail,width-51),x+41,top+36,6);
    hits.push({x,y:top,w:width-6,h:46,index:i+count,action});
  }
  return hits;
}
function paintWebPopup(context, model, index, scroll) {
  const {webPopup:popup,actions}=model;
  const width=490, x=(displayWidth-width)/2, padding=18, inner=width-padding*2;
  context.font=font(16,600);
  const labels=actions.map(a=>a.label.replace(/\s+/gu,' ').trim());
  const horizontal=actions.length===2 && labels.every(label=>context.measureText(label).width+28<=inner/2-3);
  const buttonWidth=horizontal?(inner-6)/2:inner;
  const buttons=labels.map((label,i)=>{
    const lines=wrap(context,label,buttonWidth-(actions[i].destructive?42:22));
    return {lines,height:Math.max(30,lines.length*18+8)};
  });
  const controlsHeight=horizontal?Math.max(...buttons.map(b=>b.height)):
    buttons.reduce((sum,b)=>sum+b.height,0)+5*(buttons.length-1);
  const paragraphs=[];
  if(popup.title){
    context.font=font(19,700);
    for(const line of wrap(context,popup.title.replace(/\s+/gu,' '),inner-8))paragraphs.push({line,title:true,h:23});
    paragraphs.push({line:'',h:5});
  }
  context.font=font(16);
  for(const line of wrap(context,popup.message,inner-8))paragraphs.push({line,h:20});
  const content=paragraphs.reduce((sum,p)=>sum+p.h,0);
  const height=Math.min(252,content+controlsHeight+38), top=27+Math.floor((258-height)/2);
  const bodyHeight=height-controlsHeight-38, bodyTop=top+12;
  scroll.max=Math.max(0,content-bodyHeight);
  scroll.top=Math.min(scroll.top,scroll.max);
  context.fillStyle='rgba(0,0,0,.72)';context.fillRect(0,27,displayWidth,displayHeight-27);
  rect(context,x,top,width,height,13,0,6);
  context.save();context.beginPath();context.rect(x+padding,bodyTop,inner,bodyHeight);context.clip();
  let y=bodyTop-scroll.top;
  for(const p of paragraphs){
    context.font=p.title?font(19,700):font(16);
    text(context,p.line,x+padding,y+p.h-4,p.title?15:11);y+=p.h;
  }
  context.restore();
  if(scroll.max){
    const handle=Math.max(6,bodyHeight*bodyHeight/content);
    rect(context,x+width-10,bodyTop+(bodyHeight-handle)*scroll.top/scroll.max,2,handle,1,6);
  }
  let buttonY=top+height-12-controlsHeight;
  return actions.map((action,i)=>{
    const left=x+padding+(horizontal?i*(buttonWidth+6):0), b=buttons[i], focused=index===i;
    rect(context,left,buttonY,buttonWidth,b.height,7,focused?7:1,focused?12:4);
    if(action.destructive)rect(context,left+7,buttonY+7,3,b.height-14,1,focused?0:10);
    context.font=font(16,600);context.textAlign='center';
    b.lines.forEach((line,j)=>text(context,line,left+buttonWidth/2,buttonY+(b.height-b.lines.length*18)/2+14+j*18,focused?0:12));
    context.textAlign='left';
    const hit={x:left,y:buttonY,w:buttonWidth,h:b.height,index:i,action};
    if(!horizontal)buttonY+=b.height+5;
    return hit;
  });
}
function paintWebChoice(context,model,index) {
  const {webChoice:choice,actions}=model,count=choice.options.length,rows=Math.min(4,count);
  const start=Math.max(0,Math.min(index-rows+1,count-rows));
  const x=16,w=544,top=displayHeight-84-40*Math.max(1,rows);
  context.fillStyle='rgba(0,0,0,.66)';context.fillRect(0,27,displayWidth,displayHeight-27);
  rect(context,x,top,w,displayHeight-top-2,12,0,5);
  rect(context,269,top+5,38,2,1,4);
  context.font=font(17,650);text(context,trimLabel(context,model.title,w-100),x+15,top+28,14);
  if(choice.total){
    context.font=font(12);context.textAlign='right';
    text(context,(choice.offset+start+1)+'–'+(choice.offset+start+rows)+' / '+choice.total,x+w-15,top+27,8);
    context.textAlign='left';
  }
  const hits=[];
  const hasGroups=new Set(choice.options.map(option=>option.group)).size>1;
  for(let i=start;i<start+rows;i++){
    const a=actions[i],y=top+36+(i-start)*40,focused=i===index;
    if(focused)rect(context,x+7,y,w-14,36,7,2,9);
    else if(i>start)rect(context,x+48,y-2,w-76,1,0,2);
    const ink=a.disabled?4:a.checked?14:10;
    rect(context,x+17,y+9,18,18,choice.multiple?4:9,null,ink);
    if(a.checked){
      if(choice.multiple){context.font=font(15,700);text(context,'✓',x+20,y+24,ink);}
      else rect(context,x+22,y+14,8,8,4,ink);
    }
    context.font=font(16,focused || a.checked?600:450);
    const group=hasGroups && a.group && (i===start || a.group!==actions[i-1].group);
    text(context,trimLabel(context,a.label,w-(group?196:70)),x+47,y+24,ink);
    if(group){
      context.font=font(12);context.textAlign='right';
      text(context,trimLabel(context,a.group,120),x+w-20,y+23,6);context.textAlign='left';
    }
    hits.push({x:x+7,y,w:w-14,h:36,index:i,action:a});
  }
  if(!count){context.font=font(15);text(context,t('Нет вариантов'),x+18,top+62,8);}
  const footer=actions.slice(count),width=(w-16)/footer.length;
  for(const [i,action] of footer.entries()){
    const hit={x:x+8+i*width,y:252,w:width-3,h:27,index:i+count,action};
    pill(context,hit,index===hit.index,'toolbar');
    hits.push(hit);
  }
  return hits;
}

export function paintWeb(context, model, bitmap, index, popupScroll) {
  const web=model.web, rows=model.nativeRows ?? [], contentHeight=web.contentHeight ?? (226-rows.length*miniButtonRowHeight);
  context.font=font(14,600);text(context,trimLabel(context,web.title || web.host,335),12,19,10);
  context.textAlign='right';context.font=font(12);
  text(context,trimLabel(context,web.host,205),564,19,5);context.textAlign='left';
  if(bitmap) context.drawImage(bitmap,0,27,576,contentHeight);
  else {context.font=font(18);text(context,t('Загрузка…'),18,139,9);}
  if(model.webPopup) return paintWebPopup(context,model,index,popupScroll);
  if(model.webChoice) return paintWebChoice(context,model,index);
  if(model.webSheet) return webPanel(context, model, index);
  if(!bitmap)return bottomButtons(context,[{label:t('Параметры страницы'),action:'webMenu'}],-1);
  if(web.focused && web.focusRect) {
    const {x,y,w,h}=web.focusRect;
    context.save();context.beginPath();context.rect(0,27,576,contentHeight);context.clip();
    context.strokeStyle=shade(15);context.lineWidth=2;context.strokeRect(x,y+27,w,h);context.restore();
  }
  const controls=[
    {label:web.focused?t('Листать страницу'):t('Выбрать кнопку'),action:'webMode'},
    ...(web.editing ? [{label:t('Ввести текст'),action:'editor',value:'webText'}] :
      web.focused && !web.focusedButton ? [{label:web.focusLabel || t('Нажать'),mark:web.selectable?'dropdown':undefined,action:'webAct',value:'enter'}] : []),
    {label:rows.length?t('Действия · 2×'):'⋯',description:t('Параметры страницы'),action:'webMenu'}];
  const hits=bottomButtons(context,controls,-1);
  const selected=web.focused?rows.flat().findIndex(a=>a.value===web.focusedButton):-1;
  return [...hits,...paintMiniButtons(context,rows,27+contentHeight,selected),{x:0,y:27,w:576,h:contentHeight,action:{action:'webTap'}}];
}

function paintPaidReaction(context,left,top,ink){
  // Paid reactions carry no emoji document. Telegram clients draw the star and its sparkles.
  const phase=Math.floor(performance.now()/180)%8;
  context.save();context.translate(left,top);
  context.fillStyle=shade(ink);
  context.beginPath();
  context.moveTo(7,2);context.lineTo(9,6);context.lineTo(14,7);context.lineTo(10.5,10.5);
  context.lineTo(11.5,15);context.lineTo(7,13);context.lineTo(2.5,15);context.lineTo(3.5,10.5);
  context.lineTo(0,7);context.lineTo(5,6);context.closePath();context.fill();
  for(const [x,y,peak] of [[14,2,0],[15,12,3],[2,2,5]]){
    const distance=(phase-peak+8)%8;
    if(distance>3)continue;
    context.fillRect(x,y,1,1);
    if(distance===1 || distance===2){context.fillRect(x-1,y,3,1);context.fillRect(x,y-1,1,3);}
  }
  context.restore();
}

function paintEmoji(context,reader,id,left,top,size,options){
  return paintStickerAsset(context,reader,'/api/emoji/'+id,left,top,size,options);
}
function paintStickerAsset(context,reader,path,left,top,size,{frozen=false,color='#fff',previewWhileLoading=false}={}){
  let asset=reader.get({kind:'sticker',animated:!frozen,frozen,path});
  if(previewWhileLoading && !asset.element && asset.previewDue)asset=reader.get({kind:'photo',path:path+'?preview=1'});
  if(!asset.element)return false;
  const image=asset.element;
  drawPhoto(context,image,left,top,size,size,image.videoWidth || image.naturalWidth || image.width || 100,
    image.videoHeight || image.naturalHeight || image.height || 100,false,asset.textColor && color);
  return true;
}

function drawMedia(context, image, reader, x, y, w, h, hasAudioLabel=false, cover=false) {
  if(image.hidden){
    rect(context,x+.5,y+.5,w-1,h-1,10,1,3);
    context.save();context.beginPath();context.rect(x+2,y+2,w-4,h-4);context.clip();
    for(let dx=7;dx<w;dx+=11)for(let dy=7;dy<h;dy+=11){
      const offset=((dx*13+dy*7)%9)-4;
      rect(context,x+dx+offset,y+dy-offset,2,2,1,2);
    }
    context.font=font(15,600);context.textAlign='center';
    const label=t('Показать спойлер'),width=Math.ceil(context.measureText(label).width)+24;
    rect(context,x+(w-width)/2,y+h/2-15,width,30,13,0,4);
    text(context,label,x+w/2,y+h/2+5,12);context.restore();return;
  }
  const {element,error}=image.path?reader.get(image):{};
  const videoPreview=(image.kind==='round' || image.kind==='video') && !image.playing;
  context.save();
  if(cover){context.beginPath();context.roundRect(x,y,w,h,3);context.clip();}
  if(image.kind==='round'){
    context.beginPath();context.arc(x+w/2,y+h/2,Math.min(w,h)/2,0,Math.PI*2);context.clip();
    rect(context,x,y,w,h,0,1);
  }
  if(element) {
    drawPhoto(context,element,x,y,w,h,image.kind==='filePhoto'?element.naturalWidth:image.width,
      image.kind==='filePhoto'?element.naturalHeight:image.height,cover);
  } else if(!videoPreview) {
    context.font=font(15);text(context,error?t('Не удалось загрузить медиа'):t('Загрузка…'),x+12,y+h/2,5);
  }
  if(videoPreview){
    const cx=x+w/2,cy=y+h/2;
    rect(context,cx-17,cy-17,34,34,17,1,8);
    context.fillStyle=shade(13);context.beginPath();context.moveTo(cx-4,cy-8);context.lineTo(cx+8,cy);context.lineTo(cx-4,cy+8);context.fill();
  }
  context.restore();
  if(videoPreview && image.duration && !hasAudioLabel){
    const time=Math.floor(image.duration/60)+':'+String(image.duration%60).padStart(2,'0');
    context.font=font(12,600);
    const width=Math.ceil(context.measureText(time).width)+12;
    rect(context,x+w-width-4,y+h-20,width,18,8,0,3);
    text(context,time,x+w-width+2,y+h-7,10);
  }
  if(image.kind==='gif'){
    rect(context,x+5,y+4,37,17,6,0,3);context.font=font(12,600);
    text(context,'GIF',x+11,y+17,8);
  }
}
export function paintAlbumSelection(context,model,index,reader){
  header(context,model.title,model.subtitle,452);
  const back={index:0,action:model.actions[0],x:487,y:5,w:80,h:30};
  pill(context,back,index===0,'toolbar');
  const hits=[back],tiles=model.actions.filter(a=>a.image);
  if(model.empty){context.font=font(17);text(context,model.empty,17,148,9);return hits;}
  const columns=Math.max(1,Math.ceil(tiles.length/(tiles.length>4?2:1)));
  const gap=5,w=Math.floor((556-(columns-1)*gap)/columns),h=tiles.length>4?94:187;
  for(const [i,action] of tiles.entries()){
    const x=10+(i%columns)*(w+gap),y=48+Math.floor(i/columns)*(h+gap);
    context.save();context.beginPath();context.roundRect(x+1,y+1,w-2,h-2,5);context.clip();
    if(action.disabled || action.image.hidden){
      rect(context,x,y,w,h,0,1);
      context.font=font(14);text(context,trimLabel(context,t(action.disabled?'Пересылка недоступна':'Под спойлером'),w-10),x+5,y+h/2+4,7);
    }else drawMedia(context,action.image,reader,x+1,y+1,w-2,h-2,false,true);
    const badgeWidth=action.checked?38:24;
    rect(context,x+w-badgeWidth-5,y+5,badgeWidth,22,11,action.checked?13:0,action.checked?0:8);
    context.font=font(14,700);context.textAlign='center';
    text(context,(action.checked?'✓ ':'')+(i+1),x+w-5-badgeWidth/2,y+21,action.checked?0:10);
    context.restore();
    const focused=i+1===index;
    rect(context,x+.5,y+.5,w-1,h-1,5,null,focused?15:action.checked?5:2);
    if(focused){
      rect(context,x+1.5,y+1.5,w-3,h-3,4,null,15);
      rect(context,x+2.5,y+2.5,w-5,h-5,4,null,0);
    }
    hits.push({x,y,w,h,index:i+1,action});
  }
  const start=tiles.length+1;
  return [...hits,...bottomButtons(context,model.actions.slice(start),index-start).map(hit=>({...hit,index:hit.index+start}))];
}
function fitPhotoRect(box,width,height){
  const scale=Math.min(box.w/width,box.h/height);
  const w=width*scale,h=height*scale;
  return {x:box.x+(box.w-w)/2,y:box.y+(box.h-h)/2,w,h};
}

function drawPhotoArea(context,element,image,area,box,inverted){
  const dest=fitPhotoRect(box,area.w,area.h);
  const sx=element.naturalWidth/image.width,sy=element.naturalHeight/image.height;
  drawPhoto(context,element,dest.x,dest.y,dest.w,dest.h,element.naturalWidth,element.naturalHeight,false,false,
    {x:area.x*sx,y:area.y*sy,w:area.w*sx,h:area.h*sy},inverted);
}

function paintPhotoLocator(context,model,index,reader){
  const {image,photoZoom:crop,photoLocator:regions,actions}=model;
  const {element,error}=reader.get(image),last=regions.points.length;
  const n=Math.min(index,last-1),point=regions.points[n];
  const wide=image.width>1.3*image.height;
  const mapBox=wide?{x:8,y:45,w:560,h:70}:{x:8,y:46,w:164,h:196};
  const detailBox=wide?{x:8,y:122,w:560,h:122}:{x:181,y:46,w:387,h:196};
  const map=fitPhotoRect(mapBox,image.width,image.height);
  const area={x:(image.width-crop.w)*point.x,y:(image.height-crop.h)*point.y,w:crop.w,h:crop.h};
  if(element){
    drawPhoto(context,element,map.x,map.y,map.w,map.h,element.naturalWidth,element.naturalHeight,false,false,null,model.inverted);
    drawPhotoArea(context,element,image,area,detailBox,model.inverted);
  }else{
    context.font=font(15);text(context,t(error?'Не удалось загрузить медиа':'Загрузка…'),detailBox.x+6,detailBox.y+26,8);
  }
  const x=map.x+map.w*area.x/image.width,y=map.y+map.h*area.y/image.height;
  const w=map.w*area.w/image.width,h=map.h*area.h/image.height;
  context.save();
  context.beginPath();context.rect(map.x,map.y,map.w,map.h);context.rect(x,y,w,h);
  context.fillStyle='rgba(0,0,0,.55)';context.fill('evenodd');
  context.strokeStyle=shade(0);context.lineWidth=4;context.strokeRect(x,y,w,h);
  context.strokeStyle=shade(14);context.lineWidth=1.5;context.strokeRect(x,y,w,h);context.restore();
  if(wide)rect(context,12,118,552,1,0,3);
  else rect(context,176,48,1,193,0,3);
  // Boundaries are halfway between the *centres* of neighbouring crops.
  const edge=(i,count,fraction)=>i===0?0:i===count?1:fraction/2+(1-fraction)*(i-.5)/(count-1);
  const hits=regions.points.map((_,i)=>{
    const col=i%regions.columns,row=Math.floor(i/regions.columns);
    const left=edge(col,regions.columns,crop.w/image.width),right=edge(col+1,regions.columns,crop.w/image.width);
    const top=edge(row,regions.rows,crop.h/image.height),bottom=edge(row+1,regions.rows,crop.h/image.height);
    return {x:map.x+map.w*left,y:map.y+map.h*top,w:map.w*(right-left),h:map.h*(bottom-top),index:i,action:actions[i]};
  });
  const open={x:10,y:252,w:425,h:29,index:n,action:actions[n]};
  const back={x:442,y:252,w:124,h:29,index:last,action:actions[last]};
  pill(context,{...open,action:{label:t('Открыть')+' · '+actions[n].label}},index!==last,'toolbar');
  pill(context,back,index===last,'toolbar');
  return [...hits,open,back,{...detailBox,index:n,action:actions[n]}];
}

export function paintMedia(context,model,index,reader){
  const overlay=model.videoOverlay;
  let pageActions=overlay?model.actions.slice(0,overlay.start):model.actions;
  if(model.image.kind==='gif'){
    const paused=reader.paused(model.image.path);
    pageActions=pageActions.map(action=>action.action==='toggleMedia'
      ? {...action,label:t(paused?'Продолжить':'Пауза'),description:t(paused?'Продолжить GIF':'Приостановить GIF')} : action);
  }
  const share=pageActions.at(-1)?.header;
  header(context,model.title,model.body,share?425:542);
  if(model.photoLocator)return paintPhotoLocator(context,model,index,reader);
  if(model.photoZoom){
    const {element,error}=reader.get(model.image);
    if(element){
      drawPhotoArea(context,element,model.image,model.photoZoom,{x:4,y:42,w:568,h:203},model.inverted);
    }else{context.font=font(16);text(context,t(error?'Не удалось загрузить медиа':'Загрузка…'),18,145,9);}
  }else if(model.stickerReply){
    rect(context,14,46,548,28,5,1);
    rect(context,14,46,3,28,1,10);
    context.font=font(15,600);text(context,trimLabel(context,'↳ '+model.stickerReply,522),25,65,12);
    drawMedia(context,model.image,reader,4,79,568,166);
  }else drawMedia(context,model.image,reader,4,42,568,203);
  const footer=share?pageActions.slice(0,-1):pageActions;
  const hits=bottomButtons(context,footer,index);
  if(share){
    const hit={x:441,y:5,w:126,h:30,index:pageActions.length-1,action:pageActions.at(-1)};
    pill(context,hit,hit.index===index,'toolbar');hits.push(hit);
  }
  const mediaTap=model.mediaTap || (model.image.kind==='gif' && pageActions.find(a=>a.action==='toggleMedia'));
  if(mediaTap)hits.push({x:4,y:42,w:568,h:203,action:mediaTap});
  if(overlay){
    const {ad,start,canHide}=overlay,top=177,x=12,w=552,h=64;
    rect(context,x,top,w,h,8,0,5);
    const limit=w-85,title=adLabel(ad)+' · '+ad.title,raw=ad.text.replace(/\s+/gu,' ').trim();
    context.font=font(13,700);const caption=trimLabel(context,title,limit);text(context,caption,x+11,top+17,11);
    context.font=font(15);const lines=wrap(context,raw,limit);
    text(context,lines[0] || '',x+11,top+37,14);
    if(lines[1])text(context,trimLabel(context,lines.slice(1).join(' '),limit),x+11,top+55,14);
    const actions=model.actions.slice(start);
    const parts=[{x:x+3,y:top+2,w:w-73,h:h-4},{x:x+w-65,y:top+3,w:60,h:27},{x:x+w-65,y:top+33,w:60,h:27}];
    parts.forEach((p,i)=>{
      const focused=index===start+i;
      if(focused || i>0)rect(context,p.x,p.y,p.w,p.h,5,null,focused?14:3);
      if(i>0){context.font=font(14,600);text(context,i===1?'⋯':'×',p.x+25,p.y+18,i===2 && !canHide?4:12);}
      hits.push({...p,action:actions[i],index:start+i,exposure:i===0 && lines.length<=2 && caption===title?{ref:adRef(ad),count:0,visible:[-1]}:null});
    });
  }
  return hits;
}
