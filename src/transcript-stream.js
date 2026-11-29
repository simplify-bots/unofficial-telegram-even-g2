export async function readProgressStream(response, onPartial) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) throw new Error('Не удалось подключиться к серверу.');
      const lines = (buffer + decoder.decode(value, {stream:true})).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if(!line.trim())continue;
        let update;
        try{update=JSON.parse(line);}catch{throw new Error('Не удалось подключиться к серверу.');}
        if(!update || typeof update!=='object')throw new Error('Не удалось подключиться к серверу.');
        if (update.done === true) {
          if (update.ok===false || (update.ok!==true && update.error)) {
            throw Object.assign(new Error(update.error),{status:update.status,retryAfterMs:(update.retryAfter || 0)*1000});
          }
          return update;
        }
        if (update.partial!=null) onPartial(update.partial);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export {readProgressStream as readTranscriptStream};
