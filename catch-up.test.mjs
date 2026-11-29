import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Api,utils} from 'teleproto';
import {catchUpMessageLimit as limit,catchUpPresets,catchUpAttestation,channelCatchUpAttestation} from './src/catch-up-ranges.js';
import {catchUpModel} from './src/catch-up.js';
import {setLanguage,tPreviewCoverage,tSummaryCoverage} from './src/i18n.js';
import {channelSummaryPoints,summaryLeader,summaryParagraphs} from './src/channel-summary.js';
import {layoutCatchUp} from './src/display.js';
import {catchUpOptions,catchUpWindow,catchUpExamplePage,checkCatchUpConsent,summarizeWindow,summaryCoverage,summaryLength} from './catch-up-summary.mjs';
import {chatCatchUp,catchUpRow,rememberCatchUpTranscript} from './catch-up-chat.mjs';
import {requestCatchUpText,askAssistant,summaryCapacity} from './openrouter.mjs';
import {SummaryServiceError} from './summary-retry.mjs';

const now=2_000_000_000, pass=()=>true;
const row=(id,extra={})=>({id,date:now-2000+id,author:'9',text:'Update '+id,...extra});
const sequence=n=>Array.from({length:n},(_,i)=>row(n-i));

test('summary length adapts to the amount of material within the chosen style',()=>{
  for(const [characters,sources,chats,brief,detailed] of [
    [70,4,1,40,80],[4000,42,1,60,155],[24000,400,1,85,230],[800,400,1,40,80],[200,5,3,60,155],
  ]){
    assert.equal(summaryLength(characters,sources,chats),brief);
    assert.equal(summaryLength(characters,sources,chats,'detailed'),detailed);
  }
});

test('style changes the requested level of detail for the same channel posts and coverage',async()=>{
  const window={rows:[row(2,{text:'The repair workshop is free on Sunday.'}),row(1,{text:'The market opens Friday at Pier Hall. Admission is €5.'})],partial:false};
  const calls=[];
  const run=detail=>summarizeWindow({window,language:'en',channel:true,detail,authorize:pass,plan:()=>({bytes:24000}),
    ask:async(body,{instruction})=>{calls.push({body,instruction});return '• The market opens Friday.';}});
  const brief=await run('brief'),detailed=await run('detailed');
  assert.equal(calls[0].body,calls[1].body);
  assert.match(calls[0].instruction,/at most three key developments/);
  assert.match(calls[1].instruction,/stated dates, venues and prices/);
  assert.equal(brief.included,2);assert.equal(detailed.included,brief.included);
});

test('coverage uses localized units and distinguishes reviewed items from items in a completed summary',()=>{
  try{
    setLanguage('ru');
    for(const [n,post] of [[1,'Проверен 1 пост'],[2,'Проверено 2 поста'],[11,'Проверено 11 постов'],[21,'Проверен 21 пост']]){
      assert.equal(tSummaryCoverage(n,1,true),'За период · '+post+' · В выжимке 1');
    }
    assert.equal(tSummaryCoverage(1,1,false),'За период · Проверено 1 сообщение · В выжимке 1');
    assert.equal(tPreviewCoverage(1,1,false),'К анализу 1 из 1 сообщения');
    assert.equal(tPreviewCoverage(21,16,true),'К анализу 16 из 21 поста');
    assert.equal(tPreviewCoverage(22,4,false,true),'К анализу 4 из 22 сообщений · Часть периода');
    setLanguage('en');assert.equal(tSummaryCoverage(0,undefined,true),'Selected period · Reviewed 0 posts');
    const failed=catchUpModel({screen:'result',digestList:{name:'Projects'},result:{status:'aiError',count:3,included:2,error:'offline',rows:[{status:'included'}]}});
    assert.equal(failed.catchUp.coverage,'Selected period · Reviewed 3 messages');
    const blocked=catchUpModel({screen:'result',digestList:{name:'Projects'},result:{status:'noSources',count:0,included:0,rows:[{status:'restricted'}]}});
    assert.equal(blocked.catchUp.coverage,undefined);
    const mixed=catchUpModel({screen:'result',digestList:{name:'Projects'},result:{status:'ready',count:7,included:4,
      rows:[{status:'included',count:4,included:4},{kind:'channel',status:'noText',count:3,included:0,unread:30}]}});
    assert.match(mixed.catchUp.notes,/Chats in summary · 1 \/ 2/);
    assert.match(mixed.catchUp.stats,/^Collection total · Unread 30/);
    setLanguage('fr');assert.equal(tSummaryCoverage(2,1,true),'Période choisie · 2 publications examinées · 1 dans le résumé');
  }finally{setLanguage('ru');}
});

test('суточная выжимка и общий счётчик чата имеют разный охват, причина учитывает только пропущенные сообщения',async()=>{
  const messages=sequence(5);
  messages[2]={...messages[2],text:'',skipReason:'chatSender'};
  const window=await catchUpWindow(1440,()=>({messages,next:null}),now,undefined,{countsOnly:true});
  const coverage=summaryCoverage(window.rows);
  assert.equal(coverage.skipReason,'chatSender');
  setLanguage('ru');
  const {catchUp}=catchUpModel({screen:'result',minutes:1440,quickChat:{chat:{name:'Группа',kind:'group',unread:836}},
    result:{status:'ready',...coverage,summary:'Короткая сводка.'}});
  assert.equal(catchUp.coverage,'За период · Проверено 5 сообщений · В выжимке 4');
  assert.match(catchUp.stats,/^Всего в чате · Непрочитано 836/);
  assert.equal(catchUp.notes,'Пропущено 1 (от имени канала или группы)');
  messages[0]={...messages[0],text:'',skipReason:'forwarded'};
  assert.equal(summaryCoverage(messages).skipReason,undefined);
  messages[0].albumId=messages[1].albumId='album';
  assert.equal(summaryCoverage(messages).skipReason,'chatSender');
});

