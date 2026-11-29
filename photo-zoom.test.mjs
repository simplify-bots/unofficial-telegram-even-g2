import {invertedPhotoTones,tonePhotoPixels} from './src/photo-tones.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {openPhotoZoom,photoWindow,panPhoto,changePhotoZoom,photoRegions} from './src/photo-zoom.js';

for(const [width,height] of [[600,2400],[2560,700],[512,512]]){
  test('Видны противоположные углы фотографии '+width+'×'+height,()=>{
    const image={width,height,path:'/api/chats/9/media/20/7?topic=3&reveal=1&preview=grid'};
    const view=openPhotoZoom(image),url=new URL(view.image.path,'http://localhost');
    assert.equal(url.searchParams.get('detail'),'1');assert.equal(url.searchParams.get('topic'),'3');
    assert.equal(url.searchParams.get('reveal'),'1');assert.equal(url.searchParams.has('preview'),false);
    view.level=1;
    for(const axis of ['x','y']){
      view.axis=axis;
      for(let i=0;i<100;i++)panPhoto(view,-1);
      assert.equal(photoWindow(image,view)[axis],0);
      for(let i=0;i<100;i++)panPhoto(view,1);
      const crop=photoWindow(image,view);
      assert.ok(Math.abs(axis==='x'?crop.x+crop.w-width:crop.y+crop.h-height)<.001);
    }
  });
}

test('при изменении масштаба выбранный фрагмент остаётся в центре, у края видна только фотография',()=>{
  for(const [width,height] of [[600,2400],[2560,700],[512,512]]){
    const image={width,height,path:'/photo'},view=openPhotoZoom(image);
    view.y=.22;view.x=.78;
    const start=photoWindow(image,view);
    for(const step of [1,1,-1,-1]){
      changePhotoZoom(view,step);
      const now=photoWindow(image,view);
      assert.ok(Math.abs(now.x+now.w/2-start.x-start.w/2)<.001);
      assert.ok(Math.abs(now.y+now.h/2-start.y-start.h/2)<.001);
    }
    changePhotoZoom(view,1);
    view.x=1;view.y=0;
    changePhotoZoom(view,-1);
    const corner=photoWindow(image,view);
    assert.ok(Math.abs(corner.x+corner.w-width)<.001);
    assert.equal(corner.y,0);
  }
});

test('обзор достигает всех краёв текущего масштаба максимум за восемь шагов',()=>{
  for(const [width,height] of [[840,1200],[40,9000],[9000,40],[1080,1080]]){
    const image={width,height,path:'/photo'},view=openPhotoZoom(image);
    for(let level=0;level<=2;level++){
      view.level=level;view.x=.85;view.y=.72;
      const regions=photoRegions(view);
      assert.ok(regions.points.length>1 && regions.points.length<=9);
      const crops=regions.points.map(point=>photoWindow(image,{...view,...point}));
      assert.equal(crops[0].x,0);assert.equal(crops[0].y,0);
      const end=crops.at(-1);
      assert.ok(Math.abs(end.x+end.w-width)<1e-6 && Math.abs(end.y+end.h-height)<1e-6);
      const distance=p=>Math.hypot((p.x-view.x)*(width-end.w),(p.y-view.y)*(height-end.h));
      assert.equal(distance(regions.points[regions.selected]),Math.min(...regions.points.map(distance)));
    }
  }
});

test('негатив меняет светлые и тёмные тона местами на любом фоне и сохраняет контраст при сдвиге',()=>{
  const page=(paper,ink,transparent=false)=>{
    const pixels=new Uint8ClampedArray(100*4);
    for(let i=0;i<100;i++){
      const value=i<90?paper:ink;
      pixels.set([value,value,value,i<90 && transparent?0:255],i*4);
    }
    return pixels;
  };
  for(const [paper,ink] of [[242,119],[32,182],[215,168]]){
    const field=page(paper,ink),table=invertedPhotoTones(field);
    const filtered=field.slice();tonePhotoPixels({data:filtered,width:10},table);
    const [bright,dark]=paper>ink?[filtered[99*4],filtered[0]]:[filtered[0],filtered[99*4]];
    assert.equal(dark,0);assert.ok(bright>=51);
    assert.equal(new Set(filtered.filter((_,i)=>i%4===0)).size,2);
    assert.ok(table.every((level,i)=>i===0 || level<=table[i-1]));
    const partial=page(ink,ink);tonePhotoPixels({data:partial,width:10},table);
    assert.equal(partial[0],filtered[99*4]);
  }
  for(const ink of [0,15,239,255]){
    const field=page(0,ink,true);
    tonePhotoPixels({data:field,width:10},invertedPhotoTones(field));
    assert.equal(field[3],0);assert.equal(field[99*4+3],255);
    assert.ok(ink<128?field[99*4]>=100:field[99*4]===0);
  }
});
