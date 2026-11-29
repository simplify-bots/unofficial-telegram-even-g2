import assert from 'node:assert/strict';
import test from 'node:test';
import {boundary,editRange,composerRows,completions,draftViewport,prepareKeyboardWords,previousWordStart,wordChoices} from './src/composer.js';
import {audioNote,ownAudio,telegramTranscript,voiceWaveform} from './media.mjs';
import {Api} from 'teleproto';

test('видимый черновик сохраняет пробелы, границы эмодзи и положение курсора при переносах',()=>{
 const chars=new Intl.Segmenter(undefined,{granularity:'grapheme'});
 const size=s=>Array.from(chars.segment(s)).length;
 const value='А  Б\r\n👩‍💻👩‍💻👩‍💻👩‍💻\n';
 const pieces=cursor=>draftViewport(value,cursor,3,size).map(l=>[value.slice(l.start,l.end),l.caret]);
 assert.deepEqual(pieces(0),[['А  ',true],['Б',false]]);
 assert.deepEqual(pieces(3),[['А  ',false],['Б',true]]);
 assert.deepEqual(pieces(6),[['Б',false],['👩‍💻👩‍💻👩‍💻',true]]);
 assert.deepEqual(pieces(value.length),[['👩‍💻',false],['',true]]);
 assert.deepEqual(draftViewport('\uE000',1,30,size),[{start:0,end:1,caret:true}]);
});
test('после очистки правка и отмена доступны, выделенный текст нельзя отправить случайно',()=>{
 const v={target:'message',alphabet:'ru',undo:[{draft:'Прежний текст',cursor:13}]};
 assert.ok(composerRows(v,'',0,false).flat().find(k=>k.action==='section' && k.value==='edit'));
 assert.ok(!composerRows({...v,section:'edit'},'',0,false).flat().find(k=>k.action==='undo').disabled);
 assert.ok(composerRows({...v,selection:{start:0,end:2}},'Да',0,false).flat().find(k=>k.action==='submit').disabled);
});

test('проверка диктовки держит привязку к черновику и показывает шесть строк вокруг выбранного слова',()=>{
  const text='📝 Раз, два, два.';
  const offset=text.lastIndexOf('два');
  const view={target:'message',section:'dictationReview',dictation:true,dictationReview:{text,words:[{offset,length:3}]}};
  const rows=draft=>composerRows(view,draft,draft.length,false).flat();
  assert.deepEqual(rows(text)[0].value,{start:offset,end:offset+3,word:'два'});
  assert.ok(rows(text).some(row=>row.action==='submit'));
  assert.ok(!rows('Новый черновик').some(row=>row.action==='reviewWord'));
  const long='ноль\nодин\nдва\nтри\nчетыре\nпять\nшесть\nсемь';
  const visible=draftViewport(long,long.indexOf('шесть'),520,s=>s.length,6);
  assert.equal(visible.length,6);assert.equal(long.slice(visible[0].start,visible[0].end),'два');
  assert.equal(long.slice(visible[4].start,visible[4].end),'шесть');assert.ok(visible[4].caret);
});

test('волна голоса декодирует пять бит на отсчёт и сохраняет тихие участки и пики',()=>{
 const packed=Uint8Array.of(32,136,65,138,57); // 0,1,2,3,4,5,6,7
 assert.deepEqual(voiceWaveform(packed),[0,1,2,3,4,5,6,7]);
 assert.deepEqual(voiceWaveform(packed,4),[1,3,5,7]);
 assert.deepEqual(voiceWaveform(Buffer.alloc(63,255)),Array(42).fill(31));
 assert.equal(voiceWaveform(Buffer.alloc(0)),undefined);
});