test('channel points retain wrapping, figures and abbreviations across model formats',()=>{
  assert.deepEqual(channelSummaryPoints('1. v2.5 ships\r\non Friday.\n2) Price: −3.5%.','en'),['v2.5 ships on Friday.','Price: −3.5%.']);
  assert.deepEqual(channelSummaryPoints('• Срок прежний. • Цена 3,5 евро.','ru'),['Срок прежний.','Цена 3,5 евро.']);
  assert.deepEqual(channelSummaryPoints('Le budget reste à 2,5 M€. Le vote est lundi.','fr'),['Le budget reste à 2,5 M€.','Le vote est lundi.']);
  assert.deepEqual(channelSummaryPoints('Камеры — показали прототип. Тираж неизвестен.\r\n\r\nТарифы: цена 2,5 €','ru'),
    ['Камеры — показали прототип. Тираж неизвестен.','Тарифы: цена 2,5 €']);
  assert.deepEqual(channelSummaryPoints('- **G2 SDK** — v2.5 is ready.\n  The beta stays open.','en'),
    ['G2 SDK — v2.5 is ready. The beta stays open.']);
  assert.deepEqual(channelSummaryPoints('• **Камеры**\nУ прототипа два объектива.','ru'),['Камеры — У прототипа два объектива.']);
  const old=['Новости недели — показали прототип нового устройства и рассказали, какие проверки ему предстоят до начала продаж.',
    'По железу: следующие две модели поступят в магазины до конца года.','Тарифы пересмотрят весной.'];
  assert.deepEqual(channelSummaryPoints(old.join(' '),'ru'),old);
  assert.equal(summaryLeader('ИИ-агенты — открыт доступ.'),'ИИ-агенты');
  assert.equal(summaryLeader('Tarifs : 2,5 €'),'Tarifs');
  for(const value of ['15:30 UTC','https://example.org','The result is final. Next — the update.'])assert.equal(summaryLeader(value),'');
});

test('chat summaries preserve paragraph breaks through the provider response and leave a short exchange together',async()=>{
  const answer='The deadline moved to Friday. The time is unchanged.\r\n\r\nA second room is ready.';
  const result=await summarizeWindow({window:{rows:[row(1)],partial:false},language:'en',viewer:'1',authorize:pass,ask:async()=>answer});
  assert.equal(result.summary,'The deadline moved to Friday. The time is unchanged.\n\nA second room is ready.');
  assert.deepEqual(summaryParagraphs(result.summary,'en'),['The deadline moved to Friday. The time is unchanged.','A second room is ready.']);
});

test('channel pagination keeps short points together and preserves an entire long point across pages',()=>{
  const context={save(){},restore(){},measureText:value=>({width:value.length*10})};
  const words=n=>Array.from({length:n},(_,i)=>'update'+String(i).padStart(2,'0')).join(' ');
  const points=[words(24),words(8),words(42)];
  const panel={summary:points.map(p=>'• '+p).join('\n'),channel:true,coverage:'Reviewed 1 post · Included 1',stats:'Unread 0'};
  const pageAt=page=>layoutCatchUp(context,{catchUp:{...panel,page},actions:[]}).catchUp;
  const pages=Array.from({length:pageAt(0).total},(_,i)=>pageAt(i));
  assert.deepEqual(pages[0].paragraphs,['• '+points[0]]);
  assert.ok(pages[1].lines[0].bullet);
  assert.ok(pages.at(-1).lines.length>=2 && !pages.at(-1).lines[0].bullet);
  assert.ok(pages.every(p=>p.lines.length<=5 && p.lines.at(-1).y<=234));
  assert.equal(pages.flatMap(p=>p.paragraphs).join(' '),points.map(p=>'• '+p).join(' '));
});

test('topic labels are bold, subsequent lines align, and blocks have extra space without covering the footer',()=>{
  const context={save(){},restore(){},measureText(value){return {width:value.length*(this.font.startsWith('700')?11:10)};}};
  const panel={channel:true,digest:true,coverage:'35 / 35',stats:'Unread 0',notes:'Partial',summary:
    '• Камеры — объектив готов. Остались измерения и повторное испытание.\n• Цены — 2,5 €.'};
  const result=layoutCatchUp(context,{catchUp:panel,actions:[]}).catchUp;
  assert.deepEqual(result.paragraphs,['• Камеры — объектив готов. Остались измерения и повторное испытание.','• Цены — 2,5 €.']);
  const [first,wrap,next]=result.lines;
  assert.equal(first.runs[0].text,'Камеры');assert.equal(first.runs[0].style,1);assert.equal(first.runs[1].style,0);
  assert.ok(first.bullet && next.bullet && !wrap.bullet);
  assert.ok(next.y-wrap.y>wrap.y-first.y);
  assert.ok(next.y<=215 && result.lines.every(line=>line.width<=526));
  const chat=layoutCatchUp(context,{catchUp:{...panel,channel:false,summary:'Во вторник открытие.\n\nБюджет согласован.'},actions:[]}).catchUp;
  assert.equal(chat.paragraphs.length,2);
  assert.ok(chat.lines.every(line=>!line.bullet));
});

