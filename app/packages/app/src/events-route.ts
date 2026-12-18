import { PassThrough } from 'node:stream';
import { type WatcherEvent, watchWatcher } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ERRORS } from './api.ts';

// The event's name and its JSON data, as one server-sent event.
const frame = (event: WatcherEvent): string =>
  event.type === 'run.changed'
    ? `event: run.changed\ndata: ${JSON.stringify({ runId: event.runId })}\n\n`
    : 'event: proposals.changed\ndata: {}\n\n';

// How long a client waits before it asks again for a stream that ended: its folder is missing or its watch failed.
const RETRY_MS = 60_000;

const STREAM = z.string().meta({
  description:
    'Server-sent events: `run.changed` with `{"runId"}` when a run of the watcher changed, `proposals.changed` with `{}` when its local proposals did.',
});

/**
 * GET /api/events: a server-sent event stream of the changes in the watcher's state folder `watcher`, open until the
 * client leaves. A watch that fails is logged and ends the stream; while the folder is missing, the stream ends at once.
 * Either tells the client to ask again after RETRY_MS, so it follows a watcher that starts later.
 */
export const eventRoutes = (app: FastifyInstance, watcher: string, log: (error: unknown) => void): void => {
  const schema = { response: { 200: { content: { 'text/event-stream': { schema: STREAM } } }, ...ERRORS } };
  app.get('/api/events', { schema }, (_req, reply) => {
    const stream = new PassThrough();
    const stop = watchWatcher(
      watcher,
      (event) => stream.write(frame(event)),
      (error) => {
        log(error);
        stream.end(`retry: ${String(RETRY_MS)}\n\n`);
      },
    );
    // A comment first, so the headers go out and the client sees the stream open before the first change. On macOS the
    // watch starts a moment after this; a change in that moment is not sent.
    stream.write(': open\n\n');
    if (stop === null) stream.end(`retry: ${String(RETRY_MS)}\n\n`);
    else
      reply.raw.once('close', () => {
        stop();
        stream.end();
      });
    return reply.header('content-type', 'text/event-stream').send(stream);
  });
};
