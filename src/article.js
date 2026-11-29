import {spoilerPreview} from './rich-text.js';

export function postSummaryMatches(brief,message,language){
  return !!message?.canSummarize && brief?.id===message.id && brief.language===language &&
    brief.sourceText===message.text && brief.editDate===(message.editDate ?? null);
}

// Section boundaries, Telegram entities and button positions all refer to the original UTF-16 text.
export function visibleArticle(message, toggles, revealSpoilers=false) {
  const {text, entities=[], article} = message;
  let rows=article?.rows || [];
  if(article?.assets?.length){
    rows=[...rows,...article.assets.map(asset=>({at:asset.at,order:asset.order,parents:asset.parents,asset}))];
    rows.sort((a,b)=>a.at-b.at || a.order-b.order);
  }
  if (!article?.sections?.length) return {text, entities, rows, offset:at=>at};

  let cursor=0, visible='';
  const cuts=[], closed=new Set(), controls=[];
  for (const section of article.sections) {
    if (section.parents.some(parent=>closed.has(parent))) continue;
    const {id, at, titleEnd, end, order} = section;
    const key=[message.id,message.editDate || 0,id].join(':');
    const expanded=toggles?.has(key) ? !section.open : section.open;
    if (!expanded) closed.add(id);
    visible+=text.slice(cursor,at);
    const title=text.slice(at,titleEnd);
    const titleEntities=entities.filter(e=>e.offset<titleEnd && e.offset+e.length>at)
      .map(e=>({...e,offset:Math.max(0,e.offset-at),length:Math.min(e.offset+e.length,titleEnd)-Math.max(e.offset,at)}));
    controls.push({at:visible.length,order,section:{key,expanded,title:revealSpoilers?title:spoilerPreview(title,titleEntities)}});
    let stop=Math.min(text.length,expanded?titleEnd:end);
    if(text[stop]==='\n')stop++;
    cuts.push({start:at,stop,visible:visible.length});
    cursor=stop;
  }
  visible+=text.slice(cursor);
  function offset(at) {
    let low=0, high=cuts.length;
    while(low<high){
      const mid=Math.floor((low+high)/2);
      if(cuts[mid].start<=at)low=mid+1;else high=mid;
    }
    const cut=cuts[low-1];
    return cut ? cut.visible+Math.max(0,at-cut.stop) : at;
  }
  const mapped=entities.map(e=>({...e,offset:offset(e.offset),length:offset(e.offset+e.length)-offset(e.offset)})).filter(e=>e.length>0);
  for(const row of rows){
    if(!row.parents?.some(parent=>closed.has(parent)))controls.push({...row,at:offset(row.at)});
  }
  controls.sort((a,b)=>a.at-b.at || a.order-b.order);
  return {text:visible,entities:mapped,rows:controls,offset};
}