test('a large multilingual request only uses verified free models that fit the entire input and output',async()=>{
  const model=(id,window,price='0')=>({id,context_length:window,pricing:{prompt:price,completion:'0'},
    architecture:{input_modalities:['text'],output_modalities:['text']},top_provider:{max_completion_tokens:8192}});
  const body='Обновление 🙂 '.repeat(5500);
  const bytes=Buffer.byteLength(body);
  const models=[model('test/small:free',32000),model('test/large:free',500000),model('test/costly:free',1000000,'0.01'),
    model('test/paid',2000000),{...model('test/short:free',1000000),top_provider:{context_length:4000}}];
  const capacity=summaryCapacity(models,bytes);
  assert.deepEqual(capacity,{bytes,models:['test/large:free']});
  assert.deepEqual(summaryCapacity([],bytes),{bytes:24000});
  const invoke=async(_,init)=>{
    const data=JSON.parse(init.body);assert.deepEqual(data.models,capacity.models);
    assert.equal(data.messages.at(-1).content,body.trim());assert.equal(data.provider.data_collection,'deny');
    return Response.json({choices:[{finish_reason:'stop',message:{content:'Done.'}}]});
  };
  assert.equal(await requestCatchUpText(body,{capacity,key:'test',fetch:invoke}),'Done.');
  await assert.rejects(requestCatchUpText(body+'extra',{capacity,key:'test',fetch:()=>assert.fail()}),/меньший охват/);
  assert.ok(summaryCapacity(models,2000000).bytes<=500000-8192);
});
test('contest routing caps paid endpoints and never charges a personal key for the contest models',async t=>{
  const originals = {OPENROUTER_API_KEY:process.env.OPENROUTER_API_KEY, OPENROUTER_MODEL_POLICY:process.env.OPENROUTER_MODEL_POLICY};
  t.after(()=>{
    for (const [name,value] of Object.entries(originals)) {
      if (value===undefined) delete process.env[name]; else process.env[name]=value;
    }
  });
  process.env.OPENROUTER_API_KEY='unit-test';
  process.env.OPENROUTER_MODEL_POLICY='contest';
  const primary='anthropic/claude-haiku-5.5', backup='openai/gpt-4.1-mini', free='test/long:free';
  const model=(id,prompt,completion,context_length=1000000)=>({id,pricing:{prompt,completion},context_length,
    architecture:{input_modalities:['text'],output_modalities:['text']}});
  const catalogue=[model(primary,1e-7,5e-7),model(backup,4e-7,1.6e-6),model(free,0,0),
    model('unlisted/cheap',1e-7,1e-7)];
  const bytes=800000, capacity=summaryCapacity(catalogue,bytes,true);
  assert.deepEqual(capacity,{bytes,models:[primary,backup,free]});
  assert.deepEqual(summaryCapacity([model(primary,1e-7,3e-6),model(backup,4e-7,1.6e-6,16000)],bytes,true),{bytes:24000});
  assert.deepEqual(summaryCapacity(catalogue,bytes).models,[free]);
  const requests=[];
  const inspect=async(url,init)=>{
    requests.push(JSON.parse(init.body));
    return Response.json({choices:[{finish_reason:'stop',message:{content:'Done'}}]});
  };
  for (const attempt of [1,2,3]) await requestCatchUpText('fixture',{attempt,capacity,fetch:inspect});
  assert.deepEqual(requests.map(r=>r.models),[[primary],[backup],[free]]);
  for (const r of requests) assert.deepEqual(r.provider,{data_collection:'deny',max_price:{prompt:0.5,completion:2,request:0}});
  await requestCatchUpText('fixture',{key:'personal',capacity,fetch:inspect});
  assert.deepEqual(requests.at(-1).models,[free]);
  await assert.rejects(requestCatchUpText('fixture',{key:'personal',capacity:{bytes,models:[primary]},fetch:inspect}),{kind:'context'});
  await askAssistant('fixture',[],{fetch:inspect});
  assert.deepEqual(requests.at(-1).models.slice(0,2),[primary,backup]);
});
function readHistory(rows){
  return async before=>{
    const messages=rows.filter(r=>!before || r.id<before).slice(0,25);
    return {messages,next:messages.length===25?messages.at(-1).id:null};
  };
}

test('time-only presets and the custom editor cover one minute to thirty days',()=>{
  setLanguage('en');
  try{
    const range=catchUpModel({screen:'range',minutes:60},'Lobby');
    assert.deepEqual(range.actions.filter(a=>a.action==='catchUpSelect').map(a=>a.value),catchUpPresets);
    assert.equal(range.actions.at(-1).label,'Custom time');
    for(const minutes of [0,1,60,61,1501,43200]){
      const custom=catchUpModel({screen:'custom',minutes},'Lobby');
      for(const step of custom.actions.filter(a=>a.action==='catchUpAdjust')){
        assert.equal(step.disabled,minutes+step.value<0 || minutes+step.value>43200);
      }
      assert.equal(custom.actions.at(-1).value,minutes);
      assert.equal(custom.actions.at(-1).disabled,minutes===0);
      if(minutes===0)assert.equal(custom.catchUp.duration,'0 minutes');
    }
    const review=catchUpModel({screen:'review',minutes:90,zone:'Europe/Paris',result:{status:'confirm',from:now-5400,until:now}},'Lobby');
    assert.match(review.catchUp.statement,/each participant.*an external AI service for one summary/);
    assert.match(review.catchUp.duration,/1 hour 30 minutes/);
    assert.ok(review.catchUp.interval);assert.equal(review.catchUp.focus,'confirm');
    assert.deepEqual(review.actions.map(a=>a.key),['back','range','style','confirm']);
    const styles=catchUpModel({screen:'style',detail:'detailed'},'Lobby');
    assert.deepEqual(styles.actions.slice(1).map(a=>[a.label,a.checked]),[['Brief summary',false],['Detailed summary',true]]);
    assert.equal(styles.catchUp.focus,'detailed');
    const restricted=catchUpModel({screen:'review',result:{status:'restricted'}},'Lobby');
    assert.equal(restricted.catchUp.focus,'back');assert.deepEqual(restricted.actions.map(a=>a.key),['back']);
    const summary=catchUpModel({screen:'result',minutes:90,result:{status:'ready',count:limit,included:limit-10,partial:true,summary:'The review moved to next week.'}},'Lobby');
    assert.equal(summary.catchUp.summary,'The review moved to next week.');
    assert.match(summary.catchUp.notes,/Latest 1,000 messages only/);
    for(const minutes of [0,-1,43201,1.5,'60',null,undefined])assert.throws(()=>catchUpOptions({minutes,language:'en'}));
    assert.throws(()=>catchUpOptions({mode:'count200',minutes:60,language:'en'}));
    for(const detail of [null,'unknown',1,{}])assert.throws(()=>catchUpOptions({minutes:60,detail,language:'en'}),{status:400});
    assert.equal(catchUpOptions({minutes:60,language:'en'}).detail,'brief');
    assert.throws(()=>catchUpOptions({minutes:1,language:'zz'}));
    assert.throws(()=>catchUpOptions({minutes:10,language:'en',zone:'not a zone'}));
  }finally{setLanguage('ru');}
});

test('digest result controls follow their visible order while loading, on success and on failure',()=>{
  const view={screen:'result',digestList:{id:'projects',name:'Projects'}};
  for(const [result,order] of [
    [undefined,['back','range']],
    [{status:'ready',rows:[],summary:'The estimate is ready.'},['back','range','style','byChat']],
    [{status:'noSources',rows:[]},['back','range','style','byChat']],
    [{status:'aiError',error:'Request failed',rows:[]},['back','range','style','byChat','retry']],
  ]){
    const model=catchUpModel({...view,result,loading:!result});
    assert.deepEqual(model.actions.map(action=>action.key),order);
    assert.equal(model.catchUp.focus,'back');
  }
});

