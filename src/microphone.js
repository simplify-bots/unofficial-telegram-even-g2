import { AudioInputSource } from '@evenrealities/even_hub_sdk';

const bytesPerSecond = 32000;
const limit = bytesPerSecond * 120;
const samplesPerBar = 2000;
const visibleBars = 40;

export function glassesMicrophone(getBridge, onSeconds, onLimit) {
  let capture;
  let closing = Promise.resolve();

  async function stop() {
    const current = capture;
    capture = null;
    if (!current) return null;
    clearTimeout(current.timer);
    closing = current.started.then(ok => ok && current.bridge.audioControl(false)).catch(() => {});
    await closing;
    return new Blob(current.chunks, { type: 'application/octet-stream' });
  }

  return {
    async start() {
      if (capture) throw new Error('Запись уже идёт.');
      const bridge = getBridge();
      if (!bridge) throw new Error('Открой чат на G2 или в Even Hub Simulator, чтобы использовать микрофон очков.');
      const current = { chunks: [], bytes: 0, bridge, timer: 0, waveform: [], samples: 0, peak: 0, bars: 0 };
      capture = current;
      current.started = closing.then(() => {
        if (capture !== current) return false;
        current.receiving = true;
        return bridge.audioControl(true, AudioInputSource.Glasses);
      });
      try {
        const opened = await current.started;
        if (capture !== current) throw new Error('Запись остановлена.');
        if (!opened) throw new Error('Even не открыл микрофон. Проверь подключение и разрешение на запись.');
        current.timer = setTimeout(onLimit, 120000);
      } catch (error) {
        if (capture === current) await stop();
        throw error;
      }
    },
    receive(audio) {
      if (!capture?.receiving || audio.source === AudioInputSource.Phone || !audio.audioPcm?.length) return;
      const chunk = audio.audioPcm.slice(0, limit - capture.bytes);
      const previous = Math.floor(capture.bytes / bytesPerSecond);
      const previousBars = capture.bars;
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      for (let offset = 0; offset + 1 < view.byteLength; offset += 2) {
        capture.peak = Math.max(capture.peak, Math.abs(view.getInt16(offset, true)));
        if (++capture.samples !== samplesPerBar) continue;
        capture.waveform.push(Math.min(31, Math.round(31 * Math.sqrt(capture.peak / 32768))));
        if (capture.waveform.length > visibleBars) capture.waveform.shift();
        capture.samples = 0;
        capture.peak = 0;
        capture.bars++;
      }
      capture.chunks.push(chunk);
      capture.bytes += chunk.length;
      const seconds = Math.floor(capture.bytes / bytesPerSecond);
      if (seconds !== previous || Math.floor(capture.bars / 2) !== Math.floor(previousBars / 2)) {
        onSeconds(seconds, capture.waveform.slice());
      }
      if (capture.bytes === limit) onLimit();
    },
    stop,
  };
}
