import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';

export async function managedState() {
  const key=await readFile(process.env.BOT_DIALOG_DB_KEY_FILE);
  if(key.length!==32)throw Error('Invalid state encryption key');
  const pool=new pg.Pool({
    host:process.env.BOT_DIALOG_DB_HOST,port:25060,user:'even_g2_app',database:'even_g2',
    password:(await readFile(process.env.BOT_DIALOG_DB_PASSWORD_FILE,'utf8')).trim(),
    ssl:{ca:await readFile(process.env.BOT_DIALOG_DB_CA_FILE,'utf8'),rejectUnauthorized:true},
    application_name:'even-g2',max:2,connectionTimeoutMillis:6000,idleTimeoutMillis:10000,
    statement_timeout:12000,
  });
  pool.on('error',()=>console.error('Database connection interrupted'));
  await pool.query('SELECT id FROM even_g2.device_sessions LIMIT 0');
  function encrypt(bytes,scope){
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(scope));
    const data=Buffer.concat([cipher.update(bytes),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),data]);
  }
  function decrypt(data,scope){
    const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
    cipher.setAAD(Buffer.from(scope));
    cipher.setAuthTag(data.subarray(12,28));
    return Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]);
  }
  return {pool,encrypt,decrypt};
}

export function managedSessions({pool,encrypt,decrypt},port){
  const reference=token=>typeof token==='string' && /^[\w-]{43}$/.test(token)
    ? port+'/device/'+createHash('sha256').update(token).digest('hex') : null;
  const recognizes=ref=>typeof ref==='string' && ref.startsWith(port+'/device/') && /^[a-f0-9]{64}$/.test(ref.slice((port+'/device/').length));
  async function loadReference(ref){
    if(!recognizes(ref))return null;
    const result=await pool.query('SELECT payload FROM even_g2.device_sessions WHERE id=$1 AND expires_at>now()',[ref]);
    if(!result.rowCount)return null;
    const saved=JSON.parse(decrypt(result.rows[0].payload,ref));
    if(reference(saved.token)!==ref)throw Error('Invalid saved session');
    return saved;
  }
  return {
    reference,recognizes,loadReference,load:token=>loadReference(reference(token)),
    async save(token,{session,credentials},expiresAt=null){
      const id=reference(token);
      if(!id || !session)throw Error('Нечего сохранять.');
      const bytes=Buffer.from(JSON.stringify({version:expiresAt===null?2:1,token,session,credentials,expiresAt}));
      await pool.query(`INSERT INTO even_g2.device_sessions(id,payload,expires_at) VALUES ($1,$2,$3)
        ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at`,[id,encrypt(bytes,id),expiresAt===null?'infinity':new Date(expiresAt)]);
      return expiresAt;
    },
    forget:token=>pool.query('DELETE FROM even_g2.device_sessions WHERE id=$1',[reference(token)]),
    prune:()=>pool.query('DELETE FROM even_g2.device_sessions WHERE expires_at<=now()'),
    createLaunchTicket:()=>null,consumeLaunchTicket:()=>null,
  };
}
