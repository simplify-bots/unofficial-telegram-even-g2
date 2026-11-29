import {t} from './i18n.js';
import {gridWindowStart} from './shared-media.js';

const columns=4,rows=3;

// Index zero belongs to Back. The pack keeps its own position when a notice opens.
export function focusPackEmoji(view,index){
  view.index=Math.max(0,Math.min(view.items.length,index));
  view.start=gridWindowStart(view.start ?? 0,view.index-1,columns,rows);
}

export function emojiPackModel(view,back){
  const {items,title}=view,total=items.length,start=view.start ?? 0,index=view.index ?? (total?1:0);
  const actions=[back];
  for(const [offset,emoji] of items.slice(start,start+columns*rows).entries()){
    let restriction;
    if(view.target==='reaction'){
      if(view.picker.packRestriction && !view.picker.options.some(r=>r.key==='custom:'+emoji.id))restriction=view.picker.packRestriction;
    }else if(view.target!=='tag' && !view.unrestricted && !emoji.free)restriction='premium';
    const pick=restriction?(view.target==='reaction'?'blockedPackReaction':'lockedEmoji'):'pickCustomEmoji';
    const description=[emoji.emoji,title,(start+offset+1)+' / '+total,
      restriction==='premium'?'Premium':restriction==='limit'?t('Лимит реакций'):null].filter(Boolean).join(' · ');
    actions.push({label:emoji.emoji,action:pick,value:emoji,emoji,restriction,description});
  }
  const end=start+columns*rows;
  const neighbors=[...items.slice(Math.max(0,start-columns),start),...items.slice(end,end+columns)].map(e=>'/api/emoji/'+e.id);
  return {title,actions,emojiGrid:{id:view.id,columns,rows,start,total,index,neighbors,focus:index?index-start:0}};
}
