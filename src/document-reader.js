export const readerFrame = {width:552, height:206, lines:9, columns:48};
export const textFormatError = 'Файл не похож на обычный текст.';

export function decodeDocumentText(bytes, charset) {
  const bom = bytes[0]===0xff && bytes[1]===0xfe ? 'utf-16le' :
    bytes[0]===0xfe && bytes[1]===0xff ? 'utf-16be' :
    bytes[0]===0xef && bytes[1]===0xbb && bytes[2]===0xbf ? 'utf-8' : '';
  const encoding=bom || charset || 'utf-8';
  let text;
  try {
    text=new TextDecoder(encoding,{fatal:true}).decode(bytes);
  } catch {
    if (bom || charset) throw Error(textFormatError);
    text=new TextDecoder('windows-1251').decode(bytes);
  }
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/u.test(text)) throw Error(textFormatError);
  return text.replace(/\r\n?|\f/g,'\n').replace(/\t/g,'    ');
}

function cellWidth(char) {
  if (/\p{Mark}|[\u200d\ufe0f]/u.test(char)) return 0;
  return /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff01-\uff60\u{1f000}-\u{1faff}\u{20000}-\u{3ffff}]/u.test(char) ? 2 : 1;
}

export function documentLines(text, columns=readerFrame.columns) {
  const rows=[];
  for (const paragraph of text.split('\n')) {
    let line='',width=0,breakAt=0,breakWidth=0;
    for (const char of paragraph) {
      const cells=cellWidth(char);
      while (width+cells>columns && line.length) {
        const cut=breakAt || line.length;
        rows.push(line.slice(0,cut));
        line=line.slice(cut);width=breakAt?width-breakWidth:0;breakAt=0;
      }
      line+=char;width+=cells;
      if (char===' ') {breakAt=line.length;breakWidth=width;}
    }
    rows.push(line);
  }
  return rows;
}

export function documentBounds(canvas, zoom) {
  const w=Math.round(readerFrame.width*zoom),h=Math.max(1,Math.round(w*canvas.height/canvas.width));
  return {w,h,maxX:w-readerFrame.width,maxY:Math.max(0,h-readerFrame.height)};
}
