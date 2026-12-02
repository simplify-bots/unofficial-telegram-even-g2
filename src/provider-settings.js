import {language,t} from './i18n.js';
import {openRouterMode} from './device-summary-relay.js';

const deviceKeyPrefix = 'even-deepgram-device-v1:';
export function deviceDeepgram(owner) {
  if (!owner) return null;
  const raw = localStorage.getItem(deviceKeyPrefix + owner);
  if (!raw) return null;
  const data = JSON.parse(raw);
  if (!data || typeof data.active !== 'boolean' || typeof data.key !== 'string' || !['off','always','fallback'].includes(data.mode)) {
    throw Error('Не удалось прочитать личные настройки на телефоне.');
  }
  return data;
}

const providers={
  deepgram:{
    name:'Deepgram',description:'Голосовые, видеокружки и диктовка.',
    signup:'https://console.deepgram.com/signup',keys:'https://console.deepgram.com/',
    guide:'https://developers.deepgram.com/docs/create-additional-api-keys'
  },
  openrouter:{
    name:'OpenRouter',description:'Выжимки чатов, дайджесты и ответы личного бота.',
    signup:'https://openrouter.ai/sign-up',keys:'https://openrouter.ai/keys',
    guide:'https://openrouter.ai/docs/api/reference/authentication'
  }
};

function audioTime(seconds){
  const format=(amount,unit)=>new Intl.NumberFormat(language(),{style:'unit',unit,unitDisplay:'short'}).format(amount);
  const minutes=Math.floor(seconds/60),rest=seconds%60;
  return [minutes && format(minutes,'minute'),(rest || !minutes) && format(rest,'second')].filter(Boolean).join(' ');
}

