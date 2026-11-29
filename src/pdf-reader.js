import {getDocument, GlobalWorkerOptions} from 'pdfjs-dist/legacy/build/pdf.mjs';
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc=worker;

export function loadPDF(data) {
  const resources=new URL('pdfjs/',document.baseURI).href;
  return getDocument({data, cMapUrl:resources+'cmaps/', cMapPacked:true, standardFontDataUrl:resources+'standard_fonts/',
    wasmUrl:resources+'wasm/', iccUrl:resources+'iccs/', enableXfa:false, useSystemFonts:true, maxImageSize:32*1024*1024,
    canvasMaxAreaInBytes:32*1024*1024, stopAtErrors:true});
}

export async function renderPDFPage(pdf,number,signal) {
  const page=await pdf.getPage(number);
  signal.throwIfAborted();
  const size=page.getViewport({scale:1});
  if (![size.width,size.height].every(n=>Number.isFinite(n) && n>0))throw Error('Invalid PDF page');
  const scale=Math.min(1656/size.width,4096/size.height,Math.sqrt(4_000_000/(size.width*size.height)));
  const viewport=page.getViewport({scale});
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.ceil(viewport.width));canvas.height=Math.max(1,Math.ceil(viewport.height));
  // G2 may keep its companion WebView in the background while the glasses are active.
  // PDF.js schedules static print rendering independently of the window's animation frames.
  const render=page.render({canvas,viewport,intent:'print',background:'white'});
  const cancel=()=>render.cancel();
  signal.addEventListener('abort',cancel,{once:true});
  try {
    await render.promise;
    signal.throwIfAborted();
    return canvas;
  } finally {
    signal.removeEventListener('abort',cancel);
    page.cleanup();
  }
}
