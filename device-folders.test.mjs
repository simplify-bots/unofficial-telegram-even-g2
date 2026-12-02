import assert from 'node:assert/strict';
import test from 'node:test';
import {Api,utils} from 'teleproto';
import {createLocalPreviewApi} from './src/local-preview-api.js';

const user=(id,firstName,flags)=>new Api.User({id:BigInt(id),accessHash:1n,firstName,...flags});
const channel=new Api.Channel({id:9n,title:'Announcements',broadcast:true,accessHash:1n});
const dialog=(entity,unreadCount=0)=>({id:utils.getPeerId(entity),entity,inputEntity:utils.getInputPeer(entity),unreadCount,date:2});
const input=(id)=>new Api.InputPeerUser({userId:BigInt(id),accessHash:1n});
const filter=(id,text,rules)=>new Api.DialogFilter({
  id,title:new Api.TextWithEntities({text,entities:[]}),pinnedPeers:[],includePeers:[],excludePeers:[],...rules,
});

test('direct folders retain their order, pin and exclude rules, categories and archive',async ()=>{
  const calls=[];
  const filters=[
    filter(3,'Projects',{includePeers:[input(2)],excludePeers:[input(3)],pinnedPeers:[input(6)],contacts:true,color:3}),
    new Api.DialogFilterDefault({}),
    filter(4,'Bots',{bots:true}),
    filter(5,'News',{broadcasts:true}),
  ];
  const sources=[
    [dialog(user(2,'Project chat'),1),dialog(user(3,'Excluded',{contact:true})),
      dialog(user(4,'Desk bot',{bot:true})),dialog(channel)],
    [dialog(user(6,'Archived project'))],
  ];
  const client={
    async getInputEntity(){return new Api.InputPeerSelf();},
    async getDialogFilters(){calls.push('filters');return {filters,tagsEnabled:true};},
    async *iterDialogs({folder}){calls.push(folder);yield* sources[folder];},
  };
  const api=createLocalPreviewApi({session:{account:{id:'1',premium:true},authorized:()=>client}});
  const read=async folder=>{
    const response=await api.request('/api/chats?folder='+folder);
    assert.equal(response.status,200);
    return response.json();
  };
  const all=await read('all');
  assert.deepEqual(all.folders.map(({id,title})=>[id,title]),[
    ['3','Projects'],['all','Все чаты'],['4','Bots'],['5','News'],['archive','Архив'],
  ]);
  assert.deepEqual(all.chats.map(row=>row.id),['1','2','3','4',String(utils.getPeerId(channel))]);
  assert.equal(all.chats.at(-1).canSend,false);
  assert.deepEqual(all.chats[1].folderTags,['3']);
  const project=await read('3');
  assert.equal(project.folders[0].unread,1);
  assert.deepEqual(project.chats.filter(row=>row.id!=='1').map(({id,pinned})=>[id,pinned]),[['6',true],['2',false]]);
  assert.deepEqual((await read('4')).chats.map(row=>row.id),['4']);
  assert.deepEqual((await read('5')).chats.map(row=>row.name),['Announcements']);
  assert.deepEqual((await read('archive')).chats.map(row=>row.id),['6']);
  assert.deepEqual(calls,['filters',0,1]);
});
