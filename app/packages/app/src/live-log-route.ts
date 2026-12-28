import { PassThrough } from 'node:stream';
import { type RunLog, RunLogParams, type RunShow } from '@cedarloom/core';
import { type Exec, runLog, runShow } from '@cedarloom/use-cases';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import type { Machine } from './route-context.ts';

// How often an open live-log stream tails new output from the last offset.
const POLL_MS = 1000;
// Backoff sent when the stream stops due to an unexpected error, matching events-route.ts.
const RETRY_MS = 60_000;
// Upper bound on concurrent live-log streams so tabs cannot multiply child-process polling unboundedly.
const MAX_STREAMS = 16;
// Maximum chunks drained after a run ends so a malformed mock cannot loop forever.
const MAX_FINAL_CHUNKS = 64;

// One event of the stream, as OpenAPI describes a stream before 3.2.
const STREAM = z
  .object({ event: z.enum(['log', 'end']), data: z.string().meta({ contentMediaType: 'application/json' }) })
  .meta({
    description:
      'Server-sent events: `log` with `{"step","text","next","streams"}` as new redacted lines arrive from `cedarloom run log --json`, or once with `streams` false for a step whose worker keeps no output, and `end` with `{"outcome"}` when the run ends.',
  });

const eventFrame = ({ event, data }: z.infer<typeof STREAM>): string => `event: ${event}\ndata: ${data}\n\n`;
const logFrame = ({ step, text, next, streams }: RunLog): string =>
  eventFrame({ event: 'log', data: JSON.stringify({ step, text, next, streams }) });
const endFrame = (outcome: string | null): string => eventFrame({ event: 'end', data: JSON.stringify({ outcome }) });
const retryFrame = `retry: ${String(RETRY_MS)}\n\n`;

const exitCodeOf = (refusal: { code: string; params: Record<string, unknown> }): number | null =>
  refusal.code === 'command.failed' && typeof refusal.params['exitCode'] === 'number'
    ? refusal.params['exitCode']
    : null;

const disconnected = (req: FastifyRequest, reply: FastifyReply): boolean =>
  req.raw.destroyed || reply.raw.destroyed || reply.raw.closed;

// Writes one frame to `stream` and waits for drain under backpressure, aborting if the stream closes.
const writeFrame = (stream: PassThrough, frame: string, closed: () => boolean): Promise<boolean> => {
  if (closed() || stream.destroyed || stream.writableEnded) return Promise.resolve(false);
  if (stream.write(frame)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean): void => {
      stream.off('drain', onDrain);
      stream.off('close', onClose);
      stream.off('error', onClose);
      resolve(ok);
    };
    const onDrain = (): void => done(!closed() && !stream.destroyed);
    const onClose = (): void => done(false);
    stream.once('drain', onDrain);
    stream.once('close', onClose);
    stream.once('error', onClose);
  });
};

interface TailCursor {
  step: string | null;
  offset: number;
  /** The step last told to keep no output. */
  silent: string | null;
}

interface StreamContext {
  exec: Exec;
  runId: string;
  stream: PassThrough;
  cursor: TailCursor;
  closed: () => boolean;
  stop: (finalFrame?: string) => void;
  log: (error: unknown) => void;
}

const handleLogFailure = (
  ctx: StreamContext,
  refusal: { code: string; params: Record<string, unknown> },
  retried: boolean,
): 'retry' | 'idle' | 'stop' => {
  const code = exitCodeOf(refusal);
  if (code === 2 && ctx.cursor.offset > 0 && !retried) return 'retry';
  // A removed run is idle, so the state read that follows ends the stream.
  if (code === 1 || refusal.code === 'run.unknown') return 'idle';
  ctx.log(refusal);
  return 'stop';
};

const emitChunk = async (ctx: StreamContext, chunk: RunLog): Promise<'more' | 'idle' | 'stop'> => {
  const advanced = chunk.next > ctx.cursor.offset;
  ctx.cursor.step = chunk.step;
  ctx.cursor.offset = chunk.next;
  const silent = !chunk.streams && ctx.cursor.silent !== chunk.step;
  if (silent) ctx.cursor.silent = chunk.step;
  // Output that says nothing to a reader, such as a long tool result, may have more behind it.
  if (chunk.text.length === 0 && !silent) return advanced ? 'more' : 'idle';
  const wrote = await writeFrame(ctx.stream, logFrame(chunk), ctx.closed);
  if (!wrote) return 'stop';
  return advanced ? 'more' : 'idle';
};

const stepRotated = (cursor: TailCursor, step: string): boolean =>
  cursor.step !== null && step !== cursor.step && cursor.offset > 0;

// Reads one chunk from `cedarloom run log`, resetting to offset 0 when the run moves to a new worker step.
const tailChunk = async (ctx: StreamContext, retried = false): Promise<'more' | 'idle' | 'stop'> => {
  const read = await runLog(ctx.exec, ctx.runId, ctx.cursor.offset);
  if (ctx.closed()) return 'stop';
  if (!read.ok) {
    const action = handleLogFailure(ctx, read.refusal, retried);
    if (action !== 'retry') return action;
    ctx.cursor.offset = 0;
    return tailChunk(ctx, true);
  }
  if (!retried && stepRotated(ctx.cursor, read.value.step)) {
    ctx.cursor.step = read.value.step;
    ctx.cursor.offset = 0;
    return tailChunk(ctx, true);
  }
  return emitChunk(ctx, read.value);
};

