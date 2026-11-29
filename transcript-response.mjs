export async function sendProgressResult(response,signal,stream,run,formatError=error=>error) {
  const headers = {'Cache-Control':'no-store, no-transform', 'X-Content-Type-Options':'nosniff'};
  const onPartial = stream ? partial => {
    if (signal.aborted) return;
    if (!response.headersSent) response.writeHead(200, {...headers, 'Content-Type':'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering':'no'});
    response.write(JSON.stringify({partial}) + '\n');
  } : undefined;
  try {
    const body = await run(onPartial);
    if (signal.aborted) return;
    if (response.headersSent) return response.end(JSON.stringify({...body,done:true,ok:true}) + '\n');
    response.writeHead(200, {...headers, 'Content-Type':'application/json; charset=utf-8'});
    response.end(JSON.stringify(body));
  } catch (error) {
    if (signal.aborted) return;
    if (response.headersSent) {
      const {message,status,retryAfter}=formatError(error);
      return response.end(JSON.stringify({done:true,ok:false,error:message,status,retryAfter}) + '\n');
    }
    throw error;
  }
}

export {sendProgressResult as sendTranscript};
