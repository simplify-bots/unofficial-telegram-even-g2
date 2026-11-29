import {assistantUsername} from './assistant-identity.js';
import {t} from './i18n.js';

const messages={
  hint:'От 5 до 32 символов. Начни с латинской буквы и закончи на bot. Можно использовать цифры и подчёркивания.',
  checking:'Проверяем в Telegram…',
  available:'Это имя свободно.',
  occupied:'Это имя уже занято. Попробуй другое.',
  invalid:'Telegram не принимает это имя. Попробуй другое.',
  unavailable:'Это имя недоступно. Попробуй другое.',
  offline:'Сейчас проверить не удалось. Проверим при создании.'
};

export function usernameFeedback(input,hint,api) {
  let scope='',timer,request,value,status='hint',retryAt=0;
  function render(next) {
    status=next;
    hint.textContent=t(messages[next]);
    hint.dataset.status=next;
    input.setAttribute('aria-invalid',String(['invalid','occupied','unavailable'].includes(next)));
  }
  function refresh() {
    clearTimeout(timer);
    request?.abort();
    const username=assistantUsername(input.value);
    value=input.value;
    if(!scope || !username)return render('hint');
    if(Date.now()<retryAt)return render('offline');
    const control=new AbortController();
    request=control;
    render('checking');
    timer=setTimeout(async()=>{
      try {
        const result=await api('/api/assistant/username',{username},{signal:control.signal});
        if(!control.signal.aborted)render(['available','occupied','invalid','unavailable'].includes(result?.availability)?result.availability:'offline');
      } catch(error) {
        if(control.signal.aborted)return;
        if(error.status===429)retryAt=Date.now()+(error.retryAfterMs || 60000);
        render('offline');
      }
    },200);
  }
  input.addEventListener('input',refresh);
  return next=>{
    if(next!==scope){
      scope=next;retryAt=0;refresh();
    }else if(input.value!==value)refresh();
    else render(status);
  };
}