test('summary confirmation identifies the external service and the selected content in each language',()=>{
  const locales=[
    ['en',/external AI service/,/Voice & AI/,/messages and available transcripts/,/their posts and transcripts/,/current counts/],
    ['ru',/внешнему ИИ-сервису/,/Голос и ИИ/,/сообщения и готовые расшифровки/,/его публикации и расшифровки/,/текущие счётчики/],
    ['fr',/service d’IA externe/,/Voix et IA/,/messages et transcriptions/,/ses publications et transcriptions/,/compteurs actuels/],
  ];
  try{
    for(const [locale,service,settings,messages,posts,counts] of locales){
      setLanguage(locale);
      for(const [channel,digestList,content] of [[false,undefined,messages],[true,undefined,posts],[false,{name:'Projects'},counts]]){
        const view={screen:'review',digestList,result:{status:'confirm',channel,from:now-3600,until:now}};
        const model=catchUpModel(view,'Studio North');
        assert.match(model.catchUp.statement,content);assert.match(model.catchUp.statement,service);
        const guest=catchUpModel(view,'Studio North',undefined,true);
        assert.match(guest.catchUp.statement,service);
        for(const {catchUp} of [model,guest]){
          assert.doesNotMatch(catchUp.statement,/OpenRouter|Deepgram/i);
          assert.match(catchUp.providerHint,settings);
        }
        assert.equal(model.catchUp.focus,'confirm');
      }
    }
  }finally{setLanguage('ru');}
});

test('time windows include the exact start, stop at the reviewed end and distinguish an exact full window from overflow',async()=>{
  for(const minutes of [...catchUpPresets,1,161,43199]){
    const cutoff=now-minutes*60;
    const history=sequence(136).map((r,i)=>({...r,date:i===0?now+1:i<134?now-1:i===134?cutoff:cutoff-1}));
    const result=await catchUpWindow(minutes,readHistory(history),now);
    assert.equal(result.rows.length,134);assert.equal(result.rows.at(-1).date,cutoff);assert.equal(result.partial,false);
  }
  assert.equal((await catchUpWindow(43200,readHistory(sequence(limit)),now)).partial,false);
  const capped=await catchUpWindow(43200,readHistory(sequence(limit+1)),now);
  assert.equal(capped.partial,true);assert.equal(capped.rows.length,limit);assert.equal(capped.rows.at(-1).id,2);
  const exact=sequence(limit+1).map((r,i)=>({...r,date:i===limit?now-61:now-1}));
  assert.equal((await catchUpWindow(1,readHistory(exact),now)).partial,false);
});

test('overlap is counted once, no partial summary of a stalled or aborted page',async()=>{
  const history=[[row(5),row(4)],[row(4),row(3)]];
  const read=async before=>({messages:history[before?1:0],next:before?null:4});
  assert.deepEqual((await catchUpWindow(60,read,now)).rows.map(r=>r.id),[5,4,3]);
  await assert.rejects(catchUpWindow(60,()=>({messages:[],next:9}),now),/загрузить/);
  await assert.rejects(catchUpWindow(1440,()=>assert.fail(),now,AbortSignal.abort()),{name:'AbortError'});
});

test('summary receives all eligible text in sequence including corrections, same-window replies and available voice transcripts',async()=>{
  const rows=[row(5,{text:'Move it to next week.',replyId:1}),row(4,{text:'',audio:{key:'1',text:'Cancel Friday.'}}),
    row(3,{text:'',audio:{key:'2',text:''}}),row(2,{text:''}),row(1,{text:'Meet Friday?',replyId:999})];
  let calls=0;
  const result=await summarizeWindow({window:{rows,partial:true},language:'ru',viewer:'9',authorize:pass,
    ask:async(body,opts)=>{
      calls++;assert.match(opts.instruction,/Russian/);assert.match(opts.instruction,/Later corrections/);
      const data=body.split('\n').map(s=>JSON.parse(s));
      assert.deepEqual(data.map(d=>d.text || d.transcript),['Meet Friday?','Cancel Friday.','Move it to next week.']);
      assert.equal(data[0].speaker,'reader');assert.equal(data[0].replyTo,undefined);assert.equal(data.at(-1).replyTo,1);
      return 'Встречу перенесли на следующую неделю.';
    }});
  assert.equal(calls,1);assert.deepEqual(result,{status:'ready',summary:'Встречу перенесли на следующую неделю.',count:5,included:3,missingVoice:1,skipped:1,partial:true});
});

test('an incoming request is attributed to its author even when it says I or the reader also wrote in the chat',async()=>{
  const examples=[['ru','Вы попросили контакт.','Участник попросил контакт.'],['en','You asked for a contact.','A participant asked for a contact.'],
    ['fr','Vous avez demandé un contact.','Une personne a demandé un contact.']];
  await Promise.all(examples.map(async([language,wrong,correct],i)=>{
    const rows=[row(1,{text:'I need a contact. Please message me.',author:'42'})];
    if(i===1)rows.unshift(row(2,{text:'Thanks for yesterday.',author:'7'}));
    const result=await summarizeWindow({window:{rows},viewer:'7',language,authorize:pass,ask:async(body,{attempt,instruction})=>{
      assert.match(instruction,/neutral third-person/);
      const records=body.split('\n').map(line=>JSON.parse(line));
      assert.equal(records.find(record=>record.text.includes('contact')).speaker,'participant_1');
      if(i===1)assert.equal(records.find(record=>record.text.includes('Thanks')).speaker,'reader');
      if(attempt===1)return wrong;
      assert.match(instruction,/Correct the previous attribution/);return correct;
    }});
    assert.equal(result.summary,correct);
  }));
  const own=await summarizeWindow({window:{rows:[row(1,{author:'7'})]},viewer:'7',language:'ru',authorize:pass,ask:async body=>{
    assert.equal(JSON.parse(body).speaker,'reader');return 'Вы предложили перенести встречу.';
  }});
  assert.equal(own.summary,'Вы предложили перенести встречу.');
});

