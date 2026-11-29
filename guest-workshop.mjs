import {readFile} from 'node:fs/promises';
import {WebReader} from './web-reader.mjs';
import {AppError} from './telegram.mjs';

export const workshopBot={id:'85',kind:'bot',name:'Studio Desk Bot',username:'studio_desk_bot',mainApp:true,canSend:true,canVoice:false,canGif:false};
const workshopUrl='https://studio.example/workshop';
export const guideUrl='https://studio.example/guide';
const workshopFiles=new URL('./guest-media/',import.meta.url);
const modelUrl=new URL('/paper-pavilion.jpg',workshopUrl).href;
const slots=['10:00','14:00'];
const copy={
  ru:{welcome:'Я бот мастерской Studio North. Покажу расписание и пришлю учебный билет.',schedule:'Расписание',ticket:'Мой билет',open:'Выбрать время',
    times:'В субботу два занятия по макетированию: в 10:00 и 14:00. Выбери время в мини-приложении.',empty:'У тебя пока нет билета. Выбери занятие в мини-приложении.',
    receipt:'Твой учебный билет на мастерскую',saturday:'Суббота',title:'Мастерская макетов',project:'Собери павильон из бумаги.',model:'Бумажный павильон со складчатой крышей',when:'Начало занятия',book:'Получить билет',retry:'Попробуй ещё раз'},
  en:{welcome:'I’m the Studio North workshop bot. I can show you the schedule and send you a demo ticket.',schedule:'Schedule',ticket:'My ticket',open:'Choose a time',
    times:'There are two model-making workshops on Saturday, at 10:00 and 14:00. Choose a time in the Mini App.',empty:'You don’t have a ticket yet. Choose a workshop in the Mini App.',
    receipt:'Your demo workshop ticket',saturday:'Saturday',title:'Model-making workshop',project:'Build a folded-paper pavilion.',model:'Paper pavilion with a folded roof',when:'Session time',book:'Get my ticket',retry:'Try again'},
  fr:{welcome:'Bienvenue à l’atelier Studio North. Je peux afficher les horaires et t’envoyer un billet de démonstration.',schedule:'Horaires',ticket:'Mon billet',open:'Choisir un horaire',
    times:'Deux ateliers de maquettes sont prévus samedi, à 10:00 et à 14:00. Choisis un horaire dans la mini-app.',empty:'Tu n’as pas encore de billet. Choisis un atelier dans la mini-app.',
    receipt:'Ton billet de démonstration',saturday:'Samedi',title:'Atelier de maquettes',project:'Fabrique un pavillon en papier.',model:'Pavillon en papier au toit plié',when:'Horaire de l’atelier',book:'Recevoir mon billet',retry:'Réessayer'},
};

export function workshopLanguage(header=''){
  const lang=header.toLowerCase().split(/[-,;]/)[0];
  return Object.hasOwn(copy,lang)?lang:'en';
}
export function workshopProfile(lang){
  const c=copy[lang];
  return {about:c.welcome,commands:[{command:'keyboard',description:{ru:'Показать кнопки для ответа',en:'Show reply keyboard',fr:'Afficher le clavier de réponse'}[lang]},{command:'schedule',description:c.schedule},{command:'ticket',description:c.ticket}]};
}
export function workshopMessage(lang,action,slot){
  const c=copy[lang],buttons=[
    [{row:0,column:0,id:'schedule',kind:'callback',text:c.schedule},{row:0,column:1,id:'ticket',kind:'callback',text:c.ticket}],
    [{row:1,column:0,id:'workshop',kind:'mini',text:c.open}],
  ];
  if(action==='keyboard'){
    return {text:c.welcome,sender:workshopBot.name,keyboard:'reply',persistent:true,buttons:[[
      {row:0,column:0,id:'schedule',kind:'reply',text:c.schedule},{row:0,column:1,id:'ticket',kind:'reply',text:c.ticket}]]};
  }
  const text=action==='schedule'?c.times:action==='ticket'?(slot?[c.receipt,c.saturday+' · '+slot].join('\n'):c.empty):c.welcome;
  return {text,sender:workshopBot.name,keyboard:'inline',buttons};
}
export function appendWorkshopReply(w,lang,action){
  const rows=w.messages.get(workshopBot.id);
  if(rows.length>=100)throw new AppError(409,'Сбрось учебные чаты, чтобы освободить место.');
  rows.push({id:w.nextId(workshopBot.id),date:Math.floor(Date.now()/1000),out:false,entities:[],canReact:true,
    ...workshopMessage(lang,action,w.workshopSlot)});
  w.revision++;
}

