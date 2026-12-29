/** Most polls are JSON. On a slow read, each newline ends one complete
 * snapshot, even when the network splits a character or joins frames.
 */
export async function readFleetResponse(request, onProgress) {
  const response = await request;
  if (!response.ok) throw new Error(`fleet route ${response.status}`);
  if (response.headers?.get?.('content-type')?.split(';')[0] !== 'application/x-ndjson') return response.json();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('Fleet response ended before the reading finished');
      const lines = (text + decoder.decode(value, { stream: true })).split('\n');
      text = lines.pop();
      for (const line of lines) {
        const body = JSON.parse(line);
        if (!body?.sources) throw new Error('Incomplete Fleet reading');
        if (!body.pending) return body;
        onProgress(body);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// Progress extends only the silence timeout. Neither an unending stream nor
// a transport ignoring abort should be able to monopolize the shared poll.
export async function boundedFleetResponse(request, ctrl, onProgress, silenceMs, totalMs) {
  let silence, overall, restart;
  const deadline = new Promise((_, reject) => {
    const fail = message => { reject(new Error(message)); ctrl.abort(); };
    overall = setTimeout(() => fail('Fleet reading did not finish in time.'), totalMs);
    restart = () => {
      clearTimeout(silence);
      silence = setTimeout(() => fail(`fleet request timed out after ${silenceMs / 1000}s`), silenceMs);
    };
    restart();
  });
  try {
    const reading = readFleetResponse(request, body => {
      if (ctrl.signal.aborted) return;
      restart();
      onProgress(body);
    });
    return await Promise.race([reading, deadline]);
  } finally {
    clearTimeout(silence);
    clearTimeout(overall);
  }
}