test('long windows are summarized in order then combined, never trimmed to a prefix or published on part failure',async()=>{
  const rows=sequence(45).map(r=>({...r,text:'Material '.repeat(160)+'marker'+r.id}));
  const chunks=[];let mergers=0;
  const run=fail=>summarizeWindow({window:{rows,partial:false},language:'en',detail:'detailed',authorize:pass,plan:()=>({bytes:24000}),ask:async(body,{intermediate,instruction})=>{
    assert.ok(body.length<=24000);
    if(intermediate){
      assert.match(instruction,/venues, prices, owners, deadlines/);
      if(fail && chunks.length>0)throw new SummaryServiceError('daily');
      const ids=[...body.matchAll(/marker(\d+)/g)].map(m=>Number(m[1]));
      chunks.push(ids);return 'Facts from '+ids[0]+' to '+ids.at(-1);
    }
    mergers++;assert.match(body,/Facts from 1 to/);assert.match(body,/to 45/);return 'Combined.';
  }});
  assert.equal((await run(false)).summary,'Combined.');assert.equal(mergers,1);
  assert.deepEqual(chunks.flat(),rows.toReversed().map(r=>r.id));
  chunks.length=0;await assert.rejects(run(true),/Дневной лимит/);assert.equal(mergers,1);
});

test('a retry in a long window reuses completed blocks, all original messages and the chosen style',async()=>{
  const rows=sequence(45).map(r=>({...r,text:'Material '.repeat(160)+'marker'+r.id}));
  const blocks=new Map();
  const result=await summarizeWindow({window:{rows},language:'ru',detail:'detailed',authorize:pass,plan:()=>({bytes:24000}),
    ask:async(body,{attempt,intermediate,instruction})=>{
      if(!intermediate){assert.match(instruction,/Write a detailed summary/);return 'Готово.';}
      const attempts=blocks.get(body) || [];
      attempts.push(attempt);blocks.set(body,attempts);
      if(blocks.size===2 && attempts.length===1)throw new SummaryServiceError('connection');
      return 'Итог фрагмента.';
    }});
  assert.equal(result.included,45);assert.equal(result.summary,'Готово.');
  assert.deepEqual([...blocks.values()].slice(0,2),[[1],[1,2]]);
  assert.deepEqual([...blocks.keys()].flatMap(body=>[...body.matchAll(/marker(\d+)/g)].map(m=>Number(m[1]))),rows.toReversed().map(r=>r.id));
});

test('a long voice transcript keeps its speaker and Unicode text across bounded model calls',async()=>{
  const original='Он сказал «да» 🙂\n'.repeat(1200),pieces=[];
  const result=await summarizeWindow({window:{rows:[row(9,{text:'',audio:{text:original}})]},
    plan:()=>({bytes:8000}),viewer:'9',authorize:pass,language:'ru',ask:async(body,options)=>{
      assert.ok(Buffer.byteLength(body)<=8000);
      if(!options.intermediate)return 'Решение подтверждено.';
      for(const line of body.split('\n')){
        const m=JSON.parse(line);assert.equal(m.speaker,'reader');assert.equal(m.n,1);
        assert.equal(m.part,pieces.length+1);pieces.push(m.transcript);
      }
      return 'Решение подтверждено.';
    }});
  assert.equal(result.included,1);assert.ok(pieces.length>1);assert.equal(pieces.join(''),original);
});

test('no model call for empty, media-only or oversized selections',async()=>{
  for(const [rows,status] of [[[],'empty'],[[row(1,{text:'',audio:{key:'x',text:''}})],'noText']]){
    const out=await summarizeWindow({window:{rows},language:'en',authorize:pass,ask:()=>assert.fail()});
    assert.equal(out.status,status);assert.equal(out.summary,undefined);
  }
  await assert.rejects(summarizeWindow({window:{rows:[row(2,{text:'a'.repeat(1600000)})]},plan:()=>({bytes:24000}),language:'en',authorize:pass,ask:()=>assert.fail()}),/меньший охват/);
});

test('a cut-off answer gets a fresh authorized attempt; revocation stops the fallback',async()=>{
  const window={rows:[row(1)]};
  let calls=0,checks=0;
  const ask=async(_,options)=>{
    calls++;
    if(options.attempt===1)throw new SummaryServiceError('incomplete');
    assert.equal(options.attempt,2);return 'Complete summary.';
  };
  const result=await summarizeWindow({window,language:'en',authorize:()=>{checks++;return true;},ask});
  assert.equal(result.summary,'Complete summary.');assert.equal(calls,2);assert.equal(checks,3);
  calls=0;checks=0;
  await assert.rejects(summarizeWindow({window,language:'en',authorize:()=>++checks===1,ask}),e=>e.status===403);
  assert.equal(calls,1);
});

test('an empty successful provider response retries once on a different model with the same material',async()=>{
  const bodies=[];
  const ask=(body,options)=>requestCatchUpText(body,{...options,key:'fixture',fetch:async(_,request)=>{
    bodies.push(JSON.parse(request.body));
    return bodies.length===1?new Response(''):Response.json({choices:[{finish_reason:'stop',message:{content:'Market entry is €5.'}}]});
  }});
  const result=await summarizeWindow({window:{rows:[row(1,{text:'Market entry is €5.'})]},language:'en',detail:'detailed',
    plan:()=>({bytes:24000,models:['test/first:free','test/second:free']}),authorize:pass,ask});
  assert.equal(result.summary,'Market entry is €5.');
  assert.equal(bodies.length,2);
  assert.notEqual(bodies[0].models[0],bodies[1].models[0]);
  assert.deepEqual(bodies[0].messages,bodies[1].messages);
});

test('a symbol-only channel summary can recover and unexpected internal errors stay out of the UI',async()=>{
  const options={window:{rows:[row(1)]},language:'ru',channel:true,authorize:pass};
  const result=await summarizeWindow({...options,ask:async(_,opts)=>opts.attempt===1?'•':'• Встреча в субботу.'});
  assert.equal(result.summary,'• Встреча в субботу.');
  await assert.rejects(summarizeWindow({...options,ask:async()=>{throw Error('internal fixture info');}}),
    {status:502,message:'Не удалось подготовить AI-выжимку. Повтори запрос.'});
});

