import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';

const unpack=promisify(gunzip);
const invalid=()=>new Error('Формат анимированного стикера не поддерживается.');
// Telegram TGS is a self-contained vector composition. The player receives no images, URLs, fonts or segments.
export async function stickerAnimation(bytes){
  if(bytes.length>65536)throw invalid();
  const raw=await unpack(bytes,{maxOutputLength:3*1024*1024});
  const data=JSON.parse(raw);
  if(!data || !Number.isInteger(data.w) || !Number.isInteger(data.h) || Math.min(data.w,data.h)<1 ||
     Math.max(data.w,data.h)>512 || !Number.isFinite(data.fr) || data.fr<1 || data.fr>60 ||
     !Number.isFinite(data.ip) || !Number.isFinite(data.op) || data.op<=data.ip || data.op-data.ip>data.fr*3+1 ||
     data.segments?.length || data.fonts || data.chars?.length || data.assets!=null && !Array.isArray(data.assets))throw invalid();
  const assets=new Map();
  for(const asset of data.assets || []){
    if(!asset || typeof asset.id!=='string' || assets.has(asset.id) || !Array.isArray(asset.layers) || asset.p || asset.u)throw invalid();
    assets.set(asset.id,asset.layers);
  }
  let visits=0;
  const used=new Set();
  function inspect(layers,seen){
    if(!Array.isArray(layers) || seen.size>20)throw invalid();
    const parents=new Map(layers.map(layer=>[layer?.ind,layer?.parent]));
    for(const layer of layers){
      if(++visits>1500 || !layer || ![0,1,3,4].includes(layer.ty))throw invalid();
      let parent=layer.parent;
      const chain=new Set();
      while(parent!=null){
        if(chain.has(parent) || chain.size>100)throw invalid();
        chain.add(parent);parent=parents.get(parent);
      }
      if(layer.ty===0){
        if(seen.has(layer.refId))throw invalid();
        used.add(layer.refId);
        inspect(assets.get(layer.refId),new Set([...seen,layer.refId]));
      }
    }
  }
  inspect(data.layers,new Set());
  // Discard unused assets. Lottie's preparation pass also traverses its asset table.
  return Buffer.from(JSON.stringify({v:data.v,w:data.w,h:data.h,fr:data.fr,ip:data.ip,op:data.op,layers:data.layers,
    assets:[...used].map(id=>({id,layers:assets.get(id)}))}));
}
