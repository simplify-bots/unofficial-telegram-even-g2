import {Api,utils} from 'teleproto';
import {Raw} from 'teleproto/events';

export async function telegramTranscript(client, entry, msgId, signal, { reportPending = false, onPartial, onTrial } = {}) {
  const events = new Raw({types: [Api.UpdateTranscribedAudio]});
  const complete = Promise.withResolvers();
  const early = new Map();
  const timeout = AbortSignal.timeout(onPartial ? 120000 : 45000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let expected, partial, finished = false;
  const accept = update => {
    if (finished || stop.aborted) return;
    if (!update.pending) {
      finished = true;
      complete.resolve(update.text);
      return;
    }
    const text = update.text?.trim() || '';
    if (text !== partial && (text || partial === undefined)) {
      partial = text;
      onPartial?.(text);
    }
  };
  const receive = update => {
    if (update.msgId !== msgId || utils.getPeerId(update.peer).toString() !== entry.row.id) return;
    const key = String(update.transcriptionId);
    if (key === expected) accept(update);
    else if (expected === undefined && early.get(key)?.pending !== false) early.set(key, {pending:!!update.pending, text:update.text});
  };
  const cancel = () => complete.resolve(null);
  client.addEventHandler(receive, events);
  stop.addEventListener('abort', cancel, {once:true});
  try {
    stop.throwIfAborted();
    const first = await Promise.race([
      client.invoke(new Api.messages.TranscribeAudio({peer: entry.peer, msgId})),
      complete.promise,
    ]);
    if (first === null) stop.throwIfAborted();
    onTrial?.(first.trialRemainsNum,first.trialRemainsUntilDate);
    expected = String(first.transcriptionId);
    let text = first.text;
    if (first.pending) {
      const update = early.get(expected);
      if (!update || update.pending) accept(first);
      if (update) accept(update);
      text = stop.aborted ? null : await complete.promise;
    }
    if (reportPending && first.pending && stop.aborted && !signal?.aborted) return {pending:true, ...(partial && {partial})};
    stop.throwIfAborted();
    if (typeof text !== 'string') throw Error('Некорректный ответ Telegram при расшифровке.');
    const transcript = text.trim();
    return transcript ? {text:transcript} : {noSpeech:true};
  } finally {
    stop.removeEventListener('abort', cancel);
    client.removeEventHandler(receive, events);
  }
}
