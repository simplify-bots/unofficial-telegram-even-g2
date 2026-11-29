import assert from 'node:assert/strict';
import test from 'node:test';
import {Api} from 'teleproto';
import {fetchArticleAsset,readRichMessage} from './rich-message.mjs';
import {fullArticle,serializeMessage,TelegramSession,DEFAULT_BOT} from './telegram.mjs';
import {layoutChat} from './src/display.js';
import {spoilerPreview} from './src/rich-text.js';
import {visibleArticle} from './src/article.js';
const text=s=>new Api.TextPlain({text:s});
const para=s=>new Api.PageBlockParagraph({text:text(s)});
const article=(...blocks)=>new Api.RichMessage({blocks,photos:[],documents:[]});
const rawMessage=richMessage=>new Api.Message({id:10,peerId:new Api.PeerUser({userId:1n}),date:10,message:'',richMessage});
const row=(copy,label='Copy')=>new Api.PageBlockButtonRow({buttons:[new Api.PageButton({text:text(label),
  type:new Api.InlineButtonTypeCopy({copyText:copy}),style:new Api.RichButtonStyle({bgPrimary:true})})]});

test('a rich message preserves nested UTF-16 entities, checkboxes, tables and a button in its original position',()=>{
 const rich=article(new Api.PageBlockHeading1({text:text('🔎 Demo')}),new Api.PageBlockParagraph({text:new Api.TextSpoiler({text:new Api.TextBold({text:text('secret')})})}),
   row('payload'),new Api.PageBlockList({items:[new Api.PageListItemText({text:text('Check'),checkbox:true,checked:true})]}),
   new Api.PageBlockTable({title:text('Table'),rows:[new Api.PageTableRow({cells:[new Api.PageTableCell({text:text('A'),header:true}),new Api.PageTableCell({text:text('B')})]})]}));
 const out=serializeMessage(rawMessage(rich));
 assert.equal(out.text,'🔎 Demo\nsecret\n☑ Check\nTable\nA  ·  B');
 assert.equal(spoilerPreview(out.text,out.entities).includes('secret'),false);
 assert.equal(out.article.rows[0].at,out.text.indexOf('☑'));
 const [[button]]=out.article.rows.map(g=>g.buttons);
 assert.equal(button.kind,'copy');assert.equal(button.tone,'primary');
 assert.equal(JSON.stringify(out).includes('payload'),false);
 const ctx={measureText:s=>({width:s.length*8})};
 const [bubble]=layoutChat(ctx,[{id:10,date:1,body:out.text,rich:out.entities,rows:[],
   articleRows:[{at:out.article.rows[0].at,actions:[{slot:'article:0:0',label:'Copy'}]}]}]).bubbles;
 const hit=bubble.controls[0];
 assert.ok(hit.y>bubble.y+bubble.lineOffsets[1]+23);
 assert.ok(hit.y+hit.h<=bubble.y+bubble.lineOffsets[2]+7);
 assert.ok(hit.y+hit.h<bubble.y+bubble.height);
});

test('full articles and copy controls are rechecked against the latest Telegram peer, topic and button',async()=>{
 const e={peer:new Api.InputPeerUser({userId:1n,accessHash:2n}),row:{id:'1'}};
 let msg=rawMessage(article(para('First'),row('original')));
 const client={getRichMessage:async()=>msg,getMessages:async()=>[msg]};
 assert.equal((await fullArticle(client,e,10)).text,'First');
 await assert.rejects(fullArticle(client,{...e,topic:12},10),{status:404});
 const session=new TelegramSession();session.stage='ready';session.client=client;
 session.bots.get(DEFAULT_BOT.username).peer=e.peer;
 const b=serializeMessage(msg).article.rows[0].buttons[0],input={article:true,row:0,column:0,messageId:10,id:b.id};
 assert.deepEqual(await session.press(DEFAULT_BOT.username,input),{copiedText:'original'});
 msg=rawMessage(article(row('changed')));
 await assert.rejects(session.press(DEFAULT_BOT.username,input),{status:409});
 const hidden=article(new Api.PageBlockParagraph({text:new Api.TextSpoiler({text:new Api.TextButton({text:text('hidden action'),type:new Api.InlineButtonTypeDisabled()})})}));
 assert.equal(readRichMessage(hidden).buttons[0].items[0].hidden,true);
});

