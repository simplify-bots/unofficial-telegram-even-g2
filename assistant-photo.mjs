import {Api,utils} from 'teleproto';
import {AppError} from './telegram.mjs';

const inFlight=new Set();
const changed=()=>new AppError(409,'Личный бот изменился. Открой настройки заново.');
const invalid='Telegram не принял это фото. Выбери другое изображение.';

export async function readJpeg(request) {
  if(request.headers['content-type']?.split(';')[0]!=='image/jpeg')throw new AppError(415,invalid);
  const chunks=[];
  let size=0;
  for await(const chunk of request){
    size+=chunk.length;
    if(size>2*1024*1024)throw new AppError(413,invalid);
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks);
  if(size<5 || bytes.readUIntBE(0,3)!==0xffd8ff || bytes.readUInt16BE(size-2)!==0xffd9)throw new AppError(400,invalid);
  return new File([bytes],'assistant.jpg',{type:'image/jpeg'});
}

export async function updateAssistantPhoto({client,store,owner,managerId,target,request}) {
  const botId=Number(target);
  const verifyBinding=()=>{
    if(!Number.isSafeInteger(owner) || !Number.isSafeInteger(botId) || botId<=0 ||
      String(botId)!==target || store?.byOwner(owner)?.bot!==botId)throw changed();
  };
  verifyBinding();
  if(inFlight.has(botId))throw new AppError(409,'Фото уже загружается. Дождись результата.');
  inFlight.add(botId);
  try {
    const photo=await readJpeg(request);
    const owned=await client.invoke(new Api.bots.GetAdminedBots());
    const child=owned.find(user=>user.bot && !user.deleted && Number(user.id)===botId);
    if(!child)throw changed();
    const bot=utils.getInputUser(child);
    if(!(bot instanceof Api.InputUser) || Number(bot.userId)!==botId)throw changed();
    const {fullUser}=await client.invoke(new Api.users.GetFullUser({id:bot}));
    if(Number(fullUser.id)!==botId || !managerId || String(fullUser.botManagerId)!==managerId)throw changed();
    verifyBinding();
    const file=await client.uploadFile({file:photo,workers:1});
    verifyBinding();
    // Omitting bot from this method would update the signed-in person's photo.
    const result=await client.invoke(new Api.photos.UploadProfilePhoto({bot,file}));
    if(!(result.photo instanceof Api.Photo) || !result.photo.id)throw new AppError(502,'Проверь фото в профиле бота перед повтором.');
    return {bot:botId,photoId:String(result.photo.id)};
  } catch(error){
    if(['BOT_INVALID','USER_ID_INVALID'].includes(error.errorMessage))throw changed();
    if(['PHOTO_INVALID','PHOTO_EXT_INVALID','IMAGE_PROCESS_FAILED','PHOTO_CROP_SIZE_SMALL','FILE_PARTS_INVALID'].includes(error.errorMessage))throw new AppError(400,invalid);
    throw error;
  } finally {inFlight.delete(botId);}
}
