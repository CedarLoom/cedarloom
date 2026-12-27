// The code of the thread http.mts sends its requests from.
import type { MessagePort } from 'node:worker_threads';

export type HttpRequest = { method: string; url: string; headers: Record<string, string>; body?: string | Uint8Array<ArrayBuffer> };
// response: the JSON text of an HttpResponse (http.mts).
export type Answer = { response: string } | { error: string };
export type WorkerData = { port: MessagePort; done: Int32Array };

// Fetches one request at a time, following no redirect, posts its answer to port and wakes the caller that waits on done. http.mts runs
// its source as the whole thread, so it uses nothing from outside its own body.
export function serve(): void {
  const { port, done } = process.getBuiltinModule('node:worker_threads').workerData as WorkerData;
  // A response is refused above this length, in characters.
  const MAX_LENGTH = 64 << 20;
  const answer = async ({ method, url, headers, body }: HttpRequest): Promise<Answer> => {
    let request: Request;
    // The error of a request that cannot be built quotes its header or URL, which may hold the token.
    try { request = new Request(url, { method, headers, redirect: 'manual', signal: AbortSignal.timeout(120_000), ...(body === undefined ? {} : { body }) }); }
    catch { return { error: 'the request is not valid: check the host and the token for a character HTTP does not allow' }; }
    try {
      const res = await fetch(request);
      const decoder = new TextDecoder();
      let read = '';
      for await (const chunk of res.body ?? []) {
        read += decoder.decode(chunk, { stream: true });
        if (read.length > MAX_LENGTH) return { error: `the response of ${new URL(url).host} is over ${MAX_LENGTH} characters` };
      }
      return { response: JSON.stringify({ status: res.status, headers: Object.fromEntries(res.headers), body: read + decoder.decode() }) };
    } catch (e) {
      return { error: String((e as Error)?.message ?? e) };
    }
  };
  port.on('message', (request: HttpRequest) => void answer(request).then((result) => {
    port.postMessage(result);
    Atomics.store(done, 0, 1);
    Atomics.notify(done, 0);
  }));
}
