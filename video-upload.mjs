import {execFile} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {AppError} from './telegram.mjs';

const run=promisify(execFile);
const inputOptions=['-v','error','-protocol_whitelist','file,pipe','-f','mov'];

export async function prepareVideo(file){
  const dir=await mkdtemp(join(tmpdir(),'even-video-'));
  try{
    const input=join(dir,'input.mp4'),output=join(dir,'video.mp4'),cover=join(dir,'cover.jpg');
    await writeFile(input,new Uint8Array(await file.arrayBuffer()),{mode:0o600});
    const probe=await run('ffprobe',[...inputOptions,'-show_streams','-show_format','-of','json',input],{timeout:10000});
    const {streams,format}=JSON.parse(probe.stdout);
    const track=streams.find(s=>s.codec_type==='video' && !s.disposition?.attached_pic);
    const audio=streams.find(s=>s.codec_type==='audio');
    const duration=Number(track?.duration || format.duration);
    if(!track?.width || !track.height || track.width*track.height>33554432 || !(duration>0) || !Number.isFinite(duration))
      throw new AppError(400,'Не удалось прочитать видео.');
    const rotate=Math.abs(Number(track.side_data_list?.find(s=>s.rotation!==undefined)?.rotation || 0))%180===90;
    const width=rotate?track.height:track.width,height=rotate?track.width:track.height;
    const maps=['-map','0:'+track.index,...(audio?['-map','0:'+audio.index]:[])];
    // Rewrap the original streams. Moving the index to the front enables progressive playback.
    await run('ffmpeg',['-nostdin',...inputOptions,'-i',input,...maps,'-map_metadata','-1','-map_chapters','-1',
      '-c','copy','-movflags','+faststart',output],{timeout:30000});
    await run('ffmpeg',['-nostdin',...inputOptions,'-max_pixels','33554432','-i',input,'-map','0:'+track.index,
      '-frames:v','1','-vf','scale=320:320:force_original_aspect_ratio=decrease','-q:v','5','-an',cover],{timeout:15000});
    return {file:new File([await readFile(output)],'video.mp4',{type:'video/mp4'}),
      thumb:new File([await readFile(cover)],'cover.jpg',{type:'image/jpeg'}),width,height,duration,silent:!audio};
  } catch(error){
    if(error instanceof AppError)throw error;
    throw new AppError(400,'Не удалось прочитать видео.');
  } finally {await rm(dir,{recursive:true,force:true});}
}
