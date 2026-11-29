// Release offscreen media, apart from the nearby decoded thumbnails retained by the gallery.
export function visibleMedia(load, repaint) {
  const items = new Map();
  // Keep only the position chosen by the reader when an offscreen GIF releases its decoder.
  const pausedGifs = new Map();
  let visible = new Set();
  let animation;
  function animate(){
    if(!animation)animation=setTimeout(()=>{animation=null;repaint();},180);
  }
  const dispose = item => {
    clearTimeout(item.retryTimer);
    item.controller.abort();
    if (item.element instanceof HTMLVideoElement) { item.element.pause(); item.element.removeAttribute('src'); item.element.load(); }
    item.player?.destroy();
    item.decoder?.close(); item.bitmap?.close();
    if (item.url) URL.revokeObjectURL(item.url);
  };

  async function start(item, image) {
    let blob;
    try {
      const asset=await load(image);
      blob=asset?.blob;item.textColor=asset?.textColor;
    } catch(error) {
      if(item.controller.signal.aborted)return;
      const status=error?.status;
      const delays=status===404 ? [1200,5000] : [1200,4000,12000,30000];
      const delay=delays[item.failures++];
      const retryable=!status || status===404 || status===408 || status===429 || status>=500;
      if(retryable && delay!==undefined){
        item.retryTimer=setTimeout(()=>void start(item,image),Math.max(delay,error?.retryAfterMs || 0));
      }else item.error=true;
      repaint();return;
    }
    if(item.controller.signal.aborted)return;
    if(!blob){item.error=true;repaint();return;}
    try {
      if(blob.type==='application/vnd.even.tgs+json'){
        const [{default:lottie},data]=await Promise.all([import('lottie-web/build/player/lottie_light_canvas.min.js'),blob.text().then(JSON.parse)]);
        if(item.controller.signal.aborted)return;
        const surface=document.createElement('canvas');
        surface.width=data.w;surface.height=data.h;
        item.player=lottie.loadAnimation({renderer:'canvas',autoplay:false,loop:false,autoloadSegments:false,animationData:data,
          rendererSettings:{context:surface.getContext('2d'),clearCanvas:true,dpr:1}});
        item.player.setSubframe(false);
        item.player.addEventListener('DOMLoaded',()=>{if(!item.controller.signal.aborted)repaint();});
        item.player.addEventListener('data_failed',()=>{item.error=true;if(!item.controller.signal.aborted)repaint();});
        item.element=surface;item.started=performance.now();item.elapsed=0;
      }else if (blob.type === 'image/gif' && typeof ImageDecoder !== 'undefined' && await ImageDecoder.isTypeSupported('image/gif')) {
        const decoder = new ImageDecoder({data:await blob.arrayBuffer(),type:'image/gif'});
        if (item.controller.signal.aborted) { decoder.close(); return; }
        item.decoder=decoder;
        await decoder.tracks.ready;
        item.count=decoder.tracks.selectedTrack.frameCount;
        item.next=0;
      } else {
        item.url=URL.createObjectURL(blob);
        if (blob.type.startsWith('video/')) {
          const video=document.createElement('video');
          video.muted=true;video.playsInline=true;video.loop=['gif','sticker'].includes(image.kind);video.preload='auto';
          video.onseeked=()=>{if(!item.controller.signal.aborted)repaint();};
          if(!video.loop)video.onended=()=>{if(!item.controller.signal.aborted){item.paused=true;repaint();}};
          if(image.resumeTime>0)video.addEventListener('loadedmetadata',()=>{
            if(image.resumeTime<video.duration)video.currentTime=image.resumeTime;
          },{once:true});
          video.onloadeddata=()=>{if(!item.controller.signal.aborted)repaint();};
          item.element=video;video.src=item.url;
          if(!item.paused)await video.play().catch(error=>{
            if(error.name!=='AbortError')throw error;
          });
        } else {
          item.still=true;
          const bitmap=new Image();
          bitmap.src=item.url;await bitmap.decode();item.element=bitmap;
        }
      }
      if (!item.controller.signal.aborted) repaint();
    } catch { if (!item.controller.signal.aborted) {item.error=true;repaint();} }
  }

  async function decode(item) {
    item.decoding=true;
    try {
      const {image}=await item.decoder.decode({frameIndex:item.index});
      if(item.controller.signal.aborted || item.paused && item.bitmap){image.close();return;}
      item.bitmap?.close();item.bitmap=image;
      item.frameIndex=item.index;
      item.next=performance.now()+Math.max(80,(image.duration || 100000)/1000);
      item.index=(item.index+1)%item.count;
      repaint();
    } catch { item.error=true; } finally {item.decoding=false;}
  }

  function get(image) {
    const id=image.frozen?image.path+'#first':image.path;
    visible.add(id);
    if(!items.has(id)){
      const saved=pausedGifs.get(id);
      const item={controller:new AbortController(),requestedAt:performance.now(),gif:image.kind==='gif',paused:!!image.frozen || !!saved,index:saved?.index ?? 0,failures:0};
      items.set(id,item);
      void start(item,{...image,resumeTime:saved?.time ?? image.resumeTime,signal:item.controller.signal});
    }
    const item=items.get(id);
    if (item.decoder && item.count && !item.decoding && !item.error && (!item.paused || !item.bitmap) && performance.now()>=item.next) void decode(item);
    if(item.player?.isLoaded && (!item.paused || item.lastFrame===undefined)){
      const frame=image.frozen?0:Math.floor((performance.now()-item.started)*item.player.frameRate/1000) % Math.max(1,item.player.totalFrames);
      if(frame!==item.lastFrame){item.player.goToAndStop(frame,true);item.lastFrame=frame;}
    }
    if((image.kind==='gif' || image.animated) && !item.still && !item.paused && !item.error)animate();
    const element=item.bitmap || item.element;
    const ready=(!item.player || item.lastFrame!==undefined) && (!(element instanceof HTMLVideoElement) || element.readyState>=2);
    return {element:ready?element:null,paused:item.paused,error:item.error,textColor:item.textColor,
      previewDue:item.error || performance.now()-item.requestedAt>=240};
  }
  return {
    begin(){visible=new Set();},
    retainThumbnails(paths){
      for(const path of paths){
        const item=items.get(path);
        if(item?.still && item.element)visible.add(path);
      }
    },
    end(){for(const [id,item] of items) if(!visible.has(id)){dispose(item);items.delete(id);}},
    get,animate,
    paused(path){return items.get(path)?.paused ?? pausedGifs.has(path);},
    position(path){
      const item=items.get(path),video=item?.element;
      if(!(video instanceof HTMLVideoElement) || video.readyState<2)return null;
      return {path,time:video.currentTime,duration:video.duration,played:video.played.length>0 && !video.seeking,
        ended:video.ended,playing:!video.seeking && !video.paused && !video.ended && !item.paused};
    },
    seek(path,seconds){
      const video=items.get(path)?.element;
      if(!(video instanceof HTMLVideoElement) || !Number.isFinite(video.duration) || !Number.isFinite(seconds))return false;
      video.currentTime=Math.min(video.duration,Math.max(0,seconds));
      return true;
    },
    sound(path,enabled){
      const video=items.get(path)?.element;
      if(!(video instanceof HTMLVideoElement))return false;
      video.muted=!enabled;
      return true;
    },
    toggle(id){ const item=items.get(id);if(!item)return;item.paused=!item.paused;
      if(item.gif){
        if(item.paused){
          pausedGifs.set(id,{time:item.element?.currentTime ?? 0,index:item.frameIndex ?? 0});
          if(pausedGifs.size>128)pausedGifs.delete(pausedGifs.keys().next().value);
        }else pausedGifs.delete(id);
      }
      if(item.player){if(item.paused)item.elapsed=performance.now()-item.started;else item.started=performance.now()-item.elapsed;}
      if(item.element instanceof HTMLVideoElement){if(item.paused)item.element.pause();else {
        if(item.element.ended)item.element.currentTime=0;
        void item.element.play().catch(error=>{if(error.name!=='AbortError' && !item.controller.signal.aborted){item.paused=true;repaint();}});
      }}
      repaint();},
    clear(){for(const item of items.values())dispose(item);items.clear();pausedGifs.clear();clearTimeout(animation);animation=null;},
  };
}
