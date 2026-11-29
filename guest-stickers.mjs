import {AppError} from './telegram.mjs';

// Original Studio Signals artwork. The picker and the animated player use the same outlines.
const packs=[
  {id:'310',name:'Studio Signals',ids:['311','312','313']},
  {id:'320',name:'After Hours',ids:['321','322','323']},
];
const designs=[
  {id:'311',emoji:'💛',points:[[-25,-7],[-24,-15],[-17,-21],[-10,-22],[0,-16],[10,-22],[17,-21],[24,-15],[25,-7],[22,1],[0,24],[-22,1]]},
  {id:'312',emoji:'🚀',points:[[-25,-3],[26,-23],[14,21],[2,10],[-5,19],[-6,5],[14,-12],[-10,2]]},
  {id:'313',emoji:'✨',points:[[0,-28],[6,-8],[24,0],[7,6],[0,27],[-7,7],[-26,0],[-7,-7]]},
  {id:'321',emoji:'🌙',points:[[-8,-25],[-17,-18],[-24,-7],[-24,5],[-18,17],[-6,24],[7,24],[20,16],[25,6],[14,10],[2,9],[-8,2],[-13,-10]]},
  {id:'322',emoji:'⚡',points:[[3,-27],[-20,5],[-3,5],[-8,27],[22,-9],[5,-9],[13,-27]]},
  {id:'323',emoji:'👑',points:[[-25,-13],[-12,-1],[0,-22],[13,-1],[25,-13],[19,16],[-19,16]]},
];
const fixed=k=>({a:0,k});
const catalog=new Map(designs.map(({id,emoji,points})=>{
  const visual={kind:'sticker',key:id,animated:true,width:64,height:64};
  const thumb=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="-32 -32 64 64"><polygon fill="white" points="'+points.map(p=>p.join(',')).join(' ')+'"/></svg>');
  const tangent=points.map(()=>[0,0]);
  const frames=[0,-12,-7,0,9,5,0].map((angle,i)=>({t:i*2,s:[angle],h:1}));
  const body=Buffer.from(JSON.stringify({v:'5.7.0',w:64,h:64,fr:12,ip:0,op:12,layers:[{
    ind:1,ty:4,ip:0,op:12,st:0,sr:1,ks:{o:fixed(100),r:{a:1,k:frames},p:fixed([32,32,0]),a:fixed([0,0,0]),s:fixed([100,100,100])},
    shapes:[{ty:'sh',ks:fixed({i:tangent,o:tangent,v:points,c:true})},{ty:'fl',c:fixed([1,1,1,1]),o:fixed(100),r:1}],
  }]}));
  return [id,{item:{id,emoji,visual,thumb:true},thumb,body}];
}));
export const stickerState=()=>({recent:[...catalog.keys()],favorites:['313']});
export function guestSticker(id){
  const sticker=catalog.get(id);
  if(!sticker)throw new AppError(404,'Стикер больше недоступен.');
  return sticker;
}
export function guestStickerLibrary(state,id){
  const stickers=[...catalog.values()].map(s=>s.item);
  if(id!==null){
    const pack=packs.find(p=>p.id===id);
    if(!pack)throw new AppError(404,'Набор стикеров больше недоступен.');
    return {stickers:pack.ids.map(key=>guestSticker(key).item)};
  }
  return {packs:packs.map(({id,name})=>({id,name})),stickers,recentIds:state.recent,favoriteIds:state.favorites};
}
export function favoriteGuestSticker(state,{id,favorite}){
  guestSticker(id);
  if(typeof favorite!=='boolean')throw new AppError(400,'Проверь выбранное действие.');
  state.favorites=state.favorites.filter(k=>k!==id);
  if(favorite)state.favorites.unshift(id);
  return guestStickerLibrary(state,null);
}

