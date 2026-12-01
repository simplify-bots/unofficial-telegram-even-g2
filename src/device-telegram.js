import { Api, Logger, TelegramClient, WebSocketTransport } from 'teleproto';
import { computeCheck } from 'teleproto/Password';
import { StringSession } from 'teleproto/sessions';
import {telegramSocketOrigins} from './telegram-connection-origins.js';

const storageKey = 'even-telegram-device-session-v1';
const revokedSession = /^(AUTH_KEY_(UNREGISTERED|INVALID|DUPLICATED)|SESSION_(REVOKED|EXPIRED)|USER_DEACTIVATED(?:_BAN)?)$/;

class DirectTelegramTransport extends WebSocketTransport {
  webSocket(url,protocols) {
    if(!telegramSocketOrigins.includes(new URL(url).origin))throw Error('Недопустимый адрес Telegram.');
    return new WebSocket(url,protocols);
  }
}

function clientFor(credentials, session) {
  return new TelegramClient(new StringSession(session), credentials.apiId, credentials.apiHash, {
    transport: new DirectTelegramTransport(), connectionRetries: 2, requestRetries: 1,
    floodSleepThreshold: 0, baseLogger: new Logger('none'),
  });
}

function readCredentials(input) {
  const apiId = Number(input.apiId), apiHash = String(input.apiHash ?? '').trim();
  if (!Number.isSafeInteger(apiId) || apiId <= 0 || !/^[a-f\d]{32}$/i.test(apiHash)) {
    throw Error('Укажи API ID и API Hash из API development tools.');
  }
  return {apiId, apiHash};
}

export class DeviceTelegram {
  #storage;
  #client = null;
  #credentials = null;
  #pending = null;
  #busy = false;
  stage = 'phone';
  account = null;

  constructor(storage) {
    this.#storage = storage;
  }

  async #exclusive(run) {
    if (this.#busy) throw Error('Дождись завершения предыдущего запроса.');
    this.#busy = true;
    try { return await run(); }
    finally { this.#busy = false; }
  }

  async #open(credentials, value = '') {
    const client = clientFor(credentials, value);
    this.#client = client;
    this.#credentials = credentials;
    await client.connect();
    return client;
  }

  async #disconnect() {
    const client = this.#client;
    this.#client = null;
    this.#credentials = null;
    this.#pending = null;
    this.stage = 'phone';
    this.account = null;
    await client?.disconnect().catch(() => {});
  }

  async #ready(user) {
    if (!(user instanceof Api.User) || user.bot) throw Error('Войди с уже существующим аккаунтом Telegram.');
    const session = this.#client.session.save();
    if (!session) throw Error('Ключ сессии ещё недоступен.');
    await this.#storage.set(storageKey, JSON.stringify({session,credentials:this.#credentials}));
    this.#pending = null;
    this.account = {id:String(user.id),name:[user.firstName,user.lastName].filter(Boolean).join(' ') || 'Telegram',
      username:user.username,premium:!!user.premium};
    this.stage = 'ready';
    return this.account;
  }

  bootstrap() {
    return this.#exclusive(async () => {
      if (this.account) return this.account;
      const data = await this.#storage.get(storageKey);
      if (!data) return null;
      try {
        const {session,credentials} = JSON.parse(data);
        const client = await this.#open(readCredentials(credentials),session);
        return await this.#ready(await client.getMe());
      } catch (error) {
        await this.#disconnect();
        if (!revokedSession.test(error.errorMessage ?? '')) throw error;
        await this.#storage.set(storageKey,'');
        return null;
      }
    });
  }

  requestCode(input) {
    return this.#exclusive(async () => {
      if (this.account) throw Error('Аккаунт уже подключён.');
      const phoneNumber = String(input.phone ?? '').replace(/[\s()-]/g,'');
      if (!/^\+[1-9]\d{6,14}$/.test(phoneNumber)) throw Error('Введи номер в международном формате, например +33…');
      const credentials = readCredentials(input);
      await this.#disconnect();
      try {
        const client = await this.#open(credentials);
        const code = await client.sendCode(credentials,phoneNumber);
        if (code.emailRequired || code.emailCodeSent) throw Error('Telegram запросил вход через электронную почту. Можно попробовать вход по QR-коду.');
        this.#pending = {phoneNumber,phoneCodeHash:code.phoneCodeHash};
        this.stage = 'code';
        return {stage:this.stage,viaApp:code.isCodeViaApp};
      } catch (error) {
        await this.#disconnect();
        throw error;
      }
    });
  }

  submitCode(value) {
    return this.#exclusive(async () => {
      if (this.stage !== 'code' || !this.#pending) throw Error('Сначала запроси код.');
      const phoneCode = String(value ?? '').replace(/\s/g,'');
      if (!/^\d{3,10}$/.test(phoneCode)) throw Error('Код входа должен состоять из цифр.');
      try {
        const auth = await this.#client.invoke(new Api.auth.SignIn({...this.#pending,phoneCode}));
        return {stage:'ready',account:await this.#ready(auth.user)};
      } catch (error) {
        if (error.errorMessage !== 'SESSION_PASSWORD_NEEDED') throw error;
        this.#pending = null;
        this.stage = 'password';
        return {stage:this.stage};
      }
    });
  }

  submitPassword(value) {
    return this.#exclusive(async () => {
      if (this.stage !== 'password') throw Error('Ввод пароля пока недоступен.');
      if (typeof value !== 'string' || !value || value.length > 1024) throw Error('Введи облачный пароль Telegram.');
      const params = await this.#client.invoke(new Api.account.GetPassword());
      const auth = await this.#client.invoke(new Api.auth.CheckPassword({password:await computeCheck(params,value)}));
      return {stage:'ready',account:await this.#ready(auth.user)};
    });
  }

  signInWithQr(input, {show, password, signal}) {
    return this.#exclusive(async () => {
      if (this.account) throw Error('Аккаунт уже подключён.');
      const credentials = readCredentials(input);
      await this.#disconnect();
      try {
        const client = await this.#open(credentials);
        signal?.throwIfAborted();
        const user = await client.signInUserWithQrCode(credentials,{
          qrCode:({token,expires}) => {
            const encoded=token.toString('base64').replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
            return show('tg://login?token='+encoded,expires);
          },
          password,abortSignal:signal,onError:async () => true,
        });
        signal?.throwIfAborted();
        return await this.#ready(user);
      } catch (error) {
        await this.#disconnect();
        throw error;
      }
    });
  }

  authorized() {
    if (!this.account || !this.#client) throw Error('Сначала войди в Telegram.');
    return this.#client;
  }

  reset() {
    return this.#exclusive(async () => {
      if (this.account) throw Error('Сначала выйди из аккаунта.');
      await this.#disconnect();
    });
  }

  logout() {
    return this.#exclusive(async () => {
      try { await this.authorized().invoke(new Api.auth.LogOut()); }
      catch (error) { if (!revokedSession.test(error.errorMessage ?? '')) throw error; }
      try { await this.#storage.set(storageKey,''); }
      finally { await this.#disconnect(); }
    });
  }
}
