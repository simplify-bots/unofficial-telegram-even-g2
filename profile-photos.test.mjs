import assert from 'node:assert/strict';
import test from 'node:test';
import {Api,utils} from 'teleproto';
import {listProfilePhotos,profilePhotoAsset} from './profile-photos.mjs';
import {getProfile} from './chat-tools.mjs';
import {chatInfo,DialogDirectory} from './dialogs.mjs';
import {hudModel} from './src/hud.js';
import {layoutProfileBio} from './src/display.js';

const photo=id=>new Api.Photo({id:BigInt(id),date:300,sizes:[new Api.PhotoSize({type:'m',w:320,h:320,size:60})]});
const user=new Api.User({id:3n,accessHash:17n,firstName:'Test',photo:new Api.UserProfilePhoto({photoId:50n})});
const entry={entity:user,peer:utils.getInputPeer(user),row:{id:'3',photo:'50',name:'Test',kind:'user'}};
const chat=new Api.Channel({id:8n,accessHash:33n,title:'Group',megagroup:true});
const room={entity:chat,peer:utils.getInputPeer(chat),row:{id:utils.getPeerId(chat).toString(),photo:'50'}};
const message=(id,photoId,other=false)=>new Api.MessageService({id,peerId:new Api.PeerChannel({channelId:other?9n:8n}),action:new Api.MessageActionChatEditPhoto({photo:photo(photoId)})});

test('стрелки описания ведут по всему тексту и появляются только при продолжении',()=>{
  const context={save(){},restore(){},measureText(text){return {width:[...text].reduce((w,c)=>w+('ШW'.includes(c)?15:8),0)};}};
  const render=(about,page=0,overrides={})=>{
    const profile={...entry.row,about,canSend:true,commonChatsCount:0,...overrides};
    const model=hudModel({stage:'ready',chatDirectory:true,peer:entry.row,profile,view:{name:'profile',page}});
    return layoutProfileBio(context,model);
  };
  const arrows=model=>model.actions.filter(a=>a.action==='profilePage');
  for(const about of ['','Коротко обо мне','one\ntwo\nthree\n'+'W'.repeat(36)]){
    const model=render(about,8);
    assert.deepEqual(arrows(model),[]);
    assert.equal(model.profilePage,0);
    assert.equal(model.body,about || 'Описание не указано.');
  }
  const about='Первая строка\n\nКоманда\nМосква\n'+'Ш'.repeat(70)+'\nhttps://example.test/'+'W'.repeat(95)+'\nДо встречи!';
  const pages=[];
  let current=render(about);
  for(;;){
    const buttons=arrows(current),page=pages.length;
    assert.equal(current.profilePage,page);
    assert.deepEqual(current.actions.slice(0,3).map(a=>a.action),['back','profilePhotos','profilePage']);
    assert.equal(buttons.some(a=>a.step===-1 && a.value===page-1),page>0);
    assert.equal(current.actions[2+buttons.length].action,'profileMessage');
    const lines=current.body.split('\n');
    assert.ok(lines.length<=4 && lines.every(line=>context.measureText(line).width<=542-64));
    pages.push(current.body);
    const next=buttons.find(a=>a.step===1);
    if(!next)break;
    assert.equal(next.value,page+1);
    current=render(about,next.value);
  }
  assert.ok(pages.length>=3);
  assert.equal(pages.join('').replace(/\s/gu,''),about.replace(/\s/gu,''));
  assert.equal(render(about,99).body,pages.at(-1));
  assert.equal(render(about,arrows(current)[0].value).body,pages.at(-2));
  const bio='Первая строка\nВторая строка\nТретья строка\nЧетвёртая строка';
  const bot={kind:'bot',mainApp:true};
  const first=render(bio,0,bot),second=render(bio,1,bot);
  assert.equal([first.body,second.body].join('\n'),bio);
  assert.deepEqual(first.actions.slice(0,5).map(a=>a.action),['back','profilePhotos','profilePage','mainApp','profileMessage']);
  assert.deepEqual(arrows(first).map(a=>a.value),[1]);
  assert.deepEqual(arrows(second).map(a=>a.value),[0]);
  for(const profile of [{kind:'bot',mainApp:false},{kind:'user',mainApp:true}]){
    const regular=render(bio,0,profile);
    assert.equal(regular.body,bio);
    assert.ok(!regular.actions.some(a=>a.action==='mainApp'));
  }
});

test('история профиля сохраняет курсор Telegram, исключает пустую фотографию и не дублирует текущую',async()=>{
  const calls=[],client={invoke:q=>{
    calls.push(q);
    return {photos:q.maxId ? [photo(20)] : [photo(50),...Array.from({length:10},(_,i)=>photo(48-i)),new Api.PhotoEmpty({id:30n})]};
  }};
  const first=await listProfilePhotos(client,entry);
  assert.equal(first.photos.length,11);assert.equal(first.photos[0].key,'current');assert.equal(first.photos[0].date,300);
  assert.equal(first.next,'30');
  const next=await listProfilePhotos(client,entry,first.next);
  assert.deepEqual(next.photos.map(p=>p.id),['20']);assert.equal(next.next,null);assert.equal(calls[1].maxId,30n);
  await assert.rejects(listProfilePhotos(client,entry,'18446744073709551615'),e=>e.status===400);
});

