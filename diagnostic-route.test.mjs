import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnosticRoute} from './diagnostic-route.mjs';
test('диагностика запросов указывает только вид операции без значений и поиска',()=>{
  assert.equal(diagnosticRoute('/api/chats/-100000/media/492/321?reveal=1'),'/api/chats/:peer/media');
  assert.equal(diagnosticRoute('/api/bots/profile/history?key=example'),'/api/bots/:peer/history');
  assert.equal(diagnosticRoute('/api/chats/213/audio/123/889/listen'),'/api/chats/:peer/audio/listen');
  assert.equal(diagnosticRoute('/api/chats/314/word-from-user'),'/api/chats/:peer/other');
  assert.equal(diagnosticRoute('/api/chats?folder=my-name'),'/api/chats');
  assert.equal(diagnosticRoute('/api/very-private/something'),'/api/other');
});