test('курсор перемещается по целым эмодзи, в том числе семейным и флагам',()=>{
 for(const emoji of ['👨‍👩‍👧‍👦','🇫🇷','👍🏽','е́']){
  const s='а'+emoji+'б';assert.equal(boundary(s,1,1),1+emoji.length);
  assert.equal(boundary(s,1+emoji.length,-1),1);
  assert.deepEqual(editRange(s,1,1+emoji.length,''),{draft:'аб',cursor:1});
 }
});
test('длинная вставка сохраняет хвост черновика, предел текста и границы символов',()=>{
 assert.deepEqual(editRange('1234',1,2,'👋🏽',5),{draft:'134',cursor:1});
 assert.deepEqual(editRange('1234',1,2,'abc',5),{draft:'1ab34',cursor:3});
});
test('автодополнение заменяет только слово перед курсором и сохраняет регистр',()=>{
 assert.deepEqual(completions('Ещё Спас',8,'ru')[0],{word:'Спасибо',start:4,end:8});
 assert.deepEqual(completions('спасибо',3,'ru'),[]);
});
test('частотные словари дополняют слово в текущей раскладке с учётом регистра и акцентов',async()=>{
  await Promise.all(['ru','en','fr'].map(prepareKeyboardWords));
  assert.deepEqual(completions('бабу',4,'ru').map(c=>c.word),['бабушка','бабушки','бабуля']);
  assert.deepEqual(completions('У БАБУ!',6,'ru')[0],{word:'БАБУШКА',start:2,end:6});
  assert.ok(completions('grandm',6,'en').some(c=>c.word==='grandmother'));
  assert.deepEqual(completions('📍 Re\u0301u',7,'fr')[0],{word:'Réunion',start:3,end:7});
  assert.equal(completions('Reu',3,'fr')[0].word,'Réunion');
  assert.deepEqual(completions('бабу',4,'en'),[]);
  for(const text of ['@бабу','/бабу','tag_бабу','12бабу'])assert.deepEqual(completions(text,text.length,'ru'),[]);
  assert.deepEqual(completions('Бабу',4,'ru',{mentions:[{offset:0,length:4}]}),[]);
  assert.ok(wordChoices('ru','0005620').includes('бабушка'));
  assert.equal(wordChoices('ru','4')[0],'спасибо');
});
test('ввод по группам продолжает набранные буквы и сохраняет варианты при ошибочной группе',async()=>{
  await prepareKeyboardWords('ru');
  const view={target:'historySearch',alphabet:'ru',section:'words'};
  const row=pattern=>composerRows({...view,pattern},'у бабу!',6,false)[0];
  assert.deepEqual(row('')[0].value,{word:'бабушка',start:2,end:6});
  assert.deepEqual(row('6').map(k=>k.label),['бабушка','бабушки','бабушкой']);
  assert.ok(row('6').every(k=>k.action==='completeWord' && !k.literalPrefix));
  assert.ok(row('55').every(k=>k.literalPrefix==='бабу'));
  const selected=composerRows({...view,selection:{start:2,end:6},pattern:'4'},'у бабу!',2,false);
  assert.equal(selected[0][0].action,'insertWord');
  assert.ok(!selected.flat().some(k=>k.action==='completeWord'));
});
test('в каждой раскладке все буквы достижимы через группы и есть выход',()=>{
 const alphabet={ru:'абвгдеёжзийклмнопрстуфхцчшщъыьэюя',en:'abcdefghijklmnopqrstuvwxyz'};
 for(const [lang,expected] of Object.entries(alphabet)){
  const v={target:'message',alphabet:lang,section:'keys'};
  const keys=composerRows(v,'',0,false).flat().filter(k=>k.action==='group');
  const all=keys.flatMap(k=>composerRows({...v,group:k.value},'',0,false).flat().filter(k=>k.action==='letter').map(k=>k.value));
  assert.equal(all.join(''),expected);
 }
});
test('быстрый ответ только вставляет черновик, отправка требует текста и отдельного действия',()=>{
 const v={target:'message',alphabet:'ru',dictation:true};
 assert.ok(composerRows(v,'',0,false).flat().find(k=>k.action==='submit').disabled);
 assert.ok(composerRows({...v,section:'phrases'},'',0,false).flat().filter(k=>k.action==='quickPhrase').length>=3);
 assert.equal(composerRows({...v,section:'phrases'},'',0,false).flat().some(k=>k.action==='submit'),false);
});
test('TTL, спойлеры, простая песня и обычное видео не считаются голосовой заметкой',()=>{
 const build=(attribute,media={})=>({document:{id:42,attributes:[attribute]},media});
 const voice=new Api.DocumentAttributeAudio({voice:true,duration:3});
 for(const media of [{ttlSeconds:3},{spoiler:true}])assert.equal(audioNote(build(voice,media)),null);
 assert.equal(audioNote(build(new Api.DocumentAttributeAudio({duration:20}))),null);
 assert.equal(audioNote(build(new Api.DocumentAttributeVideo({duration:3}))),null);
 assert.deepEqual(audioNote(build(voice)),{kind:'voice',key:'42',duration:3});
 assert.equal(audioNote(build(new Api.DocumentAttributeVideo({roundMessage:true,duration:3.1}))).kind,'round');
});
test('внешняя расшифровка исключает чужие, пересланные и опубликованные записи',()=>{
 assert.ok(ownAudio({out:true}));for(const m of [{out:false},{out:true,fwdFrom:{}},{out:true,post:true},{out:true,viaBotId:4}])assert.ok(!ownAudio(m));
});
test('расшифровка Telegram привязана к чату, сообщению и номеру задания, принимает раннее завершение',async()=>{
 const peer=new Api.PeerUser({userId:10n});let receive,cleared=false;
 const client={addEventHandler:f=>{receive=f;},removeEventHandler:f=>{cleared=f===receive;},invoke:async req=>{
  assert.equal(req.msgId,24);
  receive({peer:new Api.PeerUser({userId:11n}),msgId:24,transcriptionId:4n,text:'другой чат'});
  receive({peer,msgId:25,transcriptionId:4n,text:'другое сообщение'});
  receive({peer,msgId:24,transcriptionId:17n,text:'другое задание'});
  receive({peer,msgId:24,transcriptionId:4n,text:'проверено'});
  return {pending:true,transcriptionId:4n};
 }};
 assert.deepEqual(await telegramTranscript(client,{peer,row:{id:'10'}},24,new AbortController().signal),{text:'проверено'});
 assert.ok(cleared);
});

