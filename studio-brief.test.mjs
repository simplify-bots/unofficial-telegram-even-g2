import test from 'node:test';
import assert from 'node:assert/strict';
import {studioBrief,studioSource} from './studio-brief.mjs';
import {personalAssistant} from './assistant.mjs';

test('AI demo maps every selected fact back to its immutable authored source',async()=>{
  const answer=await studioBrief('en',undefined,async(input,history,options)=>{
    assert.deepEqual(history,[]);assert.match(input,/3\. \[Voice transcript\]/);assert.match(options.instruction,/superseded/);
    return '```json\n{"decision":3,"deadline":4,"question":5}\n```';
  });
  assert.match(answer,/approved the warm finish this morning\. \/source_3/);
  assert.match(answer,/due by 3 p\.m\. \/source_4/);
  assert.match(studioSource('/source_3','en'),/Voice transcript/);
  assert.equal(studioSource('/source_500','en'),null);
  for(const value of ['null','{}','{"decision":3,"deadline":3,"question":null}','{"decision":1,"deadline":"4","question":90}']){
    await assert.rejects(studioBrief('en',undefined,async()=>value));
  }
});

test('real messages and command arguments cannot become inputs to the authored demo',async()=>{
  const sent=[],inputs=[],owner=8,bot=9;
  const store={byBot:()=>({owner,bot,consent:0}),providers:{summaryCredentials:()=>()=>({})}};
  const handle=personalAssistant({store,owner,bot,send:async(id,text)=>sent.push(text),ask:async(input,history)=>{
    inputs.push(input);assert.deepEqual(history,[]);return '{"decision":3,"deadline":4,"question":5}';
  }});
  const message=text=>({message:{from:{id:owner,language_code:'en'},chat:{id:owner,type:'private'},text}});
  await handle(message('/brief_demo private command arguments'));
  assert.equal(inputs.length,1);assert.doesNotMatch(inputs[0],/private command arguments/);
  assert.match(sent.at(-1),/AI demo/);
  await handle(message('/source_4'));
  assert.match(sent.at(-1),/Demo source 4/);assert.equal(inputs.length,1);
  const forwarded=message('/brief_demo');forwarded.message.forward_origin={type:'user'};await handle(forwarded);
  assert.equal(inputs.length,1);
});
