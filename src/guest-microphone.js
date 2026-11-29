// Present browser audio to the same 16 kHz mono PCM path used by the glasses.
export function browserGuestMicrophone(receive){
  let stream,context;
  async function close(){
    stream?.getTracks().forEach(track=>track.stop());stream=null;
    const previous=context;context=null;
    if(previous && previous.state!=='closed')await previous.close();
  }
  return {async audioControl(enable){
    if(!enable){await close();return true;}
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw Error('Для микрофона нужен HTTPS или localhost.');
      context=new AudioContext({sampleRate:16000});
      await context.resume();
      stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1}});
      await context.audioWorklet.addModule(new URL('./guest-audio-worklet.js',import.meta.url));
      const processor=new AudioWorkletNode(context,'studio-pcm');
      processor.port.onmessage=e=>receive(new Uint8Array(e.data));
      context.createMediaStreamSource(stream).connect(processor);
      processor.connect(context.destination);
      return true;
    }catch(error){await close();throw error;}
  }};
}
