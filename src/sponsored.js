import {t} from './i18n.js';

const trustedHost=/(^|\.)(telegram\.(org|me|dog)|t\.me|te\.?legra\.ph|graph\.org|fragment\.com|telesco\.pe)$/i;
const item=(label,action,value,slot)=>({label,action,value,slot});
export const adLabel=ad=>t(ad.recommended?'Рекомендовано':'Реклама');

export function adTarget(value) {
  try {
    const url=new URL(/^www\./i.test(value)?'https://'+value:value);
    if(!['https:','http:'].includes(url.protocol) || url.username || url.password)return null;
    return {url:url.href,trusted:trustedHost.test(url.hostname),host:url.host};
  } catch { return null; }
}

export function adEntity(ad,i){
  const e=ad.entities?.[i];
  if(!e)return null;
  const label=ad.text.slice(e.offset,e.offset+e.length);
  const raw=e.className==='MessageEntityTextUrl'?e.url:e.className==='MessageEntityUrl'?label:
    e.className==='MessageEntityMention'?'https://t.me/'+label.slice(1):null;
  const target=raw && adTarget(raw);
  return target && {...target,label};
}

export function adImage(ad,asset,full=false) {
  const descriptor=asset==='avatar'?ad.photo:ad.visual;
  if(!descriptor)return null;
  const url=new URLSearchParams({asset,id:ad.id});
  if(ad.post!=null)url.set('post',String(ad.post));
  if(!full && asset==='media' && descriptor.kind==='video')url.set('preview','1');
  return {...descriptor,path:'/api/chats/'+encodeURIComponent(ad.peer)+'/sponsors?'+url,playing:full && descriptor.kind==='video',
    animated:!!descriptor.animated || (full && descriptor.kind==='video')};
}

export function adRef(ad,kind='button',entity){
  return {peer:ad.peer,post:ad.post,id:ad.id,kind,entity};
}

export function adBubble(ad) {
  const open=item(ad.button || t('Открыть'),'sponsorClick',adRef(ad),'open');
  const details=item(t('Об объявлении'),'sponsorOptions',adRef(ad),'options');
  const media=item(t('Открыть вложение'),'sponsorClick',adRef(ad,'media'));
  const rows=(ad.entities || []).flatMap((_,i)=>{
    const link=adEntity(ad,i);
    return link?[[item(link.label,'sponsorClick',adRef(ad,'text',i),'entity'+i)]]:[];
  });
  if(ad.visual?.kind==='video')rows.push([item(t('На весь экран'),'sponsorPlayer',adRef(ad),'expand')]);
  rows.push([open,details]);
  return {id:'ad:'+ad.id,sponsored:ad,body:ad.text,rich:ad.entities,rows,date:0,
    adPhoto:adImage(ad,'avatar'),visual:adImage(ad,'media'),mediaAction:media,openAd:open};
}

export function decorateFeed(chat,state) {
  const batch=state.sponsors;
  if(!batch || batch.peer!==state.active || batch.expires<=Date.now() || !batch.items.length)return;
  if(state.peer.kind==='bot')chat.botAd=batch.items[0];
  else if(!chat.newer){
    chat.messages.push(...batch.items.slice(0,batch.shown).map(adBubble));
    chat.nextSponsor=batch.shown<batch.items.length;
  }
}

// A viewport can show a long text across several frames. Each reported line must have been fully visible.
export function adLinesOnScreen(layout,top) {
  const offset=layout.contentTop-top+Math.max(0,layout.viewport-layout.height);
  const rows=[];
  for(const b of layout.bubbles) {
    const ad=b.message.sponsored;
    if(!ad)continue;
    const count=b.lines.length,visible=[];
    const titleY=b.y+offset+5;
    if(titleY>=layout.contentTop && titleY+26<=245)visible.push(-1);
    for(let i=0;i<count;i++){
      const baseline=b.y+offset+b.headerSpace+b.mediaHeight+23+b.lineOffsets[i];
      if(baseline-18>=layout.contentTop && baseline+4<=245)visible.push(i);
    }
    if(visible.length)rows.push({ref:adRef(ad),count,visible});
  }
  return rows;
}

export function exposureTracker(send) {
  const items=new Map();
  let epoch=0;
  return {
    present(frames){
      for(const frame of frames || []){
        const {ref,count,visible}=frame;
        // A one-line banner and a multi-line expanded message have independent layouts.
        const root=JSON.stringify([ref.peer,ref.post,ref.id]);
        let record=items.get(root);
        if(!record){record={layouts:new Map(),retry:0};items.set(root,record);}
        if(record.done || record.pending || Date.now()<record.retry)continue;
        const lines=record.layouts.get(count) || new Set();
        record.layouts.set(count,lines);
        for(const index of visible)lines.add(index);
        if(lines.size<count+1)continue;
        record.pending=true;
        const session=epoch;
        Promise.resolve().then(()=>{if(epoch===session)return send(ref);}).then(()=>{record.done=true;})
          .catch(error=>{record.done=error.status===410;record.retry=Date.now()+30000;}).finally(()=>{record.pending=false;});
      }
    },
    reset(){epoch++;items.clear();},
  };
}

// Ad durations count decoded video playtime. A pause, a seek or a different video resets the sample baseline.
export function videoAdClock() {
  let previous,visibleSince,nextAt=0,index=0,elapsed=0,batch=null;
  const current=()=>visibleSince==null?null:batch?.items[index];
  function hide(){
    visibleSince=null;index++;nextAt=elapsed+(batch?.betweenDelay || 0);
  }
  return {
    load(data){batch=data;nextAt=data.startDelay || 0;},
    sample(sample,now){
      if(sample && previous?.path===sample.path && sample.time>=previous.time){
        const delta=sample.time-previous.time;
        if(now>=previous.now && now-previous.now<2000 && delta<=(now-previous.now)/1000*1.25+.08)elapsed+=delta;
      }
      previous=sample?{...sample,now}:null;
      const before=current();
      if(before && elapsed-visibleSince>=before.maxDuration)hide();
      if(sample && !current() && batch?.items[index] && elapsed>=nextAt)visibleSince=elapsed;
      return this.overlay();
    },
    overlay(){
      const ad=current();
      return ad?{ad,canHide:elapsed-visibleSince>=ad.minDuration}:null;
    },
    dismiss(){if(!this.overlay()?.canHide)return false;hide();return true;},
    remove(id){if(current()?.id===id)hide();},
    hideAll(){visibleSince=null;index=batch?.items.length || 0;},
  };
}
