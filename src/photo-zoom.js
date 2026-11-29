// The viewing window uses the same pixel coordinates in the preview and on G2.
const width = 568, height = 203;
const clamp = n => Math.max(0, Math.min(1, n));

export function photoWindow(image, view) {
  const fit = Math.min(width / image.width, height / image.height);
  const scale = Math.max(width / image.width, fit * 2) * 2 ** view.level;
  const w = Math.min(image.width, width / scale), h = Math.min(image.height, height / scale);
  return {x: (image.width-w)*clamp(view.x), y: (image.height-h)*clamp(view.y), w, h,
    dw: w*scale, dh: h*scale, magnification: scale/fit};
}

export function panPhoto(view, direction) {
  const crop = photoWindow(view.image, view);
  const horizontal = view.axis === 'x', span = horizontal ? crop.w : crop.h;
  const limit = (horizontal ? view.image.width : view.image.height) - span;
  if (limit > 0) view[view.axis] = clamp(view[view.axis] + direction * .65 * span / limit);
}

export function changePhotoZoom(view, direction) {
  const previous=photoWindow(view.image,view);
  view.level=Math.max(0,Math.min(2,view.level+direction));
  const crop=photoWindow(view.image,view);
  const left=view.image.width-crop.w, top=view.image.height-crop.h;
  // Keep the source pixel at the centre of the lenses in place when magnifying text.
  view.x=left>0 ? clamp((previous.x+(previous.w-crop.w)/2)/left) : .5;
  view.y=top>0 ? clamp((previous.y+(previous.h-crop.h)/2)/top) : .5;
  if(left<.001)view.axis='y';
  else if(top<.001)view.axis='x';
}

export function openPhotoZoom(image) {
  const params = new URL(image.path, 'http://localhost');
  params.searchParams.delete('preview');
  params.searchParams.set('detail', '1');
  const view = {name:'photoZoom', image:{...image,path:params.pathname+params.search},
    level:0, x:.5, y:0, axis:'y', tools:false};
  const crop = photoWindow(image,view);
  if (crop.h >= image.height - .001) view.axis='x';
  return view;
}

// The glasses have one scroll axis. A short, row-major tour reaches both edges
// even on a long receipt. Fine panning continues from the chosen region.
export function photoRegions(view) {
  const crop=photoWindow(view.image,view);
  const stops=(extent,span,max)=>Math.max(1,Math.min(max,Math.ceil(extent/span-1e-8)));
  const columns=stops(view.image.width,crop.w,crop.h>=view.image.height-.001?5:3);
  const rows=stops(view.image.height,crop.h,columns===1?5:3);
  const points=[];
  for(let row=0;row<rows;row++){
    for(let column=0;column<columns;column++){
      points.push({x:columns>1?column/(columns-1):.5,y:rows>1?row/(rows-1):.5});
    }
  }
  const selected=Math.round(view.y*(rows-1))*columns+Math.round(view.x*(columns-1));
  return {columns,rows,points,selected};
}
