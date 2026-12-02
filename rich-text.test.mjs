import test from 'node:test';
import assert from 'node:assert/strict';
import {spoilerPreview,richLines,paintRichLine,isSpoiled} from './src/rich-text.js';
import {layoutChat,visibleChatText,chatHeight} from './src/display.js';
import {attachmentCard} from './src/message-preview.js';
import {messageActionView} from './src/message-actions.js';
import {locateQuote} from './src/quote.js';
const context=()=>({measureText:s=>({width:Array.from(s).length*10}),fillText(){},fillRect(){}});
test('block quotes get a visible rail on each wrapped line and keep their text distinct',()=>{
  const drawn=[];
  const ctx={...context(),fillRect(...box){drawn.push({color:this.fillStyle,box});}};
  const text='Intro\nQuoted words';
  const lines=richLines(ctx,text,[{className:'MessageEntityBlockquote',offset:6,length:12}],65);
  lines.forEach((line,i)=>paintRichLine(ctx,line,14,i*23+20));
  assert.deepEqual(drawn.filter(d=>d.color==='#ccc').map(d=>d.box),[[7,26,2,22],[7,49,2,22]]);
  assert.ok(drawn.some(d=>d.color==='#282828'));
});
test('a venue wraps its address, follows scrolling and allows copying only when the chat permits it',()=>{
  const info={kind:'place',name:'Example',point:'0, 2.1',address:'Long street name '.repeat(20)};
  const card=attachmentCard(info);
  const message={id:1,date:1700000000,rows:[],body:'',attachment:info,card};
  const layout=layoutChat(context(),[message]);
  assert.ok(layout.bubbles[0].width<=448);
  assert.ok(layout.bubbles[0].cardLines.length>5);
  assert.ok(visibleChatText(layout,layout.height-chatHeight).join(' ').includes(info.point));
  const actions=peer=>messageActionView({name:'messageActions',messages:[message]},peer).actions;
  assert.ok(actions({kind:'user'}).some(a=>a.action==='copyMessage' && a.value.card===1));
  assert.ok(!actions({kind:'user',protectedContent:true}).some(a=>a.action==='copyMessage'));
});
test('действия кружка и голосового помещаются внутрь сообщения, а кнопки бота остаются под ним',()=>{
  const rows=[[{slot:'transcript'},{slot:'listen'}],[{slot:'bot'}]];
  for(const kind of ['round','voice']){
    const [card]=layoutChat(context(),[{id:1,date:1700000000,rows,body:'Расшифровка',audio:{kind,waveform:[2,23,8]}}]).bubbles;
    const [read,listen,button]=card.controls;
    assert.ok(read.y>=card.y && listen.y+listen.h<=card.y+card.mediaHeight);
    assert.ok(button.y>card.y+card.height);
    if(kind==='round'){
      assert.ok(read.x>card.x+card.mediaHeight);
      assert.ok(listen.y>=read.y+read.h);
    } else {
      assert.equal(read.y,listen.y);
      assert.ok(read.x+read.w<listen.x);
    }
  }
  const [plain]=layoutChat(context(),[{id:2,date:1700000000,rows,body:'',audio:{kind:'voice'}}]).bubbles;
  assert.ok(plain.mediaHeight<82);
});
const span=(className,offset,length)=>({className:'MessageEntity'+className,offset,length});
test('цитата находит выбранный повтор и учитывает правку исходного сообщения',()=>{
  const body='📅 Утро. Утро.';
  assert.equal(locateQuote(body,{text:'Утро',offset:9}),9);
  assert.equal(locateQuote(body,{text:'Утро',offset:0}),null);
  assert.equal(locateQuote('📅 Вечер. Утро.',{text:'Утро',offset:3}),10);
  assert.equal(locateQuote(body,{text:'Вечер',offset:3}),null);
});
test('подсветка цитаты в длинной реплике сохраняет оформление и скрывает спойлер',()=>{
  const ctx=context(),painted=[],background=[];
  ctx.fillText=s=>painted.push(s);
  ctx.fillRect=(...r)=>background.push([ctx.fillStyle,...r]);
  const lines=richLines(ctx,'📅 Утро. Код слово.',[span('Spoiler',9,3),span('Bold',9,9)],55,false,{offset:9,length:9});
  for(const line of lines)paintRichLine(ctx,line,0,20);
  assert.ok(background.filter(([tone])=>tone==='#444').length>=2);
  assert.doesNotMatch(painted.join(''),/Код/);
  assert.ok(lines.flatMap(l=>l.runs).some(run=>run.text.includes('слово') && (run.style&1)));
});
test('экранное чтение следует за прокруткой и сохраняет спойлер до раскрытия',()=>{
  const records=Array.from({length:20},(_,i)=>({id:i+1,date:1700000000+i,rows:[],body:'Строка номер '+i}));
  const last={...records.at(-1),body:'Привет, секрет',rich:[span('Spoiler',8,6)]};
  records[19]=last;
  const layout=layoutChat(context(),records);
  assert.ok(!visibleChatText(layout,0).join(' ').includes('секрет'));
  const visible=visibleChatText(layout,layout.height-chatHeight).join(' ');
  assert.match(visible,/Привет, •••/);assert.doesNotMatch(visible,/секрет|Строка номер 0/);
  const open=layoutChat(context(),[{...last,showSpoilers:true}]);
  assert.match(visibleChatText(open,0).join(' '),/секрет/);
});
test('превью прячет спойлеры вокруг UTF-16 эмодзи и с пересекающимися границами',()=>{
  const text='📎 скрытое слово.';
  assert.equal(spoilerPreview(text,[span('Spoiler',3,5),span('Spoiler',7,3)]),'📎 ••• слово.');
  assert.equal(spoilerPreview(null,null),'');
  assert.equal(isSpoiled(span('TextUrl',6,5),[span('Spoiler',4,4)]),true);
});
test('монохромный рендер не рисует буквы под спойлером до явного раскрытия',()=>{
  const ctx=context(),drawn=[];ctx.fillText=s=>drawn.push(s);
  const spans=[span('Spoiler',2,6),span('Bold',0,8)];
  for(const line of richLines(ctx,'A secret.',spans,300))paintRichLine(ctx,line,0,20);
  assert.equal(drawn.join(''),'A .');drawn.length=0;
  for(const line of richLines(ctx,'A secret.',spans,300,true))paintRichLine(ctx,line,0,20);
  assert.equal(drawn.join(''),'A secret.');
});
test('вложенные стили и длинные слова переносятся без потери текста и разрыва составного эмодзи',()=>{
  const text='abc def\n👩‍💻✍🏽verylong';
  const lines=richLines(context(),text,[span('Bold',0,7),span('Italic',4,3)],50);
  assert.ok(lines.flatMap(l=>l.runs).some(r=>r.text==='def' && r.style===3));
  const flat=lines.flatMap(l=>l.runs.map(r=>r.text)).join('');
  assert.equal(flat,text.replace('\n',''));assert.ok(lines.some(l=>l.runs.some(r=>r.text.includes('👩‍💻'))));
});
test('соседние сообщения одной календарной даты делят разделитель, переход через полночь добавляет новый',()=>{
  const timestamps=[new Date(2026,10,23,22),new Date(2026,10,23,23),new Date(2026,10,24,0)];
  const layout=layoutChat(context(),timestamps.map((t,i)=>({date:+t/1000,id:i+1,body:'Реплика',rows:[]})));
  assert.deepEqual(layout.bubbles.map(b=>Boolean(b.divider)),[true,false,true]);
});

