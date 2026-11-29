import {DatabaseSync} from 'node:sqlite';
import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {chmodSync,linkSync,mkdirSync,readFileSync,statSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {AppError} from './telegram.mjs';
import {dailyDemoLimits,demoLimitMessages} from './src/demo-allowance.js';

const services=['deepgram','openrouter'];
const modes=['fallback','always','off'];
const invalid=()=>new AppError(400,'Проверь настройки сервиса.');

// Publish only a fully written key, including when the server and bot worker start together.
function storageKey(dir) {
  const path=join(dir,'encryption.key');
  try {return load();}
  catch(error){if(error.code!=='ENOENT')throw error;}
  const tmp=path+'.'+randomBytes(12).toString('hex');
  writeFileSync(tmp,randomBytes(32),{mode:0o600,flag:'wx'});
  try {linkSync(tmp,path);}
  catch(error){if(error.code!=='EEXIST')throw error;}
  finally {unlinkSync(tmp);}
  return load();
  function load(){
    const stat=statSync(path);
    if(!stat.isFile() || stat.size!==32 || (stat.mode & 0o077))throw Error('Проверь права на хранилище ключей.');
    return readFileSync(path);
  }
}

export function providerStore(root) {
  const dir=join(root,'providers');
  mkdirSync(dir,{recursive:true,mode:0o700});
  if(statSync(dir).mode & 0o077)throw Error('Закрой доступ к каталогу ключей другим пользователям.');
  const path=join(dir,'settings.sqlite');
  const db=new DatabaseSync(path);
  chmodSync(path,0o600);
  db.exec(`PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS preferences (
      owner INTEGER NOT NULL, service TEXT NOT NULL, source TEXT NOT NULL, mode TEXT,
      secret BLOB, revision INTEGER NOT NULL, PRIMARY KEY(owner,service));
    CREATE TABLE IF NOT EXISTS recordings (
      id TEXT PRIMARY KEY, viewer INTEGER NOT NULL, author INTEGER NOT NULL, viewer_name TEXT NOT NULL,
      author_name TEXT NOT NULL, kind TEXT NOT NULL, sent INTEGER NOT NULL, duration INTEGER NOT NULL,
      viewer_ok INTEGER NOT NULL DEFAULT 0, author_ok INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS by_recording_viewer ON recordings(viewer,sent);
    CREATE INDEX IF NOT EXISTS by_recording_author ON recordings(author,sent);
    CREATE TABLE IF NOT EXISTS telegram_trials(owner INTEGER PRIMARY KEY, remaining INTEGER NOT NULL, resets INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS demo_usage(
      owner INTEGER NOT NULL, service TEXT NOT NULL, day INTEGER NOT NULL, used INTEGER NOT NULL,
      PRIMARY KEY(owner,service));
    CREATE TABLE IF NOT EXISTS guest_sessions(hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS guest_logins(session_hash TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE);
    CREATE TRIGGER IF NOT EXISTS expire_guest_settings AFTER DELETE ON guest_sessions BEGIN
      DELETE FROM preferences WHERE owner='guest:' || OLD.hash;
      DELETE FROM guest_logins WHERE session_hash=OLD.hash;
    END;
    CREATE TABLE IF NOT EXISTS contest_usage(resource TEXT PRIMARY KEY, used INTEGER NOT NULL);`);
  const utcDay=()=>Math.floor(Date.now()/86400000);
  const reserveUsage=db.prepare(`INSERT INTO demo_usage(owner,service,day,used) VALUES(?,?,?,?)
    ON CONFLICT(owner,service) DO UPDATE SET day=excluded.day,
      used=CASE WHEN day=excluded.day THEN used+excluded.used ELSE excluded.used END
    WHERE day<excluded.day OR (day=excluded.day AND used+excluded.used<=?)`);
  // These ceilings cover all sponsored users and guests for the whole demonstration.
  function ceiling(name,fallback){
    const value=Number(process.env[name] ?? fallback);
    if(!Number.isSafeInteger(value) || value<0)throw Error('Некорректный общий бюджет демо: '+name);
    return value;
  }
  const ceilings={audio:ceiling('BOT_DIALOG_DEMO_AUDIO_SECONDS',3600),ai:ceiling('BOT_DIALOG_DEMO_MODEL_CALLS',200)};
  function exhausted(kind){
    const error=new AppError(429,demoLimitMessages[kind].ru);
    error.demoService=kind;return error;
  }
  function reserve(owner,bucket,units,chargeUser=true){
    const limit=dailyDemoLimits[bucket],audio=['dictation','transcription'].includes(bucket);
    if(!Number.isSafeInteger(units) || units<1 || !limit)throw invalid();
    const resource=audio?'audio':'ai',max=ceilings[resource];
    db.exec('BEGIN IMMEDIATE');
    try{
      if(chargeUser && (units>limit || !reserveUsage.run(owner,bucket,utcDay(),units,limit).changes))
        throw exhausted(audio?'deepgram':bucket);
      const total=db.prepare('SELECT used FROM contest_usage WHERE resource=?').get(resource)?.used || 0;
      if(total+units>max)throw exhausted('shared');
      db.prepare('INSERT INTO contest_usage VALUES(?,?) ON CONFLICT(resource) DO UPDATE SET used=used+excluded.used').run(resource,units);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  let master;
  const read=(owner,service)=>db.prepare('SELECT * FROM preferences WHERE owner=? AND service=?').get(owner,service);
  const mode=owner=>read(owner,'deepgram')?.mode || 'fallback';
  function visible(owner,service) {
    const row=read(owner,service);
    return {source:row?.source || 'app',hasKey:!!row?.secret,revision:row?.revision || 0,
      ...(service==='deepgram' && {mode:row?.mode || 'fallback'})};
  }
  function settings(owner) {
    const rows=db.prepare('SELECT * FROM recordings WHERE viewer=? OR author=? ORDER BY sent DESC,id').all(owner,owner);
    const day=utcDay();
    const usageRows=db.prepare('SELECT service,used FROM demo_usage WHERE owner=? AND day=?').all(owner,day);
    const usage=Object.fromEntries(Object.keys(dailyDemoLimits).map(service=>{
      const limit=dailyDemoLimits[service],used=usageRows.find(row=>row.service===service)?.used || 0;
      return [service,{limit,remaining:Math.max(0,limit-used)}];
    }));
    return {owner:String(owner),deepgram:visible(owner,'deepgram'),openrouter:visible(owner,'openrouter'),usage,
      recordings:rows.map(r=>({id:r.id,kind:r.kind,sent:r.sent,duration:r.duration,
        peer:r.viewer===owner?r.author_name:r.viewer_name,received:r.viewer===owner,
        mine:!!(r.viewer===owner?r.viewer_ok:r.author_ok),theirs:!!(r.viewer===owner?r.author_ok:r.viewer_ok)}))};
  }
  function save(owner,input) {
    const {service,source,key,clear,revision}=input;
    if(!services.includes(service) || !['app','personal'].includes(source) || !Number.isSafeInteger(revision) ||
      service==='deepgram' && !modes.includes(input.mode) || service==='openrouter' && input.mode!==undefined ||
      clear!==undefined && clear!==true || clear && key!==undefined ||
      key!==undefined && (source!=='personal' || typeof key!=='string' || !/^[!-~]{12,512}$/.test(key)))throw invalid();
    if(key && service==='openrouter' && !/^sk-or-v1-[0-9a-f]{64}$/.test(key))
      throw new AppError(400,'Проверь ключ OpenRouter. Скопируй его со страницы ключей сервиса.');
    if(key && service==='deepgram' && key.startsWith('sk-or-'))
      throw new AppError(400,'Это ключ OpenRouter. Для речи нужен ключ Deepgram.');
    db.exec('BEGIN IMMEDIATE');
    try {
      const row=read(owner,service);
      if(revision!==(row?.revision || 0))throw new AppError(409,'Настройки изменились. Открой раздел заново.');
      let secret=clear?null:row?.secret ?? null;
      if(key!==undefined){
        const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',master??=storageKey(dir),iv);
        cipher.setAAD(Buffer.from(owner+'/'+service));
        const encrypted=Buffer.concat([cipher.update(key,'utf8'),cipher.final()]);
        secret=Buffer.concat([iv,cipher.getAuthTag(),encrypted]);
      }
      if(source==='personal' && !secret && !clear)throw new AppError(400,'Введи личный API-ключ.');
      db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?,?,?,?,?)')
        .run(owner,service,source,service==='deepgram'?input.mode:null,secret,revision+1);
      if(service==='deepgram' && input.mode==='off'){
        db.prepare('UPDATE recordings SET viewer_ok=0 WHERE viewer=?').run(owner);
        db.prepare('UPDATE recordings SET author_ok=0 WHERE author=?').run(owner);
      }
      db.exec('COMMIT');
    } catch(error){db.exec('ROLLBACK');throw error;}
  }
  function credentials(owner,service,bucket=service==='deepgram'?'transcription':'openrouter') {
    if(!services.includes(service))throw invalid();
    const row=read(owner,service);
    if(row?.source!=='personal')return {reserveDemo:units=>reserve(owner,bucket,units)};
    if(!row.secret)throw new AppError(409,'Добавь личный API-ключ в настройках телефона.');
    const bytes=Buffer.from(row.secret),cipher=createDecipheriv('aes-256-gcm',master??=storageKey(dir),bytes.subarray(0,12));
    cipher.setAAD(Buffer.from(owner+'/'+service));
    cipher.setAuthTag(bytes.subarray(12,28));
    return {key:Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8')};
  }
  function summaryCredentials(owner){
    let charged=false;
    return ()=>{
      const options=credentials(owner,'openrouter');
      if(options.key)return options;
      return {reserveDemo:()=>{
        reserve(owner,'summaries',1,!charged);
        charged=true;
      }};
    };
  }
  const hashGuestToken=value=>createHash('sha256').update(value).digest('hex');
  const newGuestToken=()=>'guest-'+randomBytes(32).toString('base64url');
  const pruneGuests=()=>db.prepare('DELETE FROM guest_sessions WHERE expires<=?').run(Date.now());
  pruneGuests();
  function guestSession(token,create=false,onCreate){
    if(typeof token==='string' && /^guest-[A-Za-z0-9_-]{43}$/.test(token)){
      const row=db.prepare(`SELECT s.hash FROM guest_sessions s LEFT JOIN guest_logins l ON l.session_hash=s.hash
        WHERE COALESCE(l.token_hash,s.hash)=? AND s.expires>?`).get(hashGuestToken(token),Date.now());
      if(row)return {owner:'guest:'+row.hash,token};
    }
    if(!create)throw new AppError(401,'Открой демонстрацию заново.');
    onCreate?.();
    pruneGuests();
    db.prepare("DELETE FROM demo_usage WHERE owner LIKE 'guest:%' AND day<?").run(utcDay());
    token=newGuestToken();
    const id=hashGuestToken(token);
    if(!db.prepare('INSERT INTO guest_sessions SELECT ?,? WHERE (SELECT COUNT(*) FROM guest_sessions)<512')
      .run(id,Date.now()+48*3600000).changes)throw new AppError(429,'Все гостевые места заняты. Попробуй позже.');
    return {owner:'guest:'+id,token};
  }
  return {settings,mode,credentials,summaryCredentials,guestSession,pruneGuests,close:()=>db.close(),
    leaveGuest(token){
      db.exec('BEGIN IMMEDIATE');
      try{
        const {owner}=guestSession(token);
        const next=newGuestToken();
        // Keep the same sample chats and quota on return. Earlier tabs lose access.
        db.prepare('INSERT OR REPLACE INTO guest_logins VALUES(?,?)').run(owner.slice(6),hashGuestToken(next));
        db.prepare('DELETE FROM preferences WHERE owner=?').run(owner);
        db.exec('COMMIT');
        return next;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    update(owner,input){
      if(input.owner!==String(owner))throw new AppError(409,'Аккаунт изменился. Открой настройки заново.');
      if(input.action==='permission')this.permit(owner,input.id,input.allow);
      else if(input.action==='settings')save(owner,input);
      else throw invalid();
    },
    request(record){
      db.prepare('INSERT INTO recordings(id,viewer,author,viewer_name,author_name,kind,sent,duration) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
        .run(record.id,record.viewer,record.author,record.viewerName,record.authorName,record.kind,record.sent,record.duration);
    },
    permit(owner,id,allow){
      if(typeof id!=='string' || typeof allow!=='boolean')throw invalid();
      if(allow && mode(owner)==='off')throw new AppError(409,'Сначала включи Deepgram в настройках телефона.');
      const changed=db.prepare(`UPDATE recordings SET viewer_ok=CASE WHEN viewer=? THEN ? ELSE viewer_ok END,
        author_ok=CASE WHEN author=? THEN ? ELSE author_ok END WHERE id=? AND (viewer=? OR author=?)`)
        .run(owner,Number(allow),owner,Number(allow),id,owner,owner);
      if(!changed.changes)throw new AppError(404,'Запись больше недоступна.');
    },
    permitted({id,viewer,author}){
      return !!db.prepare('SELECT 1 FROM recordings WHERE id=? AND viewer=? AND author=? AND viewer_ok=1 AND author_ok=1')
        .get(id,viewer,author) && mode(author)!=='off';
    },
    noteTrial(owner,remaining,resets){
      if(Number.isInteger(remaining) && remaining>=0 && Number.isInteger(resets) && resets>=0)
        db.prepare('INSERT OR REPLACE INTO telegram_trials VALUES(?,?,?)').run(owner,remaining,resets);
    },
    exhausted(owner){return !!db.prepare('SELECT 1 FROM telegram_trials WHERE owner=? AND remaining=0 AND resets>?').get(owner,Math.floor(Date.now()/1000));}
  };
}
