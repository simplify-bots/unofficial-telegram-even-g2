import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import {providerError,summaryAttempts,SummaryServiceError} from './summary-retry.mjs';

const endpoint = 'https://openrouter.ai/api/v1/chat/completions';
const freeRouter = 'openrouter/free';
const briefModels = ['baidu/ernie-5.5-flash-preview:free','google/gemma-4-31b-it:free','inclusionai/ling-3.2-flash:free'];
const contestModels = ['anthropic/claude-haiku-5.5', 'openai/gpt-4.1-mini'];
const contestPrice = {prompt:0.5, completion:2, request:0}; // USD per million tokens, plus per-request charge.
const smallWindowBytes=24000;
const freeWindowBytes=512*1024;
const maxWindowBytes=960*1024;
const reservedTokens=8192; // System message, chat framing and up to 4096 output tokens.
let catalogue, catalogueExpires=0, catalogueRequest;

async function localSettings(personal) {
  if (personal || process.env.OPENROUTER_API_KEY) return {};
  return parseEnv(await readFile(new URL('./.env.openrouter.local', import.meta.url), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return ''; throw error;
  }));
}

function contestEnabled(personal, local) {
  return !personal && (process.env.OPENROUTER_MODEL_POLICY ?? local.OPENROUTER_MODEL_POLICY) === 'contest';
}

function eligiblePrice(model, contest) {
  const {prompt, completion, request = 0} = model.pricing || {};
  if (prompt == null || completion == null) return false;
  if (/^[a-z\d._-]+\/[a-z\d._-]+:free$/i.test(model.id)) {
    return Number(prompt) === 0 && Number(completion) === 0 && Number(request) === 0;
  }
  return contest && contestModels.includes(model.id) && Number(request) === 0 &&
    Number(prompt) >= 0 && Number(prompt)*1e6 <= contestPrice.prompt &&
    Number(completion) >= 0 && Number(completion)*1e6 <= contestPrice.completion;
}

export function summaryCapacity(rows,bytes,contest=false){
  const candidates=(Array.isArray(rows)?rows:[]).filter(m=>
    eligiblePrice(m,contest) &&
    m.architecture?.input_modalities?.includes('text') && m.architecture?.output_modalities?.includes('text') &&
    (!m.top_provider?.max_completion_tokens || m.top_provider.max_completion_tokens>=4096)
  ).map(m=>({id:m.id,capacity:Math.min(m.context_length,m.top_provider?.context_length || m.context_length)-reservedTokens}))
    .filter(m=>Number.isSafeInteger(m.capacity) && m.capacity>=smallWindowBytes);
  if(!candidates.length)return {bytes:smallWindowBytes};
  // One UTF-8 byte per token is deliberately conservative for mixed languages.
  const budget=Math.min(bytes,contest?maxWindowBytes:freeWindowBytes,Math.max(...candidates.map(m=>m.capacity)));
  const preferred=contest?[...contestModels,...briefModels]:briefModels;
  const rank=id=>preferred.includes(id)?preferred.indexOf(id):preferred.length;
  const models=candidates.filter(m=>m.capacity>=budget).sort((a,b)=>rank(a.id)-rank(b.id) || b.capacity-a.capacity)
    .slice(0,3).map(m=>m.id);
  return {bytes:budget,models};
}

export async function planSummary(bytes,{personal=false}={}){
  if(bytes<=smallWindowBytes)return {bytes:smallWindowBytes};
  if(Date.now()>=catalogueExpires){
    catalogueRequest??=fetch('https://openrouter.ai/api/v1/models',{signal:AbortSignal.timeout(4000)})
      .then(async r=>{if(!r.ok)throw Error();const data=(await r.json()).data;if(!Array.isArray(data))throw Error();
        catalogue=data;catalogueExpires=Date.now()+3600000;})
      .catch(()=>{catalogue=undefined;catalogueExpires=Date.now()+60000;})
      .finally(()=>{catalogueRequest=undefined;});
    await catalogueRequest;
  }
  return summaryCapacity(catalogue,bytes,contestEnabled(personal,await localSettings(personal)));
}
const system = 'Ты личный помощник владельца очков. Отвечай на языке его вопроса короткими абзацами в обычном тексте. Экран отображает Markdown буквально. Продолжай разговор по переданным вопросам владельца и своим предыдущим ответам. Тебе доступно до четырёх предыдущих пар реплик этого диалога. Не заявляй, что выполнил действие в других чатах или на устройстве.';

export function freeModels(preferred) {
  const models = (preferred || '').split(',').map(s => s.trim()).filter(Boolean);
  if (models.some(s => s !== freeRouter && !/^[a-z\d._-]+\/[a-z\d._-]+:free$/i.test(s))) {
    throw Error('Для тестового ассистента можно выбрать только бесплатные модели.');
  }
  return [...new Set([...models.filter(s => s !== freeRouter), freeRouter])];
}

export async function askAssistant(question, history = [], options = {}) {
  if (typeof question !== 'string' || !question.trim() || question.length > 4096) throw Error('Напиши вопрос длиной до 4096 символов.');
  return completion(question,history,options,512);
}

