const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});

// Telegram's formatting spans use UTF-16 offsets. Keep one drawing slot per grapheme.
export function fitFolderTitle(title,entities,measure,limit=136,emojiSize=17){
  const slots=new Map((entities || []).map(e=>[e.offset,e]));
  const parts=[];
  let width=0;
  for(const {segment,index} of segmenter.segment(title)){
    const attr=slots.get(index);
    const id=attr?.length===segment.length && /^[1-9]\d{0,18}$/.test(attr.documentId)?attr.documentId:undefined;
    const size=id?emojiSize:measure(segment);
    if(width+size>limit){
      const ellipsis=measure('…');
      while(parts.length && width+ellipsis>limit)width-=parts.pop().width;
      if(ellipsis<=limit){parts.push({text:'…',width:ellipsis});width+=ellipsis;}
      break;
    }
    parts.push({text:segment,id,width:size});width+=size;
  }
  return {parts,width};
}
