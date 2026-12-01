import QRCode from 'qrcode';
import {t} from './i18n.js';

export function bindLocalPreview({auth,errorBox,api,applySession}){
  const block=document.createElement('section');
  const start=document.createElement('button');
  start.type='button';start.className='text-button';start.textContent=t('Войти по QR-коду');
  const notice=document.createElement('p');
  notice.textContent=t('Локальный вход. Номер, код, пароль и сессия остаются между этим браузером и Telegram.');
  const dialog=document.createElement('dialog');
  const title=document.createElement('p');
  title.textContent=t('В Telegram на телефоне открой «Настройки → Устройства → Подключить устройство» и отсканируй код.');
  const canvas=document.createElement('canvas');
  canvas.setAttribute('aria-label',t('QR-код входа в Telegram'));
  const status=document.createElement('p');
  status.setAttribute('aria-live','polite');
  const passwordForm=document.createElement('form');
  const label=document.createElement('label');
  label.textContent=t('Облачный пароль Telegram');
  const password=document.createElement('input');
  password.type='password';password.required=true;password.autocomplete='current-password';
  label.append(password);
  const submit=document.createElement('button');
  submit.type='submit';submit.textContent=t('Подтвердить пароль');
  passwordForm.append(label,submit);
  passwordForm.hidden=true;
  const close=document.createElement('button');
  close.type='button';close.textContent=t('Отменить');
  close.onclick=()=>dialog.close();
  dialog.append(title,canvas,status,passwordForm,close);
  block.append(notice,start);
  auth.append(block);
  document.body.append(dialog);

  start.onclick=async ()=>{
    const id=auth.elements.apiId,hash=auth.elements.apiHash;
    if(!id.reportValidity() || !hash.reportValidity())return;
    if(!id.value || !hash.value){
      errorBox.textContent=t('Заполни API ID и API Hash.');
      errorBox.hidden=false;
      return;
    }
    errorBox.hidden=true;
    const controller=new AbortController();
    const controls=[...auth.elements];
    for(const element of controls)element.disabled=true;
    dialog.addEventListener('close',()=>controller.abort(),{once:true});
    canvas.hidden=true;passwordForm.hidden=true;status.textContent=t('Подключаемся напрямую к Telegram…');
    dialog.showModal();
    try{
      const local=await api;
      await local.session.signInWithQr({apiId:id.value,apiHash:hash.value},{
        signal:controller.signal,
        show:async (link)=>{
          if(controller.signal.aborted)return;
          await QRCode.toCanvas(canvas,link,{width:224,margin:4,errorCorrectionLevel:'M'});
          canvas.hidden=false;status.textContent=t('Готово к сканированию.');
        },
        password:()=>new Promise((resolve,reject)=>{
          passwordForm.hidden=false;password.focus();
          status.textContent=t('Telegram запросил двухэтапную проверку.');
          const abort=()=>{passwordForm.onsubmit=null;password.value='';reject(controller.signal.reason);};
          controller.signal.addEventListener('abort',abort,{once:true});
          passwordForm.onsubmit=event=>{
            event.preventDefault();
            controller.signal.removeEventListener('abort',abort);
            const value=password.value;
            password.value='';passwordForm.hidden=true;passwordForm.onsubmit=null;
            resolve(value);
          };
        }),
      });
      applySession(local.visibleState());
      auth.reset();
    }catch(error){
      if(!controller.signal.aborted){
        errorBox.textContent=error.errorMessage?t('Telegram не подтвердил вход. Проверь реквизиты или попробуй вход по номеру.'):error.message;
        errorBox.hidden=false;
      }
    }finally{
      canvas.width=0;canvas.height=0;
      password.value='';passwordForm.hidden=true;
      if(dialog.open)dialog.close();
      for(const element of controls)element.disabled=false;
    }
  };
}
