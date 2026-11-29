import {t} from './i18n.js';

const action=(label,action,value,disabled=false)=>({label,action,value,disabled});
const preview=m=>m?[m.kind && t(m.kind),m.text].filter(Boolean).join(' · '):'';

export function businessModel(view,peer,busy){
  const back=action(t('← Назад'),'back');
  if(view.name==='businessReplies'){
    const choices=view.shortcuts.map(s=>{
      const label='/'+s.name,detail={id:s.id,name:label,preview:preview(s.latest),icon:'/',dateLabel:String(s.count)};
      return {...action(label,'businessReview',s.id),detail,description:[label,detail.preview].filter(Boolean).join(' · ')};
    });
    return {title:t('Шаблоны Telegram'),subtitle:peer.name,forum:peer,headerAction:t('Обновить'),
      emptyLabel:t('Нет быстрых ответов в Telegram Business'),actions:[back,action(t('Обновить'),'businessReplies'),...choices]};
  }
  const send=action(t('Отправить')+' · '+view.messages.length,'businessSend',undefined,busy);
  const entries=view.messages.map((m,i)=>{
    const text=preview(m) || t('Вложение');
    return {...action(text,'businessRead',text),detail:{id:m.id,name:text,preview:m.kind && m.text?t(m.kind):'',icon:String(i+1)}};
  });
  return {title:'/'+view.nameOfReply,subtitle:t('Кому')+' · '+peer.name,forum:peer,headerAction:send.label,
    actions:[back,send,...(view.insert?[action(t('Вставить в черновик'),'businessInsert',view.insert)]:[]),...entries]};
}
