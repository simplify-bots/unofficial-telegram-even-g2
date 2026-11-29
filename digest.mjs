import {randomUUID} from 'node:crypto';
import {Api,utils} from 'teleproto';
import {AppError} from './telegram.mjs';
import {chatInfo} from './dialogs.mjs';
import {checkTime,localClock} from './local-clock.mjs';

export function digestClock(time,zone,date=Date.now()) {
  checkTime(time);
  const clock=localClock(zone,date);
  return {day:clock.day,due:clock.time>=time};
}

const defaultDigest='main';

export function normalizedDigestName(value){
  const name=typeof value==='string'?value.trim().replace(/\s+/gu,' ').normalize('NFC'):'';
  if(!name || [...name].length>48 || /[\p{Cc}]/u.test(name))throw new AppError(400,'Введи название длиной от 1 до 48 символов.');
  return name;
}

export function digestQueries(db) {
  const stmt=sql=>db.prepare(sql);
  function transaction(job){
    db.exec('BEGIN IMMEDIATE');
    try {const result=job();db.exec('COMMIT');return result;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }
  transaction(()=>{
    const fields=stmt('PRAGMA table_info(digest_settings)').all();
    const legacy=fields.length && !fields.some(f=>f.name==='list_id');
    if(legacy)db.exec(`DROP TRIGGER IF EXISTS digest_unbind;
      ALTER TABLE digest_settings RENAME TO digest_settings_old;
      ALTER TABLE digest_peers RENAME TO digest_peers_old;`);
    db.exec(`CREATE TABLE IF NOT EXISTS digest_settings(
      owner INTEGER NOT NULL,list_id TEXT NOT NULL DEFAULT 'main',name TEXT NOT NULL DEFAULT '',
      bot INTEGER REFERENCES assistants(bot) ON DELETE SET NULL,device TEXT,
      zone TEXT NOT NULL DEFAULT 'UTC',time TEXT NOT NULL DEFAULT '09:00',language TEXT NOT NULL DEFAULT 'ru',
      last_day TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(owner,list_id));
      CREATE TABLE IF NOT EXISTS digest_peers(owner INTEGER NOT NULL,list_id TEXT NOT NULL,id TEXT NOT NULL,
      title TEXT NOT NULL,kind TEXT NOT NULL,access TEXT,PRIMARY KEY(owner,list_id,id),
      FOREIGN KEY(owner,list_id) REFERENCES digest_settings(owner,list_id) ON DELETE CASCADE);
      CREATE TRIGGER IF NOT EXISTS digest_unbind BEFORE DELETE ON assistants BEGIN
        UPDATE digest_settings SET bot=NULL,device=NULL,revision=revision+1 WHERE bot=OLD.bot;
      END;`);
    if(legacy)db.exec(`INSERT INTO digest_settings(owner,bot,device,zone,time,language,last_day,revision)
      SELECT owner,bot,device,zone,time,language,last_day,revision FROM digest_settings_old;
      INSERT INTO digest_peers SELECT owner,'main',id,title,kind,access FROM digest_peers_old ORDER BY rowid;
      DROP TABLE digest_peers_old; DROP TABLE digest_settings_old;`);
    if(!stmt('PRAGMA table_info(reminders)').all().some(f=>f.name==='digest_id')){
      db.exec("ALTER TABLE reminders ADD COLUMN digest_id TEXT; UPDATE reminders SET digest_id='main' WHERE source<0");
    }
  });
  const state=(owner,id=defaultDigest)=>stmt('SELECT * FROM digest_settings WHERE owner=? AND list_id=?').get(owner,id);
  const peers=(owner,id=defaultDigest)=>stmt('SELECT id,title,kind,access FROM digest_peers WHERE owner=? AND list_id=? ORDER BY rowid').all(owner,id);
  const cancel=(owner,id)=>stmt("UPDATE reminders SET status='cancelled',text='' WHERE owner=? AND digest_id=? AND status='pending'").run(owner,id);
  function requireList(owner,id){
    if(typeof id!=='string' || (id!==defaultDigest && !state(owner,id)))throw new AppError(404,'Подборка больше недоступна.');
  }
  function ensure(owner,id){
    requireList(owner,id);
    if(id===defaultDigest)stmt("INSERT OR IGNORE INTO digest_settings(owner) VALUES(?)").run(owner);
  }
  function change(owner,id,job){
    return transaction(()=>{
      ensure(owner,id);
      if(job()===false)return;
      stmt('UPDATE digest_settings SET revision=revision+1 WHERE owner=? AND list_id=?').run(owner,id);
      cancel(owner,id);
    });
  }
  function visible(owner,id=defaultDigest){
    requireList(owner,id);
    const row=state(owner,id);
    return {listId:id,name:row?.name || '',revision:row?.revision || 0,chats:peers(owner,id).map(({id,title})=>({id,title})),
      enabled:!!row?.bot,time:row?.time || '09:00',zone:row?.zone || null};
  }
  function checkedName(owner,id,value){
    const name=normalizedDigestName(value);
    const other=stmt('SELECT name FROM digest_settings WHERE owner=? AND list_id<>?').all(owner,id);
    const defaultTaken=id!==defaultDigest && !state(owner)?.name && ['my digest','мой дайджест','ma synthèse'].includes(name.toLowerCase());
    if(defaultTaken || other.some(row=>row.name.toLowerCase()===name.toLowerCase()))throw new AppError(409,'Подборка с таким названием уже есть.');
    return name;
  }
  function selectPeer(owner,listId,entry,enabled){
    const id=entry.row.id,selected=peers(owner,listId),existing=selected.find(row=>row.id===id);
    if(!enabled){
      if(!existing)return false;
      stmt('DELETE FROM digest_peers WHERE owner=? AND list_id=? AND id=?').run(owner,listId,id);
      if(selected.length===1)stmt('UPDATE digest_settings SET bot=NULL,device=NULL WHERE owner=? AND list_id=?').run(owner,listId);
      return;
    }
    const peer=entry.peer;
    const kind=peer instanceof Api.InputPeerUser?'user':peer instanceof Api.InputPeerChat?'group':
      peer instanceof Api.InputPeerChannel?'channel':peer instanceof Api.InputPeerSelf?'self':null;
    if(!kind)throw new AppError(400,'Этот диалог недоступен для сводки.');
    const access=peer.accessHash===undefined?null:String(peer.accessHash);
    if(existing?.title===entry.row.name && existing.kind===kind && existing.access===access)return false;
    if(!existing && selected.length>=12)throw new AppError(400,'Можно выбрать до 12 чатов.');
    stmt('INSERT INTO digest_peers VALUES(?,?,?,?,?,?) ON CONFLICT(owner,list_id,id) DO UPDATE SET title=excluded.title,kind=excluded.kind,access=excluded.access')
      .run(owner,listId,id,entry.row.name,kind,access);
  }
  return {
    state,peers,visible,
    catalog(owner){
      const ids=stmt("SELECT list_id FROM digest_settings WHERE owner=? AND list_id<>'main' ORDER BY rowid").all(owner);
      return [visible(owner),...ids.map(row=>visible(owner,row.list_id))];
    },
    contains:(owner,chat)=>!!stmt('SELECT 1 FROM digest_peers WHERE owner=? AND id=? LIMIT 1').get(owner,chat),
    create(owner,value,entry){
      return transaction(()=>{
        const id=randomUUID(),name=checkedName(owner,id,value);
        stmt('INSERT INTO digest_settings(owner,list_id,name) VALUES(?,?,?)').run(owner,id,name);
        if(entry)selectPeer(owner,id,entry,true);
        return id;
      });
    },
    rename(owner,id,value){change(owner,id,()=>{
      const name=checkedName(owner,id,value);
      if(state(owner,id).name===name)return false;
      stmt('UPDATE digest_settings SET name=? WHERE owner=? AND list_id=?').run(name,owner,id);
    });},
    remove(owner,id){
      if(id===defaultDigest)throw new AppError(400,'Основную подборку можно переименовать.');
      transaction(()=>{
        requireList(owner,id);cancel(owner,id);
        stmt('DELETE FROM digest_settings WHERE owner=? AND list_id=?').run(owner,id);
      });
    },
    select(owner,entry,enabled,id=defaultDigest){change(owner,id,()=>selectPeer(owner,id,entry,enabled));},
    configure(owner,{time,zone,language,bot,device},now=Date.now(),id=defaultDigest){
      const {day,due}=digestClock(time,zone,now);
      if(!['ru','en','fr'].includes(language))throw new AppError(400,'Неподдерживаемый язык.');
      change(owner,id,()=>{
        if(bot && (!peers(owner,id).length || !stmt('SELECT 1 FROM assistants WHERE bot=? AND owner=?').get(bot,owner) || !device))
          throw new AppError(409,'Для доставки нужны выбранные чаты, подключённый Telegram и личный бот.');
        const old=state(owner,id);
        if(old.bot===(bot || null) && old.device===(bot?device:null) && old.time===time && old.zone===zone && old.language===language)return false;
        const last=old.last_day===day || due ? day : '';
        stmt('UPDATE digest_settings SET bot=?,device=?,time=?,zone=?,language=?,last_day=? WHERE owner=? AND list_id=?')
          .run(bot || null,bot?device:null,time,zone,language,last,owner,id);
      });
    },
    scheduled:()=>stmt('SELECT * FROM digest_settings WHERE bot IS NOT NULL AND device IS NOT NULL').all(),
    expire(owner,rev,id=defaultDigest){transaction(()=>{
      if(stmt('UPDATE digest_settings SET bot=NULL,device=NULL,revision=revision+1 WHERE owner=? AND list_id=? AND revision=?').run(owner,id,rev).changes)cancel(owner,id);
    });},
    enqueue(config,day,text,now=Date.now()){
      return transaction(()=>{
        const id=config.list_id,changed=stmt('UPDATE digest_settings SET last_day=? WHERE owner=? AND list_id=? AND bot=? AND revision=? AND last_day<>?')
          .run(day,config.owner,id,config.bot,config.revision,day);
        if(!changed.changes)return false;
        cancel(config.owner,id);
        const {source}=stmt('SELECT COALESCE(MIN(source),0)-1 AS source FROM reminders WHERE bot=? AND owner=? AND source<0').get(config.bot,config.owner);
        stmt('INSERT INTO reminders(bot,owner,source,due,text,changed,digest_id) VALUES(?,?,?,?,?,?,?)').run(config.bot,config.owner,source,now,text,now,id);
        return true;
      });
    },
  };
}

function inputPeer(row) {
  const id=BigInt(row.id);
  if(row.kind==='self')return new Api.InputPeerSelf({});
  if(row.kind==='user')return new Api.InputPeerUser({userId:id,accessHash:BigInt(row.access)});
  if(row.kind==='group')return new Api.InputPeerChat({chatId:-id});
  const channelId=BigInt(utils.getPeerId(row.id,false));
  return new Api.InputPeerChannel({channelId,accessHash:BigInt(row.access)});
}

// GetPeerDialogs also returns recent messages. The collection uses only peer identity and counters.
export async function digestCounts(client,rows,directory) {
  if(!rows.length)return [];
  const peers=rows.map(row=>new Api.InputDialogPeer({peer:inputPeer(row)}));
  let result;
  try {result=await client.invoke(new Api.messages.GetPeerDialogs({peers}));}
  catch(error){
    if(!['CHANNEL_PRIVATE','CHANNEL_INVALID','PEER_ID_INVALID','CHAT_ID_INVALID','USER_ID_INVALID'].includes(error.errorMessage))throw error;
    if(rows.length===1)return [{id:rows[0].id,title:rows[0].title,unavailable:true}];
    const middle=Math.floor(rows.length/2);
    return [...await digestCounts(client,rows.slice(0,middle),directory),...await digestCounts(client,rows.slice(middle),directory)];
  }
  const dialogs=new Map(result.dialogs.filter(d=>d instanceof Api.Dialog).map(d=>[String(utils.getPeerId(d.peer)),d]));
  const entities=new Map([...result.users,...result.chats].map(e=>[String(utils.getPeerId(e)),e]));
  return rows.map(row=>{
    const d=dialogs.get(row.id),entity=entities.get(row.id);
    const title=entity && utils.getDisplayName(entity) || row.title;
    if(!d)return {id:row.id,title,unavailable:true};
    const counts={id:row.id,title,unread:d.unreadCount || 0,marked:!!d.unreadMark,mentions:d.unreadMentionsCount || 0,reactions:d.unreadReactionsCount || 0};
    if(!directory || !entity)return counts;
    const cached=directory.entries.get(row.id);
    const info=entity.min && cached?cached.row:chatInfo(entity);
    // The avatar route must serve the same photo version as the collection, including after a change.
    if(!entity.min && cached && cached.row.photo!==info.photo){
      cached.entity=entity;
      cached.row.photo=info.photo;
    }else if(!entity.min && !cached && info.photo){
      directory.entries.set(row.id,{name:info.name,row:info,entity,peer:inputPeer(row)});
    }
    return {...counts,kind:info.kind,photo:info.photo};
  });
}

const labels={ru:['Сводка чатов','прочитано','отмечено непрочитанным','недоступно','непрочитано'],en:['Chat digest','read','marked unread','unavailable','unread'],
  fr:['Résumé des discussions','lu','marqué non lu','indisponible','non lus']};
export function digestText(rows,language,name) {
  const [title,read,marked,unavailable,unread]=labels[language] || labels.ru;
  return [name?title+' · '+name:title,'',...rows.map(row=>{
    const status=row.unavailable?unavailable:row.unread?unread+' '+row.unread:row.marked?marked:read;
    return row.title.replace(/\s+/gu,' ').slice(0,80)+' — '+[status,row.mentions?'@ '+row.mentions:'',row.reactions?'♥ '+row.reactions:''].filter(Boolean).join(' · ');
  })].join('\n');
}

export function dailyDigests(digest,sessionStore,restore) {
  let running=false;
  const retry=new Map();
  return async (now=Date.now())=>{
    if(running)return;
    running=true;
    try {
      for(const config of digest.scheduled()){
        const key=config.owner+':'+config.list_id;
        if(!sessionStore.recognizes(config.device) || retry.get(key)>now)continue;
        const {day,due}=digestClock(config.time,config.zone,now);
        if(!due || config.last_day===day)continue;
        try {
          const saved=await sessionStore.loadReference(config.device);
          const entry=saved && await restore(saved);
          if(!entry || entry.session.ownerId!==config.owner){digest.expire(config.owner,config.revision,config.list_id);continue;}
          const rows=await digestCounts(entry.session.authorized(),digest.peers(config.owner,config.list_id));
          if(await sessionStore.loadReference(config.device))digest.enqueue(config,day,digestText(rows,config.language,config.name),now);
          retry.delete(key);
        } catch(error){
          retry.set(key,now+Math.max(60,Number(error.seconds || error.retryAfter) || 0)*1000);
        }
      }
    } finally {running=false;}
  };
}
