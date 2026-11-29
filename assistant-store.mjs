import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { privateStateRoot } from './session-store.mjs';
import {digestQueries} from './digest.mjs';
import {checkTime,localClock} from './local-clock.mjs';
import {AppError} from './telegram.mjs';
import {providerStore} from './provider-store.mjs';

function managerDirectory(managerId,root) {
  if (!/^\d+$/.test(String(managerId))) throw Error('Некорректный ID менеджера.');
  const dir = join(root, 'assistants', String(managerId));
  mkdirSync(dir, { recursive:true, mode:0o700 });
  if (statSync(dir).mode & 0o077) throw Error('Закрой доступ к каталогу личных ботов другим пользователям.');
  return dir;
}

// A separate SQLite writer lock keeps one local poller per manager. The OS releases it on exit.
export function lockAssistantManager(managerId,root=privateStateRoot()) {
  const path=join(managerDirectory(managerId,root),'worker.sqlite');
  const lock=new DatabaseSync(path);
  try {
    chmodSync(path,0o600);
    lock.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
    return ()=>lock.close();
  }catch(error){
    lock.close();
    if(error.errcode===5)return null;
    throw error;
  }
}

export function assistantStore(managerId, root = privateStateRoot()) {
  const dir=managerDirectory(managerId,root);
  const path = join(dir,'accounts.sqlite');
  const db = new DatabaseSync(path);
  chmodSync(path,0o600);
  db.exec(`PRAGMA busy_timeout=4000; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS requests(owner INTEGER PRIMARY KEY, suggestion TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS request_names(owner INTEGER PRIMARY KEY REFERENCES requests(owner) ON DELETE CASCADE, display_name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS creation_results(
      owner INTEGER PRIMARY KEY REFERENCES requests(owner) ON DELETE CASCADE, issue TEXT NOT NULL, detail INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS assistants(bot INTEGER PRIMARY KEY, owner INTEGER UNIQUE NOT NULL, username TEXT NOT NULL, consent INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS assistant_dialogs(
      bot INTEGER PRIMARY KEY REFERENCES assistants(bot) ON DELETE CASCADE, conversation TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS assistant_turns(
      id INTEGER PRIMARY KEY, conversation TEXT NOT NULL REFERENCES assistant_dialogs(conversation) ON DELETE CASCADE,
      source INTEGER, question TEXT NOT NULL, answer TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0,
      UNIQUE(conversation,source));
    CREATE TABLE IF NOT EXISTS quiet_hours(
      bot INTEGER PRIMARY KEY REFERENCES assistants(bot) ON DELETE CASCADE,
      enabled INTEGER NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, zone TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS offsets(bot INTEGER PRIMARY KEY, next INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reminders(
      bot INTEGER NOT NULL REFERENCES assistants(bot) ON DELETE CASCADE, owner INTEGER NOT NULL, source INTEGER NOT NULL,
      due INTEGER NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', changed INTEGER NOT NULL,
      PRIMARY KEY(bot,owner,source));
    CREATE INDEX IF NOT EXISTS reminders_due ON reminders(bot,owner,status,due);
    CREATE TABLE IF NOT EXISTS service(id INTEGER PRIMARY KEY CHECK(id=1), username TEXT, heartbeat INTEGER);
    CREATE TABLE IF NOT EXISTS manager_backoff(id INTEGER PRIMARY KEY CHECK(id=1), retry_at INTEGER NOT NULL);`);
  const get = (sql,...args) => db.prepare(sql).get(...args);
  const run = (sql,...args) => db.prepare(sql).run(...args);
  const pending=owner=>get(`SELECT r.suggestion,n.display_name AS displayName,c.issue,c.detail FROM requests r LEFT JOIN request_names n USING(owner) LEFT JOIN creation_results c USING(owner)
    WHERE r.owner=? AND (r.expires>? OR c.issue IN ('waiting','unknown'))`,owner,Date.now());
  let providers;
  return {
    get providers(){return providers??=providerStore(root);},
    digest:digestQueries(db),
    close:()=>{providers?.close();db.close();},
    byOwner:owner=>get('SELECT a.*,d.conversation FROM assistants a LEFT JOIN assistant_dialogs d USING(bot) WHERE owner=?',owner),
    byBot:bot=>get('SELECT a.*,d.conversation FROM assistants a LEFT JOIN assistant_dialogs d USING(bot) WHERE bot=?',bot),
    all:()=>db.prepare('SELECT bot, owner FROM assistants').all(),
    consent(owner,bot,allowed) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const updated=run('UPDATE assistants SET consent=? WHERE owner=? AND bot=?',Number(allowed),owner,bot);
        if(updated.changes){
          if(allowed)run('INSERT OR IGNORE INTO assistant_dialogs VALUES(?,?)',bot,randomBytes(16).toString('hex'));
          else run('DELETE FROM assistant_dialogs WHERE bot=?',bot);
        }
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    forget(owner,bot) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const removed=run('DELETE FROM assistant_dialogs WHERE bot=? AND EXISTS(SELECT 1 FROM assistants WHERE bot=? AND owner=?)',bot,bot,owner);
        if(removed.changes)run('INSERT INTO assistant_dialogs VALUES(?,?)',bot,randomBytes(16).toString('hex'));
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    history(conversation) {
      return db.prepare('SELECT question,answer FROM assistant_turns WHERE conversation=? AND delivered=1 ORDER BY id DESC LIMIT 4')
        .all(conversation).reverse().flatMap(({question,answer})=>[{role:'user',content:question},{role:'assistant',content:answer}]);
    },
    turn:(conversation,source)=>get('SELECT id,answer,delivered FROM assistant_turns WHERE conversation=? AND source=?',conversation,source),
    remember(conversation,source,question,answer) {
      const saved=get(`INSERT INTO assistant_turns(conversation,source,question,answer)
        SELECT conversation,?,?,? FROM assistant_dialogs WHERE conversation=?
        ON CONFLICT(conversation,source) DO NOTHING RETURNING id,answer,delivered`,source,question,answer,conversation);
      return saved || this.turn(conversation,source);
    },
    delivered(conversation,id) {
      db.exec('BEGIN IMMEDIATE');
      try {
        run('UPDATE assistant_turns SET delivered=1 WHERE conversation=? AND id=?',conversation,id);
        run(`DELETE FROM assistant_turns WHERE conversation=? AND delivered=1 AND id NOT IN
          (SELECT id FROM assistant_turns WHERE conversation=? AND delivered=1 ORDER BY id DESC LIMIT 4)`,conversation,conversation);
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    quietHours(bot,owner) {
      const row=get(`SELECT q.enabled,q.start,q.end,q.zone FROM assistants LEFT JOIN quiet_hours q USING(bot)
        WHERE bot=? AND owner=?`,bot,owner);
      if(!row)throw new AppError(409,'Подключи личного бота.');
      return {bot,enabled:!!row.enabled,start:row.start ?? '22:00',end:row.end ?? '08:00',zone:row.zone};
    },
    setQuietHours(bot,owner,{enabled,start,end,zone}) {
      checkTime(start);checkTime(end);localClock(zone);
      if(typeof enabled!=='boolean')throw new AppError(400,'Проверь настройки тихих часов.');
      if(start===end)throw new AppError(400,'Выбери разное время начала и окончания.');
      const result=run(`INSERT INTO quiet_hours(bot,enabled,start,end,zone)
        SELECT bot,?,?,?,? FROM assistants WHERE bot=? AND owner=?
        ON CONFLICT(bot) DO UPDATE SET enabled=excluded.enabled,start=excluded.start,end=excluded.end,zone=excluded.zone`,
        Number(enabled),start,end,zone,bot,owner);
      if(!result.changes)throw new AppError(409,'Подключи личного бота.');
    },
    revoke:owner=>{
      db.exec('BEGIN IMMEDIATE');
      try {run('DELETE FROM requests WHERE owner=?',owner);run('DELETE FROM assistants WHERE owner=?',owner);db.exec('COMMIT');}
      catch(e){db.exec('ROLLBACK');throw e;}
    },
    online:()=>get('SELECT username FROM service WHERE heartbeat>? AND heartbeat>COALESCE((SELECT retry_at FROM manager_backoff WHERE id=1),0)',Date.now()-120000)?.username,
    retryAt:()=>get('SELECT retry_at FROM manager_backoff WHERE retry_at>?',Date.now())?.retry_at,
    noteLimit(error) {
      if(error.status!==429 || !Number.isSafeInteger(error.retryAfter) || error.retryAfter<=0)return;
      const retryAt=Date.now()+(error.retryAfter+1)*1000;
      if(!Number.isSafeInteger(retryAt))return;
      run('INSERT INTO manager_backoff VALUES(1,?) ON CONFLICT(id) DO UPDATE SET retry_at=MAX(retry_at,excluded.retry_at)',retryAt);
    },
    heartbeat:username=>run('INSERT OR REPLACE INTO service VALUES(1,?,?)',username,Date.now()),
    pending,
    lastLimit:owner=>get(`SELECT r.suggestion,n.display_name AS displayName,c.issue,c.detail,1 AS expired
      FROM requests r JOIN creation_results c USING(owner) LEFT JOIN request_names n USING(owner)
      WHERE r.owner=? AND c.issue='limit' AND r.expires BETWEEN ? AND ?`,owner,Date.now()-7*86400000,Date.now()),
    claimCreation(owner,suggestion,identity) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const claimed=run(`INSERT INTO creation_results(owner,issue,detail)
        SELECT owner,'checking',? FROM requests WHERE owner=? AND suggestion=? AND expires>?
        ON CONFLICT(owner) DO UPDATE SET issue=excluded.issue,detail=excluded.detail
        WHERE creation_results.issue NOT IN ('waiting','unknown','different') AND
        (creation_results.issue!='name' OR ?) AND
        (creation_results.issue NOT IN ('checking','flood') OR creation_results.detail<=?)`,
          Date.now()+90000,owner,suggestion,Date.now(),Number(!!identity),Date.now()).changes;
        if(claimed && identity){
          run('UPDATE requests SET suggestion=? WHERE owner=?',identity.username,owner);
          run('INSERT OR REPLACE INTO request_names(owner,display_name) VALUES(?,?)',owner,identity.name);
        }
        db.exec('COMMIT');
        return !!claimed;
      } catch(error) {db.exec('ROLLBACK');throw error;}
    },
    creationResult(owner,suggestion,issue,detail=0) {
      return !!run('UPDATE creation_results SET issue=?,detail=? WHERE owner=? AND EXISTS(SELECT 1 FROM requests WHERE owner=? AND suggestion=?)',issue,detail,owner,owner,suggestion).changes;
    },
    recoveryResult(owner,request,issue) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const current=pending(owner);
        if(current?.suggestion===request.suggestion && current.issue===request.issue && current.detail===request.detail){
          run('UPDATE creation_results SET issue=?,detail=0 WHERE owner=?',issue,owner);
          run('UPDATE requests SET expires=? WHERE owner=?',Date.now()+900000,owner);
        }
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    renewName(owner) {
      run("DELETE FROM requests WHERE owner=? AND EXISTS(SELECT 1 FROM creation_results WHERE owner=? AND issue IN ('name','different'))",owner,owner);
    },
    prepare(owner) {
      const now=Date.now();
      // Keep both suggested and customized usernames while the owner frees a slot.
      run(`UPDATE requests SET expires=? WHERE owner=? AND expires BETWEEN ? AND ?
        AND owner IN (SELECT owner FROM creation_results WHERE issue='limit')`,
        now+900000,owner,now-7*86400000,now);
      run(`DELETE FROM requests WHERE expires<=? AND owner NOT IN (SELECT owner FROM creation_results WHERE issue IN ('waiting','unknown'))
        AND (owner=? OR expires<? OR owner NOT IN (SELECT owner FROM creation_results WHERE issue='limit'))`,now,owner,now-7*86400000);
      const suggestion='Even_'+randomBytes(5).toString('hex')+'_bot';
      run('INSERT OR IGNORE INTO requests VALUES(?,?,?)',owner,suggestion,now+900000);
      return get('SELECT suggestion FROM requests WHERE owner=?',owner).suggestion;
    },
    accept(event,recoverySuggestion) {
      const owner=event?.user?.id, bot=event?.bot?.id, username=event?.bot?.username;
      if (!Number.isSafeInteger(owner) || !Number.isSafeInteger(bot) || !event.bot.is_bot ||
        !/^[a-z][\w]{3,31}$/i.test(username || '')) return false;
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing=get('SELECT * FROM assistants WHERE bot=?',bot);
        const request=pending(owner);
        // A delayed user-session check may finish after transfer, revocation or a new request.
        if(recoverySuggestion && (request?.suggestion!==recoverySuggestion || !['waiting','unknown','checking'].includes(request.issue) || (existing && existing.owner!==owner))){
          db.exec('COMMIT');
          return false;
        }
        if(existing && existing.owner!==owner) run('DELETE FROM assistants WHERE bot=?',bot);
        const expectedId=request?.issue==='waiting' && request.detail;
        const matchesRequest=request && (expectedId ? expectedId===bot : !request.issue || request.suggestion.toLowerCase()===username.toLowerCase());
        if(existing?.owner===owner) run('UPDATE assistants SET username=? WHERE bot=?',username,bot);
        else if (matchesRequest && !get('SELECT bot FROM assistants WHERE owner=?',owner)) {
          run('INSERT INTO assistants(bot,owner,username) VALUES(?,?,?)',bot,owner,username);
          run('DELETE FROM requests WHERE owner=?',owner);
        }
        db.exec('COMMIT');
      } catch(error) { db.exec('ROLLBACK');throw error; }
      return !!get('SELECT bot FROM assistants WHERE bot=? AND owner=?',bot,owner);
    },
    scheduleReminder(bot, owner, source, {due,text}) {
      run(`INSERT OR IGNORE INTO reminders(bot,owner,source,due,text,changed)
        SELECT bot,owner,?,?,?,? FROM assistants WHERE bot=? AND owner=?`,source,due,text,Date.now(),bot,owner);
    },
    reminders:(bot,owner)=>db.prepare(`SELECT source,due,text,status FROM reminders
      WHERE bot=? AND owner=? AND source>0 AND status NOT IN ('sent','cancelled') ORDER BY due,source`).all(bot,owner),
    cancelReminder(bot,owner,source) {
      return !!run(`UPDATE reminders SET status='cancelled',text='',changed=?
        WHERE bot=? AND owner=? AND source=? AND status IN ('pending','uncertain','failed')`,Date.now(),bot,owner,source).changes;
    },
    nextReminder:(bot,owner)=>get("SELECT due FROM reminders WHERE bot=? AND owner=? AND status='pending' ORDER BY due LIMIT 1",bot,owner)?.due,
    claimReminder(bot,owner,now) {
      run("UPDATE reminders SET status='cancelled',text='',changed=? WHERE bot=? AND owner=? AND source<0 AND status='pending' AND due<?",now,bot,owner,now-86_400_000);
      // A previous process may have stopped between sending and recording the receipt.
      run("UPDATE reminders SET status='uncertain' WHERE bot=? AND owner=? AND status='sending' AND changed<?",bot,owner,now-60_000);
      run("DELETE FROM reminders WHERE bot=? AND owner=? AND status IN ('sent','cancelled') AND changed<?",bot,owner,now-2*86_400_000);
      return get(`UPDATE reminders SET status='sending',changed=? WHERE bot=? AND owner=? AND status='pending'
        AND source=(SELECT source FROM reminders WHERE bot=? AND owner=? AND status='pending' AND due<=? ORDER BY due,source LIMIT 1)
        RETURNING source,text`,now,bot,owner,bot,owner,now);
    },
    finishReminder(bot,owner,source,status,nextDue=null) {
      run(`UPDATE reminders SET status=?,due=COALESCE(?,due),changed=?,text=CASE WHEN ?='sent' THEN '' ELSE text END
        WHERE bot=? AND owner=? AND source=? AND status IN ('sending','uncertain')`,status,nextDue,Date.now(),status,bot,owner,source);
    },
    offset:bot=>get('SELECT next FROM offsets WHERE bot=?',bot)?.next || 0,
    advance:(bot,next)=>run('INSERT INTO offsets VALUES(?,?) ON CONFLICT(bot) DO UPDATE SET next=MAX(next,excluded.next)',bot,next),
  };
}
