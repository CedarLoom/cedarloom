import { expect, it, onTestFinished, vi } from 'vitest';
import { eventStream } from './event-stream.ts';

it('sends the kept key, tells each event over cut chunks, opens again after the end and closes on a refusal', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const store = new Map([['cedarloom-session', 'key-1']]);
  vi.stubGlobal('localStorage', { getItem: (name: string) => store.get(name) ?? null });
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const encoded = new TextEncoder().encode(': open\n\nevent: log\ndata: {"text":"a: ü"}\n\nretry: 60000\n\n');
  // Cut inside the two bytes of ü.
  const cut = encoded.indexOf(0xc3) + 1;
  const body = new ReadableStream({
    start: (controller) => {
      controller.enqueue(encoded.slice(0, cut));
      controller.enqueue(encoded.slice(cut));
      controller.close();
    },
  });
  const answers = [new Response(body), new Response('{}', { status: 401 })];
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, { headers }: RequestInit) => {
    sent.push([url, headers]);
    return answers.shift();
  });
  const heard: unknown[] = [];
  const stream = eventStream('/api/events');
  onTestFinished(() => stream.close());
  for (const type of ['open', 'log', 'error'])
    stream.addEventListener(type, (event) =>
      heard.push(event instanceof MessageEvent ? event.data : [type, stream.readyState]),
    );
  await vi.waitFor(() => expect(heard).toEqual([['open', 1], '{"text":"a: ü"}', ['error', 0]]));
  // Another tab signed in to a restarted app in between.
  store.set('cedarloom-session', 'key-2');
  await vi.advanceTimersByTimeAsync(60_000);
  await vi.waitFor(() => expect(heard.slice(3)).toEqual([['error', 2]]));
  expect(sent).toEqual([
    ['/api/events', { 'x-cedarloom-session': 'key-1' }],
    ['/api/events', { 'x-cedarloom-session': 'key-2' }],
  ]);
});
