const limit=64;
export const servicePeer='777000';
const valid=row=>row && typeof row.key==='string' && row.key.length<100 && typeof row.text==='string' && Number.isSafeInteger(row.date) && row.date>0;

// Events originate in the connected Telegram session. Browser storage is scoped to one remembered device.
export class DeviceInbox {
  rows=[];
  namespace=null;
  expires=0;
  scope=null;
  constructor(storage){this.storage=storage;}
  configure(scope,remember,expires){
    if(this.scope!==scope){this.rows=[];this.namespace=null;this.scope=scope;}
    const name=scope && 'even-service-inbox:'+scope;
    if(remember && name && expires>Date.now()){
      if(!this.namespace){
        try{
          const raw=JSON.parse(this.storage.getItem(name));
          if(raw?.expires>Date.now())this.merge(raw.rows,true);
          else if(raw)this.storage.removeItem(name);
        }catch{}
      }
      this.namespace=name;this.expires=expires;this.save();
    }else {
      if(name)try{this.storage.removeItem(name);}catch{}
      this.namespace=null;
    }
  }
  forget(){if(this.namespace)try{this.storage.removeItem(this.namespace);}catch{}this.namespace=null;this.scope=null;this.rows=[];}
  merge(items,restoring=false){
    if(!Array.isArray(items))return [];
    const known=new Map(this.rows.map(r=>[r.key,r])),fresh=[];
    for(const raw of items){
      if(!valid(raw))continue;
      const previous=known.get(raw.key);
      if(previous){
        if(restoring){previous.read||=!!raw.read;previous.dismissed||=!!raw.dismissed;}
        continue;
      }
      const row={key:raw.key,text:raw.text,date:raw.date,entities:Array.isArray(raw.entities)?raw.entities:[],popup:!!raw.popup,
        read:restoring && !!raw.read,dismissed:restoring && !!raw.dismissed};
      known.set(row.key,row);fresh.push(row);
    }
    this.rows=[...known.values()].sort((a,b)=>a.date-b.date).slice(-limit);
    if(fresh.length && !restoring)this.save();
    return fresh;
  }
  save(){
    if(!this.namespace)return;
    try{
      if(this.expires<=Date.now()){this.storage.removeItem(this.namespace);this.namespace=null;return;}
      let stored;
      try{stored=JSON.parse(this.storage.getItem(this.namespace));}catch{/* Replace malformed data with the current session. */}
      if(stored?.expires>Date.now())this.merge(stored.rows,true);
      this.storage.setItem(this.namespace,JSON.stringify({expires:this.expires,rows:this.rows}));
    }catch{}
  }
  read(keys){
    const seen=new Set(keys);let changed=false;
    for(const row of this.rows)if(!row.read && seen.has(row.key)){row.read=true;changed=true;}
    if(changed)this.save();return changed;
  }
  dismiss(key){const row=this.rows.find(r=>r.key===key);if(row){row.dismissed=true;this.save();}}
  summary(){return this.rows.length?{date:this.rows.at(-1).date,unread:this.rows.filter(row=>!row.read).length}:null;}
}

export function serviceHistory(messages,local,{more=false,newer=false}={}){
  if(!local?.length)return messages;
  const first=messages[0]?.date,last=messages.at(-1)?.date;
  const identity=m=>JSON.stringify([m.date,m.text]);
  const actual=new Set(messages.map(identity));
  const lookup=new Map(local.map(r=>[identity(r),r.key]));
  const cloud=messages.map(m=>lookup.has(identity(m))?{...m,deviceReceipt:lookup.get(identity(m))}:m);
  const notices=local.filter(r=>(!more || r.date>=first) && (!newer || r.date<=last) && !actual.has(JSON.stringify([r.date,r.text])))
    .map(r=>({id:'device:'+r.key,deviceNotice:r.key,date:r.date,text:r.text,entities:r.entities,buttons:[],out:false}));
  return [...cloud,...notices].sort((a,b)=>a.date-b.date);
}
