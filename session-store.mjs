import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ticketDuration = 60_000;
const validToken = value => typeof value === 'string' && /^[\w-]{43}$/.test(value);
const hash = value => createHash('sha256').update(value).digest('hex');

export function privateStateRoot() {
  if (process.env.BOT_DIALOG_SESSION_DIR) return process.env.BOT_DIALOG_SESSION_DIR;
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Bot Dialog');
  return join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'bot-dialog');
}

async function remove(file) {
  await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
}

export function createSessionStore(port, root = privateStateRoot(), { devices = false } = {}) {
  const directory = devices ? join(root, String(port), 'devices') : join(root, String(port));
  const localFile = join(directory, 'telegram.json');
  const record = token => devices ? join(directory, hash(token) + '.json') : localFile;
  const prefix=String(port)+'/'+(devices?'device':'local')+'/';
  const recognizes=ref=>typeof ref==='string' && ref.startsWith(prefix) && /^[a-f0-9]{64}$/.test(ref.slice(prefix.length));
  const legacyTicket = join(directory, 'simulator-launch.json');
  const ticketFile = digest => join(directory, 'launch-' + digest + '.json');
  let mutations = Promise.resolve();

  function exclusive(operation) {
    const work = mutations.then(operation);
    mutations = work.catch(() => {});
    return work;
  }

  async function readPrivate(path) {
    try {
      const metadata = await stat(path);
      if (!metadata.isFile() || (metadata.mode & 0o077) !== 0 || metadata.size > 65_536) {
        throw new Error('Файл сессии имеет неподходящие права или размер.');
      }
      return JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async function writePrivate(path, data) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const metadata = await stat(directory);
    if ((metadata.mode & 0o077) !== 0) throw new Error('Каталог сессии доступен другим пользователям.');
    const temporary = path + '.' + randomBytes(12).toString('hex');
    try {
      await writeFile(temporary, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
      await rename(temporary, path);
    } finally {
      await remove(temporary);
    }
  }

  async function savedSession(file) {
    const saved = await readPrivate(file);
    if (!saved) return null;
    const untilLogout = saved.version === 2 && saved.expiresAt === null;
    if (!(untilLogout || saved.version === 1 && Number.isFinite(saved.expiresAt)) ||
        !validToken(saved.token) || typeof saved.session !== 'string' || !saved.session) throw new Error('Не удалось прочитать сохранённую сессию.');
    if (untilLogout || saved.expiresAt > Date.now()) return saved;
    await remove(file);
    return null;
  }

  return {
    reference:token=>validToken(token)?prefix+hash(token):null,
    recognizes,
    loadReference(ref) {
      if(!recognizes(ref))return null;
      const id=ref.slice(prefix.length);
      return exclusive(async()=>{
        const saved=await savedSession(devices?join(directory,id+'.json'):localFile);
        return saved && hash(saved.token)===id?saved:null;
      });
    },
    async save(token, { session, credentials }, expiresAt = null) {
      if (!validToken(token) || !session) throw new Error('Нечего сохранять.');
      return exclusive(async () => {
        await writePrivate(record(token), { version: expiresAt === null ? 2 : 1, token, session, credentials, expiresAt });
        return expiresAt;
      });
    },

    load(token) {
      if (!validToken(token)) return null;
      return exclusive(async () => {
        const saved = await savedSession(record(token));
        return saved?.token === token ? saved : null;
      });
    },

    forget(token) {
      if (!validToken(token)) return;
      return exclusive(async () => {
        const file = record(token);
        const saved = await savedSession(file);
        if (saved?.token === token) await remove(file);
      });
    },

    prune() {
      return exclusive(async () => {
        let names;
        try { names = await readdir(directory); }
        catch (error) { if (error.code === 'ENOENT') return; throw error; }
        if (!devices) {
          for (const name of names) {
            if (!/^launch-[a-f0-9]{64}(?:\.[a-f0-9]{24})?\.json$/.test(name)) continue;
            const path = join(directory,name);
            const launch = await readPrivate(path);
            if (launch && !(launch.expiresAt > Date.now())) await remove(path);
          }
          return savedSession(localFile);
        }
        for (const name of names) {
          if (/^[a-f0-9]{64}\.json$/.test(name)) await savedSession(join(directory, name));
        }
      });
    },

    async createLaunchTicket() {
      if (devices) return null;
      const saved = await savedSession(localFile);
      if (!saved) return null;
      const ticket = randomBytes(32).toString('base64url');
      await writePrivate(ticketFile(hash(ticket)), { owner: hash(saved.token), expiresAt: Date.now() + ticketDuration });
      return ticket;
    },

    consumeLaunchTicket(ticket) {
      if (devices || !validToken(ticket)) return null;
      return exclusive(async () => {
        const digest = hash(ticket);
        const claimed=join(directory,'launch-'+digest+'.'+randomBytes(12).toString('hex')+'.json');
        let path=ticketFile(digest);
        try { await rename(path,claimed); }
        catch (error) {
          if (error.code!=='ENOENT') throw error;
          path=legacyTicket;
          if ((await readPrivate(path))?.hash!==digest) return null;
          try { await rename(path,claimed); }
          catch (error) { if (error.code==='ENOENT') return null; throw error; }
        }
        try {
          const launch=await readPrivate(claimed);
          if (!launch || !(launch.expiresAt > Date.now())) return null;
          const saved=await savedSession(localFile);
          if (!saved) return null;
          const sameOwner=path===legacyTicket ? launch.hash===digest && saved.token===launch.token : hash(saved.token)===launch.owner;
          return sameOwner ? saved : null;
        }finally{await remove(claimed);}
      });
    },
  };
}
