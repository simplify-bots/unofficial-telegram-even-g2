import {t} from './i18n.js';

const unreadable='Не удалось открыть фото. Выбери JPEG, PNG или WebP до 16 МБ.';

async function squareJpeg(file) {
  if(!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>16*1024*1024)throw Error(unreadable);
  const source=URL.createObjectURL(file);
  try {
    const image=new Image();
    image.src=source;
    await image.decode();
    const side=Math.min(image.naturalWidth,image.naturalHeight);
    if(!side)throw Error(unreadable);
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=640;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';
    ctx.fillRect(0,0,640,640);
    ctx.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,640,640);
    const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.9));
    if(!jpeg || jpeg.type!=='image/jpeg')throw Error(unreadable);
    return jpeg;
  } finally {URL.revokeObjectURL(source);}
}

function dataUrl(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function assistantPhotoForm(details,api,storageKey) {
  const form=details.querySelector('form');
  const picker=form.querySelector('input'),preview=form.querySelector('img'),status=form.querySelector('[role=status]');
  const pick=form.querySelector('#assistant-photo-pick'),submit=form.querySelector('[type=submit]'),cancel=form.querySelector('#assistant-photo-cancel');
  let owner='',botId=0,handle='',draft,message='',busy=false,processing=false,generation=0,selection;
  const pendingHint='Фото выбрано. После создания бота нажми «Установить фото».';

  function render(){
    pick.disabled=cancel.disabled=busy;
    submit.disabled=busy || processing;
    preview.hidden=cancel.hidden=!draft;
    submit.hidden=!draft || !botId;
    if(draft && preview.getAttribute('src')!==draft.image)preview.src=draft.image;
    if(!draft)preview.removeAttribute('src');
    status.textContent=message?t(message):draft
      ? (botId?t('Фото для')+' @'+handle:t(pendingHint)):'';
  }
  function forget(){
    try {sessionStorage.removeItem(storageKey);}catch{}
  }
  function save(){
    if(!draft?.expires)return;
    try {sessionStorage.setItem(storageKey,JSON.stringify(draft));}catch {
      message='Фото останется в этой вкладке до перезагрузки.';
    }
  }
  function restore(){
    try {
      const stored=JSON.parse(sessionStorage.getItem(storageKey));
      if(stored?.owner===owner && stored.expires>Date.now() && typeof stored.image==='string' &&
        stored.image.startsWith('data:image/jpeg;base64,') && stored.image.length<=2*1024*1024)return stored;
    }catch{}
    forget();
  }
  function reset(){
    generation++;
    draft=null;picker.value='';busy=false;processing=false;message='';selection=null;
  }
  pick.onclick=()=>picker.click();
  cancel.onclick=()=>{reset();forget();render();};
  picker.onchange=()=>{
    const file=picker.files?.[0];
    if(!file || !owner)return;
    const active=++generation;
    processing=true;picker.value='';render();
    selection=(async()=>{
      try{
        const image=await dataUrl(await squareJpeg(file));
        if(active!==generation)return;
        draft={owner,botId,handle:handle.toLowerCase(),image,expires:botId?0:Date.now()+7*86400000};
        message='';forget();save();
      }catch{if(active===generation)message=unreadable;}
      if(active===generation){processing=false;render();}
    })();
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(!draft || !botId || busy || processing)return;
    const active=generation;
    busy=true;message='Загружаем фото…';render();
    try {
      const raw=atob(draft.image.slice('data:image/jpeg;base64,'.length));
      const bytes=Uint8Array.from(raw,ch=>ch.charCodeAt(0));
      const result=await api('/api/assistant/photo?bot='+botId,new Blob([bytes],{type:'image/jpeg'}));
      if(active!==generation)return;
      if(result?.bot!==botId || !result.photoId)throw Error('Проверь фото в профиле бота перед повтором.');
      reset();forget();message='Фото установлено.';
    }catch(error){
      if(active!==generation)return;
      message=error.status && error.status<500 ? error.message : 'Проверь фото в профиле бота перед повтором.';
    }finally{if(active===generation)busy=false;render();}
  };
  return {
    async confirmIdentity(username){
      await selection;
      if(draft && !botId){
        draft.handle=username.toLowerCase();
        save();
      }
    },
    update(account,id,username,pending){
      const nextOwner=account?String(account):'';
      const nextId=Number.isSafeInteger(id) && id>0?id:0;
      const nextHandle=username || pending || '';
      if(nextOwner!==owner || nextId!==botId || !nextHandle && handle){
        const previous=nextOwner===owner && !botId && draft?.expires>Date.now()?draft:null;
        if(owner && (owner!==nextOwner || !nextHandle))forget();
        reset();details.open=false;
        owner=nextOwner;botId=nextId;
        if(owner && (pending || botId))draft=previous || restore();
        if(draft && (draft.botId?draft.botId!==botId:botId && draft.handle!==nextHandle.toLowerCase())){
          draft=null;forget();
        }
        if(draft && botId){draft.botId=botId;save();details.open=true;}
      }
      handle=nextHandle;
      form.hidden=!owner || !(pending || botId);
      details.querySelector('p').hidden=details.querySelector('a').hidden=!form.hidden;
      render();
    }
  };
}
