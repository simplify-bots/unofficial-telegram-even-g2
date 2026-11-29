import {deflateSync} from 'node:zlib';
import {readFileSync} from 'node:fs';

// The second page contains only a raster floor plan. It has no PDF text layer.
export function samplePDF(){
  const w=250,h=340,pixels=Buffer.alloc(w*h,255);
  function wall(x,y,width,height){
    for(let row=y;row<y+height;row++)pixels.fill(35,row*w+x,row*w+x+width);
  }
  for(const y of [14,78,162,240,318])wall(12,y,225,3);
  for(const x of [12,98,234])wall(x,14,3,307);
  wall(160,78,3,83);wall(140,240,3,79);
  for(let i=0;i<9;i++)wall(186,174+i*6,30,2);
  const stream=(data,params='')=>{
    const bytes=Buffer.from(data);
    return Buffer.concat([Buffer.from('<< '+params+' /Length '+bytes.length+' >>\nstream\n'),bytes,Buffer.from('\nendstream')]);
  };
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 440 600] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 440 600] /Resources << /XObject << /Scan 8 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('BT /F1 28 Tf 25 554 Td (Studio North) Tj 0 -33 Td /F1 18 Tf (Lobby drawing notes) Tj 0 -45 Td /F1 13 Tf (Warm finish approved for the lobby.) Tj 0 -27 Td (Issue the revised drawing at 3 p.m.) Tj ET\n25 501 390 1 re f'),
    stream('q 440 0 0 600 0 0 cm /Scan Do Q'),stream(deflateSync(pixels),
      '/Type /XObject /Subtype /Image /Width '+w+' /Height '+h+' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode')
  ];
  const parts=[Buffer.from('%PDF-1.4\n')],offsets=[0];let offset=parts[0].length;
  for(const [i,object] of objects.entries()){
    const part=Buffer.concat([Buffer.from((i+1)+' 0 obj\n'),Buffer.from(object),Buffer.from('\nendobj\n')]);
    offsets.push(offset);parts.push(part);offset+=part.length;
  }
  const xref=offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('');
  parts.push(Buffer.from('xref\n0 9\n0000000000 65535 f \n'+xref+'trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n'+offset+'\n%%EOF'));
  return Buffer.concat(parts);
}

export function sampleDocuments(){
  const pdf={name:'Studio North - lobby.pdf',mime:'application/pdf',bytes:samplePDF()};
  const text={name:'Заметки.txt',mime:'text/plain',bytes:Buffer.from('\ufeffЧертёж вестибюля\n\n'+
    'Заказчик утвердил тёплую отделку. Обновлённый чертёж отправляем к трём часам.\n\n'+
    'Освещение\nПроверить образец дуба у северного окна при дневном свете.\n\n'+
    'План на пятницу\nСверить высоту стойки с чертежом.\nОставить свободным проход к лифту.\n\nКонец заметок.')};
  const protectedPDF={...pdf,name:'Locked.pdf',bytes:readFileSync(new URL('./fixtures/password-protected.pdf',import.meta.url))};
  return new Map([[64,pdf],[67,pdf],[68,text],[69,{...pdf,bytes:Buffer.from('invalid PDF')}],[70,protectedPDF],[174,text]]);
}