test('скачивание сверяет владельца, видимость и конкретную фотографию и не использует устаревший доступ',async()=>{
  let available=true;
  const client={getEntity:async()=>user,invoke:async q=>{
    assert.equal(q.offset,-1);assert.equal(q.maxId,47n);return {photos:available?[photo(47)]:[photo(46)]};
  },downloadProfilePhoto:async(_,o)=>Buffer.from(o.isBig?'large':''),downloadMedia:async()=>Buffer.from('old')};
  assert.equal((await profilePhotoAsset(client,entry,'current','50')).bytes.toString(),'large');
  assert.equal(await profilePhotoAsset(client,entry,'current','49'),null);
  assert.equal((await profilePhotoAsset(client,entry,'user','47')).bytes.toString(),'old');
  available=false;assert.equal(await profilePhotoAsset(client,entry,'user','47'),null);
  assert.equal(await profilePhotoAsset(client,entry,'213','47'),null);
});

test('история фото группы использует фильтр служебных сообщений и исключает чужой канал',async()=>{
  let visible=true;const calls=[];
  const client={getMessages:async(_,q)=>{calls.push(q);return q.ids?[message(22,45,!visible)]:[message(24,50),message(22,45),message(20,42,true)];},
    downloadMedia:async()=>Buffer.from('group')};
  const list=await listProfilePhotos(client,room);
  assert.ok(calls[0].filter instanceof Api.InputMessagesFilterChatPhotos);
  assert.deepEqual(list.photos.map(p=>[p.key,p.id]),[['current','50'],['22','45']]);
  assert.equal((await profilePhotoAsset(client,room,'22','45')).bytes.toString(),'group');
  visible=false;assert.equal(await profilePhotoAsset(client,room,'22','45'),null);
  await assert.rejects(profilePhotoAsset(client,room,'user','45'),e=>e.status===400);
});
test('в полноэкранном просмотре есть дата, положение, жест назад и загрузка следующей страницы',()=>{
  const state={stage:'ready',bots:[],messages:[],peer:entry.row,view:{name:'profilePhotos',peerId:'3',title:'Test',index:0,next:'43',
    photos:[{key:'current',id:'50',width:320,height:320,date:300}]}};
  const model=hudModel(state);
  assert.equal(model.image.path,'/api/chats/3/profile-photos?key=current&id=50');
  assert.match(model.body,/1 \/ 1\+/);assert.deepEqual(model.actions.map(a=>a.action),['zoomPhoto','profilePhotoStep','back']);
});

test('свой профиль показывает актуальные имя и фото, а диалог с собой сохраняет название и закладку', async () => {
  const owner = (firstName, photoId) => new Api.User({
    id: 9n, self: true, firstName, lastName: 'Орлова', username: 'example_owner',
    photo: photoId ? new Api.UserProfilePhoto({photoId}) : undefined,
  });
  const previous = owner('Аня', 41n);
  const entry = {entity: previous, peer: utils.getInputPeer(previous), row: chatInfo(previous)};
  let current = owner('Анна', 50n);
  const downloads = [];
  const client = {
    invoke: async query => {
      if (query instanceof Api.users.GetFullUser) {
        assert.ok(query.id instanceof Api.InputUserSelf);
        return {users: [user, current], fullUser: {about: 'Моя страница'}};
      }
      assert.ok(query instanceof Api.photos.GetUserPhotos);
      return {photos: [photo(50), photo(41)]};
    },
    downloadProfilePhoto: async entity => {
      downloads.push(entity.photo.photoId);
      return Buffer.from(String(entity.photo.photoId));
    },
  };
  const directory = new DialogDirectory(client);
  const profile = await getProfile(client, entry);
  assert.equal(profile.name, 'Анна Орлова');
  assert.equal(profile.photo, '50');
  assert.deepEqual(entry.row, chatInfo(previous));
  assert.equal(entry.row.name, 'Избранное');
  assert.equal(entry.row.photo, null);
  assert.equal((await directory.photo(entry)).toString(), '50');
  await directory.photo(entry);
  assert.deepEqual(downloads, [50n]);
  const history = await listProfilePhotos(client, entry);
  assert.deepEqual(history.photos.map(p => [p.id,p.key]), [['50','current'],['41','user']]);
  const state = {stage:'ready',chatDirectory:true,peer:entry.row,profile,view:{name:'profile',page:0}};
  const view = hudModel(state);
  assert.equal(view.title, 'Мой профиль');
  assert.equal(view.sub, '@example_owner');
  assert.ok(view.actions.some(action => action.action === 'profilePhotos'));
  current = owner('Анна', 51n);
  assert.equal((await getProfile(client, entry)).photo, '51');
  assert.equal((await directory.photo(entry)).toString(), '51');
  current = owner('Анна');
  state.profile = await getProfile(client, entry);
  assert.equal(state.profile.photo, null);
  assert.equal(state.profile.name, 'Анна Орлова');
  assert.equal(await directory.photo(entry), null);
  assert.ok(!hudModel(state).actions.some(action => action.action === 'profilePhotos'));
  assert.deepEqual(downloads, [50n,51n]);
});
