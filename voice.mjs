import { spawn } from 'node:child_process';
import { Api } from 'teleproto';

export const pcmBytesPerSecond = 32000;
export const maxVoiceBytes = 120 * pcmBytesPerSecond;

export async function encodeVoice(pcm) {
  if (!Buffer.isBuffer(pcm) || pcm.length < pcmBytesPerSecond / 2 || pcm.length > maxVoiceBytes || pcm.length % 2) {
    throw new Error('Запиши от половины секунды до двух минут.');
  }
  const encoded = await new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', '16000', '-ac', '1',
      '-i', 'pipe:0', '-c:a', 'libopus', '-application', 'voip', '-b:a', '24k', '-f', 'ogg', 'pipe:1'],
      { stdio: ['pipe', 'pipe', 'ignore'], timeout: 20000 });
    const chunks = [];
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error('Ошибка кодирования голоса.')));
    child.stdin.end(pcm);
  });
  const duration = Math.max(1, Math.round(pcm.length / pcmBytesPerSecond));
  // Telegram packs 100 five-bit amplitude samples, least significant bit first.
  const peaks = Array.from({ length: 100 }, (_, i) => {
    const samples = pcm.length / 2;
    let peak = 0;
    for (let s = Math.floor(i * samples / 100); s < Math.floor((i + 1) * samples / 100); s++) {
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(s * 2)));
    }
    return peak;
  });
  const maximum = Math.max(1, ...peaks);
  const waveform = Buffer.alloc(63);
  peaks.forEach((peak, i) => {
    const shift = i * 5 % 8;
    const byte = Math.floor(i * 5 / 8);
    const level = Math.round(peak / maximum * 31);
    waveform[byte] |= level << shift;
    if (shift > 3) waveform[byte + 1] |= level >> (8 - shift);
  });
  return { file: new File([encoded], 'voice.ogg', { type: 'audio/ogg' }), voiceNote: true,
    attributes: [new Api.DocumentAttributeAudio({ voice: true, duration, waveform })] };
}