test('rich previews are bounded, embedded HTML is inert and formatting ends at the visible preview',()=>{
 const embed=new Api.PageBlockEmbed({html:'private script text',url:'https://example.org/',caption:new Api.PageCaption({text:text('Caption'),credit:new Api.TextEmpty()})});
 const raw=article(embed,para('long '.repeat(2000)));
 const preview=readRichMessage(raw,180);
 assert.equal(preview.shortened,true);assert.ok(preview.text.length<=180);assert.ok(preview.text.startsWith('Caption'));
 assert.doesNotMatch(preview.text,/private|example\.org/);
 assert.ok(readRichMessage(raw).text.length>180);
});

test('collapsed sections hide nested links and buttons, preserve UTF-16 offsets and distinguish adjacent button rows',()=>{
 const section=(title,blocks,open=false)=>new Api.PageBlockDetails({title:text(title),blocks,open});
 const link=new Api.PageBlockParagraph({text:new Api.TextUrl({text:text('site'),url:'https://example.org/'})});
 const rich=article(para('🤓'),section('Outer',[para('A'),section('Nested',[link,row('internal')],true),row('outer')]),row('public'),para('After'));
 const message=serializeMessage(rawMessage(rich));
 const folded=visibleArticle(message,new Set());
 assert.equal(folded.text,'🤓\nAfter');
 assert.equal(folded.rows.length,2);
 assert.equal(folded.rows[0].section.title,'Outer');
 assert.equal(folded.rows[1].buttons[0].row,2);
 assert.deepEqual(folded.entities,[]);
 const outer=folded.rows[0].section.key;
 const expanded=visibleArticle(message,new Set([outer]));
 assert.equal(expanded.text,'🤓\nA\nsite\nAfter');
 assert.equal(expanded.rows.filter(r=>r.buttons).length,3);
 const entity=expanded.entities.find(e=>e.url);
 assert.equal(expanded.text.slice(entity.offset,entity.offset+entity.length),'site');
 assert.equal(expanded.offset(message.text.indexOf('After')),expanded.text.indexOf('After'));
 const nested=expanded.rows.find(r=>r.section?.title==='Nested').section;
 assert.equal(nested.expanded,true);
 const partial=visibleArticle(message,new Set([outer,nested.key]));
 assert.equal(partial.text,'🤓\nA\nAfter');
 assert.deepEqual(partial.rows.filter(r=>r.buttons).map(r=>r.buttons[0].row),[1,2]);
 assert.equal(visibleArticle({...message,editDate:15},new Set([outer])).text,folded.text);
});

test('article visual downloads revalidate the peer, topic, block position, photo identity and spoiler',async()=>{
 const pic=new Api.Photo({id:777n,accessHash:76543n,sizes:[new Api.PhotoSize({w:800,h:600,size:1200,type:'x'})]});
 const block=new Api.PageBlockPhoto({photoId:pic.id,spoiler:true,caption:new Api.PageCaption({text:text('Caption'),credit:new Api.TextEmpty()})});
 const rich=article(para('First'),new Api.PageBlockDetails({title:text('Pictures'),blocks:[block]}));
 rich.photos=[pic];
 const full=rawMessage(rich),partial=rawMessage(article(para('First')));
 partial.richMessage.part=true;
 const message=serializeMessage(full),asset=message.article.assets[0];
 assert.equal(asset.visual.kind,'photo');assert.equal(asset.spoiler,true);
 assert.ok(!JSON.stringify(message).includes('76543'));
 assert.equal(visibleArticle(message).rows.some(row=>row.asset),false);
 const details=visibleArticle(message).rows[0].section.key;
 assert.equal(visibleArticle(message,new Set([details])).rows.find(row=>row.asset).asset.visual.key,'777');
 const e={peer:new Api.InputPeerUser({userId:1n,accessHash:3n}),row:{id:'1'}};
 let reads=0,downloads=0;
 const client={getMessages:async()=>[partial],getRichMessage:async()=>{reads++;return full;},
   downloadMedia:async(source,options)=>{assert.equal(source,pic);assert.equal(options.thumb.w,800);downloads++;return Buffer.from('image');}};
 const get=(scope,index,key,reveal=false)=>fetchArticleAsset(client,scope,10,index,key,undefined,{reveal});
 assert.equal(await get({...e,topic:5},0,'777',true),null);assert.equal(reads,0);
 assert.equal(await get(e,0,'777'),null);
 assert.equal(await get(e,1,'777',true),null);assert.equal(await get(e,0,'991',true),null);assert.equal(downloads,0);
 assert.equal((await get(e,0,'777',true)).type,'image/jpeg');assert.equal(downloads,1);
});