const scope={chatId:'-83',topicId:11,viewer:'7'};
test('server-side grants bind the viewer, topic, authors, content dates and every individual receipt; revocation takes effect',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'g2-catch-up-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'consents.json'),grant={review:'reviewed-example',purpose:'openrouter-catch-up',chatId:'-83',topicId:11,
    contentFrom:new Date((now-3600)*1000).toISOString(),contentUntil:new Date(now*1000).toISOString(),
    participants:['7','9'].map(id=>({id,receipt:'test-'+id,expiresAt:new Date(Date.now()+86400000).toISOString()}))};
  const save=()=>writeFile(path,JSON.stringify({version:1,scopes:[grant]}));
  await save();
  const allowed=(s=scope,rows=[row(1)])=>checkCatchUpConsent(s,rows,path);
  assert.equal(await allowed(),true);
  for(const change of [{members:['7','9','8']},{viewer:'8'},{chatId:'-84'},{topicId:0},{topicId:12}])assert.equal(await allowed({...scope,...change}),false);
  for(const change of [{author:'8'},{date:now-3601},{date:now+1}])assert.equal(await allowed(scope,[row(2,change)]),false);
  await assert.rejects(summarizeWindow({window:{rows:[row(1)]},language:'en',authorize:rows=>allowed(scope,rows),
    ask:async()=>{grant.participants[1].revoked=true;await save();return 'Already withdrawn.';}}),e=>e.status===403);
  grant.participants[1].revoked=false;grant.participants[0].expiresAt='2000-01-01';await save();
  assert.equal(await allowed(),false);
  assert.equal(await checkCatchUpConsent(scope,[],join(dir,'missing')),false);
});

test('ordinary, protected and forum-root chats cannot reach the provider without the reviewed scope; the separately marked sample never reads Telegram',async()=>{
  const entry={row:{id:'-83',kind:'group'},topic:11};
  const session={ownerId:7,account:{id:'7'},authorized:()=>({getMessages:()=>assert.fail('No reading without consent')}),getBot:()=>entry};
  const opts={session,entry,input:{minutes:15,language:'ru',rows:[{text:'Client-supplied private text'}]},ask:()=>assert.fail(),consent:()=>false};
  const denied=await chatCatchUp(opts);assert.equal(denied.status,'restricted');assert.match(denied.reason,/согласия/);
  entry.row.kind='bot';assert.match((await chatCatchUp({...opts,consent:()=>assert.fail()})).reason,/типа чата/);
  entry.row.kind='group';entry.row.protectedContent=true;
  const protectedChat=await chatCatchUp({...opts,consent:()=>assert.fail()});
  assert.equal(protectedChat.status,'restricted');assert.match(protectedChat.reason,/защита контента/);
  entry.row.forum=true;entry.topic=undefined;assert.deepEqual(await chatCatchUp(opts),{status:'topic'});
  const demo=await chatCatchUp({...opts,entry:null,ask:async body=>{
    assert.match(body,/Friday/);assert.match(body,/next week/);assert.doesNotMatch(body,/Client-supplied|warm finish|drawing/);return 'Новый день предстоит согласовать.';
  }});
  assert.equal(demo.count,4);assert.equal(catchUpExamplePage(now).messages.length,8);
});

const peer=new Api.PeerUser({userId:9n});
function message(extra={}){
  return new Api.Message({id:1,peerId:peer,date:now,message:'Meet Friday?',fromId:peer,...extra});
}
async function confirmOnce(opts){
  const review=await chatCatchUp(opts);
  assert.equal(review.status,'confirm');
  return chatCatchUp({...opts,input:{...opts.input,confirmation:review.confirmation,attestation:review.channel?channelCatchUpAttestation:catchUpAttestation}});
}

test('review counts are local, empty selections skip AI, and a changed count requires a fresh confirmation',async()=>{
  const entry={row:{id:'9',kind:'user'},peer},account={id:'7'},date=Math.floor(Date.now()/1000)-60;
  const rows=[message({id:1,date,message:'One private question.'}),message({id:2,date,message:'',media:undefined})];
  let calls=0;
  const session={account,ownerId:7,authorized:()=>({getMessages:async()=>rows}),getBot:()=>entry};
  const input={minutes:60,language:'en'},opts={entry,session,input,consent:null,ask:async()=>{calls++;return 'Two requests.';}};
  const confirm=review=>chatCatchUp({...opts,input:{...input,confirmation:review.confirmation,attestation:catchUpAttestation}});
  const preview=await chatCatchUp(opts);
  assert.deepEqual([preview.status,preview.count,preview.included,calls],['confirm',2,1,0]);
  assert.doesNotMatch(JSON.stringify(preview),/private question/);
  rows[1]=message({id:2,date,message:'Second question.'});
  const updated=await confirm(preview);
  assert.deepEqual([updated.changed,updated.until,updated.count,updated.included,calls],[true,preview.until,2,2,0]);
  assert.notEqual(updated.confirmation,preview.confirmation);
  await assert.rejects(confirm(preview),{status:409});
  assert.equal((await confirm(updated)).summary,'Two requests.');assert.equal(calls,1);
  rows.splice(0,rows.length,message({id:1,date,message:'',noforwards:true}));
  const media=await chatCatchUp(opts);
  assert.deepEqual([media.status,media.count,media.included,media.confirmation],['noText',1,0,undefined]);
  rows.length=0;const empty=await chatCatchUp(opts);
  assert.deepEqual([empty.status,empty.count,empty.included,calls],['empty',0,0,1]);
});

