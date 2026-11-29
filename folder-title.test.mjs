import test from 'node:test';
import assert from 'node:assert/strict';
import {Api} from 'teleproto';
import {folderInfo} from './dialogs.mjs';
import {fitFolderTitle} from './src/folder-title.js';

test('название папки передаёт исходный документ и флаг остановки анимации',()=>{
 const id=9007199254740993n;
 const filter=new Api.DialogFilter({id:9,title:new Api.TextWithEntities({text:'🧑‍💻 Код',entities:[
   new Api.MessageEntityCustomEmoji({offset:0,length:'🧑‍💻'.length,documentId:id})]}),titleNoanimate:true,pinnedPeers:[],includePeers:[],excludePeers:[]});
 const f=folderInfo(filter);assert.equal(f.titleFrozen,true);assert.equal(f.titleEmoji[0].documentId,String(id));
 const result=fitFolderTitle(f.title,f.titleEmoji,s=>[...s].length*7);
 assert.equal(result.parts[0].id,String(id));assert.equal(result.width,17+4*7);
});
test('узкое название уступает место счётчику, сложный эмодзи и суррогаты остаются целыми',()=>{
 const title='🧑‍💻Друзья';
 const entities=[{offset:0,length:'🧑‍💻'.length,documentId:'77'}];
 const measure=s=>[...s].length*7;
 assert.deepEqual(fitFolderTitle(title,entities,measure,25).parts.map(p=>p.text),['🧑‍💻','…']);
 assert.equal(fitFolderTitle(title,[{offset:1,length:1,documentId:'77'}],measure).parts[0].id,undefined);
 assert.equal(fitFolderTitle(title,entities,measure,0).width,0);
});
