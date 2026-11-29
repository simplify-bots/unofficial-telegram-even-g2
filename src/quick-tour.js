import {t} from './i18n.js';

const sections=['welcome','chats','read','actions','compose','menu'];
const teams=['Команда проекта','Планы на выходные'];
const messages=['Во сколько удобно?','Встретимся в десять?','Да, до встречи!'];
const seenAccounts=new Set();
const seenKey=owner=>'even-quick-tour:'+owner;

export function hasSeenQuickTour(owner){
  if(seenAccounts.has(owner))return true;
  try{return localStorage.getItem(seenKey(owner))==='seen';}catch{return false;}
}
export function rememberQuickTour(owner){
  seenAccounts.add(owner);
  try{localStorage.setItem(seenKey(owner),'seen');}catch{/* Keep the choice for this session. */}
}

export const startQuickTour=(replay=false)=>({step:0,detail:'',team:0,offset:1,message:1,reaction:'',replay});
const control=(key,label,icon)=>({action:'tourControl',value:key,label:t(label),icon});
const toolDescriptions={
  profile:'В профиле чата находятся общие фотографии, файлы, ссылки и голосовые.',
  search:'Найди слово или фразу в этом чате и перейди к исходному сообщению.',
  pins:'Посмотри все закрепы и перейди к нужному сообщению.',
  catchUp:'Выбери период и подтверди анализ, чтобы получить AI-выжимку одного чата.',
  alerts:'Здесь можно выключить уведомления чата на время и снова включить их.',
  digest:'Собери несколько чатов по теме и запроси общий дайджест.',
};

export function quickTourModel(view){
  const {step,detail}=view,section=sections[step];
  const team=t(teams[view.team]),message=t(messages[view.message]);
  let heading,hint,hold,focus,scene=section;
  const samples=[];
  switch(section){
    case 'welcome':
      heading='Освой управление очками';
      hint='Попробуй на учебном чате. Свайп меняет выделение, касание выбирает. Повторить можно из меню → Обучение.';
      break;
    case 'chats':
      heading='Открой чат';
      hint='Проведи пальцем вдоль дужки, чтобы выбрать чат. На кольце R1 листай вверх или вниз. Коснись, чтобы открыть.';
      samples.push(...teams.map((name,i)=>control('chat'+i,name,'bots')));
      break;
    case 'read':
      heading=detail?'Выбери сообщение целиком':'От чтения к выбору';
      hint=detail?'Свайп выбирает соседнюю реплику. Удерживай выделенную, чтобы открыть действия.':
        'При чтении свайп прокручивает чат. Коснись один раз, чтобы выделить сообщение.';
      if(detail){hold='message';samples.push(...messages.slice(view.offset,view.offset+2).map((msg,i)=>control('message'+(view.offset+i),msg)));}
      else {hold='select';samples.push(control('select','Выделить сообщение'));}
      if(detail)focus='message'+view.message;
      break;
    case 'actions':
      heading='Действия с сообщением';
      if(detail==='sheet'){
        scene='sheet';hint='Попробуй ответ или реакцию. Двойное касание закроет эту панель и вернёт к сообщению.';
        samples.push(control('reply','Ответить','replyMessage'),control('react','Реакции','reactionPicker'));
      }else if(detail==='emoji'){
        scene='emoji';hint='Выбери реакцию для учебного сообщения. Двойное касание возвращает к действиям.';
        samples.push(control('like','👍'),control('heart','❤️'));
      }else{
        hold='context';
        hint=view.reaction?'Реакция появилась под учебным сообщением. Удерживай его для действий или переходи дальше.':
          'Удерживай выделенное сообщение для ответа или реакции. У голосового короткое касание открывает расшифровку и проигрывание.';
        samples.push(control('context',messages[view.message]));
      }
      break;
    case 'compose':
      heading='Текст или голос';
      if(!detail){
        hint='При чтении, пока реплика не выделена, удерживай палец. Выделение перейдёт в строку сообщения.';
        hold='bar';samples.push(control('bar','Перейти к строке ввода'));
      }else{
        hint=detail==='reply'?'В черновике ответа видно исходное сообщение. В чате можно набрать или надиктовать ответ.':
          detail==='write'?'В редакторе можно набрать или надиктовать черновик. Двойное касание вернёт к чтению.':
          detail==='voice'?'Микрофон записывает голосовое. Останови запись, затем выбери «Отправить» или «Отменить».':
          'Свайпом выбери ввод текста, микрофон или меню «…». Коснись, чтобы попробовать.';
        samples.push(control('write','Написать…'),control('voice','Записать голос','voiceReply'),control('more','Меню чата'));
        focus=['write','voice'].includes(detail)?detail:'write';
      }
      break;
    case 'menu':
      heading='Что есть в меню чата';
      hint=toolDescriptions[detail] || 'На G2 с прошивкой 2.2.9+ коснись дужки дважды и удержи второе касание секунду. Выбери «Меню чата», затем раздел.';
      samples.push(control('profile','Профиль','profile'),control('search','Поиск','historySearch'),control('pins','Закреплённые','pins'),
        control('catchUp','Кратко','catchUp'),control('alerts','Уведомления','notifications'),control('digest','Дайджесты','digest'));
      focus=detail || 'profile';
      break;
  }
  const actions=[control('skip','Пропустить'),...samples];
  if(step)actions.push(control('back','Назад'));
  actions.push(control('next',!step?'Начать обучение':step===sections.length-1?'Завершить обучение':'Дальше'));
  return {title:t('Обучение'),subtitle:t(heading),body:t(hint),actions,tour:{
    section,scene,step,total:sections.length-1,detail,team,message,reaction:view.reaction,hold,replay:view.replay,
    focus:focus || samples[0]?.value || 'next',offset:view.offset,messages:messages.slice(view.offset,view.offset+2).map(t),
  }};
}

// Training controls only update this local scene. They never dispatch Telegram actions.
export function moveQuickTour(view,key){
  if(key==='skip')return null;
  const at=(step,detail='')=>({...view,step,detail});
  if(key==='menu')return at(5);
  if(key==='back'){
    if(view.detail==='emoji')return at(view.step,'sheet');
    if(view.detail)return at(view.step);
    return view.step?at(view.step-1):null;
  }
  if(key==='next')return view.step+1<sections.length?at(view.step+1):null;
  switch(sections[view.step]){
    case 'chats':
      if(key==='chat0' || key==='chat1')return {...at(2),team:key==='chat0'?0:1};
      break;
    case 'read':
      if(key==='older' || key==='newer')return {...view,offset:key==='older'?0:1};
      if(key==='bar')return at(4,'bar');
      if(key==='select')return {...at(2,'selected'),message:view.offset};
      if(['message0','message1','message2'].includes(key))return {...at(3,'sheet'),message:Number(key.at(-1)),reaction:''};
      break;
    case 'actions':
      if(key==='context')return at(3,'sheet');
      if(key==='reply')return at(4,'reply');
      if(key==='react')return at(3,'emoji');
      if(key==='like' || key==='heart')return {...at(3),reaction:key==='like'?'👍':'❤️'};
      break;
    case 'compose':
      if(key==='more')return at(5);
      if(['bar','write','voice'].includes(key))return at(4,key);
      break;
    case 'menu':
      if(Object.hasOwn(toolDescriptions,key))return at(5,key);
      break;
  }
  return view;
}
