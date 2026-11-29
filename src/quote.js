const words = new Intl.Segmenter(undefined,{granularity:'word'});

export function sameQuote(a,b) {
  return a?.text===b?.text && a?.offset===b?.offset;
}

export function locateQuote(text,quote) {
  if(typeof text!=='string' || !quote?.text)return null;
  const {offset}=quote;
  if(Number.isSafeInteger(offset) && offset>=0 && text.startsWith(quote.text,offset))return offset;
  const first=text.indexOf(quote.text);
  return first>=0 && text.indexOf(quote.text,first+1)===-1 ? first : null;
}

export function historyPassageOffset(message,passage,transcripts) {
  if(!message || message.article || !passage)return null;
  if(!passage.audioKey)return locateQuote(message.text,passage);
  if(message.audio?.key!==passage.audioKey)return null;
  const transcript=transcripts?.get(message.id+':'+passage.audioKey);
  const at=transcript?.expanded ? locateQuote(transcript.text,passage) : null;
  return at===null ? null : (message.text ? message.text.length+1 : 0)+at;
}

export function quoteWords(message,reveal=false) {
  // Preserve Telegram's UTF-16 offsets while hiding unopened spoilers on the display.
  let display=message.text;
  if(!reveal)for(const entity of message.entities || []) {
    if(entity.className!=='MessageEntitySpoiler')continue;
    const start=entity.offset,end=start+entity.length;
    display=display.slice(0,start)+display.slice(start,end).replace(/\S/g,'•')+display.slice(end);
  }
  const parts=Array.from(words.segment(message.text)).filter(part=>part.segment.trim()).map(part=>({
    start:part.index,end:part.index+part.segment.length
  }));
  return {display,parts};
}
