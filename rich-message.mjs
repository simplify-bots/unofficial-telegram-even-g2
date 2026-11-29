// Telegram supplies typed PageBlock/RichText objects. Preserve UTF-16 offsets for the G2 renderer.
import {Api} from 'teleproto';
import {visualMedia,downloadVisual,belongsToChat} from './media.mjs';
const inlineStyles = {
  TextBold:'Bold', TextItalic:'Italic', TextUnderline:'Underline', TextStrike:'Strike', TextFixed:'Code',
  TextSpoiler:'Spoiler', TextUrl:'TextUrl', TextAutoUrl:'Url', TextMention:'Mention', TextHashtag:'Hashtag',
};
const boldHeading = /^PageBlock(?:Heading[1-6]|Header|Subheader|Title|Subtitle|Kicker)$/;
const mediaSymbols = {PageBlockPhoto:'▧',PageBlockVideo:'▷',PageBlockAudio:'♫',PageBlockDocument:'▤',PageBlockMap:'⌖'};

export function readRichMessage(rich,limit=65536) {
  if(!Array.isArray(rich?.blocks))return null;
  let text='',shortened=false;
  const entities=[],buttons=[],sections=[],parents=[],assets=[];
  const photos=new Map((rich.photos || []).map(file=>[String(file.id),file]));
  const documents=new Map((rich.documents || []).map(file=>[String(file.id),file]));
  let order=0;
  function addButtons(at,items){
    buttons.push({at,items,parents:[...parents],order:order++});
  }
  function write(value){
    if(!value)return;
    const remaining=limit-text.length;
    if(value.length>remaining)shortened=true;
    if(remaining>0)text+=value.slice(0,remaining);
  }
  function line(){if(text && !text.endsWith('\n'))write('\n');}
  function span(style,render,extra={}){
    const start=text.length;
    render();
    if(text.length>start && style)entities.push({className:'MessageEntity'+style,offset:start,length:text.length-start,...extra});
  }
  function inline(node,depth=0,hidden=false){
    if(!node || depth>64 || shortened)return;
    const type=node.className;
    if(type==='TextConcat'){for(const child of node.texts)inline(child,depth+1,hidden);return;}
    if(type==='TextPlain'){write(node.text);return;}
    if(type==='TextMath'){write(node.source);return;}
    if(type==='TextCustomEmoji'){span('CustomEmoji',()=>write(node.alt),{documentId:String(node.documentId)});return;}
    if(type==='TextImage'){write('▧');return;}
    if(type==='TextButton'){
      const start=text.length;
      inline(node.text,depth+1,hidden);
      if(text.length>start)addButtons(text.length,[{text:text.slice(start),type:node.type,style:node.style,hidden}]);
      return;
    }
    if(node.text && typeof node.text==='object'){
      span(inlineStyles[type],()=>inline(node.text,depth+1,hidden || type==='TextSpoiler'),type==='TextUrl'?{url:node.url}:{});
    }
  }
  function eachBlock(blocks,depth){
    for(const block of blocks || []){
      if(shortened)break;
      line();blockText(block,depth);
    }
  }
  function caption(value,depth){
    if(!value)return;
    if(value.className==='PageCaption'){
      line();inline(value.text,depth+1);if(value.credit?.className!=='TextEmpty'){line();inline(value.credit,depth+1);}
    }else{line();inline(value,depth+1);}
  }
  function blockText(block,depth){
    if(!block || depth>48 || shortened)return;
    const type=block.className;
    if(boldHeading.test(type)){
      const heading=Number(type.match(/Heading([1-6])$/)?.[1]) || ({PageBlockTitle:1,PageBlockHeader:2,PageBlockSubtitle:3}[type] ?? 4);
      span('Bold',()=>inline(block.text),{heading});return;
    }
    if(type==='PageBlockPreformatted'){span('Pre',()=>inline(block.text));return;}
    if(type==='PageBlockDivider'){write('────');return;}
    if(type==='PageBlockMath'){write(block.source);return;}
    if(type==='PageBlockThinking' || type==='PageBlockAnchor')return;
    if(type==='PageBlockList' || type==='PageBlockOrderedList'){
      const ordered=type==='PageBlockOrderedList',step=block.reversed?-1:1;
      let n=block.start ?? (block.reversed?block.items.length:1);
      for(const item of block.items){
        if(shortened)break;
        n=item.value ?? n;line();write(item.checkbox?(item.checked?'☑ ':'☐ '):ordered?(item.num || n)+'. ':'• ');
        if(item.text)inline(item.text);
        else if(item.blocks?.length){blockText(item.blocks[0],depth+1);eachBlock(item.blocks.slice(1),depth+1);}
        n+=step;
      }
      return;
    }
    if(type==='PageBlockTable'){
      span('Bold',()=>inline(block.title));
      for(const row of block.rows){
        line();
        row.cells.forEach((cell,i)=>{if(i)write('  ·  ');span(cell.header?'Bold':null,()=>inline(cell.text));});
      }
      return;
    }
    if(type==='PageBlockButtonRow'){
      const items=block.buttons.map(button=>{
        const label=buttonLabel(button.text);
        return {text:label,type:button.type,style:button.style};
      });
      if(items.length)addButtons(text.length,items);
      return;
    }
    if(type==='PageBlockDetails'){
      const section={id:sections.length,order:order++,at:text.length,open:!!block.open,parents:[...parents]};
      sections.push(section);
      span('Bold',()=>inline(block.title));
      section.titleEnd=text.length;
      parents.push(section.id);
      eachBlock(block.blocks,depth+1);
      parents.pop();
      section.end=text.length;
      return;
    }
    if(type==='PageBlockBlockquote' || type==='PageBlockBlockquoteBlocks' || type==='PageBlockPullquote'){
      span('Blockquote',()=>{write('│ ');inline(block.text);eachBlock(block.blocks,depth+1);});caption(block.caption,depth);return;
    }
    if(block.cover){blockText(block.cover,depth+1);return;}
    if(block.items){eachBlock(block.items,depth+1);caption(block.caption,depth);return;}
    if(mediaSymbols[type]){
      const photo=type==='PageBlockPhoto' && photos.get(String(block.photoId));
      const doc=type==='PageBlockVideo' && documents.get(String(block.videoId));
      if(photo || doc){
        const media=photo ? new Api.MessageMediaPhoto({photo}) : new Api.MessageMediaDocument({document:doc});
        const source={media,photo,document:doc,gif:doc?.attributes?.some(a=>a instanceof Api.DocumentAttributeAnimated)};
        const visual=visualMedia(source);
        if(visual){
          const index=assets.length, spoiler=!!block.spoiler;
          assets.push({index,visual,source,spoiler,at:text.length,order:order++,parents:[...parents]});
          const firstButton=buttons.length;
          span(spoiler?'Spoiler':null,()=>caption(block.caption,depth),{assetIndex:index});
          if(spoiler)for(const group of buttons.slice(firstButton))for(const button of group.items)button.assetIndex=index;
          return;
        }
      }
      span(block.spoiler?'Spoiler':null,()=>{write(mediaSymbols[type]);caption(block.caption,depth);});
      return;
    }
    if(type==='PageBlockEmbed' || type==='PageBlockEmbedPost'){
      eachBlock(block.blocks,depth+1);caption(block.caption,depth);return;
    }
    if(block.text)inline(block.text);
    else if(block.author && typeof block.author==='object')inline(block.author);
    else if(block.title)inline(block.title);
  }
  eachBlock(rich.blocks,0);
  return {text:text.trimEnd(),entities,buttons,sections,assets,part:!!rich.part,shortened};
}

