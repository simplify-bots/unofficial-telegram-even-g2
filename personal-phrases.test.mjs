import test from 'node:test';
import assert from 'node:assert/strict';
import {PersonalPhrases,phraseLimit,phraseLength} from './src/personal-phrases.js';
import {composerRows,dictatedInsert,matchingPhrases} from './src/composer.js';

test('подстановка своей фразы сохраняет окружающий текст, Unicode и пунктуацию',()=>{
  const view={target:'message'};
  const personal=['On Monday.','Monday morning!','Réunion à dix heures','Встречаемся у входа.'].map((text,i)=>({text,id:String(i)}));
  for(const [draft,expected] of [
    ['📅 «On Mo|.»','📅 «On Monday.»'],['Где? Встр|. Позвони!','Где? Встречаемся у входа. Позвони!'],
    ['Le plan : Re\u0301u|','Le plan : Réunion à dix heures'],['⏰ Mo|!','⏰ Monday morning!'],
  ]){
    const cursor=draft.indexOf('|'),original=draft.replace('|','');
    const [m]=matchingPhrases(view,original,cursor,personal);
    assert.ok(m);assert.equal(original.slice(0,m.start)+m.text+original.slice(m.end),expected);
  }
  for(const draft of ['xвстр|','/встр|','@встр|','#встр|','https://встр|','Вс|тр','В|']){
    assert.deepEqual(matchingPhrases(view,draft.replace('|',''),draft.indexOf('|'),personal),[]);
  }
  for(const editor of [{target:'webText'},{target:'search'},{...view,selection:{start:0,end:4}},
    {...view,mentions:[{offset:0,length:4}]}])assert.deepEqual(matchingPhrases(editor,'Встр',4,personal),[]);
  const full='x'.repeat(4091)+' Встр';
  assert.deepEqual(matchingPhrases(view,full,full.length,personal),[]);
});

test('замена выбранных слов сохраняет кавычки, дефисы и пунктуацию вокруг выделения',()=>{
  for(const [source,selection,replacement,expected] of [
    ['Встретимся у «северного входа».','северного входа','южной двери','Встретимся у «южной двери».'],
    ['После обеда — сюда!','После обеда','через час','Через час — сюда!'],
    ['Rendez-vous là-bas.','bas','haut','Rendez-vous là-haut.'],
    ["I'll see you at noon.","noon",'two',"I'll see you at two."],
    ['📍 До пятницы?','пятницы','среды','📍 До среды?'],
  ]){
    const start=source.indexOf(selection),end=start+selection.length;
    assert.equal(source.slice(0,start)+dictatedInsert(source,start,end,replacement,'ru')+source.slice(end),expected);
  }
  assert.equal(dictatedInsert('Увидимся вечером',8,8,'завтра'),' завтра');
  assert.equal(dictatedInsert('«»',1,1,'Точка'),'Точка');
});

function storage(){
  const data=new Map();
  return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k),data};
}
test('только явно сохранённые фразы доступны во второй вкладке того же запомненного входа',async()=>{
  const store=storage(),book=new PersonalPhrases(store),other=new PersonalPhrases(store),until=Date.now()+90000;
  book.configure('one/device',true,until);await book.update(null,'По пути');
  other.configure('one/device',true,until);assert.deepEqual(other.rows,book.rows);
  const old=other.rows[0];await book.update(old,'Встречаемся у метро');
  await assert.rejects(other.update(old,'Старая версия'),/изменилась/);
  await other.update(null,'К обеду');assert.deepEqual(other.rows.map(r=>r.text),['К обеду','Встречаемся у метро']);
  await book.update(null,'К обеду');assert.equal(book.rows.length,2);
  other.configure('two/device',true,until);assert.deepEqual(other.rows,[]);
  book.refresh();assert.deepEqual(book.rows,[]);
});
test('временная сессия и отозванное запоминание сохраняют фразы только до ухода владельца',async()=>{
  const store=storage(),b=new PersonalPhrases(store);
  b.configure('x',false);await b.update(null,'Ок');assert.equal(store.data.size,0);
  b.configure('x',true,Date.now()+99999);assert.equal(b.rows[0].text,'Ок');assert.equal(store.data.size,1);
  b.configure('y',false);assert.deepEqual(b.rows,[]);
  b.configure('y',true,Date.now()+99999);await b.update(null,'После встречи');
  b.configure('y',false);assert.equal(store.data.size,0);assert.equal(b.rows.length,1);
  b.configure(null,false);assert.deepEqual(b.rows,[]);await assert.rejects(b.update(null,'x'));
});
test('лимит, редактирование и удаление действуют на выбранную запись',async()=>{
  const b=new PersonalPhrases(storage());b.configure('x',false);
  for(let i=0;i<phraseLimit;i++)await b.update(null,'Фраза '+i);
  await assert.rejects(b.update(null,'Новая'),/12/);
  await assert.rejects(b.update(b.rows[0],'a'.repeat(phraseLength+1)),/240/);
  await b.update(b.rows.at(-1),'Замена');assert.equal(b.rows[0].text,'Замена');
  await b.update(b.rows[0],null);assert.equal(b.rows.length,phraseLimit-1);
  const menu=composerRows({target:'message',section:'personal',phrasePage:2,alphabet:'ru'},'',0,false,false,false,b.rows);
  assert.equal(menu.flat().filter(a=>a.action==='usePhrase').length,3);
  assert.ok(menu.length<=6);assert.ok(menu.flat().every(a=>a.action!=='submit'));
});
