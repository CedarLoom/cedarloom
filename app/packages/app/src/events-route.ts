import { PassThrough } from 'node:stream';
import { changeRoots, rootOf, type WatcherEvent, watchConfigs, watchedRepos, watchWatcher } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import type { Machine } from './route-context.ts';

// How long until a client asks again for a stream without the watcher's changes: its folder is missing or its watch failed.
const RETRY_MS = 60_000;

// One event of the stream, as OpenAPI describes a stream before 3.2.
const STREAM = z
  .object({
    event: z.enum([
      'run.changed',
      'proposals.changed',
      'choices.changed',
      'store.changed',
      'settings.changed',
      'answers.changed',
      'held.changed',
    ]),
    data: z.string().meta({ contentMediaType: 'application/json' }),
  })
  .meta({
    description:
      'Server-sent events: `run.changed` with `{"runId"}` when a run of the watcher changed, `proposals.changed` with `{}` when its local proposals did, `choices.changed` with `{}` when it recorded a decision, `store.changed` with `{}` when a poll stored its data, `settings.changed` with `{}` when a config file or host.json changed, or the setup checks were read anew for another version of the installed command, `answers.changed` with `{}` when this app read a kept answer anew, `held.changed` with `{}` when the answers it holds back did.',
  });
const eventFrame = ({ event, data }: z.infer<typeof STREAM>): string => `event: ${event}\ndata: ${data}\n\n`;

// The top of each watched repository's clone, whose cedarloom.json sets its settings.
const clonesOf = async (exec: Machine['exec']): Promise<string[]> => {
  const list = await watchedRepos(exec);
  return list.ok ? changeRoots(list.value.repos, rootOf).map(({ root }) => root) : [];
};

/**
 * GET /api/events: a server-sent event stream of the changes in the watcher's state folder, of the config files and of the
 * kept answers read anew, and of the answers held back, open until the client leaves. A watch that fails is logged; that stream, and one opened while the folder is
 * missing, ends after RETRY_MS, so the client's next one follows a watcher that starts later.
 */
export const eventRoutes = (
  app: FastifyInstance,
  { watcher, answered, exec, userConfig }: Pick<Machine, 'watcher' | 'answered' | 'exec' | 'userConfig'>,
  log: (error: unknown) => void,
): void => {
  const schema = { response: { 200: { content: { 'text/event-stream': { schema: STREAM } } }, ...ERRORS } };
  app.get('/api/events', { schema }, (_req, reply) => {
    const stream = new PassThrough();
    const send = ({ type, ...data }: WatcherEvent | { type: 'answers.changed' | 'held.changed' }): void =>
      void stream.write(eventFrame({ event: type, data: JSON.stringify(data) }));
    const renewed = (): void => send({ type: 'answers.changed' });
    const held = (): void => send({ type: 'held.changed' });
    let retry: NodeJS.Timeout | undefined;
    const endLater = (): void => {
      retry ??= setTimeout(() => stream.end(), RETRY_MS);
    };
    const stop = watchWatcher(watcher, send, (error) => {
      log(error);
      endLater();
    });
    if (stop === null) endLater();
    const changed = (): void => send({ type: 'settings.changed' });
    const stopConfigs = watchConfigs({ userConfig, clones: () => clonesOf(exec) }, changed, log);
    answered.on('read', renewed).on('held', held).on('installed', changed);
    reply.raw.once('close', () => {
      answered.off('read', renewed).off('held', held).off('installed', changed);
      clearTimeout(retry);
      stop?.();
      stopConfigs();
      stream.end();
    });
    // A comment first, so the headers go out and the client sees the stream open before the first change. On macOS the
    // watch starts a moment after this; a change in that moment is not sent.
    stream.write(': open\n\n');
    return reply.header('content-type', 'text/event-stream').send(stream);
  });
};
