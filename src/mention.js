// Positions use Telegram's UTF-16 offsets, including when the draft starts with emoji.
export function mentionSlot(text,cursor,selection){
  if(selection)return {...selection,query:''};
  const prefix=text.slice(0,cursor).match(/(?<![\p{L}\p{N}_@])@([\p{L}\p{N}_]*)$/u);
  if(!prefix)return {start:cursor,end:cursor,query:''};
  const rest=text.slice(cursor).match(/^[\p{L}\p{N}_]*/u)[0];
  return {start:cursor-prefix[0].length,end:cursor+rest.length,query:prefix[1]+rest};
}

export function memberInsertion(text,slot,person){
  const label=person.username?'@'+person.username:person.name.replace(/\s+/gu,' ').trim();
  const prefix=/[\p{L}\p{N}_@]$/u.test(text.slice(0,slot.start))?' ':'';
  const after=text.slice(slot.end),space=/^[ \t]/u.test(after);
  const suffix=space || !after || /^[\p{L}\p{N}_@]/u.test(after)?' ':'';
  return {start:slot.start,end:slot.end+(space?1:0),value:prefix+label+suffix,
    range:{offset:slot.start+prefix.length,length:label.length,...(!person.username && {userId:person.id})}};
}
