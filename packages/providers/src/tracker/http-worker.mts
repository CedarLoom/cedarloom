// The thread http.mts sends its requests from: fetches one request at a time, posts its answer to port and wakes the caller that waits on done.
import { type MessagePort, workerData } from 'node:worker_threads';

// A response is refused above this length, in characters.
const MAX_LENGTH = 64 << 20;

export type HttpRequest = { method: string; url: string; headers: Record<string, string>; body?: string };
// response: the JSON text of an HttpResponse (http.mts).
export type Answer = { response: string } | { error: string };
export type WorkerData = { port: MessagePort; done: Int32Array };

async function answer({ method, url, headers, body }: HttpRequest): Promise<Answer> {
  try {
    const res = await fetch(url, { method, headers, redirect: 'error', signal: AbortSignal.timeout(120_000), ...(body === undefined ? {} : { body }) });
    const response = JSON.stringify({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
    return response.length > MAX_LENGTH ? { error: `the response of ${new URL(url).host} is over ${MAX_LENGTH} characters` } : { response };
  } catch (e) {
    return { error: String((e as Error)?.message ?? e) };
  }
}

const { port, done } = workerData as WorkerData;
port.on('message', (request: HttpRequest) => void answer(request).then((result) => {
  port.postMessage(result);
  Atomics.store(done, 0, 1);
  Atomics.notify(done, 0);
}));