// Drains remaining chunks after a run ends so output larger than one 1 MiB read is not truncated.
const drainFinal = async (ctx: StreamContext): Promise<'ok' | 'stop'> => {
  for (let i = 0; i < MAX_FINAL_CHUNKS; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each chunk starts at the next offset returned by the previous read
    const status = await tailChunk(ctx);
    if (status === 'stop') return 'stop';
    if (status === 'idle') return 'ok';
  }
  return 'ok';
};

const fetchState = async (ctx: StreamContext): Promise<RunShow['state'] | null> => {
  const shown = await runShow(ctx.exec, ctx.runId);
  if (ctx.closed()) return null;
  if (!shown.ok) {
    if (shown.refusal.code === 'run.unknown') ctx.stop(endFrame(null));
    else {
      ctx.log(shown.refusal);
      ctx.stop(retryFrame);
    }
    return null;
  }
  return shown.value;
};

interface StartTailOptions {
  exec: Exec;
  runId: string;
  initial: RunShow['state'];
  pollMs: number;
  active: Set<() => void>;
  log: (error: unknown) => void;
}

const endIfRunEnded = async (ctx: StreamContext, schedule: () => void, known?: RunShow['state']): Promise<void> => {
  const state = known ?? (await fetchState(ctx));
  if (state === null || ctx.closed()) return;
  if (state.endedAt === null) {
    schedule();
    return;
  }
  const drained = await drainFinal(ctx);
  ctx.stop(drained === 'ok' ? endFrame(state.outcome) : retryFrame);
};

// Reads the log first, and the run state only when that returns nothing new or the run is already known to have ended.
const runTick = async (ctx: StreamContext, schedule: () => void, known?: RunShow['state']): Promise<void> => {
  const ended = known !== undefined && known.endedAt !== null;
  const status = ended ? 'idle' : await tailChunk(ctx);
  if (status === 'stop') ctx.stop(retryFrame);
  else if (status === 'more') schedule();
  else await endIfRunEnded(ctx, schedule, known);
};

const startTail = ({
  exec,
  runId,
  initial,
  pollMs,
  active,
  log,
}: StartTailOptions): { stream: PassThrough; stop: () => void } => {
  const stream = new PassThrough();
  let closed = false;
  let timer: NodeJS.Timeout | undefined;
  const stop = (finalFrame?: string): void => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    active.delete(stop);
    if (!stream.destroyed && !stream.writableEnded) stream.end(finalFrame);
  };
  active.add(stop);
  stream.once('close', () => stop());
  stream.on('error', () => stop());
  stream.write(': open\n\n');

  const ctx: StreamContext = {
    exec,
    runId,
    stream,
    cursor: { step: null, offset: 0, silent: null },
    closed: () => closed,
    stop,
    log,
  };
  const fail = (error: unknown): void => {
    log(error);
    stop(retryFrame);
  };
  const next = (): void => {
    if (closed) return;
    timer = setTimeout(() => void runTick(ctx, next).catch(fail), pollMs);
    timer.unref();
  };
  void runTick(ctx, next, initial).catch(fail);
  return { stream, stop };
};

/**
 * GET /api/live/runs/:runId/log: a read-only server-sent event stream of a flow run's running step output, read through
 * `cedarloom run log --json` from the last offset so ANSI escapes and secrets stay stripped. Answers 404 for an unknown
 * run and closes when the run ends or the client disconnects.
 */
export const liveLogRoutes = (
  app: FastifyInstance,
  { exec, version }: Pick<Machine, 'exec' | 'version'>,
  log: (error: unknown) => void,
  pollMs = POLL_MS,
): void => {
  const { refuse } = replies(version);
  const active = new Set<() => void>();
  let inflight = 0;
  let closing = false;
  app.addHook('onClose', async () => {
    closing = true;
    for (const stop of active) stop();
  });
  const schema = {
    params: RunLogParams,
    response: { 200: { content: { 'text/event-stream': { schema: STREAM } } }, ...ERRORS },
  };
  app.get<{ Params: RunLogParams }>('/api/live/runs/:runId/log', { schema }, async (req, reply) => {
    if (active.size + inflight >= MAX_STREAMS) {
      return refuse(reply, { code: 'run.streams-busy', params: { limit: MAX_STREAMS } });
    }
    inflight += 1;
    let initial: Awaited<ReturnType<typeof runShow>>;
    try {
      initial = await runShow(exec, req.params.runId);
    } finally {
      inflight -= 1;
    }
    if (disconnected(req, reply)) {
      reply.hijack();
      return reply;
    }
    if (!initial.ok) return refuse(reply, initial.refusal);
    if (closing) {
      const ended = new PassThrough();
      ended.end(`: open\n\n${retryFrame}`);
      return reply.header('content-type', 'text/event-stream').send(ended);
    }
    const { stream, stop } = startTail({ exec, runId: req.params.runId, initial: initial.value, pollMs, active, log });
    reply.raw.once('close', () => stop());
    if (disconnected(req, reply)) stop();
    return reply.header('content-type', 'text/event-stream').send(stream);
  });
};