export function providerSettings(root,api,onMode,guest=false,localPreview=false){
  const find=selector=>root.querySelector(selector);
  const form=find('form'),fields=find('fieldset'),status=find('.provider-status'),permissions=find('.recording-permissions');
  const {mode,source,key}=form.elements;
  const deviceOption = new Option('', 'device');
  deviceOption.dataset.copy='Ключ на телефоне';
  const keyHint = find('.personal-key > small');
  const serverKeyHint = keyHint.dataset.copy;
  const deviceKeyHint = localPreview?'Диктовка и расшифровка своих записей идут напрямую в Deepgram. Для остальных записей используется Telegram.':
    'Ключ и запись идут напрямую в Deepgram. Настройка действует для диктовки с очков.';
  const appSummaryHint='С ключом приложения подтверждённая сводка передаётся в OpenRouter через наш сервер.';
  const deviceSupported = () => !guest && (service==='deepgram' || localPreview);
  const optionalSources=[...source.options];
  const routerStorageKey=()=> 'even-openrouter-device-v1:'+owner;
  const deviceSettings = () => !deviceSupported() || !owner ? null
    : service==='deepgram' ? deviceDeepgram(owner) : {active:localStorage.getItem(openRouterMode(owner))!=='app',
      key:localStorage.getItem(routerStorageKey()) || ''};
  const allowance=find('.demo-allowance');
  let owner=null,service='deepgram',model=null,busy=false,version=0,notice='';
  let usageTimer;
  const selected=()=>model?.[service];

  function showNotice(text,error=false){
    notice=text;status.textContent=t(text);status.classList.toggle('error',error);
  }
  function showRecordings(){
    const list=permissions.querySelector('ul');
    list.replaceChildren();
    for(const r of model?.recordings || []){
      const item=document.createElement('li'),name=document.createElement('strong'),detail=document.createElement('small');
      const choice=document.createElement('button');
      name.textContent=r.peer;
      const time=new Intl.DateTimeFormat(language(),{dateStyle:'short',timeStyle:'short'}).format(r.sent*1000);
      const length=Math.floor(r.duration/60)+':'+String(r.duration%60).padStart(2,'0');
      const kind=r.kind==='round'?'Видеокружок':'Голосовое сообщение';
      detail.textContent=[t(r.received?'Получено':'Отправлено'),t(kind),length,time].join(' · ');
      choice.type='button';choice.className='text-button';
      choice.textContent=t(r.mine?'Отозвать разрешение':'Разрешить эту запись');
      choice.disabled=busy || !r.mine && model.deepgram.mode==='off';
      choice.addEventListener('click',()=>void save({action:'permission',id:r.id,allow:!r.mine},false));
      item.append(name,detail);
      if(r.mine){
        const state=document.createElement('small');
        state.textContent=t(r.theirs?'Оба участника разрешили':'Ожидается согласие собеседника');
        item.append(state);
      }
      item.append(choice);list.append(item);
    }
    if(model && !list.children.length){
      const empty=document.createElement('li');empty.textContent=t('Запросов на расшифровку пока нет.');list.append(empty);
    }
  }
  function showAllowance(){
    const usage=model?.usage;
    allowance.hidden=!usage;
    if(!usage)return;
    const audio=service==='deepgram';
    const meter=(bucket,label,format=String)=>t(label)+' '+format(usage[bucket].remaining)+' / '+format(usage[bucket].limit);
    const lines=audio?[meter('dictation','Диктовка',audioTime),meter('transcription','Расшифровка',audioTime)]:[meter('summaries','Сводки')];
    if(!audio)lines.push(meter('openrouter','Ответы бота'));
    find('.allowance-label').textContent=['personal','device'].includes(source.value)?t('Свой ключ · без дневного лимита демо'):lines.join(' · ');
    find('.allowance-terms').textContent=guest?t('Лимиты ключа приложения обновляются в 00:00 UTC.'):t(audio?
      'Остатки на сегодня. Диктовка и голосовые вопросы расходуют минуты диктовки. Расшифровка записей расходует отдельные минуты Deepgram. Сброс в 00:00 UTC.':
      'Один запуск сводки расходует одну единицу. Части дайджеста и автоматические повторы входят в этот запуск. У личного бота отдельный лимит на ответы. Сброс в 00:00 UTC.');
    find('.allowance-roadmap').textContent=t(audio?'В будущем планируем добавить выбор другого сервиса распознавания речи.':
      'В будущем планируем добавить выбор модели OpenRouter и других ИИ-провайдеров.');
  }
  function render(){
    const info=providers[service],isDeepgram=service==='deepgram',onDevice=source.value==='device';
    const hasKey=onDevice ? Boolean(deviceSettings()?.key) : Boolean(selected()?.hasKey);
    const personal=onDevice || source.value==='personal';
    for(const b of root.querySelectorAll('[data-service]')){
      b.setAttribute('aria-pressed',String(b.dataset.service===service));b.disabled=busy;
    }
    find('.provider-intro').textContent=t(info.description);
    showAllowance();
    find('[data-mode]').hidden=guest || !isDeepgram;
    const hint=find('.mode-hint');hint.hidden=guest || !isDeepgram;
    hint.textContent=t(mode.value==='off'?'Диктовка выключится, разрешения на записи будут отозваны. Записывать голосовые можно.':
      'Для диктовки и голосовых вопросов личному ассистенту используется Deepgram.');
    find('.personal-key').hidden=!personal;
    key.disabled=!personal;
    key.required=personal && !hasKey;
    keyHint.dataset.copy=onDevice?(isDeepgram?deviceKeyHint:'Ключ хранится в браузере. Подтверждённая сводка отправляется напрямую в OpenRouter.'):serverKeyHint;
    keyHint.textContent=t(keyHint.dataset.copy);
    const routing=find('.device-summary-route');
    routing.hidden=!localPreview || isDeepgram || source.value!=='app';
    routing.textContent=t(appSummaryHint);
    key.placeholder=hasKey?t('Ключ сохранён · ввести новый'):t('Вставь API-ключ');
    find('.key-label').textContent=t('API-ключ '+info.name);
    find('.remove-key').hidden=!hasKey;
    find('.remove-key').textContent=t(guest?'Удалить ключ и вернуться к ключу приложения':'Удалить сохранённый ключ');
    find('.guest-key-note').hidden=!guest;
    for(const link of root.querySelectorAll('[data-link]'))link.href=info[link.dataset.link];
    permissions.hidden=guest || localPreview || !isDeepgram || !model;
    fields.disabled=busy || !model;
    find('.refresh-permissions').disabled=busy;
    status.textContent=t(notice);
    showRecordings();
  }
  function fill(){
    const data=selected();
    const device = deviceSettings();
    if (deviceSupported()) {
      deviceOption.textContent=t(deviceOption.dataset.copy);
      source.add(deviceOption);
    } else deviceOption.remove();
    mode.value=(device?.active && device.mode) || model?.deepgram.mode || 'fallback';
    if(localPreview){
      for(const option of optionalSources)option.remove();
      source.add(optionalSources.find(option=>option.value==='app'),deviceOption);
    }
    source.value=device?.active?'device':data?.source || 'app';
    key.value='';render();
  }
  function accept(data){
    if(data?.owner!==owner || !data.deepgram || !data.openrouter)throw Error(t('Аккаунт изменился. Открой настройки заново.'));
    model=data;
    const device = !guest && deviceDeepgram(owner);
    onMode(device?.active ? device.mode : data.deepgram.mode);
  }
  async function refresh(part='all'){
    if(!owner || !root.open || busy)return;
    const ticket=++version;
    if(part==='all')showNotice('Загрузка…');
    try{
      const data=await api('/api/providers');
      if(ticket!==version)return;
      if(part!=='all' && model){
        if(data.owner!==owner)throw Error(t('Аккаунт изменился. Открой настройки заново.'));
        model.usage=data.usage;showAllowance();
        if(part==='usage')return;
        model.recordings=data.recordings;
      }
      else {accept(data);fill();}
      showNotice('');showRecordings();
    }catch(error){if(ticket===version)showNotice(error.message,true);}
  }
  async function save(change,refill=true){
    if(!model || busy)return;
    const ticket=++version;
    busy=true;showNotice('Сохраняем…');render();
    try{
      if(change.source==='device'){
        const previous=deviceSettings();
        const value=change.clear?'':change.key ?? previous?.key ?? '';
        if(!change.clear && !value)throw Error(t('Вставь API-ключ'));
        if(service==='openrouter'){
          if(value)localStorage.setItem(routerStorageKey(),value);
          else localStorage.removeItem(routerStorageKey());
          localStorage.removeItem(openRouterMode(owner));
        }else{
          localStorage.setItem(deviceKeyPrefix+owner,JSON.stringify({active:true,key:value,mode:change.mode}));
          onMode(change.mode);
        }
        fill();
        showNotice('Сохранено');
        return;
      }
      const data=await api('/api/providers',{...change,owner});
      if(ticket!==version){if(data.owner===owner)onMode(data.deepgram.mode);return;}
      if(refill){
        const previous = change.action==='settings' && deviceSettings();
        if(service==='deepgram' && previous?.active)localStorage.setItem(deviceKeyPrefix+owner,JSON.stringify({...previous,active:false}));
        accept(data);fill();
      }
      else if(data.owner===owner)model.recordings=data.recordings;
      showNotice('Сохранено');
    }catch(error){if(ticket===version)showNotice(error.message,true);}
    finally{if(ticket===version){busy=false;render();}}
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(!selected())return;
    const input={action:'settings',service,source:source.value,revision:selected().revision};
    if(service==='deepgram')input.mode=mode.value;
    if(['personal','device'].includes(source.value) && key.value.trim())input.key=key.value.trim();
    void save(input);
  });
  find('.remove-key').addEventListener('click',()=>{
    const data=selected();
    const onDevice=source.value==='device';
    void save({action:'settings',service,source:onDevice?'device':guest?'app':data.source,revision:data.revision,clear:true,
      ...(service==='deepgram' && {mode:onDevice?mode.value:data.mode})});
  });
  for(const b of root.querySelectorAll('[data-service]'))b.addEventListener('click',()=>{
    if(service===b.dataset.service)return;
    service=b.dataset.service;showNotice('');fill();
  });
  mode.addEventListener('change',()=>{showNotice('');render();});
  source.addEventListener('change',()=>{key.value='';showNotice('');render();});
  find('.refresh-permissions').addEventListener('click',()=>void refresh('permissions'));
  permissions.addEventListener('toggle',()=>{if(permissions.open)void refresh('permissions');});
  const refreshUsage=()=>{if(model && !permissions.open && !document.hidden)void refresh('usage');};
  allowance.addEventListener('toggle',()=>{if(allowance.open)refreshUsage();});
  document.addEventListener('visibilitychange',refreshUsage);
  root.addEventListener('toggle',()=>{
    clearInterval(usageTimer);
    if(root.open){void refresh();usageTimer=setInterval(refreshUsage,60000);}
    else {version++;model=null;busy=false;permissions.open=false;allowance.open=false;showNotice('');fill();}
  });
  return {
    account(next){
      if(next===owner)return;
      owner=next;version++;model=null;busy=false;service='deepgram';
      root.open=false;permissions.open=false;allowance.open=false;showNotice('');fill();
    },
    localize(){
      for(const el of root.querySelectorAll('[data-copy]'))el.textContent=t(el.dataset.copy);
      find('.provider-tabs').setAttribute('aria-label',t('Сервисы'));
      render();
    }
  };
}