test('a public broadcast time window includes original posts after specific consent and preserves the publishing identity',async()=>{
  const channel=new Api.PeerChannel({channelId:83n}),other=new Api.PeerChannel({channelId:82n});
  const entry={row:{kind:'channel',id:String(utils.getPeerId(channel)),username:'studio_north_demo'},peer:new Api.InputPeerChannel({channelId:83n,accessHash:1n}),entity:{username:'studio_north_demo'}};
  const post=(id,extra)=>message({id,date:Math.floor(Date.now()/1000)-30,peerId:channel,post:true,fromId:undefined,...extra});
  const service=new Api.MessageService({id:10,peerId:channel,date:Math.floor(Date.now()/1000)-30,action:new Api.MessageActionPinMessage({})});
  const posts=[service,post(9,{peerId:other}),post(8,{fromId:other}),post(7,{post:false}),post(6,{fwdFrom:{}}),post(5,{noforwards:true}),
    post(4,{media:{spoiler:true}}),post(3,{fromId:peer,message:'Signed update.'}),post(2,{fromId:channel,message:'New deadline.'}),
    post(1,{postAuthor:'Unsigned label',message:'Original bulletin.'})];
  posts.at(-1).groupedId=42n;posts.at(-2).groupedId=42n;
  let reads=0,calls=0;
  const client={getMessages:async requested=>{assert.equal(requested,entry.peer);reads++;return posts;}};
  const session={ownerId:7,account:{id:'7'},getBot:()=>entry,authorized:()=>client};
  const opts={session,entry,input:{minutes:1440,language:'en'},consent:null,ask:async(body,options)=>{
    calls++;const data=body.split('\n').map(line=>JSON.parse(line));
    assert.match(options.instruction,/broadcast posts/);assert.match(options.instruction,/even within a single post/);
    assert.deepEqual(data.map(r=>r.text),['Original bulletin.','New deadline.','Signed update.']);
    assert.deepEqual(data.slice(0,2).map(r=>r.speaker),['channel','channel']);
    assert.equal(data[2].speaker,'participant_1');assert.doesNotMatch(body,/Unsigned label/);return '- Deadline moved.\n- The bulletin was signed.';
  }};
  const review=await chatCatchUp(opts);assert.equal(review.status,'confirm');assert.equal(review.channel,true);
  const input={...opts.input,confirmation:review.confirmation,attestation:channelCatchUpAttestation};
  await assert.rejects(chatCatchUp({...opts,input:{...input,attestation:catchUpAttestation}}),{status:409});
  assert.equal(reads,1);assert.equal(calls,0);
  assert.deepEqual([review.count,review.included,review.skipped],[6,2,4]);assert.doesNotMatch(JSON.stringify(review),/bulletin|deadline/i);
  const result=await chatCatchUp({...opts,input});
  assert.equal(result.summary,'• Deadline moved.\n• The bulletin was signed.');assert.equal(result.channel,true);
  assert.equal(result.count,6);assert.equal(result.included,2);assert.equal(result.skipped,4);
  await assert.rejects(chatCatchUp({...opts,input}),{status:409});
  const second=await chatCatchUp(opts);entry.entity.noforwards=true;
  const blocked=await chatCatchUp({...opts,input:{...input,confirmation:second.confirmation}});
  assert.equal(blocked.status,'restricted');assert.match(blocked.reason,/защита контента/);assert.equal(reads,3);assert.equal(calls,1);
});

