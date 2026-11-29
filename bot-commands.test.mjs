import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {getProfile} from './chat-tools.mjs';
import {commandPrefix,commandText,matchingCommands} from './src/bot-commands.js';
import {composerRows} from './src/composer.js';

const help={command:'help',description:'Show help'};
const first={...help,username:'StudioDeskBot'},second={...help,username:'StudioPlansBot'};
const groupCommands=[first,second];

test('профиль группы связывает области команд с ботами из того же ответа Telegram',async()=>{
  const group=new Api.Chat({id:7n,title:'Studio North'});
  const client={invoke:async request=>{
    assert.ok(request instanceof Api.messages.GetFullChat);
    return {fullChat:{botInfo:[
      {userId:8n,commands:[help]},{userId:9n,commands:[help]},{userId:10n,commands:[help]},{userId:11n,commands:[help]},
    ]},users:[{id:11n,username:'User',bot:false},{id:10n,bot:true,deleted:true,username:'OldBot'},
      {id:9n,bot:true,usernames:[{username:'InactiveBot',active:false},{username:'StudioPlansBot',active:true}]},
      {id:8n,bot:true,username:'StudioDeskBot'}]};
  }};
  assert.deepEqual((await getProfile(client,{entity:group,row:{kind:'group'}})).commands,groupCommands);
});

test('аватар принадлежит боту, выбранному из группового меню',async()=>{
  const group=new Api.Channel({id:17n,accessHash:2n,megagroup:true}),directory={entries:new Map()};
  const bot=new Api.User({id:83n,accessHash:9n,bot:true,firstName:'Studio Desk',username:first.username,
    photo:new Api.UserProfilePhoto({photoId:77n,dcId:1})});
  const client={invoke:async request=>{
    assert.ok(request instanceof Api.channels.GetFullChannel);
    return {fullChat:{botInfo:[{userId:83n,commands:[help]}]},users:[bot]};
  }};
  const row=(await getProfile(client,{entity:group,row:{kind:'group'}},directory)).commands[0];
  assert.deepEqual(row.portrait,{id:'83',name:'Studio Desk',photo:'77'});
  assert.equal(directory.entries.get('83').peer.userId,83n);
  const profileWith=users=>getProfile({invoke:async()=>({fullChat:{botInfo:[{userId:83n,commands:[help]}]},users})},
    {entity:group,row:{kind:'group'}},directory);
  assert.equal((await profileWith([])).commands[0].username,first.username);
  assert.deepEqual((await profileWith([{id:83n,bot:true,deleted:true}])).commands,[]);
});

test('частные команды сохраняют вид, а канал не предлагает команды группы',async()=>{
  const user=new Api.User({id:11n,bot:true,accessHash:15n});
  const client={invoke:async()=>({fullUser:{botInfo:{commands:[help]}}})};
  assert.deepEqual((await getProfile(client,{entity:user,row:{kind:'bot'}})).commands,[help]);
  const channel=new Api.Channel({id:7n,accessHash:10n,broadcast:true});
  const empty=await getProfile({invoke:async()=>({fullChat:{botInfo:[{userId:11n,commands:[help]}]},users:[user]})},
    {entity:channel,row:{kind:'channel'}});
  assert.equal(empty.commands,undefined);
});

test('при наборе команды учитываются адресат и позиция курсора, готовые аргументы сохраняются',()=>{
  assert.deepEqual(matchingCommands(groupCommands,commandPrefix('/HE',3)),groupCommands);
  assert.deepEqual(matchingCommands(groupCommands,commandPrefix('/help@studiop 10',13)),[second]);
  for(const [text,cursor] of [['/help 10',8],['x /he',5],['/help',2],['/he!',3],['https://example.com',8]])
    assert.equal(commandPrefix(text,cursor),null);
  assert.equal(commandText(help),'/help');
  const view={target:'message',section:'botCommands'};
  const buttons=composerRows(view,'/',1,false,false,false,[],groupCommands).flat();
  assert.deepEqual(buttons.filter(b=>b.action==='completeCommand').map(b=>b.value),['/help@StudioDeskBot','/help@StudioPlansBot']);
  assert.equal(buttons.some(b=>b.action==='submit' || b.action==='send'),false);
  const keys=(target,draft)=>composerRows({target},draft,draft.length,false,false,false,[],groupCommands).flat();
  assert.ok(keys('message','').some(b=>b.label==='/'));
  assert.ok(keys('message','/hel').some(b=>b.action==='completeCommand'));
  assert.equal(keys('personalPhrase','/hel').some(b=>b.action==='completeCommand'),false);
  assert.equal(keys('message','/help 10').some(b=>b.action==='completeCommand'),false);
});
