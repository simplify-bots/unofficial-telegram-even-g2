import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {ServiceUpdates,withServiceRow} from './service-inbox.mjs';
import {DeviceInbox,serviceHistory} from './src/service-inbox.js';
import {visibleInboxId,visibleMessageIds} from './src/read-position.js';
import {selectFolder,folderBadge} from './dialogs.mjs';

const update=(text,date,popup=false)=>new Api.UpdateServiceNotification({type:'test',message:text,inboxDate:date,popup,entities:[],media:new Api.MessageMediaEmpty()});
const source={id:'777000',kind:'user',name:'Telegram',category:'nonContacts',unread:0,date:11,archived:false};
const folder={id:'5',pins:[],excludes:new Set(),includes:new Set(),nonContacts:true,excludeRead:true,excludeArchived:true};
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k) || null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};

test('только настоящие типы служебных обновлений попадают в сессию, повторы не вызывают второй popup',()=>{
  const a=new ServiceUpdates(),b=new ServiceUpdates();
  assert.equal(a.receive({popup:true,message:'other'},20),false);
  assert.equal(a.receive(update('Новые возможности',12),20),true);
  assert.equal(a.receive(update('Новые возможности',12),30),false);
  assert.equal(a.receive(update('Временное обслуживание',undefined,true),30),true);
  assert.equal(a.receive(update('Временное обслуживание',undefined,true),31),false);
  assert.equal(a.receive(update('Временное обслуживание',undefined,true),940),true);
  assert.equal(a.since(1).length,2);assert.ok(a.since(1).every(r=>r.popup && !('signature' in r)));assert.deepEqual(b.since(0),[]);
});

test('запомненная сессия восстанавливает и объединяет пометки вкладок, выход удаляет её локальную историю',()=>{
  const store=storage(),first=new DeviceInbox(store),second=new DeviceInbox(store);
  const expiry=Date.now()+300000,one={key:'a',text:'Обновление',date:10,popup:true},two={key:'b',text:'Ещё одно',date:14};
  first.configure('owner1/device',true,expiry);first.merge([one,two]);second.configure('owner1/device',true,expiry);
  first.read(['a']);second.dismiss('a');second.read(['b']);
  const restored=new DeviceInbox(store);restored.configure('owner1/device',true,expiry);
  assert.equal(restored.rows[0].dismissed,true);assert.deepEqual(restored.summary(),{unread:0,date:14});
  const stranger=new DeviceInbox(store);stranger.configure('owner2/device',true,expiry);assert.deepEqual(stranger.rows,[]);
  restored.forget();assert.equal(store.getItem('even-service-inbox:owner1/device'),null);
  stranger.configure('owner2/device',false,0);stranger.merge([one]);assert.equal(store.getItem('even-service-inbox:owner2/device'),null);
});

test('локальное уведомление изменяет состав и счётчик до пагинации с учётом архива и исключений',()=>{
  const original=[source],latest={unread:1,date:100};
  assert.equal(folderBadge(original,folder).unread,0);
  const merged=withServiceRow(original,{row:source},latest);
  assert.equal(folderBadge(merged,folder).unread,1);assert.equal(merged[0].date,100);assert.equal(source.unread,0);
  assert.equal(selectFolder(merged,{...folder,excludes:new Set(['777000'])}).length,0);
  assert.equal(selectFolder(withServiceRow([],{row:{...source,archived:true}},latest),folder).length,0);
  assert.equal(folderBadge(withServiceRow(original,{row:source},{unread:0,date:100}),folder).unread,0);
});

test('облачные и локальные ID раздельны, совпадающий текст в одну секунду получает обе квитанции',()=>{
  const a={key:'a',date:10,text:'Первая',entities:[]},b={key:'b',date:14,text:'Вторая',entities:[]};
  const remote=[{id:3,date:10,text:'Первая'},{id:4,date:12,text:'Другая'}],merged=serviceHistory(remote,[a,b]);
  assert.deepEqual(merged.map(m=>m.id),[3,4,'device:b']);assert.equal(merged[0].deviceReceipt,'a');
  const bubbles=merged.map((message,i)=>({message,y:i*20,bottom:(i+1)*20}));
  assert.equal(visibleInboxId(bubbles,0,90),4);assert.deepEqual(visibleMessageIds(bubbles,0,90),[3,4]);
  assert.equal(serviceHistory(remote,[b],{newer:true}).length,2);
  assert.equal(serviceHistory(remote.slice(1),[a],{more:true}).length,1);
});
