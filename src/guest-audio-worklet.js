class StudioPCM extends AudioWorkletProcessor {
  process(inputs){
    const input=inputs[0]?.[0];
    if(input?.length){
      // Forward each completed block so stopping after a short word doesn't drop its ending.
      const samples=Int16Array.from(input,value=>Math.round(Math.max(-1,Math.min(1,value))*32767));
      this.port.postMessage(samples.buffer,[samples.buffer]);
    }
    return true;
  }
}
registerProcessor('studio-pcm',StudioPCM);
