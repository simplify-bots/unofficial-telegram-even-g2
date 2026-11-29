import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {deviceLocale,language,setLanguage,supportedLocale,t,localizeRequestError} from './src/i18n.js';
import {hudModel,presenceLabel} from './src/hud.js';
import {composerRows,completions} from './src/composer.js';

test('язык меняет элементы приложения, сохраняя собственные названия чатов, папок и кнопок Telegram',()=>{
  const peer={kind:'bot',id:'2',name:'Профиль',canSend:true};
  const state={stage:'ready',chatDirectory:true,view:{name:'chats'},chats:[peer],folders:[{id:'all',title:'Все чаты'},{id:'2',title:'Все чаты'}],
    active:'2',peer,hiddenKeyboards:new Map(),messages:[{id:1,text:'Закрыть',keyboard:'inline',buttons:[[{row:0,column:0,kind:'callback',text:'Профиль'}]]}]};
  try {
    for(const [locale,folder,compose] of [['en','All Chats','Message…'],['fr','Toutes','Écrire…']]){
      setLanguage(locale);const list=hudModel(state);assert.equal(list.directory.folders[0].title,folder);assert.equal(list.directory.folders[1].title,'Все чаты');
      assert.equal(list.actions.find(a=>a.action==='open').label,'Профиль');
      const view=hudModel({...state,view:{name:'feed'}});assert.equal(view.title,'Профиль');
      assert.equal(view.chat.messages[0].body,'Закрыть');assert.equal(view.chat.messages[0].rows[0][0].label,'Профиль');
      assert.equal(view.chat.composer.label,compose);
    }
    assert.equal(presenceLabel({kind:'week'}),'vu cette semaine');
    setLanguage('unused');assert.equal(language(),'ru');
  }finally{setLanguage('ru');}
});
test('французская раскладка вводит акценты и предлагает подходящие слова и фразы',()=>{
  const view={target:'message',alphabet:'fr',section:'keys'};
  const groups=composerRows(view,'',0,false).flat().filter(k=>k.action==='group');
  const chars=groups.flatMap(k=>composerRows({...view,group:k.value},'',0,false).flat().filter(k=>k.action==='letter').map(k=>k.value));
  for(const letter of 'abcdefghijklmnopqrstuvwxyzàâæçéèêëîïôœùûüÿ')assert.ok(chars.includes(letter));
  assert.equal(completions('réu',3,'fr')[0].word,'réunion');
  assert.equal(composerRows({...view,section:'phrases'},'',0,false).flat()[1].value,'Merci !');
});

test('первый запуск выбирает поддерживаемый язык из приоритетов устройства с учётом региона', () => {
  assert.equal(deviceLocale(['de-DE','fr-CA','en-US']), 'fr');
  assert.equal(deviceLocale(['EN_gb','ru-RU']), 'en');
  assert.equal(deviceLocale(['ru-KZ']), 'ru');
  assert.equal(deviceLocale(['ja-JP']), 'en');
  assert.equal(supportedLocale('auto'), undefined);
  assert.equal(supportedLocale(null), undefined);
});


test('English interface has translations for literal labels and public service errors', async () => {
  const before = language();
  setLanguage('en');
  try {
    const missing = new Set();
    function check(value) {
      if (/[А-Яа-яЁё]/u.test(t(value))) missing.add(value);
    }
    for (const file of await readdir('src')) {
      if (!file.endsWith('.js')) continue;
      const src = await readFile('src/' + file, 'utf8');
      for (const match of src.matchAll(/\bt\(\s*(['"])([^'"\\\n]+)\1\s*\)/g)) check(match[2]);
    }
    for (const file of await readdir('.')) {
      if (!file.endsWith('.mjs') || file.endsWith('.test.mjs')) continue;
      const src = await readFile(file, 'utf8');
      for (const match of src.matchAll(/(?:AppError\(\s*(?:[0-9]+|code|status)\s*,\s*|publicMessage\s*[:=]\s*)(['"])([^'"\\\n]+)\1/g)) check(match[2]);
    }
    assert.deepEqual([...missing], []);
    assert.match(localizeRequestError('Telegram ограничил запросы. Повтори через 1 с.'), /1 second\./);
    assert.match(localizeRequestError('Telegram ограничил запросы. Повтори через 12 с.'), /12 seconds\./);
  } finally {
    setLanguage(before);
  }
});