async function workshopPage(lang,slot){
  const template=await readFile(new URL('workshop.html',workshopFiles),'utf8');
  const labels={lang,...copy[lang]};
  const choices=slots.map(time=>
    `<button type="button" data-slot="${time}" aria-pressed="${time===slot}">${time}</button>`
  ).join('');
  return template.replace(/{{(\w+)}}/g,(_,key)=>key==='choices'?choices:
    labels[key].replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'));
}

// The guest Mini App is bundled. The regular glasses browser handles every gesture and frame.
export async function openGuestWorkshop(w,lang,visitors,url=workshopUrl){
  if(w.openingWorkshop){
    const opened=await w.openingWorkshop;
    if(w.readerUrl===url)return opened;
  }
  if(w.reader?.page && !w.reader.page.isClosed()){
    if(w.readerUrl===url)return {web:await w.reader.frame()};
    const previous=w.reader;w.reader=null;await previous.close();
  }
  const used=[...visitors.values()].filter(v=>v.openingWorkshop || v.reader?.page && !v.reader.page.isClosed()).length;
  if(used>=3)throw new AppError(429,'Учебная мастерская занята. Попробуй через минуту.');
  const reader=new WebReader();
  w.reader=reader;w.readerUrl=url;
  let issuedSlot;
  async function serve(route){
    const req=route.request();
    if(req.url()===guideUrl && req.method()==='GET'){
      const title={ru:'Памятка гостю мастерской',en:'Workshop visitor guide',fr:'Guide de visite de l’atelier'}[lang];
      const steps={
        ru:['Вход · Собираемся у восточного входа за десять минут до начала.', 'Расписание · В субботу доступны занятия в 10:00 и 14:00.', 'Материалы · Возьми чертёж. Картон и инструменты выдадут в мастерской.', 'Билет · Выбери время у Studio Desk Bot. Билет появится в учебном чате.'],
        en:['Arrival · Meet at the east entrance ten minutes before the session.', 'Times · Saturday sessions start at 10:00 and 14:00.', 'Materials · Bring the drawing. The studio supplies card and tools.', 'Ticket · Choose a time with Studio Desk Bot to get your ticket in the chat.'],
        fr:['Accueil · Rendez-vous à l’entrée est dix minutes avant le début.', 'Horaires · Les séances du samedi commencent à 10 h et à 14 h.', 'Matériel · Apporte le plan. Le carton et les outils sont fournis.', 'Billet · Choisis une séance avec Studio Desk Bot pour recevoir ton billet dans le chat.'],
      }[lang];
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html lang="'+lang+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title><style>body{font:20px/1.55 system-ui;margin:1em auto;padding:0 1em;max-width:34em}section{margin:2em 0}</style><main><h1>'+title+'</h1>'+steps.map(s=>{const [h,p]=s.split(' · ');return '<section><h2>'+h+'</h2><p>'+p+'</p></section>';}).join('')+'</main></html>'});
    }
    if(req.url()===workshopUrl && req.method()==='GET')return route.fulfill({contentType:'text/html; charset=utf-8',body:await workshopPage(lang,w.workshopSlot || slots[0])});
    if(req.url()===modelUrl && req.method()==='GET')return route.fulfill({contentType:'image/jpeg',body:await readFile(new URL('paper-pavilion.jpg',workshopFiles))});
    if(req.url()===new URL('/ticket',workshopUrl).href && req.method()==='POST' && slots.includes(req.postData()) && w.reader===reader){
      if(issuedSlot===req.postData())return route.fulfill({status:204});
      const rows=w.messages.get(workshopBot.id);
      if(rows.length>=100)return route.fulfill({status:409});
      w.workshopSlot=req.postData();
      appendWorkshopReply(w,lang,'ticket');
      issuedSlot=w.workshopSlot;
      return route.fulfill({status:204});
    }
    return route.abort();
  }
  w.openingWorkshop=reader.open(url,{mini:url===workshopUrl,localRoute:serve}).then(web=>({web}));
  try{return await w.openingWorkshop;}
  finally{w.openingWorkshop=null;}
}