export async function fetchArticleAsset(client,entry,id,index,key,signal,{preview,reveal,onUnavailable}={}) {
  const [message]=await client.getMessages(entry.peer,{ids:[id]});
  const owns=msg=>msg?.id===id && belongsToChat(msg,entry) && msg.richMessage && !msg.media?.ttlSeconds;
  const assetFor=msg=>owns(msg) && readRichMessage(msg.richMessage,Infinity)?.assets[index];
  let asset=assetFor(message);
  if((!asset || asset.visual.key!==key) && owns(message) && message.richMessage.part){
    const full=await client.getRichMessage(entry.peer,id);
    asset=assetFor(full);
  }
  if(!asset || asset.visual.key!==key || (asset.spoiler && !reveal)){
    onUnavailable?.(asset?.spoiler && !reveal?'concealed':'unavailable');
    return null;
  }
  return downloadVisual(client,asset.source,asset.visual,signal,preview);
}

function buttonLabel(node,depth=0){
  if(!node || depth>64)return '';
  if(node.className==='TextSpoiler')return '•••';
  if(node.texts)return node.texts.map(child=>buttonLabel(child,depth+1)).join('');
  if(typeof node.text==='string')return node.text;
  if(node.text)return buttonLabel(node.text,depth+1);
  return node.alt || node.source || '';
}
