import {downloadVisual} from './media.mjs';
import {loadProfilePhoto} from './src/telegram-profile-photos.js';
export {listProfilePhotos} from './src/telegram-profile-photos.js';

export function profilePhotoAsset(client,entry,key,id,signal,detail=false){
  return loadProfilePhoto(client,entry,key,id,signal,detail,downloadVisual);
}
