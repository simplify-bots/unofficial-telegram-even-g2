import {createHash} from 'node:crypto';
import {Api} from 'teleproto';
import {ServiceInbox,serviceSignature} from './src/telegram-service-inbox.js';
export {servicePeer,withServiceRow} from './src/telegram-service-inbox.js';

export class ServiceUpdates extends ServiceInbox {
  receive(update,now){
    if(!(update instanceof Api.UpdateServiceNotification) || !update.message)return false;
    return this.remember(update,createHash('sha256').update(serviceSignature(update)).digest('base64url'),now);
  }
}
