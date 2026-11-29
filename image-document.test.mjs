import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {fetchVisual} from './media.mjs';
import {serializeMessage} from './telegram.mjs';

const entry={row:{id:'31'},peer:new Api.InputPeerUser({userId:31n,accessHash:77n})};
const png=Buffer.from('89504e470d0a1a0a','hex'),jpeg=Buffer.from('ffd8ffe0','hex');
const webp=Buffer.from('RIFF0000WEBP','ascii');
const small=new Api.PhotoSize({type:'m',w:188,h:220,size:1445});
const large=new Api.PhotoSizeProgressive({type:'x',w:640,h:750,sizes:[1800,4500]});
function source({mime='image/png',name='Floor plan.png',size=8000,thumbs=[],attributes=[],body=png}={}){
  const file=new Api.Document({id:333n,size:BigInt(size),mimeType:mime,thumbs,attributes:[
    new Api.DocumentAttributeFilename({fileName:name}),...attributes]});
  const message=new Api.Message({id:17,date:300,peerId:new Api.PeerUser({userId:31n}),message:'Caption',
    media:new Api.MessageMediaDocument({document:file})});
  const calls=[];
  const client={getMessages:async()=>[message],downloadMedia:async(m,opts)=>{
    assert.equal(m,message);calls.push(opts.thumb);return opts.thumb?jpeg:body;
  }};
  return {message,calls,load:(options={},target=entry,key='333')=>fetchVisual(client,target,17,key,undefined,options)};
}

test('фото в файле сохраняет имя и вес, для карточки берётся миниатюра, а при увеличении исходный файл',async()=>{
  for(const [mime,body] of [['image/png',png],['image/jpeg',jpeg],['image/webp',webp],['application/octet-stream',png]]){
    const s=source({mime,body,thumbs:[small,large],attributes:[new Api.DocumentAttributeImageSize({w:2100,h:2400})]});
    const row=serializeMessage(s.message);
    assert.equal(row.visual.kind,'filePhoto');assert.equal(row.visual.width,2100);
    assert.deepEqual(row.attachment,{kind:'file',name:'Floor plan.png',size:8000});
    assert.equal((await s.load({preview:'grid'})).bytes,jpeg);
    const file=await s.load({preview:'detail'});
    assert.equal(file.bytes,body);assert.equal(file.type,mime==='application/octet-stream'?'image/png':mime);
    assert.deepEqual(s.calls,[small,undefined]);
  }
});

test('файл без метаданных открывается вручную, общий тип не превращает произвольный документ в изображение',async()=>{
  const s=source();
  assert.equal(serializeMessage(s.message).visual.thumb,false);
  assert.equal(await s.load({preview:'grid'}),null);assert.deepEqual(s.calls,[]);
  assert.equal((await s.load()).bytes,png);
  assert.equal(await source({body:Buffer.from('plain text')}).load(),null);
  for(const options of [{mime:'application/pdf'}, {mime:'application/octet-stream',name:'plan.pdf'},
    {mime:'image/svg+xml',name:'plan.svg'}, {attributes:[new Api.DocumentAttributeCustomEmoji({alt:'👍'})]}]){
    assert.notEqual(serializeMessage(source(options).message).visual?.kind,'filePhoto');
  }
});

test('загрузка по ключу проверяет чат, тему и спойлер; для большого файла используется крупнейшая доступная миниатюра',async()=>{
  const s=source({size:33*1024*1024,thumbs:[small,large]});
  assert.equal(serializeMessage(s.message).visual.previewOnly,true);
  assert.equal((await s.load({preview:'detail'})).bytes,jpeg);
  assert.deepEqual(s.calls,['x']);
  s.message.media.spoiler=true;
  assert.equal(await s.load(),null);assert.equal(await s.load({preview:'grid'}),null);
  assert.equal(await s.load({reveal:true},{...entry,topic:9}),null);
  assert.equal(await s.load({reveal:true},{...entry,row:{id:'7'}}),null);
  assert.equal(await s.load({reveal:true},entry,'444'),null);
  assert.deepEqual(s.calls,['x']);
  assert.equal((await s.load({reveal:true})).bytes,jpeg);
  s.message.media.ttlSeconds=5;
  assert.equal(await s.load({reveal:true}),null);
  assert.equal(serializeMessage(source({size:33*1024*1024}).message).visual,null);
});
