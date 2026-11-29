import {randomUUID} from 'node:crypto';
import {guestAssistantState} from './guest-assistant.mjs';
import {sampleDocument,samplePlan,guestGifFiles,guestGifVisual} from './guest-attachments.mjs';
import {stickerState,guestSticker} from './guest-stickers.mjs';
import {workshopBot,workshopMessage} from './guest-workshop.mjs';

export const studioEmoji={id:'71',emoji:'⭐',free:false};
export const guestEmojiPacks=[
  {id:'58',name:'Studio North · Signals',items:[studioEmoji,{id:'311',emoji:'💛',free:false},{id:'312',emoji:'🚀',free:false}]},
  {id:'59',name:'After Hours',items:['321','322','323'].map(id=>({id,emoji:guestSticker(id).item.emoji,free:false}))},
];
export const guestEmojis=new Map(guestEmojiPacks.flatMap(pack=>pack.items.map(item=>[item.id,item])));
export function guestEmojiAsset(id){
  return id===studioEmoji.id?studioAnimation:guestSticker(id).body;
}
const fixed=k=>({a:0,k});
export const studioAnimation=JSON.stringify({v:'5.7.0',w:64,h:64,fr:12,ip:0,op:12,layers:[{
  ty:4,ind:1,ip:0,op:12,st:0,sr:1,
  ks:{o:fixed(100),r:fixed(0),p:fixed([32,32,0]),a:fixed([0,0,0]),s:{a:1,k:[45,70,100,70,45].map((s,i)=>({t:i*3,s:[s,s,100],h:1}))}},
  shapes:[{ty:'sr',sy:1,d:1,p:fixed([0,0]),pt:fixed(5),r:fixed(0),or:fixed(30),ir:fixed(14),os:fixed(0),is:fixed(0)},
    {ty:'fl',c:fixed([1,1,1,1]),o:fixed(100),r:1}]
}]});

