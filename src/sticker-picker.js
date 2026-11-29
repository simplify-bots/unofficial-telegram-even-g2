import {t} from './i18n.js';

export function stickerPicker(view,busy) {
  const {library,section}=view;
  const tabs=[{id:'recent',name:t('Недавние')},{id:'favorites',name:t('Избранные')},...library.packs];
  const active=tabs.findIndex(tab=>tab.id===section);
  const start=Math.max(0,Math.min(active-1,tabs.length-3));
  const visible=tabs.slice(start,start+3);
  const actions=visible.map(tab=>({label:tab.name,action:'stickerSection',value:tab.id,checked:tab.id===section,disabled:busy}));
  const byId=new Map(library.stickers.map(sticker=>[sticker.id,sticker]));
  const ids=section==='recent'?library.recentIds:library.favoriteIds;
  const stickers=active>1 ? view.packStickers : ids.map(id=>byId.get(id)).filter(Boolean);
  const pages=Math.max(1,Math.ceil(stickers.length/8)),page=Math.min(view.page,pages-1);
  for(const sticker of stickers.slice(page*8,page*8+8)){
    actions.push({label:sticker.emoji,action:'pickSticker',value:sticker.id,sticker,disabled:busy});
  }
  if(page>0)actions.push({label:t('Назад по списку'),action:'stickerPage',value:page-1});
  if(page+1<pages)actions.push({label:t('Ещё'),action:'stickerPage',value:page+1});
  actions.push({label:t('← Назад'),action:'back'});
  return {title:t('Стикеры'),page,stickerGrid:true,actions,stickerCollection:{
    section,tabCount:visible.length,page,pages,focus:view.focus,moreLeft:start>0,moreRight:start+visible.length<tabs.length,
    empty:t(section==='favorites'?'Пока нет избранных стикеров':section==='recent'?'Пока нет недавних стикеров':'В этом наборе нет стикеров'),
  }};
}
