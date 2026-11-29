import assert from 'node:assert/strict';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import {miniHost,WebReader} from './web-reader.mjs';
import {miniButtonRows,miniButtonRowHeight} from './src/web-display.js';

test('кнопки Mini App сохраняют расположение, скрываются без подписи и различают ожидание и доступность',async()=>{
  const events=[];
  const window={Telegram:{WebView:{receiveEvent:name=>events.push(name)}}};
  const scope={window,crypto};
  runInNewContext('('+miniHost.toString()+')({})',scope);
  const set=(name,params)=>window.TelegramWebviewProxy.postEvent('web_app_setup_'+name+'_button',JSON.stringify(params));
  const page={evaluate:(fn,input)=>runInNewContext('('+fn.toString()+')(input)',{...scope,input})};
  const reader=new WebReader();reader.mini=true;
  const state=window.__evenMini;
  set('main',{is_visible:true,text:'  Готово  '});const token=state.main.token;
  assert.equal(state.main.text,'Готово');assert.equal(state.main.active,true);
  for(const [position,rows] of [['left',[['secondary','main']]],['right',[['main','secondary']]],
    ['top',[['secondary'],['main']]],['bottom',[['main'],['secondary']]]]){
    set('secondary',{is_visible:true,text:'Позже',position});
    assert.deepEqual(miniButtonRows(state),rows);
    assert.ok(rows.length*miniButtonRowHeight<226);
  }
  set('main',{is_visible:true,text:'Готово',is_active:false,is_progress_visible:true});
  await reader.applyAction(page,'main',{token});assert.deepEqual(events,[]);
  set('main',{is_visible:true,text:'Готово',is_active:true,is_progress_visible:true});
  assert.ok(state.main.progress);await reader.applyAction(page,'main',{token});
  set('main',{is_visible:true,text:'   '});assert.equal(state.main,null);
  await reader.applyAction(page,'main',{token});
  set('main',{is_visible:true,text:'Готово'});assert.notEqual(state.main.token,token);
  await reader.applyAction(page,'main',{token});
  await reader.applyAction(page,'secondary',{token:state.secondary.token});
  assert.deepEqual(events,['main_button_pressed','secondary_button_pressed']);
  set('secondary',{is_visible:false,text:'Позже'});assert.deepEqual(miniButtonRows(state),[['main']]);
  reader.mini=false;await reader.applyAction(page,'main',{token:state.main.token});
  assert.equal(events.length,2);
});

function miniPage() {
  const events=[];
  const window={Telegram:{WebView:{receiveEvent:(type,data)=>events.push({type,...data})}}};
  let now=5000;
  runInNewContext('('+miniHost.toString()+')({})',{window,crypto,Date:{now:()=>now}});
  const show=data=>window.TelegramWebviewProxy.postEvent('web_app_open_popup',JSON.stringify(data));
  return {popup:window.__evenMiniPopup,show,events,advance:ms=>{now+=ms;}};
}
test('окно Mini App возвращает нажатую кнопку и отличает пустой ID от жеста возврата',()=>{
  const {show,popup,events}=miniPage();
  show({title:'Настройки',message:'Выбрать режим?',buttons:[{type:'cancel'},{text:'Выбрать',id:'mode'}]});
  const token=popup.current.token;
  show({message:'Второе окно'});
  popup.answer({token,index:9});
  assert.equal(popup.current.token,token);
  popup.answer({token,index:1});
  assert.deepEqual(events,[{type:'popup_closed',button_id:'mode'}]);
  show({message:'Готово'});
  popup.answer({token,index:0});
  assert.equal(popup.current.buttons[0].type,'close');
  popup.answer({token:popup.current.token,index:0});
  show({message:'Подтвердить?'});
  popup.answer({token:popup.current.token});
  assert.deepEqual(events.slice(1),[{type:'popup_closed',button_id:''},{type:'popup_closed'}]);
});
test('Mini App учитывает границы Telegram и не расходует лимит на некорректные окна',()=>{
  const {show,popup,advance}=miniPage();
  for(const params of [{message:''},{message:'x'.repeat(257)},{message:'x',title:'d'.repeat(65)},
    {message:'x',buttons:[]},{message:'x',buttons:Array(4).fill({type:'ok'})},
    {message:'x',buttons:[{type:'destructive'}]},{message:'x',buttons:[{type:'other'}]},
    {message:'x',buttons:[{type:'cancel',id:'x'.repeat(65)}]}]) {
    show(params);assert.equal(popup.current,null);
  }
  for(let i=0;i<3;i++){show({message:'x'.repeat(256)});popup.answer({token:popup.current.token});}
  show({message:'Позже'});assert.equal(popup.current,null);
  advance(3000);show({message:'Следующее окно'});assert.ok(popup.current);
});
test('переход из Mini App повторяет только съёмку и не смешивает кнопку со старым кадром',async()=>{
  const reader=new WebReader(), page=new EventEmitter();
  reader.page=page;reader.mini=true;
  let clicks=0,frames=0;
  const main={};
  Object.assign(page,{isClosed:()=>false,mainFrame:()=>main,waitForLoadState:async()=>{},
    evaluate:async()=>{clicks++;throw Error('Execution context was destroyed, most likely because of a navigation');}});
  reader.captureFrame=async()=>{
    if(++frames===1){page.emit('framenavigated',main);return {title:'Старая кнопка'};}
    return {title:'Новая страница'};
  };
  assert.deepEqual(await reader.act('popup',{token:'test',index:1}),{title:'Новая страница'});
  assert.equal(clicks,1);assert.equal(frames,2);assert.equal(page.listenerCount('framenavigated'),0);
});
