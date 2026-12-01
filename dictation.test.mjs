import test from 'node:test';
import assert from 'node:assert/strict';
import {transcribe,transcribeAudio,dictationReviewRanges} from './dictation.mjs';
import {dictationLanguage,speechPreference} from './src/speech-language.js';

test('Deepgram различает распознавание без слов, повреждённый ответ и недоступность сервиса',async t=>{
  let response;
  t.mock.method(globalThis,'fetch',async()=>response);
  const read=()=>transcribeAudio(Buffer.from('fixture'),'audio/ogg',undefined,'multi',false,false,{key:'fixture'});
  response=Response.json({results:{channels:[{alternatives:[{transcript:' ',words:[],confidence:0}]}]}});
  assert.deepEqual(await read(),{noSpeech:true});
  for(const bad of [{}, {results:{channels:[]}}, {results:{channels:[{alternatives:[{words:[]}]}]}},
    {results:{channels:[{alternatives:[{transcript:'',words:[{word:'hello'}]}]}]}}]){
    response=Response.json(bad);
    await assert.rejects(read,/временно недоступен/);
  }
  response=new Response('invalid JSON');
  await assert.rejects(read,/временно недоступен/);
  response=new Response(null,{status:503});
  await assert.rejects(read,/временно недоступен/);
});

test('язык записи выбирается независимо от клавиатуры; автоопределение и многоязычные входящие используют разные параметры',async t=>{
  const before=process.env.DEEPGRAM_API_KEY;
  process.env.DEEPGRAM_API_KEY='fixture';
  t.after(()=>{if(before===undefined)delete process.env.DEEPGRAM_API_KEY;else process.env.DEEPGRAM_API_KEY=before;});
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    requests.push({params:new URL(url).searchParams,body:options.body,type:options.headers['Content-Type']});
    return Response.json({results:{channels:[{alternatives:[{transcript:' Bonsoir ' }]}]}});
  });
  assert.equal(speechPreference('invalid'),'keyboard');assert.equal(dictationLanguage('keyboard','fr'),'fr');
  const pcm=Buffer.alloc(32000,1);
  for(const language of ['ru','en','fr','es','pt-BR','auto']){
    const result=await transcribe(pcm,dictationLanguage(language,'ru'));assert.equal(result.text,'Bonsoir');
    const {params,body,type}=requests.at(-1);
    assert.equal(type,'audio/wav');assert.equal(params.get('model'),'nova-3');
    assert.equal(params.get('smart_format'),'true');
    assert.equal(params.get('language'),language==='auto'?null:language);
    assert.equal(params.get('detect_language'),language==='auto'?'true':null);
    assert.equal(body.toString('ascii',0,4),'RIFF');assert.deepEqual(body.subarray(44),pcm);
  }
  await transcribe(pcm,'fr',undefined,true);
  assert.equal(requests.at(-1).params.get('smart_format'),'false');
  assert.equal(requests.at(-1).params.get('language'),'fr');
  await transcribeAudio(Buffer.from('fixture'),'audio/ogg',undefined,'multi');
  assert.equal(requests.at(-1).params.get('language'),'multi');
  assert.equal(requests.at(-1).params.has('detect_language'),false);
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:429}));
  await assert.rejects(()=>transcribe(pcm),/Слишком много запросов/);
});

test('подсказка указывает на конкретное вхождение и сохраняет кавычки, эмодзи и пунктуацию',()=>{
  const text='👩‍💻 Завтра, завтра «l’après-midi» в 3:00.';
  const word=(punctuated_word,confidence)=>({punctuated_word,confidence});
  const words=[word('👩‍💻',.1),word('Завтра,',.99),word('завтра',.43),word('l’après-midi',.5),word('в',.65),word('3:00.',.62)];
  const result=dictationReviewRanges(text,words);
  assert.deepEqual(result.map(({offset,length})=>text.slice(offset,offset+length)),['завтра','l’après-midi','3:00']);
  assert.equal(result[0].offset,text.lastIndexOf('завтра'));
  assert.deepEqual(dictationReviewRanges('в 3:00.',[word('в',.99),word('три',.2),word('часа',.3)]),[]);
  assert.deepEqual(dictationReviewRanges('два стола',[word('оба',.1),word('стола',.99)]),[]);
  assert.deepEqual(dictationReviewRanges('one two three four five',[
    word('one',.61),word('two',.3),word('three',.52),word('four',.2),word('five',null)
  ]),[{offset:4,length:3},{offset:8,length:5},{offset:14,length:4}]);
});

test('личная диктовка отправляет WAV только в Deepgram и не повторяет запрос через сервер',async()=>{
  const {dictateOnDevice}=await import('./src/deepgram.js');
  const audio=new Blob([new Uint8Array(32000)],{type:'application/octet-stream'});
  const calls=[];
  await assert.rejects(dictateOnDevice(audio,{language:'en',key:'test-device-key',request:async (url,options)=>{
    calls.push(url.href);
    assert.equal(url.origin,'https://api.deepgram.com');
    assert.equal(url.searchParams.get('language'),'en');
    assert.equal(options.headers.Authorization,'Token test-device-key');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    const wav=Buffer.from(await options.body.arrayBuffer());
    assert.equal(wav.subarray(0,4).toString(),'RIFF');
    assert.equal(wav.readUInt32LE(40),audio.size);
    return new Response(null,{status:401});
  }}),/отклонил личный ключ/);
  assert.equal(calls.length,1);
});
