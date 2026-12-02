import {Api} from 'teleproto';
import {AppError} from './app-error.js';
import {spoilerPreview} from './rich-text.js';

export async function summarizeTelegramPost(client,entry,{id,language,editDate},scopedMessage,serializeMessage) {
  if(entry.row.kind!=='channel' || entry.topic || entry.row.protectedContent || entry.entity?.noforwards)
    throw new AppError(403,'Для этой публикации резюме недоступно.');
  if(!['en','ru','fr'].includes(language) || !(editDate===null || Number.isSafeInteger(editDate) && editDate>=0))
    throw new AppError(400,'Обнови публикацию и попробуй ещё раз.');
  async function readSource(){
    const message=serializeMessage(await scopedMessage(client,entry,id));
    if(!message.canSummarize)throw new AppError(409,'Для этой публикации резюме недоступно.');
    if(message.editDate!==editDate)throw new AppError(409,'Публикация изменилась. Открой её ещё раз.');
    return message;
  }
  const source=await readSource();
  let summary;
  try{
    summary=await client.invoke(new Api.messages.SummarizeText({peer:entry.peer,id,toLang:language}));
  }catch(error){
    if(['MSG_ID_INVALID','MESSAGE_ID_INVALID','INPUT_TEXT_EMPTY','SUMMARY_NOT_AVAILABLE'].includes(error.errorMessage))
      throw new AppError(409,'Для этой публикации резюме недоступно.');
    throw error;
  }
  const text=spoilerPreview(summary?.text,summary?.entities).trim();
  if(!text)throw new AppError(409,'Telegram пока не вернул резюме. Попробуй позже.');
  if((await readSource()).text!==source.text)
    throw new AppError(409,'Публикация изменилась. Открой её ещё раз.');
  return {id,editDate,text};
}
