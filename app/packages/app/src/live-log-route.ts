import { PassThrough } from 'node:stream';
import { type RunLog, RunLogParams, type RunShow } from '@cedarloom/core';
import { type Exec, runLog, runShow } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import type { Machine } from './route-context.ts';

// How often an open live-log stream checks the run and tails new output from the last offset.
const POLL_MS = 1000;

const STREAM = z.string().meta({
  description:
    'Server-sent events: `log` with `{"step","text","next"}` as new redacted lines arrive from `cedarloom run log --json`, and `end` with `{"outcome"}` when the run ends.',
});

const logFrame = ({ step, text, next }: Pick<RunLog, 'step' | 'text' | 'next'>): string =>
  `event: log\ndata: ${JSON.stringify({ step, text, next })}\n\n`;

const endFrame = (outcome: string | null): string => `event: end\ndata: ${JSON.stringify({ outcome })}\n\n`;

const runningStepOf = (state: RunShow['state']): string | null =>
  state.steps.findLast(({ status }) => status === 'running')?.step ?? null;

const exitCodeOf = (refusal: { code: string; params: Record<string, unknown> }): number | null =>
  refusal.code === 'command.failed' && typeof refusal.params['exitCode'] === 'number'
    ? refusal.params['exitCode']
    : null;

interface TailCursor {
  step: string | null;
  offset: number;
}

interface StreamContext {
  exec: Exec;
  runId: string;
  pollMs: number;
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
): 'retry' | 'ok' | 'stop' => {
  const code = exitCodeOf(refusal);
  if (code === 2 && ctx.cursor.offset > 0 && !retried) return 'retry';
  if (code === 1) return 'ok';
  ctx.log(refusal);
  return 'stop';
};

const tailChunk = async (ctx: StreamContext, retried = false): Promise<'ok' | 'stop'> => {
  const read = await runLog(ctx.exec, ctx.runId, ctx.cursor.offset);
  if (ctx.closed()) return 'stop';
  if (!read.ok) {
    const action = handleLogFailure(ctx, read.refusal, retried);
    if (action !== 'retry') return action;
    ctx.cursor.offset = 0;
    return tailChunk(ctx, true);
  }
  const rotated = ctx.cursor.step !== null && read.value.step !== ctx.cursor.step && ctx.cursor.offset > 0;
  if (rotated && !retried) {
    ctx.cursor.step = read.value.step;
    ctx.cursor.offset = 0;
    return tailChunk(ctx, true);
  }
  ctx.cursor.step = read.value.step;
  ctx.cursor.offset = read.value.next;
  if (read.value.text.length > 0) ctx.stream.write(logFrame(read.value));
  return 'ok';
};

const fetchState = async (ctx: StreamContext, known?: RunShow['state']): Promise<RunShow['state'] | null> => {
  if (known !== undefined) return known;
  const shown = await runShow(ctx.exec, ctx.runId);
  if (ctx.closed()) return null;
  if (!shown.ok) {
    if (shown.refusal.code === 'run.unknown') ctx.stop(endFrame(null));
    else {
      ctx.log(shown.refusal);
      ctx.stop();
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

const syncStep = (cursor: TailCursor, state: RunShow['state']): void => {
  const currentStep = runningStepOf(state);
  if (currentStep !== null && cursor.step !== null && currentStep !== cursor.step) {
    cursor.step = currentStep;
    cursor.offset = 0;
  }
};

const runTick = async (ctx: StreamContext, schedule: () => void, known?: RunShow['state']): Promise<void> => {
  const state = await fetchState(ctx, known);
  if (state === null || ctx.closed()) return;
  syncStep(ctx.cursor, state);
  if ((await tailChunk(ctx)) === 'stop') {
    ctx.stop();
    return;
  }
  if (state.endedAt !== null) {
    ctx.stop(endFrame(state.outcome));
    return;
  }
  schedule();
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
    if (!stream.writableEnded) stream.end(finalFrame);
  };
  active.add(stop);
  stream.write(': open\n\n');

  const ctx: StreamContext = {
    exec,
    runId,
    pollMs,
    stream,
    cursor: { step: runningStepOf(initial), offset: 0 },
    closed: () => closed,
    stop,
    log,
  };
  const fail = (error: unknown): void => {
    log(error);
    stop();
  };
  const next = (): void => {
    timer = setTimeout(() => void runTick(ctx, next).catch(fail), pollMs);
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
  app.addHook('onClose', async () => {
    for (const stop of active) stop();
  });
  const schema = {
    params: RunLogParams,
    response: { 200: { content: { 'text/event-stream': { schema: STREAM } } }, ...ERRORS },
  };
  app.get<{ Params: RunLogParams }>('/api/live/runs/:runId/log', { schema }, async ({ params: { runId } }, reply) => {
    const initial = await runShow(exec, runId);
    if (!initial.ok) return refuse(reply, initial.refusal);
    const { stream, stop } = startTail({ exec, runId, initial: initial.value, pollMs, active, log });
    reply.raw.once('close', () => stop());
    return reply.header('content-type', 'text/event-stream').send(stream);
  });
};
