import assert from 'node:assert/strict';
import test from 'node:test';
import {setLanguage} from './src/i18n.js';
import {hasSeenQuickTour,moveQuickTour,quickTourModel,rememberQuickTour,startQuickTour} from './src/quick-tour.js';

test('every tour stop has a localized hint, a reachable focus and an immediate exit',()=>{
  for(const language of ['ru','en','fr']){
    setLanguage(language);
    const visited=new Set(),queue=[startQuickTour()];
    while(queue.length){
      const view=queue.pop(),key=JSON.stringify(view);
      if(visited.has(key))continue;
      visited.add(key);
      const {tour,actions,body,subtitle}=quickTourModel(view);
      assert.ok(body && subtitle);
      if(language!=='ru')assert.doesNotMatch(body+subtitle,/\p{Script=Cyrillic}/u);
      assert.ok(actions.some(a=>a.value===tour.focus));
      assert.ok(actions.some(a=>a.value==='skip'));
      assert.equal(moveQuickTour(view,'skip'),null);
      for(const control of actions){
        assert.equal(control.action,'tourControl');
        const next=moveQuickTour(view,control.value);
        if(next)queue.push(next);
      }
    }
    assert.ok(visited.size>20);
  }
});

test('the selected conversation and message are used by reaction, reply and the chat tools',()=>{
  setLanguage('en');
  const after=(view,...keys)=>keys.reduce(moveQuickTour,view);
  const reading=after(startQuickTour(true),'next','chat1','older','select');
  assert.equal(quickTourModel(reading).tour.team,'Weekend plans');
  const message=after(reading,'message0');
  assert.equal(quickTourModel(message).tour.message,'What time works for you?');
  const reacted=after(message,'react','heart');
  assert.equal(quickTourModel(reacted).tour.reaction,'❤️');
  assert.equal(quickTourModel(after(message,'react','back')).tour.scene,'sheet');
  const reply=after(reacted,'context','reply');
  assert.equal(quickTourModel(reply).tour.message,quickTourModel(message).tour.message);
  assert.match(quickTourModel(reply).body,/original message/);
  const menu=after(reply,'more');
  for(const key of ['profile','search','pins','catchUp','alerts','digest']){
    const selected=quickTourModel(moveQuickTour(menu,key));
    assert.equal(selected.tour.focus,key);
    assert.notEqual(selected.body,quickTourModel(menu).body);
  }
  assert.equal(moveQuickTour(menu,'next'),null);
});

test('a dismissed tour stays dismissed in the session when local storage is unavailable',()=>{
  assert.equal(hasSeenQuickTour('tour-owner-one'),false);
  rememberQuickTour('tour-owner-one');
  assert.equal(hasSeenQuickTour('tour-owner-one'),true);
  assert.equal(hasSeenQuickTour('tour-owner-two'),false);
});
