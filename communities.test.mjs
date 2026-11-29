import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {getJoinedCommunityRows, groupCommunityRows, communityId} from './communities.mjs';
import {DialogDirectory, selectFolder, folderBadge} from './dialogs.mjs';
import {hudModel} from './src/hud.js';

const community = (id, collapsed = true) => new Api.Community({id, accessHash: 9n, title: 'Community', collapsedInDialogs: collapsed});
const parent = communityId(20n), other = communityId(21n);
const rows = [
  {id:'a', name:'Group', communityId:parent, unread:4, muted:true, date:50, category:'groups', archived:false},
  {id:'b', name:'News', communityId:parent, unread:1, muted:false, date:30, category:'broadcasts', archived:true},
  {id:'c', name:'Latest', communityId:other, unread:0, date:60, archived:false},
];
test('черновик в отдельном чате не перемещает всё сообщество и не меняет порядок подписей',()=>{
  const memberRows=[{...rows[0],date:900,lastMessageDate:10},{...rows[1],date:30,lastMessageDate:30}];
  const result=groupCommunityRows(memberRows,new Map([[parent,{row:{id:parent,collapsed:true}}]]));
  const grouped=result.find(row=>row.id===parent);
  assert.equal(grouped.date,30);assert.equal(grouped.preview,'News, Group');
});
test('свёрнутая строка упорядочивается по участникам, личная папка и пересечение с архивом сохраняют семантику Web', async () => {
  const joined = [community(20n), community(21n,false), community(22n)];
  const communities = await getJoinedCommunityRows({getJoinedCommunities:async()=>joined,invoke:async request=>{
    assert.ok(request.peers.every(p=>p instanceof Api.InputDialogPeerCommunity));
    return {dialogs:joined.slice(0,2).map(e=>new Api.DialogCommunity({communityId:e.id}))};
  }});
  const grouped = groupCommunityRows(rows, communities);
  assert.deepEqual(selectFolder(grouped,{id:'all'}).map(row=>row.id),['c',parent]);
  assert.deepEqual(selectFolder(grouped,{id:'archive'}),[]);
  assert.deepEqual(folderBadge(grouped,{id:'all'}),{unread:2, muted:false});
  const folder = {id:'work',groups:true,excludeArchived:true,pins:['a'],includes:new Set(),excludes:new Set()};
  assert.deepEqual(selectFolder(grouped,folder).map(row=>row.id),['a']);
  assert.deepEqual(folderBadge(grouped,folder),{unread:1,muted:true});
  assert.equal(grouped.find(r=>r.id===parent).preview,'Group, News');
  assert.equal(rows[0].hiddenInMain,undefined);
});
test('экран сообщества показывает только доступный каталог и исключает ввод в сам контейнер', async () => {
  const group=id=>new Api.Channel({id,accessHash:20n,title:'Chat '+id,left:true,broadcast:true});
  const ids=[11n,12n,13n,14n];
  const client={getCommunity:async()=>({fullChat:{about:'Объединение', linkedPeers:ids.map((id,i)=>new Api.CommunityPeer({
    peer:new Api.PeerChannel({channelId:id}),visible:i!==2,canViewHistory:i===0}))},users:[],chats:ids.slice(0,3).map(group)})};
  const dir=new DialogDirectory(client);dir.updated=Date.now();
  dir.communities.set(parent,{row:{id:parent,name:'Community',kind:'community'},entity:community(20n),peer:{}});
  const data=await dir.community(parent);
  assert.deepEqual(data.members.map(row=>row.readable),[true,false]);
  assert.equal(dir.entries.size,1);
  assert.deepEqual([...dir.entries.values()].map(e=>e.row.canSend),[false]);
  assert.equal(await dir.community(other),null);
  const model=hudModel({stage:'ready',chatDirectory:true,view:{name:'community',...data},messages:[],bots:[]});
  assert.equal(model.subtitle,'Чаты сообщества');
  assert.deepEqual(model.actions.slice(2).map(a=>[a.action,!!a.disabled]),[['communityMember',false],['communityMember',true]]);
});

test('уведомления сообщества наследуются в развёрнутых и свёрнутых папках с учётом исключений',()=>{
  const custom={id:'work',groups:true,pins:[],includes:new Set(),excludes:new Set(),excludeMuted:true};
  for(const collapsed of [true,false]){
    const parents=new Map([[parent,{row:{id:parent,collapsed,communityMuteUntil:2147483647}}]]);
    const members=['inherit','unmuted','mention'].map((id,i)=>({
      id,category:'groups',communityId:parent,inheritsCommunityMute:i!==1,muted:false,unread:1,
      ...(i===2 && {folderMentions:1}),archived:false,
    }));
    const result=groupCommunityRows(members,parents);
    assert.deepEqual(selectFolder(result,custom).map(r=>r.id),['unmuted','mention']);
    assert.equal(result[0].muted,true);assert.equal(members[0].muted,false);
    parents.get(parent).row.communityMuteUntil=0;
    assert.equal(groupCommunityRows([{...members[0],muted:true}],parents)[0].muted,false);
  }
});
