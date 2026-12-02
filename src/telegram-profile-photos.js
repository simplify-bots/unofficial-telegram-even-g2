import {Api,utils} from 'teleproto';
import {currentProfilePhotoId} from './telegram-chat-info.js';
import {AppError} from './app-error.js';
import {belongsToChat} from './telegram-message-parts.js';

const pageSize=12;
function photoItem(photo,key){
  if(!(photo instanceof Api.Photo))return null;
  const size=photo.sizes?.filter(s=>s.w && s.h).sort((a,b)=>b.w-a.w)[0];
  return size?{id:String(photo.id),key,date:photo.date,width:size.w,height:size.h}:null;
}
function checked(value,isMessage=false){
  if(!/^[1-9]\d{0,18}$/.test(value) || BigInt(value)>(isMessage?2147483647n:9223372036854775807n))
    throw new AppError(400,'Некорректная фотография профиля.');
  return isMessage?Number(value):BigInt(value);
}
function chatPhotos(client,entry,params){
  return client.getMessages(entry.peer,{filter:new Api.InputMessagesFilterChatPhotos({}),...params});
}
export async function listProfilePhotos(client,entry,cursor){
  const isUser=entry.entity instanceof Api.User;
  const offset=cursor?checked(cursor,!isUser):0;
  const photos=[],current=currentProfilePhotoId(entry);
  const add=(photo,key)=>{
    const item=photoItem(photo,key);
    if(!item)return;
    if(item.id!==current){if(!photos.some(p=>p.id===item.id))photos.push(item);}
    else if(photos[0]?.key==='current')Object.assign(photos[0],item,{key:'current'});
  };
  if(!cursor && current)photos.push({id:current,key:'current',width:640,height:640});
  let next=null;
  if(isUser){
    const {photos:raw}=await client.invoke(new Api.photos.GetUserPhotos({
      userId:utils.getInputUser(entry.entity),offset:0,maxId:BigInt(offset),limit:pageSize}));
    for(const photo of raw){
      add(photo,'user');
    }
    if(raw.length>=pageSize && raw.at(-1)?.id)next=String(raw.at(-1).id);
  }else{
    const messages=await chatPhotos(client,entry,{offsetId:offset,limit:pageSize});
    for(const m of messages){
      if(!belongsToChat(m,entry) || !(m.action instanceof Api.MessageActionChatEditPhoto))continue;
      add(m.action.photo,String(m.id));
    }
    if(messages.length>=pageSize)next=String(messages.at(-1).id);
  }
  return {photos,next:next!==cursor?next:null};
}

// Re-read the selected photo in this account and peer. The client supplies no Telegram file references.
export async function loadProfilePhoto(client,entry,key,id,signal,detail,downloadVisual){
  const requested=checked(id);
  let photo;
  if(key==='current'){
    const peer=await client.getEntity(entry.peer);
    if(String(peer.photo?.photoId)!==id)return null;
    const bytes=await client.downloadProfilePhoto(peer,{isBig:true,signal,requestTimeout:15000});
    return bytes?.length?{bytes,type:'image/jpeg'}:null;
  }
  if(entry.entity instanceof Api.User){
    if(key!=='user')return null;
    const data=await client.invoke(new Api.photos.GetUserPhotos({
      userId:utils.getInputUser(entry.peer instanceof Api.InputPeerUserFromMessage?entry.peer:entry.entity),offset:-1,maxId:requested,limit:1}));
    photo=data.photos[0];
  }else{
    const [m]=await client.getMessages(entry.peer,{ids:[checked(key,true)]});
    if(!belongsToChat(m,entry) || !(m.action instanceof Api.MessageActionChatEditPhoto))return null;
    photo=m.action.photo;
  }
  const item=photoItem(photo,key);
  if(!item || item.id!==id)return null;
  return downloadVisual(client,{photo},{kind:'photo'},signal,detail?'detail':false);
}
