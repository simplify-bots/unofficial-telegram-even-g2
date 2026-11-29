import {language,t} from './i18n.js';
import {spoilerPreview} from './rich-text.js';

export const galleryColumns=3;
const windowSize=galleryColumns*2;
const headerCount=3; // Back, Photos and videos, GIF.
const tabIndex=mode=>mode==='photos'?1:2;
export const sharedSections={photos:'Медиа',files:'Файлы',links:'Ссылки',music:'Музыка',gifs:'GIF',voice:'Голосовые'};
const action=(label,action,value)=>({label,action,value});
export function createGalleryList(mode){
  return {messages:[],positions:new Map(),next:0,start:0,index:tabIndex(mode),selectFirst:true,advance:false};
}

export function gridWindowStart(start,tile,columns,rows){
  const row=Math.floor(tile/columns);
  if(tile<start)return Math.max(0,row*columns);
  if(tile>=start+columns*rows)return (row-rows+1)*columns;
  return start;
}
function focusGallery(list,index){
  list.index=index;
  list.start=gridWindowStart(list.start,index-headerCount,galleryColumns,2);
}

export function focusGalleryTile(list,id){
  const position=list.positions.get(id);
  if(position===undefined || position<list.start || position>=list.start+windowSize)return false;
  list.selectFirst=false;list.advance=false;focusGallery(list,headerCount+position);
  return true;
}

export function activateGalleryTab(list,mode){
  if(list.index>=headerCount)return;
  list.advance=false;
  list.selectFirst=!list.messages.length;
  focusGallery(list,list.selectFirst?tabIndex(mode):headerCount);
}

export function nearGalleryEnd(list){
  return list.index-headerCount>=list.messages.length-1-galleryColumns;
}

// Keep the selected tile in sight while the grid moves by one row.
export function moveGallery(list,step){
  const last=headerCount+list.messages.length-1,target=list.index+step;
  list.selectFirst=false;
  list.advance=step>0 && target>last && list.next!==null;
  focusGallery(list,Math.max(0,Math.min(last,target)));
  return step>0 && list.next!==null &&
    (list.advance || !list.error && list.index>=headerCount && nearGalleryEnd(list));
}

export function appendGalleryPage(list,result){
  const previous=list.messages.length,before=list.next;
  for(const m of result.messages){
    if(list.positions.has(m.id) || m.expiring || !['photo','video','round','gif'].includes(m.visual?.kind))continue;
    list.positions.set(m.id,list.messages.length);
    list.messages.push(m);
  }
  const cursor=result.next;
  list.next=Number.isSafeInteger(cursor) && cursor>0 && (!before || cursor<before)?cursor:null;
  const added=list.messages.length-previous;
  if(added && (list.selectFirst || list.advance)){
    focusGallery(list,headerCount+previous);
    list.selectFirst=false;list.advance=false;
  }
  if(list.next===null)list.advance=false;
  return added;
}

function thumbnailPath(message,state,params){
  const visual=message.visual;
  if(message.mediaSpoiler || visual.kind!=='photo' && !visual.thumb)return null;
  return '/api/chats/'+state.active+'/media/'+message.id+'/'+visual.key+'?'+params;
}

export function galleryModel(view,state) {
  const list=view.lists[view.mode],{start,index,messages}=list;
  const date=new Intl.DateTimeFormat(language(),{day:'numeric',month:'short',year:'numeric'});
  const params=new URLSearchParams({preview:'grid'});
  if(state.topic)params.set('topic',state.topic.id);
  const actions=[action(t('← Назад'),'back'),action(t('Фото и видео'),'galleryTab','photos'),action('GIF','galleryTab','gifs')];
  for(const message of messages.slice(start,start+windowSize)){
    const type=t({photo:'Фото',video:'Видео',round:'Видеокружок',gif:'GIF'}[message.visual.kind]);
    const day=date.format(new Date(message.date*1000));
    const hidden=!!message.mediaSpoiler,path=thumbnailPath(message,state,params);
    const caption=hidden ? '' : spoilerPreview(message.text,message.entities).replace(/\s+/gu,' ').trim();
    const label=[hidden?t('Показать спойлер'):type,day,caption].filter(Boolean).join(' · ');
    actions.push({...action(label,'galleryOpen',message.id),tile:{type,day,hidden,path,caption}});
  }
  const neighbors=[...messages.slice(Math.max(0,start-windowSize),start),
    ...messages.slice(start+windowSize,start+windowSize*2)].map(m=>thumbnailPath(m,state,params)).filter(Boolean);
  const loading=!!list.request || list.next===0 && !list.error;
  const status=loading?t('Загрузка…'):list.error && messages.length?t('↓ Повторить'):'';
  const empty=loading?t('Загрузка…'):list.error?t('Не удалось загрузить медиа. Нажми вкладку для повтора.'):
    t(view.mode==='photos'?'Здесь пока нет фото и видео.':'Здесь пока нет GIF.');
  return {title:t('Медиа'),gallery:{mode:view.mode,focus:index<headerCount?index:index-start,neighbors,status,empty},actions};
}
