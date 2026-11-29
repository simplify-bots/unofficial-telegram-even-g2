import {Api,utils} from 'teleproto';
import {AppError} from './telegram.mjs';
import {botApi} from './bot-api.mjs';
import {assistantIdentity,assistantUsername} from './src/assistant-identity.js';

export async function checkAssistantUsername(client,value) {
  const username=assistantUsername(value);
  if(!username)return 'invalid';
  try {
    return await client.invoke(new Api.bots.CheckUsername({username})) ? 'available' : 'unavailable';
  } catch(error) {
    if(error.errorMessage==='USERNAME_OCCUPIED')return 'occupied';
    if(['USERNAME_INVALID','USERNAME_SUFFIX_MISSING'].includes(error.errorMessage))return 'invalid';
    throw error;
  }
}

async function accountBotLimit(client,timeoutMs=1000) {
  let timer;
  try {
    const details=Promise.all([client.getMe(),client.invoke(new Api.help.GetAppConfig({hash:0}))]);
    // The quota error is already definitive. Only wait briefly for its optional number.
    const result=await Promise.race([details,new Promise(resolve=>{timer=setTimeout(resolve,timeoutMs);})]);
    if(!result)return 0;
    const [self,config]=result;
    const key=self.premium?'bots_create_limit_premium':'bots_create_limit_default';
    const limit=config.config?.value?.find(pair=>pair.key===key)?.value?.value;
    return Number.isSafeInteger(limit) && limit>0?limit:0;
  }catch{return 0;}
  finally{clearTimeout(timer);}
}

export async function managedBotCapacity(client) {
  const [bots,limit]=await Promise.all([client.invoke(new Api.bots.GetAdminedBots()),accountBotLimit(client,6000)]);
  // An incomplete user object cannot establish that a slot is free.
  if(!Array.isArray(bots) || bots.some(bot=>!bot?.deleted && (!bot?.bot || !bot.id))){
    throw new AppError(503,'Не удалось проверить количество ботов.');
  }
  const owned=new Set(bots.filter(bot=>!bot.deleted).map(bot=>String(bot.id))).size;
  return {owned,limit:limit || null};
}

export async function createManagedAssistant(client,store,owner,manager,managerId,suggestion,profile) {
  const pending=store.pending(owner);
  if(store.byOwner(owner))return;
  if(!pending || pending.suggestion!==suggestion)throw new AppError(409,'Заявка истекла. Начни создание заново.');
  const identity=profile===undefined?undefined:assistantIdentity(profile);
  if(identity?.error)throw new AppError(400,identity.error);
  if(!store.claimCreation(owner,suggestion,identity))return;
  const sameName=!identity || identity.username.toLowerCase()===suggestion.toLowerCase();
  suggestion=identity?.username ?? suggestion;
  let submitted=false;
  const settleBy=Date.now()+90000;
  try {
    const bot=await client.getEntity('@'+manager);
    if(!bot.bot || !bot.botCanManageBots || String(bot.id)!==String(managerId)){
      store.creationResult(owner,suggestion,'manager');return;
    }
    const availability=await checkAssistantUsername(client,suggestion);
    if(availability!=='available'){
      store.creationResult(owner,suggestion,availability!=='invalid' && sameName && pending.issue==='available'?'unknown':'name');return;
    }
    // Persist the uncertain outcome before dispatch, including if this process stops mid-request.
    if(!store.creationResult(owner,suggestion,'unknown',settleBy))return;
    submitted=true;
    const result=await client.invoke(new Api.bots.CreateBot({name:identity?.name ?? pending.displayName ?? 'Even Assistant',username:suggestion,managerId:utils.getInputUser(bot)}));
    if(result?.bot && result.username?.toLowerCase()===suggestion.toLowerCase()){
      const botId=Number(result.id);
      store.creationResult(owner,suggestion,'waiting',Number.isSafeInteger(botId) && botId>0?botId:0);
    }
  } catch(error) {
    const code=error.errorMessage;
    if(code==='BOT_CREATE_LIMIT_EXCEEDED') {
      store.creationResult(owner,suggestion,'limit',await accountBotLimit(client));
    } else if(['USERNAME_INVALID','USERNAME_OCCUPIED','USERNAME_SUFFIX_MISSING','NAME_INVALID'].includes(code)){
      store.creationResult(owner,suggestion,code==='USERNAME_OCCUPIED' && sameName && pending.issue==='available'?'unknown':'name');
    } else if(['MANAGER_PERMISSION_MISSING','MANAGER_INVALID'].includes(code)){
      store.creationResult(owner,suggestion,'manager');
    } else if(error.seconds>0){
      store.creationResult(owner,suggestion,'flood',Date.now()+error.seconds*1000);
    } else {
      if(!submitted)store.creationResult(owner,suggestion,'retry');
    }
  }
}

export async function startPersonalChat(client,bot,managerToken,stillLinked) {
  const history=await client.getMessages(bot,{limit:1});
  if(history.length || !stillLinked())return;
  const botId=Number(bot.id);
  const signal=AbortSignal.timeout(10000);
  try {
    // Establish the child's Bot API session before sending its first MTProto /start.
    const token=await botApi(managerToken,'getManagedBotToken',{user_id:botId},signal);
    if(typeof token!=='string' || Number(token.split(':')[0])!==botId)throw Error();
    const child=await botApi(token,'getMe',{},signal);
    if(child.id!==botId || !child.is_bot)throw Error();
  } catch {
    throw new AppError(503,'Сервис личных ботов временно недоступен. Попробуй позже.');
  }
  if(stillLinked())await client.invoke(new Api.messages.StartBot({bot,peer:bot,startParam:'even'}));
}

export async function recoverManagedAssistant(client,store,owner,managerId,suggestion) {
  const request=store.pending(owner);
  if(!request || request.suggestion!==suggestion || store.byOwner(owner))return;
  const {issue,detail}=request;
  if(!['waiting','unknown'].includes(issue) && !(issue==='checking' && detail<=Date.now()))return;
  const owned=await client.invoke(new Api.bots.GetAdminedBots());
  const knownId=issue==='waiting' && detail;
  const bot=owned.find(b=>b.bot && !b.deleted && (knownId ? Number(b.id)===knownId : b.username?.toLowerCase()===suggestion.toLowerCase()));
  if(bot){
    const id=Number(bot.id);
    const {fullUser}=await client.invoke(new Api.users.GetFullUser({id:utils.getInputUser(bot)}));
    if(Number(fullUser.id)!==id)throw Error('Не удалось проверить профиль бота.');
    if(String(fullUser.botManagerId)!==String(managerId)){
      store.recoveryResult(owner,request,'different');
      return;
    }
    store.accept({user:{id:owner},bot:{id,is_bot:true,username:bot.username}},suggestion);
    return;
  }
  // Allow Telegram time to finish an in-flight creation before offering a retry.
  if(issue==='unknown' && detail>Date.now())return;
  let available;
  try {available=await client.invoke(new Api.bots.CheckUsername({username:suggestion}));}
  catch(error){if(error.errorMessage!=='USERNAME_OCCUPIED')throw error;available=false;}
  store.recoveryResult(owner,request,available?'available':'different');
}