test('managed channel consent matches individual authors and excludes posts without an identifiable author',async()=>{
  const channel=new Api.PeerChannel({channelId:83n});
  const entry={row:{kind:'channel',id:String(utils.getPeerId(channel))},peer:new Api.InputPeerChannel({channelId:83n,accessHash:1n})};
  const base={date:Math.floor(Date.now()/1000)-30,peerId:channel,post:true};
  const session={ownerId:7,account:{id:'7'},getBot:()=>entry,authorized:()=>({getMessages:async()=>[
    message({...base,id:2,fromId:channel,postAuthor:'9',message:'Unsigned bulletin.'}),
    message({...base,id:1,fromId:peer,message:'Attributed bulletin.'}),
  ]})};
  const opts={session,entry,input:{minutes:1440,language:'en'},consent:(scope,rows)=>{
    if(rows.length){assert.deepEqual(scope.members,['7','9']);assert.deepEqual(rows.map(r=>r.author),['9']);}
    return true;
  },ask:async body=>{assert.match(body,/Attributed bulletin/);assert.doesNotMatch(body,/Unsigned bulletin/);return 'An update.';}};
  const result=await confirmOnce(opts);assert.equal(result.included,1);assert.equal(result.skipped,1);
  const blocked=await chatCatchUp({...opts,consent:(_,rows)=>!rows.length,ask:()=>assert.fail('Author consent missing')});
  assert.equal(blocked.status,'restricted');assert.equal(blocked.confirmation,undefined);
});
test('only an explicit, single-use confirmation can analyze the displayed account, chat, topic and frozen time interval',async t=>{
  t.mock.timers.enable({apis:['Date'],now:now*1000});
  const account={id:'7'},entry={row:{id:'9',kind:'user'},peer};
  const input={minutes:90,language:'en',zone:'Europe/Paris'};
  let reads=0,calls=0;
  const client={getMessages:async()=>{
    reads++;return [message({id:4,date:now+1,message:'After review'}),message({id:3,date:now,message:'Same second'}),
      message({id:2,date:now-5,message:'In scope'}),message({id:1,date:now-5402,message:'Too early'})];
  }};
  const session={account,ownerId:7,getBot:()=>entry,authorized:()=>client};
  const opts={session,entry,input,consent:null,ask:async body=>{
    calls++;assert.match(body,/In scope/);assert.doesNotMatch(body,/After review|Too early|Same second/);return 'Done.';
  }};
  const review=await chatCatchUp(opts);
  assert.equal(review.status,'confirm');assert.equal(review.until-review.from,5400);assert.equal(reads,1);assert.equal(calls,0);
  assert.deepEqual([review.count,review.included],[1,1]);assert.doesNotMatch(JSON.stringify(review),/In scope/);
  const confirmed={...input,confirmation:review.confirmation,attestation:catchUpAttestation};
  const obsolete=e=>e.status===409;
  for(const change of [{minutes:60},{detail:'detailed'},{attestation:true},{attestation:undefined},{confirmation:'invented'},{language:'ru'},{zone:'UTC'}])
    await assert.rejects(chatCatchUp({...opts,input:{...confirmed,...change}}),obsolete);
  for(const other of [{...entry,topic:12},{...entry,row:{id:'10',kind:'user'}}])
    await assert.rejects(chatCatchUp({...opts,entry:other,input:confirmed}),obsolete);
  await assert.rejects(chatCatchUp({...opts,session:{...session},input:confirmed}),obsolete);
  session.ownerId=8;await assert.rejects(chatCatchUp({...opts,input:confirmed}),obsolete);session.ownerId=7;
  const sameId=account.id;session.account={id:sameId};
  await assert.rejects(chatCatchUp({...opts,input:confirmed}),obsolete);session.account=account;
  assert.equal(reads,1);assert.equal(calls,0);
  t.mock.timers.tick(2000);
  const results=await Promise.allSettled([chatCatchUp({...opts,input:confirmed}),chatCatchUp({...opts,input:confirmed})]);
  assert.equal(results[0].value?.summary,'Done.');assert.equal(results[1].reason?.status,409);
  assert.equal(reads,2);assert.equal(calls,1);
  const renewed=await chatCatchUp(opts);
  t.mock.timers.tick(600000);
  await assert.rejects(chatCatchUp({...opts,input:{...confirmed,confirmation:renewed.confirmation}}),obsolete);
  assert.equal(reads,3);assert.equal(calls,1);
  const pending=Promise.withResolvers();
  const olderReview=chatCatchUp({...opts,consent:()=>pending.promise});
  const laterInput={...input,minutes:120};
  const latestReview=await chatCatchUp({...opts,input:laterInput});
  pending.resolve(true);
  await assert.rejects(olderReview,obsolete);
  const latestResult=await chatCatchUp({...opts,input:{...laterInput,confirmation:latestReview.confirmation,attestation:catchUpAttestation},
    ask:async()=> 'Latest selection.'});
  assert.equal(latestResult.summary,'Latest selection.');
});
test('a receipt from the viewer alone cannot authorize their outgoing message in a direct chat or a silent group',async()=>{
  const account={id:'7'},date=Math.floor(Date.now()/1000)-1;
  for(const direct of [true,false]){
    const outgoing=message({date,out:true,peerId:direct?peer:new Api.PeerChat({chatId:83n}),fromId:new Api.PeerUser({userId:7n})});
    const entry={row:{id:direct?'9':'-83',kind:direct?'user':'group'},peer:direct?peer:new Api.InputPeerChat({chatId:83n})};
    const client={getMessages:async()=>[outgoing],invoke:async()=>({fullChat:{participants:{participants:[{userId:7n},{userId:9n}]}}})};
    const session={account,ownerId:7,getBot:()=>entry,authorized:()=>client};
    const denied=await chatCatchUp({session,entry,input:{minutes:60,language:'ru'},
      consent:(scope,rows)=>rows.every(r=>r.author==='7') && (!scope.members || scope.members.every(id=>id==='7')),
      ask:()=>assert.fail('Missing participant consent')});
    assert.equal(denied.status,'restricted');assert.equal(denied.confirmation,undefined);
  }
});
test('history read through Telegram stays in the topic and excludes forwards, spoilers, protected, anonymous and self-destructing content',async()=>{
  const entry={row:{id:'-83',kind:'group',forum:true},topic:11,peer:new Api.InputPeerChat({chatId:83n})};
  const account={id:'7'},group=new Api.PeerChat({chatId:83n});
  const topicMessage=(id,topic,text,extra={})=>message({id,peerId:group,date:Math.floor(Date.now()/1000)-30+id,message:text,
    replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToTopId:topic,replyToMsgId:topic}),...extra});
  const data=[topicMessage(5,12,'Other topic'),topicMessage(4,11,'Move to next week.'),topicMessage(3,11,'Hidden',{noforwards:true}),topicMessage(2,11,'Meet Friday?')];
  const client={getMessages:async(_,params)=>{assert.equal(params.replyTo,11);assert.equal(params.limit,100);return data;},
    invoke:async call=>{assert.ok(call instanceof Api.messages.GetFullChat);return {fullChat:{participants:{participants:[{userId:7n},{userId:9n}]}}};}};
  const session={ownerId:7,account,getBot:()=>entry,authorized:()=>client};
  const output=await confirmOnce({session,entry,input:{minutes:60,language:'en'},consent:(s,rows)=>{
    assert.equal(s.chatId,scope.chatId);assert.equal(s.topicId,scope.topicId);if(s.members)assert.deepEqual(s.members,['7','9']);return rows.every(r=>r.author==='9');
  },ask:async body=>{assert.match(body,/Meet Friday/);assert.match(body,/Move to next week/);assert.doesNotMatch(body,/Other topic|Hidden/);return 'It moved to next week.';}});
  assert.equal(output.included,2);assert.equal(output.count,3);
  for(const extra of [{noforwards:true},{ttlPeriod:30},{media:{spoiler:true}},{fwdFrom:{}},{viaBotId:1n},{fromId:new Api.PeerChannel({channelId:55n})}]){
    assert.equal(catchUpRow(account,entry,message(extra)).text,'');
  }
  assert.equal(catchUpRow(account,entry,message({entities:[new Api.MessageEntitySpoiler({offset:5,length:6})]})).text,'Meet •••?');
});

test('only a completed Telegram transcript for this account, chat, topic and exact recording is reused',()=>{
  const account={id:'7'},entry={row:{id:'9',kind:'user'},topic:11};
  const doc=new Api.Document({id:42n,attributes:[new Api.DocumentAttributeAudio({voice:true,duration:2})]});
  const m=message({message:'',media:new Api.MessageMediaDocument({document:doc})});
  for(const result of [{provider:'deepgram',text:'other service'},{provider:'telegram',pending:true,text:'partial'},{provider:'telegram',noSpeech:true}])
    rememberCatchUpTranscript(account,entry,m,result);
  assert.equal(catchUpRow(account,entry,m).audio.text,'');
  rememberCatchUpTranscript(account,entry,m,{provider:'telegram',text:'Voice fact.'});
  assert.equal(catchUpRow(account,entry,m).audio.text,'Voice fact.');
  assert.equal(catchUpRow({...account},entry,m).audio.text,'');
  assert.equal(catchUpRow(account,{...entry,topic:12},m).audio.text,'');
});

test('only the summary endpoint accepts larger prompts; the provider cannot pass cut-off output as a summary',async()=>{
  const input='x'.repeat(9000);
  const run=reason=>requestCatchUpText(input,{key:'test',instruction:'Summarize.',fetch:async(_,init)=>{
    const body=JSON.parse(init.body);assert.equal(body.messages.at(-1).content.length,9000);assert.equal(body.provider.data_collection,'deny');
    return Response.json({choices:[{finish_reason:reason,message:{content:'Complete.'}}]});
  }});
  assert.equal(await run('stop'),'Complete.');
  await assert.rejects(run('length'),{kind:'incomplete'});
  await assert.rejects(askAssistant(input),/4096/);
});
