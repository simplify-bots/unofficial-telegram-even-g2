import {language,t} from './i18n.js';

const item=(label,action,value,disabled=false)=>({label,action,value,disabled});
export function timePreset(preset,now=new Date()){
  const date=new Date(now);
  if(preset==='tomorrow'){
    date.setDate(date.getDate()+1);
    date.setHours(9,0,0,0);
  }else{
    date.setTime(date.getTime()+3600000);
    date.setSeconds(0,0);
  }
  return Math.floor(date.getTime()/1000);
}

export function adjustTime(seconds,field,delta){
  const date=new Date(seconds*1000);
  if(field==='day')date.setDate(date.getDate()+delta);
  else date.setTime(date.getTime()+delta*60000);
  return Math.floor(date.getTime()/1000);
}

function stamp(seconds,options){
  return new Intl.DateTimeFormat(language(),options).format(seconds*1000);
}

export function deliveryStamp(seconds){
  if(seconds===2147483646)return t('Когда будет в сети');
  return stamp(seconds,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
}

export function scheduledView(view,peer,topic,busy){
  const back=item(t('← Назад'),'back');
  if(view.name==='scheduled'){
    const items=view.messages.map(message=>{
      const name=deliveryStamp(message.date),preview=message.text || t('Вложение');
      const detail={id:message.id,name,preview,icon:'◷',message};
      return {...item(name+' · '+preview,'scheduledDetails',detail),detail};
    });
    return {title:t('Отложенные'),forum:peer,subtitle:topic?.name || peer.name,
      headerAction:t('Обновить'),emptyLabel:t(view.loading?'Загружаем очередь…':view.error?'Не удалось загрузить очередь':'Нет отложенных сообщений'),
      actions:[back,item(t('Обновить'),'refreshScheduled'),...items]};
  }
  if(view.name==='scheduledDetails'){
    const message=view.message;
    const rows=message.canChange?[[item(t('Отправить сейчас'),'confirmScheduled','now',busy),
      item(t('Изменить время'),'pickDelivery',undefined,busy)],[item(t('Отменить отправку'),'confirmScheduled','cancel',busy),back]]:[[back]];
    if(message.text.length>70 || message.text.includes('\n'))rows.unshift([item(t('Прочитать целиком'),'readScheduled')]);
    return {title:deliveryStamp(message.date),body:message.text || t('Вложение'),rows,actions:rows.flat()};
  }
  if(view.name==='confirmScheduled'){
    const send=view.operation==='now';
    const rows=[[back,item(t(send?'Отправить сейчас':'Отменить отправку'),'changeScheduled',view.operation,busy)]];
    return {title:t(send?'Отправить сейчас?':'Отменить отправку?'),body:view.message.text || t('Вложение'),rows,actions:rows.flat()};
  }
  if(view.name!=='moveScheduled' && !(view.name==='editor' && view.section==='deliveryTime'))return null;
  const seconds=view.deliveryDate,date=new Date(seconds*1000),now=Date.now()/1000;
  const day=stamp(seconds,{weekday:'short',day:'numeric',month:'short',year:'numeric'});
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const actions=[
    item('‹ '+t('День'),'shiftDay',-1),item(t('День')+' ›','shiftDay',1),
    item('−1 '+t('ч'),'shiftTime',-60),item('+1 '+t('ч'),'shiftTime',60),
    ...[-10,-1,1,10].map(delta=>item((delta>0?'+':'−')+Math.abs(delta),'shiftTime',delta)),
    back,item(t(view.name==='moveScheduled'?'Сохранить':'Запланировать'),'confirmDelivery',undefined,seconds<now+30 || seconds>now+365*86400),
  ];
  return {title:t('Время отправки'),clockEditor:{hour:String(date.getHours()).padStart(2,'0'),
    minute:String(date.getMinutes()).padStart(2,'0'),day,zone},actions:busy?actions.map(a=>({...a,disabled:true})):actions};
}
