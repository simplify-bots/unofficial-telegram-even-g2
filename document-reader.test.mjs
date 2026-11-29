import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {attachmentDetails,fetchVisual} from './media.mjs';
import {clientAssetType} from './client-assets.mjs';
import {documentKind, documentLimits, textCharset} from './src/document-format.js';
import {decodeDocumentText, documentLines} from './src/document-reader.js';

function attachment(id,topic=7){
  return new Api.Message({id,peerId:new Api.PeerUser({userId:10n}),
    replyTo:new Api.MessageReplyHeader({forumTopic:true,replyToTopId:topic,replyToMsgId:topic}),
    media:new Api.MessageMediaDocument({document:new Api.Document({id:BigInt(100+id),size:4n,mimeType:'application/octet-stream',
      attributes:[new Api.DocumentAttributeFilename({fileName:'notes.TXT'})]})})});
}

test('original documents can be read only for the exact peer, topic, message and attachment',async()=>{
  let message=attachment(3),reads=0;
  const entry={row:{id:'10'},peer:new Api.InputPeerUser({userId:10n,accessHash:0n}),topic:7};
  const client={getMessages:async()=>[message],downloadMedia:async source=>{assert.equal(source,message);reads++;return Buffer.from('text');}};
  const open=(id=3,key='103')=>fetchVisual(client,entry,id,key,undefined,{document:true});
  assert.deepEqual(attachmentDetails(message).reader,{kind:'text',key:'103'});
  assert.deepEqual(await open(),{bytes:Buffer.from('text'),type:'text/plain'});
  assert.equal(await open(3,'104'),null);assert.equal(await open(4),null);
  message=attachment(3,8);assert.equal(await open(),null);
  message=attachment(3);message.peerId=new Api.PeerUser({userId:11n});assert.equal(await open(),null);
  for(const hide of [{ttlSeconds:30},{spoiler:true}]){
    message=attachment(3);Object.assign(message.media,hide);assert.equal(await open(),null);
  }
  message=attachment(3);message.media.document.mimeType='application/zip';assert.equal(await open(),null);
  message=attachment(3);message.media.document.size=BigInt(documentLimits.text+1);
  await assert.rejects(open(),/2 МБ/);assert.equal(reads,1);
  message.media.document.size=0n;
  assert.deepEqual((await fetchVisual({...client,downloadMedia:async()=>Buffer.alloc(0)},entry,3,'103',undefined,{document:true})).bytes,Buffer.alloc(0));
});

test('text decoding preserves line breaks, Cyrillic, and literal markup',()=>{
  const value='Строка\n\n<note> café';
  assert.equal(decodeDocumentText(Buffer.from('\ufeff'+value.replaceAll('\n','\r\n'))),value);
  const le=Buffer.from('\ufeff'+value,'utf16le');
  assert.equal(decodeDocumentText(le),value);
  assert.equal(decodeDocumentText(Buffer.from(le).swap16()),value);
  assert.equal(decodeDocumentText(Uint8Array.of(0xcf,0xf0,0xe8,0xe2,0xe5,0xf2)),'Привет');
  assert.equal(decodeDocumentText(Buffer.from('café','latin1'),textCharset('text/plain; charset="iso-8859-1"')),'café');
  assert.throws(()=>decodeDocumentText(Uint8Array.of(0,1,2)));
  assert.deepEqual(documentLines(''),['']);assert.deepEqual(documentLines('a\n\nb\n'),['a','','b','']);
  const long='    начало '+('слово '.repeat(17))+'д'.repeat(200)+'界'.repeat(52);
  const rows=documentLines(long);assert.equal(rows.join(''),long);assert.ok(rows.every(r=>Array.from(r).length<=48));
});

test('only readable Telegram formats and packaged decoder assets are recognized',()=>{
  assert.equal(documentKind('application/pdf','file'),'pdf');assert.equal(documentKind('','A.PdF'),'pdf');
  assert.equal(documentKind('text/plain; charset=utf-8'),'text');assert.equal(documentKind('application/octet-stream','readme.md'),'text');
  for(const type of ['text/html','image/svg+xml','application/zip','application/msword'])assert.equal(documentKind(type,'notes.txt'),null);
  assert.equal(clientAssetType('/assets/pdf.worker.min-ab12.mjs'),'text/javascript');
  assert.equal(clientAssetType('/pdfjs/wasm/jbig2.wasm'),'application/wasm');
  for(const path of ['/pdfjs/../../server.mjs','/pdfjs/wasm/../../x.js','/pdfjs/unknown/foo.js','/src/pdf-reader.js'])assert.equal(clientAssetType(path),null);
});
