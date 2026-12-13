import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { apiURL, httpsOrigin } from './endpoint.mjs';
import { createSessionStore } from './session-store.mjs';
import { accessPolicy, packagedOrigin, preflightAllowed } from './web-origin.mjs';

test('local WebViews can preflight the guest flow without access to Telegram sessions', () => {
  for (const source of ['null','http://localhost:32611','http://127.0.0.1:51312','https://[::1]']) {
    assert.equal(packagedOrigin('/api/device/telegram-config','GET',source),'*');
    assert.equal(packagedOrigin('/api/device/telegram-config','POST',source),null);
    for (const [path,method] of [['guest/session','POST'],['guest/chats','GET'],['guest/chats/-42/history','GET'],
        ['guest/dictate','POST'],['guest/device-summary','POST'],['guest/leave','POST'],['device/browser','POST']]) {
      assert.equal(packagedOrigin('/api/'+path,method,source),source);
    }
    for (const route of ['session','auth/start','chats','assistant','guest-auth','device/browser/extra','providers']) {
      for (const method of ['GET','POST']) assert.equal(packagedOrigin('/api/'+route,method,source),null);
    }
  }
  for (const source of ['https://localhost.example.com','https://127.0.0.1@other.test','http://192.168.1.1','file://','null.evil',undefined]) {
    assert.equal(packagedOrigin('/api/guest/session','POST',source),null);
    assert.equal(packagedOrigin('/api/device/browser','POST',source),null);
  }
  assert.equal(preflightAllowed('GET','Cache-Control, Pragma, Accept-Language, Authorization, Range'),true);
  assert.equal(preflightAllowed('POST','Cookie'),false);
});

test('packaged media, session and voice requests use the same manifest origin', () => {
  const origin = httpsOrigin('https://messenger.test');
  for (const path of ['/api/session', '/api/chats/-123/media/20/v', '/api/chats/41/voice?topic=7']) {
    assert.equal(apiURL(path, origin), origin + path);
    assert.equal(apiURL(path), path);
  }
  for (const other of ['https://other.test/api/', '//other.test/api/', '/api/../outside']) assert.throws(() => apiURL(other, origin));
  for (const other of ['http://example.test', 'https://*.example.test', 'https://a:b@example.test', 'https://example.test/?q']) assert.throws(() => httpsOrigin(other));
});

test('WebView permissions accept precisely the configured origin, host, headers and methods', () => {
  const local = accessPolicy(5196);
  assert.equal(local.acceptsHost('127.0.0.1:5196'), true);
  assert.equal(local.allows('http://localhost:5196', '127.0.0.1:5196'), false);
  const handset = accessPolicy(5196, 'https://messenger.test', 'https://webview.test');
  assert.equal(handset.acceptsHost('messenger.test'), true);
  assert.equal(handset.acceptsHost('localhost:5196'), false);
  for (const origin of ['https://messenger.test', 'https://webview.test']) assert.equal(handset.allows(origin, 'messenger.test'), true);
  for (const origin of ['null', undefined, 'http://webview.test', 'https://sub.webview.test']) assert.equal(handset.allows(origin, 'messenger.test'), false);
  assert.throws(() => accessPolicy(5196, 'https://messenger.test', 'https://*.example.test'));
  assert.equal(preflightAllowed('POST', 'Authorization, Content-Type, X-Even-Speech-Language'), true);
  assert.equal(preflightAllowed('POST', 'X-Other'), false);
  assert.equal(preflightAllowed('DELETE', ''), false);
});

test('two device logins survive restart independently from the Mac login and its launch ticket', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'even-devices-'));
  const token = () => randomBytes(32).toString('base64url');
  const [first, second, mac] = [token(), token(), token()];
  const devices = () => createSessionStore(5800, directory, { devices: true });
  const local = createSessionStore(5800, directory);
  try {
    await local.save(mac, { session: 'mac-fixture' });
    const ticket = await local.createLaunchTicket();
    const store = devices();
    await Promise.all([store.save(first, { session: 'phone-one-fixture' }), store.save(second, { session: 'phone-two-fixture' })]);
    await store.prune();
    assert.equal((await devices().load(first)).session, 'phone-one-fixture');
    assert.equal((await devices().load(second)).session, 'phone-two-fixture');
    assert.equal(await devices().load(mac), null);
    assert.equal(await local.load(first), null);
    assert.equal(await devices().createLaunchTicket(), null);
    assert.equal(await devices().consumeLaunchTicket(ticket), null);
    await devices().forget(first);
    assert.equal(await devices().load(first), null);
    assert.equal((await devices().load(second)).session, 'phone-two-fixture');
    assert.equal((await local.consumeLaunchTicket(ticket)).session, 'mac-fixture');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
