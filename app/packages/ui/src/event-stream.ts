import { keyHeader } from './session-key.ts';

/** The part of an `EventSource` the page uses. */
export type EventStream = EventTarget & Pick<EventSource, 'close' | 'readyState' | 'CLOSED'>;

// How long until a stream that ended or broke opens again, until the server names another time.
const RETRY_MS = 3000;

// The fields of one event as the app's server writes it: `name: value` lines, a comment under the empty name.
const fieldsOf = (frame: string): Map<string, string> =>
  new Map(
    frame.split('\n').map((line): [string, string] => {
      const colon = line.indexOf(': ');
      return [line.slice(0, colon), line.slice(colon + 2)];
    }),
  );

/**
 * The server-sent events at `url`, read with `fetch`, as an `EventSource` sends no session key. Like one, it tells `open`,
 * each event by its name and `error`, opens again after the stream ended or broke, and closes for good on a refusal.
 * shortcut: it reads the frames this app's server writes, not every form the standard allows; upgrade for another server.
 */
export const eventStream = (url: string): EventStream => {
  const stopped = new AbortController();
  const { signal } = stopped;
  let retryMs = RETRY_MS;
  let reopen: ReturnType<typeof setTimeout> | undefined;
  const stream = Object.assign(new EventTarget(), {
    CLOSED: 2 as const,
    readyState: 0,
    close: (): void => {
      clearTimeout(reopen);
      stopped.abort();
      stream.readyState = stream.CLOSED;
    },
  });
  const tell = (frame: string): void => {
    const fields = fieldsOf(frame);
    retryMs = Number(fields.get('retry') ?? retryMs);
    const type = fields.get('event');
    if (type !== undefined && !signal.aborted)
      stream.dispatchEvent(new MessageEvent(type, { data: fields.get('data') }));
  };
  // Reads the stream to its end; false when the server refused it.
  const read = async (): Promise<boolean> => {
    const { ok, body } = await fetch(url, { headers: keyHeader(), signal });
    if (!ok || body === null) return false;
    stream.readyState = 1;
    stream.dispatchEvent(new Event('open'));
    let rest = '';
    const write = (text: string): void => {
      const frames = (rest + text).split('\n\n');
      rest = frames.pop() ?? '';
      for (const frame of frames) tell(frame);
    };
    await body.pipeThrough(new TextDecoderStream()).pipeTo(new WritableStream({ write }), { signal });
    return true;
  };
  const connect = async (): Promise<void> => {
    stream.readyState = 0;
    // A lost connection throws; the page hears of it as `error`, as of a stream that ended.
    const accepted = await read().catch(() => true);
    if (signal.aborted) return;
    stream.readyState = accepted ? 0 : stream.CLOSED;
    if (accepted) reopen = setTimeout(() => void connect(), retryMs);
    stream.dispatchEvent(new Event('error'));
  };
  void connect();
  return stream;
};
