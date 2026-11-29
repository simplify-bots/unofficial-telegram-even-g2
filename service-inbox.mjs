import {createHash} from 'node:crypto';
import {Api} from 'teleproto';

export const servicePeer='777000';

// These updates are delivered to this MTProto session. They have no Telegram message ID.
export class ServiceUpdates {
  items=[];
  revision=0;
  receive(update,now=Math.floor(Date.now()/1000)){
    if(!(update instanceof Api.UpdateServiceNotification) || !update.message)return false;
    const text=update.message, date=update.inboxDate || now;
    const key=createHash('sha256').update(JSON.stringify([update.type,update.inboxDate || null,text])).digest('base64url');
    if(this.items.some(item=>item.signature===key && (update.inboxDate || now-item.date<900)))return false;
    this.revision++;
    const entities=(update.entities || []).filter(e=>Number.isInteger(e.offset) && Number.isInteger(e.length) && e.length>0)
      .map(({className,offset,length,url})=>({className,offset,length,url}));
    this.items.push({key:update.inboxDate?key:key+'-'+now,text,date,entities,popup:!!update.popup,revision:this.revision,signature:key});
    if(this.items.length>64)this.items.shift();
    return true;
  }
  since(after){return this.items.filter(item=>item.revision>after).map(({signature,...item})=>item);}
}

// Apply only device-level counts and dates during folder filtering. Keep text in the WebView.
export function withServiceRow(rows,entry,summary) {
  if(!summary || !entry)return rows;
  const indexed=rows.find(row=>row.id===servicePeer);
  const original=indexed || entry.row;
  const row={...original,category:original.category || 'nonContacts',archived:!!original.archived,
    unread:(original.unread || 0)+summary.unread,date:Math.max(original.date || 0,summary.date)};
  return indexed?rows.map(r=>r===indexed?row:r):[...rows,row];
}
