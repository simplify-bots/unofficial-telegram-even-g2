const graphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'});

// Equal runs can give a change several valid positions (for example, removing one "a" from "aaa").
// Keep the entire ambiguous run out of an automatic merge.
function changedRange(before,after) {
  const a=Array.from(graphemes.segment(before),part=>part.segment);
  const b=Array.from(graphemes.segment(after),part=>part.segment);
  const limit=Math.min(a.length,b.length);
  let prefix=0,suffix=0;
  while(prefix<limit && a[prefix]===b[prefix])prefix++;
  while(suffix<limit && a[a.length-1-suffix]===b[b.length-1-suffix])suffix++;
  const left=Math.min(prefix,limit-suffix);
  const right=Math.min(suffix,limit-prefix);
  return {start:a.slice(0,left).join('').length,end:before.length-a.slice(a.length-right).join('').length};
}

export function rebaseEdit(original,current,steps) {
  const remote=original!==current && changedRange(original,current);
  const shift=current.length-original.length;
  let text=current;
  const adjusted=[];
  for(const step of steps){
    let {start,end,insert}=step;
    if(remote){
      if(end<remote.start || end===remote.start && start<end){
        const delta=insert.length-(end-start);
        remote.start+=delta;
        remote.end+=delta;
      }else if(start>remote.end || start===remote.end && start<end){
        start+=shift;
        end+=shift;
      }else return null;
    }
    text=text.slice(0,start)+insert+text.slice(end);
    if(text.length>4096)return null;
    adjusted.push({start,end,insert});
  }
  return {text,steps:adjusted};
}

export function editExcerpt(original,value) {
  if(!value)return '';
  const parts=Array.from(graphemes.segment(value),part=>part);
  const {start}=changedRange(original,value);
  const focus=parts.findIndex(part=>part.index>=start);
  const first=Math.max(0,Math.min(parts.length-68,(focus<0?parts.length:focus)-15));
  const end=Math.min(parts.length,first+68);
  return (first?'…':'')+parts.slice(first,end).map(part=>part.segment).join('').replace(/\s+/gu,' ')+(end<parts.length?'…':'');
}