test('набор по словам предлагает готовое слово по группам в трёх алфавитах; неизвестное имя можно уточнить по буквам', async () => {
 const {wordChoices,insertWord}=await import('./src/composer.js');
 for(const [alphabet,word] of [['ru','спасибо'],['en','thanks'],['fr','réunion']]) {
   const view={target:'message',alphabet,section:'words',pattern:''};
   const letterGroups=composerRows(view,'',0,false).flat().filter(k=>k.action==='wordGroup');
   view.pattern=Array.from(word,l=>letterGroups.find(k=>k.label.includes(l)).value).join('');
   assert.ok(wordChoices(alphabet,view.pattern).includes(word));
   assert.ok(composerRows(view,'',0,false).flat().some(k=>k.action==='insertWord' && k.value===word));
   assert.ok(!composerRows(view,'',0,false).flat().some(k=>k.action==='submit'));
 }
 const view={target:'message',alphabet:'ru',section:'words',pattern:'21',spelling:'И'};
 assert.equal(composerRows(view,'',0,false).flat().find(k=>k.action==='spellLetter').value,'д');
 assert.equal(insertWord('Мы рядом',2,'уже'),' уже');
 assert.equal(insertWord('Ответ!',5,'готов'),' готов');
 assert.equal(insertWord('',0,'Привет'),'Привет ');
});

