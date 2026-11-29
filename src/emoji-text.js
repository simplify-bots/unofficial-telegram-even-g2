// Telegram counts entity offsets and lengths in UTF-16 code units, like String.slice.
export function sameRanges(left=[],right=[]){
  return Array.isArray(left) && Array.isArray(right) && left.length===right.length && left.every((range,i)=>
    range && right[i] && range.offset===right[i].offset && range.length===right[i].length && range.documentId===right[i].documentId && range.userId===right[i].userId);
}
export const sameEmoji=sameRanges;
export function editedRanges(ranges,start,end,insertLength){
  const delta=insertLength-(end-start),updated=[];
  for(const range of ranges || []){
    if(range.offset+range.length<=start)updated.push(range);
    else if(range.offset>=end)updated.push({...range,offset:range.offset+delta});
  }
  return updated;
}
export function editedEmoji(ranges,start,end,insertLength,newId){
  const updated=editedRanges(ranges,start,end,insertLength);
  if(newId && insertLength)updated.push({offset:start,length:insertLength,documentId:newId});
  return updated.sort((a,b)=>a.offset-b.offset);
}
export function trimmedRanges(text,ranges){
  const leading=text.length-text.trimStart().length,length=text.trim().length;
  return (ranges || []).filter(r=>r.offset>=leading && r.offset+r.length<=leading+length).map(r=>({...r,offset:r.offset-leading}));
}
export const trimmedEmoji=trimmedRanges;
