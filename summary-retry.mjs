function sleep(ms, value, {signal}={}) {
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve(value);},ms);
    signal?.addEventListener('abort',abort,{once:true});
  });
}

const delays=[1000,3000];
export const summaryAttempts=delays.length+1;
const maxRetryWait=60_000;
const messages={
  timeout:'ИИ-сервис не успел ответить. Попробуй ещё раз.',
  connection:'Связь с ИИ-сервисом прервалась. Попробуй ещё раз.',
  busy:'ИИ-сервис временно недоступен. Попробуй позже.',
  rate:'ИИ-сервис временно ограничил частоту запросов.',
  daily:'Дневной лимит ИИ-запросов исчерпан. Повтори после обновления лимита.',
  setup:'Выбери ключ ИИ в разделе «Голос и ИИ» на телефоне.',
  key:'ИИ-сервис отклонил ключ. Проверь ключ в разделе «Голос и ИИ» на телефоне.',
  credits:'Исчерпан бюджет ключа ИИ. Проверь его в разделе «Голос и ИИ» на телефоне.',
  access:'У ключа нет доступа к этой модели. Проверь настройки ИИ на телефоне.',
  declined:'ИИ-сервис отказался обработать выбранный материал.',
  context:'Текст не помещается в модель. Выбери более короткий период.',
  incomplete:'ИИ остановился до конца сводки. Повтори запрос или сократи период.',
  attribution:'Не удалось надёжно указать автора в сводке. Попробуй ещё раз.',
  empty:'ИИ вернул пустой ответ. Попробуй ещё раз.',
  malformed:'Не удалось прочитать ответ ИИ-сервиса. Попробуй ещё раз.',
  invalid:'ИИ-сервис отклонил запрос на сводку. Попробуй изменить период.',
};
const transient=new Set(['timeout','connection','busy','rate','incomplete','empty','malformed','attribution']);

export class SummaryServiceError extends Error {
  constructor(kind,retryAfterMs=0){
    super(messages[kind]);
    this.kind=kind;
    this.retryAfterMs=retryAfterMs;
  }
}

function retryDelay(headers){
  const value=headers?.get('Retry-After')?.trim();
  if(!value)return 0;
  const ms=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-Date.now();
  return Number.isFinite(ms)?Math.max(0,ms):0;
}

export function providerError(status,error,headers){
  const meta=error?.metadata,type=meta?.error_type,code=Number(error?.code) || status;
  const after=retryDelay(headers);
  const failure=(kind,delay=after)=>Object.assign(new SummaryServiceError(kind,delay),{providerCode:code});
  if(type==='refusal' || type==='content_policy_violation' || (code===403 && (meta?.reasons || meta?.patterns)))return failure('declined');
  if(code===403 && ['openrouter_key_limit','openrouter_workspace_budget','openrouter_guardrail_budget'].includes(meta?.limit_source)){
    const reset=Date.parse(meta.resets_at);
    return failure('credits',Math.max(after,Number.isFinite(reset)?reset-Date.now():0));
  }
  if(type==='authentication' || code===401)return failure('key');
  if(code===402 && error?.metadata?.limit_source==='openrouter_in_flight_budget' && after)return failure('busy');
  if(type==='payment_required' || type==='token_limit_exceeded' || code===402)return failure('credits');
  if(type==='permission_denied' || code===403)return failure('access');
  if(['context_length_exceeded','payload_too_large','string_too_long'].includes(type) || code===413)return failure('context');
  if(type==='max_tokens_exceeded')return failure('incomplete');
  if(type==='timeout' || code===408 || code===504)return failure('timeout');
  if(type==='rate_limit_exceeded' || code===429){
    const daily=/free-models-per-day|requests? per day|daily (?:rate )?(?:limit|quota)/i.test(error?.message);
    return failure(daily?'daily':'rate');
  }
  if(code===400 && /not a valid model ID/i.test(error?.message))return failure('busy');
  if(type==='invalid_request' || type==='invalid_prompt')return failure('invalid');
  if(['provider_unavailable','provider_overloaded','server','not_found','unmapped'].includes(type) || code>=500 || code===404 || code===200)return failure('busy');
  return failure('invalid');
}

// Each retry belongs to the current block. Completed blocks and the Telegram history are reused.
export async function withSummaryRetries(run,{signal,onAttempt,wait=sleep}={}){
  const total=summaryAttempts;
  signal?.throwIfAborted();
  onAttempt?.({attempt:1,total});
  for(let attempt=1;;attempt++){
    signal?.throwIfAborted();
    try{return await run(attempt);}
    catch(error){
      signal?.throwIfAborted();
      if(!(error instanceof SummaryServiceError))throw error;
      error.attempts=attempt;
      console.warn('AI summary',new Date().toISOString(),{attempt,reason:error.kind,code:error.providerCode});
      if(!transient.has(error.kind) || attempt===total || error.retryAfterMs>maxRetryWait)throw error;
      onAttempt?.({attempt:attempt+1,total});
      await wait(Math.max(delays[attempt-1],error.retryAfterMs),undefined,{signal});
    }
  }
}