test('одно именованное упоминание даёт одну цель фокуса и отдельные области касания на каждой строке',()=>{
  const name='Длинное имя '.repeat(5).trim();
  const body='😀 '+name+' затем имя';
  const mention={label:name,action:'mentionProfile',value:{id:44,key:'44:mention:3',user:'71'}};
  const second={label:'имя',action:'mentionProfile',value:{id:44,key:'44:mention:last',user:'72'}};
  const message={id:44,date:1700000000,body,rows:[],rich:[
    {...span('MentionName',3,name.length),mention},
    span('Bold',3,6),
    {...span('MentionName',body.length-3,3),mention:second},
  ]};
  const {controls,lines}=layoutChat(context(),[message]).bubbles[0];
  assert.equal(controls.length,2);assert.deepEqual(controls.map(c=>c.action.value.user),['71','72']);
  assert.ok(controls.every(c=>c.mentionParts.length>0));
  assert.ok(controls[0].mentionParts.length>1);
  assert.ok(controls[0].mentionParts.every((p,i,rows)=>p.w>0 && (i===0 || p.y>rows[i-1].y)));
  const text=lines.flatMap(l=>l.runs).filter(run=>run.mention===mention);
  assert.equal(text.map(run=>run.text).join(''),name);assert.ok(text.every(run=>run.style&8));
});
