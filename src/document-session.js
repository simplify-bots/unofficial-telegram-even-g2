import {documentLimits,documentSizeError,textCharset} from './document-format.js';
import {decodeDocumentText,documentBounds,documentLines,readerFrame,textFormatError} from './document-reader.js';

export function documentSession(view,file,fetchFile,notify){
  const lifetime=new AbortController();
  let task,pdf,renderer,pageRequest,lines;

  function fail(message){
    if(lifetime.signal.aborted)return;
    Object.assign(view,{status:'error',error:message,canvas:null,rows:[],tools:false});
    notify();
  }
  async function page(number,fromEnd=false){
    if(number<1 || number>view.count || lifetime.signal.aborted)return;
    pageRequest?.abort();
    Object.assign(view,{page:number,x:0,y:0,axis:'y',tools:false});
    if(view.kind==='text'){
      view.rows=lines.slice((number-1)*readerFrame.lines,number*readerFrame.lines);
      view.status='ready';notify();return;
    }
    const request=new AbortController();
    pageRequest=request;
    Object.assign(view,{status:'loading',canvas:null});notify();
    try{
      const canvas=await renderer(pdf,number,request.signal);
      if(request.signal.aborted)return;
      view.canvas=canvas;view.y=fromEnd?documentBounds(canvas,view.zoom).maxY:0;
      view.status='ready';notify();
    }catch{
      if(!request.signal.aborted)fail('Не удалось прочитать страницу PDF.');
    }
  }
  async function load(){
    const limit=documentLimits[view.kind];
    if(file.size>limit){fail(documentSizeError(view.kind));return;}
    let bytes,charset;
    try{
      const response=await fetchFile(lifetime.signal);
      if(response.status===413 || Number(response.headers.get('content-length'))>limit){fail(documentSizeError(view.kind));return;}
      if(!response.ok){fail(response.status===404?'Документ больше недоступен.':'Не удалось загрузить документ.');return;}
      charset=textCharset(response.headers.get('content-type'));
      bytes=new Uint8Array(await response.arrayBuffer());
      if(bytes.length>limit){fail(documentSizeError(view.kind));return;}
    }catch{fail('Не удалось загрузить документ.');return;}
    if(lifetime.signal.aborted)return;
    try{
      if(view.kind==='pdf'){
        const module=await import('./pdf-reader.js');
        if(lifetime.signal.aborted)return;
        renderer=module.renderPDFPage;
        task=module.loadPDF(bytes);
        pdf=await task.promise;
        if(lifetime.signal.aborted)return;
        view.count=pdf.numPages;
      }else{
        const text=decodeDocumentText(bytes,charset);
        view.empty=!text.length;
        lines=documentLines(text);view.count=Math.ceil(lines.length/readerFrame.lines);
      }
      await page(1);
    }catch(error){
      fail(view.kind==='text'?textFormatError:error.name==='PasswordException'?'Этот PDF защищён паролем.':'Не удалось прочитать PDF.');
    }
  }
  function scroll(direction){
    if(view.tools || ![-1,1].includes(direction))return;
    if(view.status==='error' && pdf){void page(view.page+direction);return;}
    if(view.status!=='ready')return;
    if(view.canvas){
      const {maxX,maxY}=documentBounds(view.canvas,view.zoom);
      const horizontal=view.axis==='x',axis=horizontal?'x':'y';
      const step=horizontal?readerFrame.width-60:readerFrame.height-30;
      const next=Math.max(0,Math.min(horizontal?maxX:maxY,view[axis]+direction*step));
      if(next!==view[axis]){view[axis]=next;notify();return;}
      if(horizontal)return;
    }
    void page(view.page+direction,direction<0);
  }
  function zoom(){
    if(!view.canvas)return;
    const old=view.zoom;
    view.zoom=old===1?1.5:old===1.5?2.5:1;
    const {maxX,maxY}=documentBounds(view.canvas,view.zoom),ratio=view.zoom/old;
    view.x=Math.round(Math.min(maxX,Math.max(0,(view.x+readerFrame.width/2)*ratio-readerFrame.width/2)));
    view.y=Math.round(Math.min(maxY,Math.max(0,(view.y+readerFrame.height/2)*ratio-readerFrame.height/2)));
    if(view.zoom===1)view.axis='y';
    view.tools=false;notify();
  }
  function dispose(){
    lifetime.abort();pageRequest?.abort();
    void task?.destroy().catch(()=>{});
    view.canvas=null;view.rows=[];lines=null;pdf=null;
  }
  return {view,load,page,scroll,zoom,dispose};
}
