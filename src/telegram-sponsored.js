import {Api} from 'teleproto';
import {Buffer} from 'teleproto/platform/buffer/index';
import {AppError} from './app-error.js';
import {visualMedia} from './telegram-media.js';

const lifetime=300000;
const clients=new WeakMap();
const goodId=value=>Number.isInteger(value) && value>0 && value<=2147483647;
const sourceKey=(entry,post)=>entry.row.id+'/'+(post || 0);

function buckets(client) {
  if(!clients.has(client))clients.set(client,new Map());
  return clients.get(client);
}

function assetMessage(ad,part) {
  const media=part==='avatar' && ad.photo instanceof Api.Photo ? new Api.MessageMediaPhoto({photo:ad.photo}) : part==='media' ? ad.media : null;
  if(!media)return null;
  return {media,photo:media.photo,document:media.document};
}

export function createSponsoredOperations(scopedMessage,token,downloadVisual){
  async function summarize(ad) {
    const id=await token(ad.randomId),media=assetMessage(ad,'media'),avatar=assetMessage(ad,'avatar');
    const visual=media && visualMedia(media),photo=avatar && visualMedia(avatar);
    const video=media?.document?.attributes?.find(a=>a instanceof Api.DocumentAttributeVideo);
    return {id,title:ad.title,text:ad.message,button:ad.buttonText,url:ad.url,recommended:!!ad.recommended,canReport:!!ad.canReport,
      sponsorInfo:ad.sponsorInfo || '',additionalInfo:ad.additionalInfo || '',accent:ad.color?.color ?? null,
      entities:(ad.entities || []).map(({className,offset,length,url})=>({className,offset,length,url})),
      visual,photo,sound:!!video && !video.nosound && !media.media.nosoundVideo && !media.document.attributes.some(a=>a instanceof Api.DocumentAttributeAnimated),
      minDuration:ad.minDisplayDuration ?? null,maxDuration:ad.maxDisplayDuration ?? null};
  }

  async function sponsoredMessages(client,entry,post) {
    if(!['bot','channel'].includes(entry.row.kind) || (post!=null && (entry.row.kind!=='channel' || !goodId(post))))
      throw new AppError(400,'Здесь нет рекламных сообщений Telegram.');
    const cache=buckets(client),key=sourceKey(entry,post),now=Date.now();
    const cached=cache.get(key);
    if(cached && (cached.pending || cached.until>now))return cached.pending || cached.value;
    for(const [id,batch] of cache)if(!batch.pending && batch.until<=now)cache.delete(id);
    const batch={items:new Map(),until:0};
    cache.set(key,batch);
    batch.pending=(async()=>{
      if(post!=null){
        const message=await scopedMessage(client,entry,post);
        if(visualMedia(message)?.kind!=='video')throw new AppError(400,'Выбери видеозапись канала.');
      }
      const result=await client.invoke(new Api.messages.GetSponsoredMessages({peer:entry.peer,msgId:post ?? undefined}));
      const items=[];
      for(const ad of result.messages || []){
        if(!ad.randomId?.length)continue;
        const view=await summarize(ad);
        batch.items.set(view.id,{ad,view,options:new Map()});items.push(view);
      }
      batch.until=Date.now()+lifetime;
      batch.value={items,expires:batch.until,postsBetween:result.postsBetween ?? null,startDelay:result.startDelay ?? null,betweenDelay:result.betweenDelay ?? null};
      return batch.value;
    })();
    try{return await batch.pending;}
    catch(error){if(cache.get(key)===batch)cache.delete(key);throw error;}
    finally{batch.pending=null;}
  }

  function known(client,entry,post,id) {
    const batch=buckets(client).get(sourceKey(entry,post));
    const item=batch && batch.until>Date.now() && batch.items.get(id);
    if(!item)throw new AppError(410,'Срок показа объявления истёк.');
    return item;
  }

  async function sponsoredAsset(client,entry,post,id,part,preview,signal) {
    const {ad,view}=known(client,entry,post,id);
    const source=assetMessage(ad,part),visual=part==='avatar'?view.photo:view.visual;
    if(!source || !visual)throw new AppError(404,'Вложение недоступно.');
    return downloadVisual(client,source,visual,signal,part==='avatar'?'grid':preview);
  }

  async function sponsoredAction(client,entry,post,input) {
    if(!input || typeof input.id!=='string')throw new AppError(400,'Некорректное объявление.');
    const row=known(client,entry,post,input.id);
    const {ad,view}=row,randomId=ad.randomId;
    try{
      if(input.action==='view'){
        if(!row.seen){
          row.viewing??=client.invoke(new Api.messages.ViewSponsoredMessage({randomId})).then(()=>{row.seen=true;}).finally(()=>{row.viewing=null;});
          await row.viewing;
        }
        return {};
      }
      if(input.action==='click'){
        if(!['button','text','media','fullscreenButton','fullscreenMedia'].includes(input.kind))throw new AppError(400,'Неизвестное действие.');
        const media=['media','fullscreenMedia'].includes(input.kind),fullscreen=input.kind.startsWith('fullscreen');
        if((media && !view.visual) || (fullscreen && view.visual?.kind!=='video'))throw new AppError(400,'Вложение недоступно.');
        let url=view.url;
        if(input.kind==='text'){
          const entity=view.entities[input.entity];
          if(!entity)throw new AppError(400,'Ссылка отсутствует.');
          const text=view.text.slice(entity.offset,entity.offset+entity.length);
          if(entity.className==='MessageEntityTextUrl')url=entity.url;
          else if(entity.className==='MessageEntityUrl')url=text;
          else if(entity.className==='MessageEntityMention')url='https://t.me/'+text.slice(1);
          else throw new AppError(400,'Ссылка отсутствует.');
        }
        await client.invoke(new Api.messages.ClickSponsoredMessage({randomId,media,fullscreen}));
        return media && view.sound && !fullscreen?{player:true}:{url};
      }
      if(input.action==='report' && view.canReport){
        const option=input.option==null ? Buffer.alloc(0) : row.options.get(input.option);
        if(!option)throw new AppError(400,'Выбери предложенную причину.');
        const result=await client.invoke(new Api.messages.ReportSponsoredMessage({randomId,option}));
        if(result instanceof Api.channels.SponsoredMessageReportResultChooseOption){
          const choices=await Promise.all(result.options.map(async o=>({id:await token(o.option),label:o.text,option:o.option})));
          row.options=new Map(choices.map(({id,option})=>[id,option]));
          return {title:result.title,options:choices.map(({id,label})=>({id,label}))};
        }
        if(result instanceof Api.channels.SponsoredMessageReportResultAdsHidden){buckets(client).clear();return {hidden:true};}
        if(result instanceof Api.channels.SponsoredMessageReportResultReported){row.options.clear();return {reported:true};}
      }
      throw new AppError(400,'Это действие недоступно.');
    }catch(error){
      if(error.errorMessage==='AD_EXPIRED'){buckets(client).delete(sourceKey(entry,post));throw new AppError(410,'Срок показа объявления истёк.');}
      if(error.errorMessage==='PREMIUM_ACCOUNT_REQUIRED')throw new AppError(403,'Для этого действия нужен Telegram Premium.');
      throw error;
    }
  }
  return {sponsoredMessages,sponsoredAsset,sponsoredAction};
}
