import assert from 'node:assert/strict';
import test from 'node:test';
import {requestCatchUpText} from './openrouter.mjs';
import {providerError,SummaryServiceError,withSummaryRetries} from './summary-retry.mjs';
import {readProgressStream} from './src/transcript-stream.js';
import {sendProgressResult} from './transcript-response.mjs';

const models=['test/alpha:free','test/beta:free','test/gamma:free'];
const timeout=()=>new DOMException('fixture timeout','TimeoutError');
const completed=()=>Response.json({choices:[{finish_reason:'stop',message:{content:'Moved to Saturday.'}}]});
const brokenBody=error=>new Response(new ReadableStream({start(controller){controller.error(error);}}));
const noWait=async()=>{};
const ask=(fetch,attempt,extra)=>requestCatchUpText('A fictional workshop moved to Saturday.',{
  key:'fixture',capacity:{bytes:24000,models},attempt,fetch,...extra,
});

test('a timeout before headers and a timeout reading a successful body recover on the third eligible model',async()=>{
  const bodies=[],progress=[],pauses=[];
  const fetch=async(_,init)=>{
    bodies.push(JSON.parse(init.body));
    if(bodies.length===1)throw timeout();
    return bodies.length===2?brokenBody(timeout()):completed();
  };
  const answer=await withSummaryRetries(n=>ask(fetch,n),{wait:async ms=>pauses.push(ms),onAttempt:p=>progress.push(p)});
  assert.equal(answer,'Moved to Saturday.');
  assert.deepEqual(bodies.map(body=>body.models),models.map(id=>[id]));
  assert.ok(bodies.every(body=>body.provider.data_collection==='deny'));
  assert.deepEqual(bodies[0].messages,bodies[2].messages);
  assert.deepEqual(progress,[1,2,3].map(attempt=>({attempt,total:3})));
  assert.deepEqual(pauses,[1000,3000]);
});

test('stalled, lost, empty, incomplete and unreadable successful responses keep distinct reasons',async()=>{
  for(const [kind,fetch] of [
    ['timeout',()=>brokenBody(timeout())],
    ['timeout',()=>{throw new TypeError('fetch failed',{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});}],
    ['connection',()=>brokenBody(new TypeError('terminated'))],
    ['empty',()=>new Response('')],
    ['malformed',()=>new Response('{')],
    ['incomplete',()=>Response.json({choices:[{finish_reason:'length',message:{content:'Partial sentence'}}]})],
    ['busy',()=>Response.json({choices:[{finish_reason:'error',error:{code:503}}]})],
    ['busy',()=>new Response('maintenance',{status:502})],
    ['busy',()=>Response.json({error:{code:400,message:'test/alpha is not a valid model ID'}},{status:400})],
  ]){
    let calls=0;
    await assert.rejects(withSummaryRetries(n=>{calls++;return ask(fetch,n);},{wait:noWait}),{kind,attempts:3});
    assert.equal(calls,3);
  }
});

test('acted-on errors stop immediately, including an error embedded in an HTTP 200 response',async()=>{
  for(const [kind,fetch] of [
    ['key',()=>new Response('unparseable',{status:401})],
    ['key',()=>Response.json({choices:[{finish_reason:'error',error:{code:401,metadata:{error_type:'authentication'}}}]})],
    ['credits',()=>Response.json({error:{code:402}},{status:402})],
    ['credits',()=>Response.json({error:{code:403,metadata:{limit_source:'openrouter_workspace_budget'}}},{status:403})],
    ['access',()=>Response.json({error:{code:403}},{status:403})],
    ['daily',()=>Response.json({error:{code:429,message:'free-models-per-day'}},{status:429})],
    ['context',()=>Response.json({error:{code:400,metadata:{error_type:'context_length_exceeded'}}},{status:400})],
    ['declined',()=>Response.json({choices:[{finish_reason:'content_filter',message:{content:'Partial'}}]})],
    ['declined',()=>Response.json({choices:[{finish_reason:'stop',message:{refusal:'Content refused'}}]})],
    ['invalid',()=>Response.json({error:{code:400,message:'Not for display'}},{status:400})],
    ['invalid',()=>Response.json({choices:[{error:{metadata:{error_type:'invalid_request'}}}]})],
  ]){
    let calls=0;
    await assert.rejects(withSummaryRetries(n=>{calls++;return ask(fetch,n);},{wait:()=>assert.fail()}),{kind,attempts:1});
    assert.equal(calls,1);
  }
});

test('retry delay honours seconds and HTTP dates and passes a long provider wait back to the wearer',async()=>{
  for(const [code,metadata] of [[429,{}],[503,{}],[402,{limit_source:'openrouter_in_flight_budget'}]]){
    const waits=[];
    const fetch=(_,n)=>n===1?Response.json({error:{code,metadata}},{status:code,headers:{'Retry-After':'12'}}):completed();
    await withSummaryRetries(n=>ask((url)=>fetch(url,n),n),{wait:async ms=>waits.push(ms)});
    assert.deepEqual(waits,[12000]);
  }
  const until=new Date(Date.now()+300000).toUTCString();
  const rate=providerError(429,null,new Headers({'Retry-After':until}));
  assert.ok(rate.retryAfterMs>295000 && rate.retryAfterMs<=300000);
  await assert.rejects(withSummaryRetries(()=>{throw rate;},{wait:()=>assert.fail()}),
    {kind:'rate',attempts:1,retryAfterMs:rate.retryAfterMs});
});

test('leaving during backoff or a pending request cancels all remaining attempts',async()=>{
  let calls=0;
  const controller=new AbortController();
  await assert.rejects(withSummaryRetries(()=>{
    calls++;throw new SummaryServiceError('timeout');
  },{signal:controller.signal,onAttempt:p=>{if(p.attempt===2)controller.abort();}}),{name:'AbortError'});
  assert.equal(calls,1);
  const inFlight=new AbortController();
  await assert.rejects(withSummaryRetries(n=>ask(()=>{
    inFlight.abort();return brokenBody(inFlight.signal.reason);
  },n,{signal:inFlight.signal}),{signal:inFlight.signal,wait:()=>assert.fail()}),{name:'AbortError'});
});

test('streamed digest results retain chat counts on AI failure and streamed exceptions retain the retry time',async()=>{
  async function read(run){
    const chunks=[],progress=[];
    const res={headersSent:false,writeHead(){this.headersSent=true;},write:s=>chunks.push(s),end:s=>chunks.push(s)};
    await sendProgressResult(res,new AbortController().signal,true,async emit=>{emit({attempt:2,total:3});return run();});
    const result=await readProgressStream(new Response(chunks.join('')),p=>progress.push(p));
    assert.deepEqual(progress,[{attempt:2,total:3}]);
    return result;
  }
  const result=await read(()=>({status:'aiError',error:'Rate limited',rows:[{unread:8}],retryAfter:75}));
  assert.equal(result.rows[0].unread,8);assert.equal(result.retryAfter,75);assert.equal(result.error,'Rate limited');
  await assert.rejects(read(()=>{throw Object.assign(new Error('Rate limited'),{status:429,retryAfter:75});}),
    {message:'Rate limited',status:429,retryAfterMs:75000});
  await assert.rejects(readProgressStream(new Response('{"partial":1}\n{broken}\n'),()=>{}),/подключиться к серверу/);
});