export async function requestCatchUpText(input,options) {
  const limit=options.capacity?.models?.length?Math.min(maxWindowBytes,options.capacity.bytes):smallWindowBytes;
  if(typeof input!=='string' || !input.trim() || Buffer.byteLength(input)>limit)throw Error('Слишком много текста. Выбери меньший охват.');
  // Some free providers count internal reasoning against this budget as well.
  return completion(input,[],options,4096,true);
}

async function completion(question,history,options,maxTokens,summary=false) {
  const local = await localSettings(options.key);
  const contest = contestEnabled(options.key,local);
  const key = options.key || process.env.OPENROUTER_API_KEY || local.OPENROUTER_API_KEY;
  if (!key) {
    if(summary)throw new SummaryServiceError('setup');
    throw Error('Ассистенту нужен ключ ИИ-сервиса. Проверь настройки на телефоне.');
  }
  const configured=process.env.OPENROUTER_FREE_MODELS || local.OPENROUTER_FREE_MODELS;
  const capable=summary && options.capacity?.models;
  let candidates;
  if (options.models !== undefined) {
    candidates = freeModels(options.models);
    if (capable?.length) candidates = candidates.filter(id => capable.includes(id) && id !== freeRouter);
  } else if (capable?.length) {
    // The key source can change while a multi-part summary is running.
    candidates = capable.filter(id => /^[a-z\d._-]+\/[a-z\d._-]+:free$/i.test(id) || (contest && contestModels.includes(id)));
  } else {
    candidates = freeModels(configured || (summary?briefModels.join(','):undefined));
    if (contest) candidates.unshift(...contestModels);
  }
  if(!candidates.length)throw new SummaryServiceError('context');
  const attempt=options.attempt ?? 1;
  const models=summary?[candidates[(attempt-1)%candidates.length]]:candidates;
  // A small request can still use the free router if the named backups are unavailable.
  if(summary && attempt===summaryAttempts && !capable?.length && !models.includes(freeRouter))models.push(freeRouter);
  const messages = [{role:'system', content:options.instruction || system}, ...history.slice(-8).filter(m =>
    ['assistant','user'].includes(m.role) && typeof m.content === 'string').map(m => ({role:m.role, content:m.content.slice(0,4096)})),
    {role:'user', content:question.trim()}];
  const timeout=AbortSignal.timeout(summary?(Buffer.byteLength(question)>smallWindowBytes?120000:60000):45000);
  let response,result;
  options.signal?.throwIfAborted();
  options.reserveDemo?.(1);
  try{
    response=await (options.fetch || fetch)(endpoint, {
      method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer ' + key},
      signal:options.signal?AbortSignal.any([options.signal,timeout]):timeout,
      body:JSON.stringify({models,messages,max_tokens:maxTokens,...(summary && {reasoning:{effort:'low',exclude:true}}),
        provider:{data_collection:'deny',...(contest && {max_price:contestPrice})}}),
    });
    if(summary){
      const body=await response.text();
      result=body.trim()?JSON.parse(body):null;
    }else result=await response.json();
  }catch(error){
    options.signal?.throwIfAborted();
    if(summary){
      if(response && !response.ok)throw providerError(response.status,null,response.headers);
      if(timeout.aborted || error.name==='TimeoutError' || error.name==='AbortError' ||
          ['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(error.cause?.code))
        throw new SummaryServiceError('timeout');
      throw new SummaryServiceError(error instanceof SyntaxError?'malformed':'connection');
    }
    if(!response)throw error;
    result={};
  }
  const choice=result?.choices?.[0];
  if(summary){
    if(choice?.message?.refusal || choice?.finish_reason==='content_filter')throw new SummaryServiceError('declined');
    const upstream=result?.error || choice?.error;
    if(!response.ok || upstream)throw providerError(response.status,upstream,response.headers);
    if(choice?.finish_reason==='error')throw new SummaryServiceError('busy');
    if(choice?.finish_reason==='length')throw new SummaryServiceError('incomplete');
    const answer=typeof choice?.message?.content==='string' && choice.message.content.trim();
    if(!answer)throw new SummaryServiceError('empty');
    if(choice.finish_reason!=='stop' || answer.length>4096)throw new SummaryServiceError('incomplete');
    return answer;
  }
  const status = result?.error?.code || response.status;
  if (!response.ok || result?.error) {
    if (contest) {
      if ([401,402,403].includes(status)) throw Error('ИИ-сервис ограничил доступ для этого ключа.');
      throw Error('Сервис ИИ временно недоступен. Попробуй позже.');
    }
    if (status === 429) throw Error(result?.error?.metadata?.provider_name || result?.error?.message==='Provider returned error'
      ?'Бесплатные модели сейчас недоступны. Попробуй позже.':'Лимит бесплатных ответов временно исчерпан. Попробуй позже.');
    if ([401,402,403].includes(status)) throw Error('ИИ-сервис ограничил доступ к бесплатным моделям для этого ключа.');
    throw Error('Бесплатные модели сейчас недоступны. Попробуй позже.');
  }
  const answer=choice?.message?.content?.trim();
  if (!answer) throw Error('Модель не вернула текст. Попробуй повторить вопрос.');
  return answer.slice(0,4096);
}