export function guestWorld(owner,lang='en'){
  const instance=randomUUID(),start=Math.floor(Date.now()/1000)-600;
  const account={id:owner,name:'Studio guest',premium:true};
  const writable={canSend:true,canPhoto:true,canFile:true,canVideo:true,canVoice:true,canGif:true,canSticker:true,canPin:true};
  const archive={canSend:false,id:'-92',kind:'channel',archived:true,name:'Studio Archive',username:'studio_archive'};
  const service={id:'777000',kind:'user',name:{ru:'Уведомления демо',en:'Demo notifications',fr:'Notifications de démo'}[lang],canSend:false};
  const notice={key:'studio-welcome',date:start,text:{ru:'Учебные чаты готовы. Изменения в них видны только тебе.',en:'Your demo chats are ready. Only you can see the changes you make here.',fr:'Tes chats de démo sont prêts. Toi seul peux voir tes modifications.'}[lang],popup:false};
  const group={...writable,messageLinks:true,communityId:'-90',username:'studio_north',id:'-83',kind:'group',name:'Studio North',canSend:true,canVoice:true,canGif:true,canSticker:true};
  const saved={...writable,id:'86',kind:'saved',username:'me',name:{ru:'Избранное',en:'Saved Messages',fr:'Messages enregistrés'}[lang]};
  const forum={...writable,kind:'group',id:'-89',forum:true,communityId:'-90',username:'studio_forum',name:'Studio Forum',messageLinks:true};
  const community={kind:'community',id:'-90',name:'Studio Collective',canSend:false};
  const topics=[{id:1,name:'General',icon:'⭐'},{id:2,name:'Workshop',icon:'✨'}].map(t=>({...t,kind:'group',canManage:true,closed:false,unread:0}));
  const designer={...writable,photo:'91',id:'87',kind:'user',username:'studio_designer',name:'Mira · Studio North'};
  const helper={...writable,id:'88',kind:'bot',username:'studio_assistant',name:'Studio Assistant'};
  const assistantIntro={ru:'Напиши мне или запиши голосовое. ИИ-сервис готовит ответ, а голосовые сначала обрабатывает сервис распознавания речи. Я помню предыдущие реплики этой гостевой беседы.',
    en:'Write or send a voice note. An AI service answers your questions. A speech recognition service transcribes voice notes first. I remember earlier turns in this guest conversation.',
    fr:'Écris-moi ou envoie un vocal. Un service d’IA répond à tes questions. Un service de reconnaissance vocale transcrit d’abord tes messages vocaux. Je garde le contexte de cette conversation de démonstration.'};
  const channel={messageLinks:true,communityId:'-90',username:'studio_bulletin',id:'-84',kind:'channel',name:'Studio Bulletin',canSend:false,canVoice:false};
  const reaction={key:'custom:71',label:'⭐',chosen:false,count:2};
  const row=(id,text,extra={})=>({id,text,date:start+id*35,out:false,sender:'Design desk',entities:[],buttons:[],canReact:true,...extra});
  const correction='Correction: the drawing is due by 5 p.m. today. Can you take the handoff? ⭐';
  const article={en:'The afternoon tour starts at the east entrance. Follow the signs to the model room. The team will bring the revised lobby drawing and compare the two lighting layouts.',
    ru:'Дневная экскурсия начнётся у восточного входа. Оттуда указатели ведут в макетную мастерскую. Команда принесёт обновлённый чертёж и сравнит два варианта освещения.',
    fr:'La visite commence à l’entrée est. Suivez les panneaux jusqu’à la salle des maquettes. L’équipe apportera le plan révisé et comparera les deux éclairages.'}[lang];
  const messages=new Map([
    [group.id,[row(1,'The client approved the warm finish for the lobby.'),
      row(2,'The first drawing handoff was set for 3 p.m.'),
      row(3,'Walkthrough of the revised lobby.',{visual:guestGifVisual('101')}),
      row(4,'Here is the voice update.',{audio:{kind:'voice',duration:7,key:'104',waveform:[6,12,9,22,18,7,13,26,14,8]}}),
      row(5,correction,{
        canSeeReactors:true,entities:[{className:'MessageEntityCustomEmoji',offset:correction.indexOf('⭐'),length:1,documentId:'71'}],reactions:[reaction]})]],
    [channel.id,[row(1,'The North gallery opens Saturday at 10 a.m.',{captionAbove:true,visual:{kind:'photo',key:'201',width:1024,height:576}}),row(2,article.split('. ')[0]+'.',{article:{shortened:true,sections:[],assets:[],rows:[]}}),
      row(3,'Workshop registration closes Friday at noon.',{canSummarize:true,reactions:[{...reaction}]})]],
    [forum.id,[row(1,'Welcome to the studio forum.',{topicId:1}),row(2,'Which materials should we bring?',{topicId:2,pinned:true})]],
    [community.id,[]],[service.id,[]],
    [archive.id,[row(1,'The autumn workshop has finished. The project notes are archived here.')]],
    [designer.id,[row(1,'https://studio.example/guide',{sender:designer.name,entities:[{className:'MessageEntityUrl',offset:0,length:'https://studio.example/guide'.length}]}),
      row(2,'https://t.me/studio_desk_bot?start=workshop',{sender:designer.name,entities:[{className:'MessageEntityUrl',offset:0,length:'https://t.me/studio_desk_bot?start=workshop'.length}]})]],
    [helper.id,[row(1,assistantIntro[lang],{sender:helper.name})]],
    [saved.id,[
      row(1,'Studio North · Desk study',{out:true,sender:account.name,pinned:true,editKind:'caption',visual:{kind:'photo',key:'201',width:1024,height:576}}),
      row(2,'',{out:true,sender:account.name,visual:guestSticker('312').item.visual}),
      row(3,'',{out:true,sender:account.name,poll:{id:'601',question:{ru:'Когда удобнее встретиться?',en:'When should we meet?',fr:'À quelle heure se retrouver ?'}[lang],
        choices:['10:00','14:00'].map((text,i)=>({key:String(i),text,chosen:false,votes:0,percent:0})),total:0,voted:false}}),
      row(4,'',{out:true,sender:account.name,attachment:sampleDocument}),
      row(5,'',{out:true,sender:account.name,attachment:{kind:'music',name:'Workshop handoff',performer:'Studio North',duration:7,playback:{kind:'audio',key:'203'}}}),
      row(6,'',{out:true,sender:account.name,visual:{kind:'round',key:'204',width:144,height:144},audio:{kind:'round',key:'204',duration:7}}),
      row(7,'',{out:true,sender:account.name,attachment:samplePlan}),
      row(8,'East entrance',{out:true,sender:account.name,attachment:{kind:'place',name:'Studio North',address:'East entrance',point:'48.86, 2.35'}}),
      row(9,'',{out:true,sender:account.name,attachment:{kind:'contact',name:'Studio desk',phone:'+1 202 555 0148'}}),
      row(10,'Orbit',{out:true,sender:account.name,pinned:true,visual:guestGifVisual('102')}),
      row(11,'https://studio.example/guide',{out:true,sender:account.name,entities:[{className:'MessageEntityUrl',offset:0,length:'https://studio.example/guide'.length}]}),
      row(12,'Wave',{out:true,sender:account.name,visual:guestGifVisual('103')}),
      row(13,'Workshop · lobby',{out:true,sender:account.name,albumId:'studio-lookbook',captionAbove:true,editKind:'caption',visual:{kind:'photo',key:'201',width:1024,height:576}}),
      row(14,'',{out:true,sender:account.name,albumId:'studio-lookbook',visual:{kind:'photo',key:'206'}}),
      row(15,'Workshop registration closes Friday at noon.',{out:true,sender:account.name,forwardName:channel.name,forwardPeer:channel.id,
        forwardAction:'post',originalId:3,savedSource:channel.id,savedOrigin:true,asTags:true,reactions:[{key:'⭐',label:'⭐',chosen:true,count:1}]}),
    ]],
    [workshopBot.id,[row(1,'',workshopMessage(lang,'start'))]]
  ]);
  const chats=[group,channel,{...writable,...workshopBot,canSticker:true},saved,designer,helper,forum,community,service,archive],entry=(id,topic)=>({row:chats.find(c=>c.id===id),topic});
  const session={ownerId:owner,account,authorized:()=>({}),getBot:entry};
  const config={listId:'main',name:'Projects',enabled:false,time:'09:00',zone:'UTC',revision:1,
    chats:[group,channel].map(c=>({id:c.id,title:c.name}))};
  const lists=new Map([['main',config]]);
  const getList=(_,id='main')=>lists.get(id);
  const digest={visible:getList,state:getList,peers:(owner,id)=>getList(owner,id).chats};
  const counters=(_,peers)=>peers.map(p=>({...p,unread:entry(p.id).row.unread || 0,marked:!!entry(p.id).row.unreadMark,mentions:entry(p.id).row.mentions || 0,reactions:entry(p.id).row.unreadReactions || 0,kind:entry(p.id).row.kind}));
  function sourceFor({entry}){
    const chat=entry.row;
    return {restriction:async()=>null,authorize:async()=>true,read:async before=>({
      messages:(messages.get(chat.id) || []).filter(m=>(!entry.topic || m.topicId===entry.topic) && (!before || m.id<before)).toReversed()
        .map(m=>({id:m.id,date:m.date,text:m.text,replyId:m.replyId,author:m.out?owner:'studio',
          publishedAsChannel:chat.kind==='channel',audio:m.audio && {text:m.transcript || ''}})),more:false
    })};
  }
  const cursors=new Map(chats.map(c=>[c.id,messages.get(c.id).at(-1)?.id || 0]));
  function nextId(chatId){
    const id=cursors.get(chatId)+1;
    cursors.set(chatId,id);return id;
  }
  return {instance,notice,nextId,article,topics,assistant:guestAssistantState(),stickers:stickerState(),assets:new Map(),scheduled:new Map(),tagTitles:new Map([['⭐',{en:'Workshop',ru:'Мастерская',fr:'Atelier'}[lang]]]),gifIds:new Set(guestGifFiles.keys()),account,session,chats,messages,entry,lists,digest,counters,sourceFor,drafts:new Map(),clips:new Map(),sent:new Map(),revision:1};
}