test('правка выделяет слово, число и сложный эмодзи с исходными границами UTF-16 и оставляет запятую', async () => {
  const {editableWords}=await import('./src/composer.js');
  const sample='Завтра, в 7 👩🏽‍💻!';
  const words=editableWords(sample);
  assert.deepEqual(words.map(w=>w.text),['Завтра','в','7','👩🏽‍💻']);
  assert.deepEqual(words.map(w=>sample.slice(w.start,w.end)),words.map(w=>w.text));
});
test('удержание стирает до начала слова слева и сохраняет текст справа от курсора',()=>{
  const cases=[
    ['Мой дайджест|','Мой |'], ['Мой дайджест,  |вечером','Мой |вечером'],
    ['Мой дай|джест','Мой |джест'], ['|первое','|первое'], ['|','|'], ['   |','|'],
    ['До встречи\nутром|','До встречи\n|'], ['До встречи\r\n|утром','До встречи|утром'],
    ['До встречи\n   |утром','До встречи\n|утром'], ['un l’été|','un |'],
    ['a cafe\u0301|!','a |!'], ['v 3.14|','v |'], ['...|','|'],
    ['да 👩🏽‍💻| ещё','да | ещё'], ['да 🇫🇷|','да |'],
  ];
  for(const [before,after] of cases){
    const cursor=before.indexOf('|'),draft=before.replace('|','');
    const edit=editRange(draft,previousWordStart(draft,cursor),cursor,'');
    assert.equal(edit.draft.slice(0,edit.cursor)+'|'+edit.draft.slice(edit.cursor),after,before);
  }
});
test('удержание доступно только на клавише стирания и учитывает выделение',()=>{
  for(const layout of [{},{alphabet:'symbols'},{group:0},{section:'edit'}]){
    const view={target:'digestName',alphabet:'ru',section:'keys',...layout};
    const keys=(cursor,selection)=>composerRows({...view,selection},'Мой',cursor,false).flat();
    const heldKeys=keys(3).filter(key=>key.holdAction);
    assert.deepEqual(heldKeys.map(key=>key.action),['erase']);
    assert.equal(heldKeys[0].holdAction,'erasePreviousWord');assert.ok(heldKeys[0].holdHint);
    assert.equal(keys(0).find(key=>key.action==='erase').disabled,true);
    const selected=keys(0,{start:0,end:3}).find(key=>key.action==='erase');
    assert.equal(selected.disabled,false);assert.equal(selected.holdHint,undefined);
  }
});
test('быстрый ответ показывает фразы, затем подтверждение отправки или правку', () => {
  const editor = {target:'quickReply',alphabet:'en',section:'phrases'};
  const phrase = composerRows(editor,'',0,false).flat().find(item=>item.value==='Be there in 5 minutes');
  assert.equal(phrase.action,'quickPhrase');
  const review = {...editor, section:'reviewReply'};
  assert.deepEqual(composerRows(review,phrase.value,phrase.value.length,false).flat().map(key=>key.action),['submit','section']);
  assert.equal(composerRows(review,'',0,false)[0][0].disabled,true);
  assert.equal(composerRows(review,phrase.value,0,true)[0][0].disabled,true);
});

test('диктовка доступна во всех обычных полях очков, включая название подборки',()=>{
  for(const target of ['message','quickReply','search','historySearch','topicSearch','mentionSearch','forwardSearch','bot','tagName','tagQuery','digestName','editSent','albumCaption','personalPhrase','webText']){
    const field={limit:100,insert:false};
    const view={target,alphabet:'ru',dictation:true,edit:{text:'original'},field};
    const actions=composerRows(view,'',0,false).flat();
    const mic=actions[0];
    assert.ok(mic.action==='dictate' && !mic.disabled,target);
    assert.equal(mic.icon,'voiceReply');
    assert.ok(actions.some(k=>k.value==='keys'),target);
    assert.ok(!actions.some(k=>['group','alphabet','case','erase'].includes(k.action) || k.value==='words'),target);
  }
  assert.ok(!composerRows({target:'webText',field:{closed:true},dictation:true},'',0,false).flat().some(k=>k.action==='dictate'));
});
