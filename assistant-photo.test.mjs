import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {Api} from 'teleproto';
import {updateAssistantPhoto} from './assistant-photo.mjs';

function request(bytes=Buffer.from('ffd8ffe000ffd9','hex'),type='image/jpeg'){
  const stream=Readable.from([bytes]);
  stream.headers={'content-type':type};
  return stream;
}

function fixture(){
  const calls=[];
  const state={bound:77,manager:80n,owned:true};
  const bot=new Api.User({id:77n,accessHash:19n,bot:true,firstName:'Pilot'});
  const client={
    async invoke(rpc){
      calls.push(rpc.className);
      assert.ok(rpc.getBytes().length);
      if(rpc instanceof Api.bots.GetAdminedBots)return state.owned?[bot]:[];
      if(rpc instanceof Api.users.GetFullUser)return {fullUser:{id:77n,botManagerId:state.manager}};
      assert.ok(rpc instanceof Api.photos.UploadProfilePhoto);
      assert.equal(String(rpc.bot.userId),'77');
      if(state.failure)throw {errorMessage:state.failure};
      return {photo:new Api.Photo({id:999n})};
    },
    async uploadFile({file}){
      calls.push('upload');
      assert.equal(file.name,'assistant.jpg');
      assert.equal(file.type,'image/jpeg');
      await state.beforeApply?.();
      return new Api.InputFile({id:85n,name:file.name,parts:1,md5Checksum:''});
    }
  };
  const store={byOwner:owner=>owner===12 && {bot:state.bound}};
  const upload=opts=>updateAssistantPhoto({request:request(),owner:12,target:'77',managerId:'80',client,store,...opts});
  return {state,calls,upload};
}
test('фото устанавливается для подтверждённого дочернего бота по ID',async()=>{
  const {upload,calls}=fixture();
  assert.deepEqual(await upload(),{bot:77,photoId:'999'});
  assert.deepEqual(calls,['bots.GetAdminedBots','users.GetFullUser','upload','photos.UploadProfilePhoto']);
});
test('чужой владелец, устаревшая привязка и неподходящий файл отсеиваются до Telegram',async()=>{
  const {upload,calls}=fixture();
  for(const opts of [{owner:2},{target:null},{target:'78'},{target:'077'}])await assert.rejects(upload(opts),{status:409});
  await assert.rejects(upload({request:request(Buffer.alloc(4),'image/png')}),{status:415});
  await assert.rejects(upload({request:request(Buffer.alloc(2))}),{status:400});
  await assert.rejects(upload({request:request(Buffer.alloc(2*1024*1024+1))}),{status:413});
  assert.deepEqual(calls,[]);
});
test('смена владельца, менеджера или привязки прерывает установку фото',async()=>{
  const {upload,state,calls}=fixture();
  state.owned=false;
  await assert.rejects(upload(),{status:409});
  state.owned=true;state.manager=81n;
  await assert.rejects(upload(),{status:409});
  assert.ok(!calls.includes('upload'));
  state.manager=80n;state.beforeApply=()=>{state.bound=79;};
  await assert.rejects(upload(),{status:409});
  assert.ok(!calls.includes('photos.UploadProfilePhoto'));
});
test('одновременная загрузка блокируется, после ошибки Telegram можно повторить',async()=>{
  const {upload,state,calls}=fixture();
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  state.beforeApply=()=>{started.resolve();return finish.promise;};
  state.failure='IMAGE_PROCESS_FAILED';
  const first=upload();await started.promise;
  await assert.rejects(upload(),{status:409});
  finish.resolve();await assert.rejects(first,{status:400});
  state.failure=null;
  assert.equal((await upload()).bot,77);
  assert.equal(calls.filter(c=>c==='photos.UploadProfilePhoto').length,2);
});
