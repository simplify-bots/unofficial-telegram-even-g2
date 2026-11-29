import {createHash} from 'node:crypto';
import {errors} from 'teleproto';
import {audioNote,ownAudio} from './media.mjs';
import {AppError} from './telegram.mjs';

const restricted='Для этой записи доступна только расшифровка Telegram.';
const consent='Открой на телефоне «Голос и ИИ» → «Разрешения записей». Для этой записи нужны разрешения обоих участников.';

// Only a positive retry interval on the initial transcribeAudio RPC has the
// trial meaning used by TDLib. Network failures and an in-progress result do not.
export function trialLimit(error,store,account) {
  if(account.premium)return false;
  const owner=Number(account.id),code=error?.errorMessage;
  if(code==='PREMIUM_ACCOUNT_REQUIRED')return store.exhausted(owner);
  const wait=/^FLOOD_WAIT(?:_(\d+))?$/.exec(code || '');
  const seconds=Number(wait?.[1] || error?.seconds);
  if((!wait && !(error instanceof errors.FloodWaitError)) || !Number.isSafeInteger(seconds) || seconds<=0)return false;
  store.noteTrial(owner,0,Math.floor(Date.now()/1000)+seconds);
  return true;
}

export function checkExternalRecording(store,account,chat,message) {
  const viewer=Number(account.id);
  const note=audioNote(message);
  if(!note || !Number.isSafeInteger(viewer) || viewer<=0 || chat.row.protectedContent || message.noforwards ||
    message.fwdFrom || message.viaBotId || message.post || message.media?.ttlSeconds || message.ttlPeriod)
    throw new AppError(403,restricted);
  if(ownAudio(message) && (!message.fromId || String(message.fromId.userId)===account.id))return;
  const author=Number(chat.row.id),sent=message.date;
  if(chat.row.kind!=='user' || viewer===author || !Number.isSafeInteger(author) || author<=0 ||
    message.out || message.fromId && String(message.fromId.userId)!==chat.row.id ||
    !Number.isSafeInteger(sent) || sent<=0)throw new AppError(403,restricted);
  const id=createHash('sha256').update(JSON.stringify([viewer,author,message.id,note.key,sent])).digest('hex');
  const record={id,viewer,author,viewerName:account.name,authorName:chat.row.name,kind:note.kind,duration:note.duration,sent};
  if(store.permitted(record))return;
  store.request(record);
  throw new AppError(403,consent);
}

export async function transcribeRecording({store,account,chat,message,nativeOnly,telegram,download,deepgram,signal,checkAccount}) {
  signal.throwIfAborted();
  if(audioNote(message)?.noSound)return {noSpeech:true};
  const owner=Number(account.id),mode=store.mode(owner);
  if(nativeOnly || mode!=='always'){
    try {
      const result=await telegram((remaining,resets)=>store.noteTrial(owner,remaining,resets));
      return {...result,provider:'telegram'};
    } catch(error) {
      signal.throwIfAborted();
      // Telegram Web K turns these two RPC responses into an empty final transcript for a voice or round note.
      if(error.errorMessage==='TRANSCRIPTION_FAILED' || error.errorMessage==='MSG_VOICE_MISSING')return {noSpeech:true,provider:'telegram'};
      const limited=trialLimit(error,store,account);
      if(!limited || nativeOnly || mode==='off'){
        const text=limited?'Бесплатный лимит расшифровок Telegram исчерпан.':
          error.errorMessage==='PREMIUM_ACCOUNT_REQUIRED'?'Telegram ограничил расшифровку для этого аккаунта. Доступно прослушивание.':
          error.errorMessage==='MSG_VOICE_TOO_LONG'?'Запись слишком длинная для расшифровки Telegram.':
          'Не удалось получить расшифровку Telegram. Попробуй ещё раз.';
        throw new AppError(422,text);
      }
    }
  }
  function authorize(){
    signal.throwIfAborted();
    checkAccount?.();
    if(store.mode(owner)!==mode)throw new AppError(409,'Настройки изменились. Повтори расшифровку.');
    checkExternalRecording(store,account,chat,message);
    return store.credentials(owner,'deepgram');
  }
  authorize();
  const asset=await download();
  if(!asset)throw new AppError(404,'Запись больше недоступна.');
  const options=authorize();
  if(asset.noSpeech)return {noSpeech:true};
  options.beforeSend=()=>{
    if(authorize().key!==options.key)throw new AppError(409,'Настройки изменились. Повтори расшифровку.');
  };
  try {return {...await deepgram(asset,options),provider:'deepgram'};}
  catch(error){signal.throwIfAborted();if(error instanceof AppError)throw error;throw new AppError(502,error.message);}
}
