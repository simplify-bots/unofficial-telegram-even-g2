import {tMessageLimit,tPreviewCoverage,tSummaryCoverage} from './i18n.js';
import {digestSkipped,digestStats} from './digest-ui.js';
import {language,t} from './i18n.js';
import {adjustCatchUpMinutes,catchUpDuration,catchUpPresets,defaultSummaryDetail,summaryDetails,validCatchUpMinutes} from './catch-up-ranges.js';

const detailLabels={brief:'Краткая сводка',detailed:'Подробная сводка'};
const detailHints={
  brief:'Главные новости и решения за выбранный период.',
  detailed:'Даты, места, цены и решения из сообщений по каждой теме.',
};

export function catchUpModel(view,scope,chatKind,guest=false){
  const locale=language(),screen=view.screen || 'range',minutes=view.minutes ?? 60;
  const duration=catchUpDuration(minutes,locale);
  const detail=view.detail ?? defaultSummaryDetail;
  const digest=view.digestList,quick=view.quickChat;
  const subtitle=quick?[quick.chat.kind==='saved'?t('Избранное'):quick.chat.name,quick.topic?.name].filter(Boolean).join(' · '):digest?.name || scope;
  const actions=[{action:'back',key:'back',label:t('← Назад')}];
  const panel={screen,minutes,duration,compactDuration:catchUpDuration(minutes,locale,'short'),digest:!!digest,page:view.page || 0};
  let title=t(digest?'Дайджест':'Кратко');
  if(screen==='style'){
    title=t('Формат сводки');
    actions.push(...summaryDetails.map(value=>({action:'catchUpSetDetail',key:value,value,
      label:t(detailLabels[value]),hint:t(detailHints[value]),checked:detail===value})));
    panel.focus=detail;
  }else if(screen==='range'){
    title=t(digest?'Период дайджеста':'Период выжимки');
    actions.push(...catchUpPresets.map(value=>({action:'catchUpSelect',key:'time-'+value,value,label:catchUpDuration(value,locale),selected:value===minutes})),
      {action:'catchUpCustom',key:'custom',label:t('Свой период'),selected:!catchUpPresets.includes(minutes)});
    panel.focus=actions.find(a=>a.selected)?.key;
  }else if(screen==='custom'){
    title=t('Свой период');
    panel.units=[
      {name:t('Дни'),value:Math.floor(minutes/1440),step:1440},
      {name:t('Часы'),value:Math.floor(minutes%1440/60),step:60},
      {name:t('Минуты'),value:minutes%60,step:1},
    ];
    for(const {step} of panel.units){
      for(const sign of [-1,1]){
        const delta=sign*step,caption=sign<0?'−':'+';
        actions.push({action:'catchUpAdjust',key:'step'+delta,value:delta,caption,label:caption+' '+catchUpDuration(step,locale),
          disabled:adjustCatchUpMinutes(minutes,delta)===minutes});
      }
    }
    actions.push({action:'catchUpSelect',key:'continue',value:minutes,label:t('Применить период'),disabled:!validCatchUpMinutes(minutes)});
    panel.focus=validCatchUpMinutes(minutes+60)?'step60':'step-60';
  }else{
    const result=view.result;
    const reviewChats=result?.status==='confirm'?result.rows?.filter(row=>!row.status || row.status==='included'):undefined;
    panel.channel=result?.channel ?? (!digest && (quick?.chat.kind ?? chatKind)==='channel');
    const hasHistory=!digest || result?.rows?.some(row=>['included','empty','noText'].includes(row.status));
    if(result && hasHistory){
      panel.coverage=['confirm','empty','noText','noSources'].includes(result.status)?
        tPreviewCoverage(result.count,result.included,panel.channel,result.partial):
        tSummaryCoverage(result.count,result.status==='ready'?result.included:undefined,panel.channel);
    }
    if(screen==='result' || result?.status==='confirm' || (screen==='review' && view.loading)){
      actions.push({action:'catchUpPicker',key:'range',label:t('Изменить период')});
      if(!view.loading)actions.push({action:'catchUpStyle',key:'style',label:t(detailLabels[detail])});
    }
    panel.status=view.error?t(view.error):'';
    if(screen==='review'){
      if(!quick)title=t(digest?'Проверь подборку':'Подтверждение выжимки');
      if(view.lastMinutes===minutes){
        panel.lastUsed=t('Последний период');
        panel.duration=panel.lastUsed+' · '+duration;
      }
    }
    if(view.loading){
      const progress=view.summaryAttempt;
      panel.status=progress?.attempt>1?t('Повторная попытка {n} из {total}…').replace('{n}',progress.attempt).replace('{total}',progress.total):
        t(screen==='review'?'Считаем сообщения…':'Готовим сводку…');
    }
    else if(result?.status==='confirm'){
      const date=new Intl.DateTimeFormat(locale,{timeZone:view.zone,month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
      const start=new Date(result.from*1000),end=new Date(result.until*1000);
      panel.interval=date.formatRange?date.formatRange(start,end):date.format(start)+' – '+date.format(end);
      const digestHasChannel=reviewChats?.some(row=>row.kind==='channel');
      panel.statement=guest?t('Передать внешнему ИИ-сервису сообщения и готовые расшифровки из выбранных учебных чатов за этот период? В сводку войдут и твои дополнения.') : digestHasChannel?t('Я получил согласие авторов постов в каналах и участников чатов передать внешнему ИИ-сервису тексты, расшифровки за этот период и текущие счётчики для одного дайджеста.'):
        digest?t('Я получил согласие каждого участника выбранных чатов передать внешнему ИИ-сервису сообщения и расшифровки за этот период, а также текущие счётчики для этого дайджеста.'):
        result.channel?t('Я получил явное согласие каждого автора передать внешнему ИИ-сервису его публикации и расшифровки за этот период для одной выжимки.'):
        t('Я получил отдельное согласие каждого участника передать внешнему ИИ-сервису сообщения и готовые расшифровки за этот период для одной выжимки.');
      panel.providerHint=t(result.changed?'Количество изменилось. Проверь обновлённые числа.':'Сервис указан на телефоне в разделе «Голос и ИИ».');
      if(result.provider==='app')panel.providerHint+=' '+t('С ключом приложения подтверждённая сводка передаётся в OpenRouter через наш сервер.');
      actions.push({action:'catchUpConfirm',key:'confirm',label:t('Подтвердить и начать анализ')});
    }else if(result?.status==='restricted')panel.status=t(result.reason || 'AI-анализ этого чата недоступен при действующих ограничениях.');
    else if(result?.status==='topic')panel.status=t('Открой нужную тему для выжимки.');
    else if(result?.status==='empty')panel.status=t(panel.channel?'Нет постов за этот период':'Нет сообщений за этот период');
    else if(result?.status==='noText')panel.status=t('В выбранных сообщениях нет доступного текста.');
    if(quick && screen==='result' && result){
      const row=quick.topic || quick.chat;
      if(Number.isFinite(row.unread))panel.stats=t(quick.topic?'Всего в теме':'Всего в чате')+' · '+digestStats([{unread:row.unread,mentions:row.mentions,reactions:row.unreadReactions}]);
    }
    if(digest && result){
      if(result.status==='aiError')panel.status=t(result.error);
      if(result.status==='noSources')panel.status=t('За выбранный период нет доступного текста для AI-дайджеста.');
      if(result.rows){
        if(result.status==='confirm'){
          panel.scopeLabel=t('Чаты для анализа')+' · '+reviewChats.length+' / '+result.rows.length;
          panel.chatNames=reviewChats.map(row=>row.title).join(' · ');
        }else panel.stats=t('Всего в подборке')+' · '+digestStats(result.rows);
        actions.push({action:'digestReportChats',key:'byChat',label:t(result.status==='confirm'?'Проверить чаты':'По чатам')});
      }
    }
    if(view.error || (digest && result?.status==='aiError')){
      if(view.retryAt>Date.now() && Number.isFinite(new Date(view.retryAt).getTime())){
        const time=new Intl.DateTimeFormat(locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:view.zone});
        panel.status+=' '+t('Можно повторить после {time}.').replace('{time}',time.format(view.retryAt));
      }
      actions.push({action:'catchUpRetry',key:'retry',label:t('Повторить')});
    }
    const notes=[];
    if(result?.partial && !['confirm','empty','noText','noSources'].includes(result.status))notes.push(panel.channel?t('Охвачена часть периода'):tMessageLimit(digest?'До {n} сообщений из чата':'Только последние {n} сообщений'));
    const countsOnly=digest && result?.status!=='confirm' && result?.rows?.filter(row=>['unavailable','restricted','noText'].includes(row.status)).length;
    if(digest && result?.status==='ready' && result.rows?.length>1){
      notes.unshift(t('Чаты в выжимке')+' · '+result.rows.filter(row=>row.status==='included').length+' / '+result.rows.length);
    }else if(countsOnly)notes.push(t('Только счётчики')+' · '+countsOnly);
    if(result?.missingVoice)notes.push(t('Записей без текста')+' · '+result.missingVoice);
    if(result?.skipped)notes.push(digestSkipped(result));
    const openSource=screen==='result' && !digest && result?.status==='ready' && !view.loading && !view.error;
    if(openSource)actions.push({action:'catchUpOpenChat',key:'openChat',label:t(panel.channel?'Открыть канал':'Открыть чат')});
    const first=openSource?'openChat':screen==='result' && digest?'back':view.error?'retry':result?.status==='confirm'?'confirm':actions[1]?.key || 'back';
    Object.assign(panel,{summary:result?.summary || '',notes:notes.join('  ·  '),
      focus:view.loading && (screen==='review' || quick)?null:view.focus || first});
  }
  return {title,subtitle,actions,catchUp:panel};
}
