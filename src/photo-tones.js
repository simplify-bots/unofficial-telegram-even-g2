// Measured from the Even Hub Simulator 0.9.5. Higher source levels all saturate.
export const simulatorGreen = [0,96,131,157,179,197,214,230,244,255,255,255,255,255,255,255];

// Distribute the nearest display levels over a 4 × 4 patch. Anchor the pattern
// to the image so it stays in place while the message scrolls.
const bayer = [0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
const levels = new Uint8Array(256*16);
for(let light=0;light<256;light++){
  const high=simulatorGreen.findIndex(value=>value>=light);
  const low=Math.max(0,high-1);
  const fraction=high===low?0:(light-simulatorGreen[low])/(simulatorGreen[high]-simulatorGreen[low]);
  for(let tile=0;tile<16;tile++)levels[light*16+tile]=(fraction>(bayer[tile]+.5)/16?high:low)*17;
}

export function photoDisplayTone(light,x,y){
  return levels[light*16+((y&3)*4)+(x&3)];
}

export function tonePhotoPixels({data,width},invertedTones=null){
  let i=0;
  for(let y=0;i<data.length;y++){
    for(let x=0;x<width;x++,i+=4){
      const light=(54*data[i]+183*data[i+1]+19*data[i+2]+128)>>8;
      const value=invertedTones ? invertedTones[light] : photoDisplayTone(light,x,y);
      data[i]=data[i+1]=data[i+2]=value;
    }
  }
}

// Calibrate contrast on the whole image so a pan or zoom keeps the same negative.
export function invertedPhotoTones(pixels){
  const bins=new Uint32Array(256);
  let count=0;
  for(let i=0;i<pixels.length;i+=4){
    if(pixels[i+3]<96)continue;
    bins[(54*pixels[i]+183*pixels[i+1]+19*pixels[i+2]+128)>>8]++;
    count++;
  }
  const quantile=fraction=>{
    const target=Math.max(1,Math.ceil(count*fraction));
    let sum=0;
    for(let i=0;i<256;i++){sum+=bins[i];if(sum>=target)return i;}
    return 0;
  };
  const shadow=quantile(.02),highlight=quantile(.98);
  // A flat image has no contrast range to stretch. Use its actual luminance.
  const white=shadow===highlight ? 255 : Math.max(64,highlight);
  const range=shadow===highlight ? 255 : Math.max(64,white-shadow);
  const table=new Uint8Array(256);
  for(let light=0;light<256;light++){
    const contrast=(white-light)/range;
    const target=Math.min(255,Math.max(0,Math.round(contrast*255)));
    const high=simulatorGreen.findIndex(level=>level>=target),low=Math.max(0,high-1);
    table[light]=(target-simulatorGreen[low]<=simulatorGreen[high]-target?low:high)*17;
  }
  return table;
}

const invertedTables=new WeakMap();
function sourceInvertedTones(source,sourceWidth,sourceHeight){
  if(!invertedTables.has(source)){
    const scale=Math.min(1,192/Math.max(sourceWidth,sourceHeight));
    const sample=document.createElement('canvas');
    sample.width=Math.max(1,Math.round(sourceWidth*scale));
    sample.height=Math.max(1,Math.round(sourceHeight*scale));
    const ctx=sample.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(source,0,0,sample.width,sample.height);
    invertedTables.set(source,invertedPhotoTones(ctx.getImageData(0,0,sample.width,sample.height).data));
  }
  return invertedTables.get(source);
}

const fullSurfaces=new WeakMap();
const croppedSurfaces=new WeakMap();
export function drawPhoto(context,source,x,y,w,h,sourceWidth=source.naturalWidth || source.width,sourceHeight=source.naturalHeight || source.height,cover=false,tint=false,crop=null,inverted=false){
  const width=Math.max(1,Math.round(w)),height=Math.max(1,Math.round(h));
  const scale=cover?Math.max(width/sourceWidth,height/sourceHeight):Math.min(width/sourceWidth,height/sourceHeight);
  const imageWidth=sourceWidth*scale,imageHeight=sourceHeight*scale;
  const frame=source instanceof HTMLCanvasElement ? null : source.currentTime ?? 0;
  const surfaces=crop?croppedSurfaces:fullSurfaces;
  let entry=surfaces.get(source);
  if(!entry || entry.canvas.width!==width || entry.canvas.height!==height){
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    entry={canvas,ctx:canvas.getContext('2d',{willReadFrequently:true})};
    surfaces.set(source,entry);
  }
  const sameCrop=crop ? entry.crop && ['x','y','w','h'].every(k=>entry.crop[k]===crop[k]) : !entry.crop;
  if(!sameCrop || frame===null || entry.frame!==frame || entry.scale!==scale || entry.tint!==tint || entry.inverted!==inverted){
    entry.ctx.clearRect(0,0,width,height);
    entry.crop=crop;
    if(crop)entry.ctx.drawImage(source,crop.x,crop.y,crop.w,crop.h,0,0,width,height);
    else entry.ctx.drawImage(source,(width-imageWidth)/2,(height-imageHeight)/2,imageWidth,imageHeight);
    if(tint){
      entry.ctx.globalCompositeOperation='source-in';entry.ctx.fillStyle=tint===true?'#fff':tint;entry.ctx.fillRect(0,0,width,height);
      entry.ctx.globalCompositeOperation='source-over';
    }else{
      const pixels=entry.ctx.getImageData(0,0,width,height);
      tonePhotoPixels(pixels,inverted?sourceInvertedTones(source,sourceWidth,sourceHeight):null);
      entry.ctx.putImageData(pixels,0,0);
    }
    entry.tint=tint;entry.inverted=inverted;
    entry.frame=frame;entry.scale=scale;
  }
  context.drawImage(entry.canvas,x,y,w,h);
}
