import { printable } from '@cedarloom/core';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import type { Metrics } from './metrics.ts';

// A stream stays open until its client leaves, so its time says nothing of the server; the report of a measure is no route to time.
const STREAMS = new Set(['/api/events', '/api/live/runs/:runId/log']);
const untimed = (route: string, method: string): boolean =>
  STREAMS.has(route) || (route === '/api/metrics' && method === 'POST');

/** Records each API route's latency by its route pattern, never its path, so the values in a path stay out of the file. */
export const timeRoutes = (app: FastifyInstance, metrics: Metrics): void => {
  // The time since the process started, once the server listens, is its startup.
  app.addHook('onListen', async () => metrics.record({ kind: 'startup', ms: Math.round(performance.now()) }));
  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions.url;
    if (route?.startsWith('/api/') !== true || untimed(route, req.method)) return;
    metrics.record({ kind: 'route', route, status: reply.statusCode, ms: Math.round(reply.elapsedTime) });
  });
};

const Reported = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('render'), view: z.string().max(100), ms: z.int().min(0).max(3_600_000) }),
    z.strictObject({ kind: z.literal('error'), message: z.string().max(1000) }),
  ])
  .meta({ id: 'ClientMeasure' });

const Recorded = z.strictObject({}).meta({ id: 'MetricsRecorded' });

// What a client error says is cut to a line, so a stack or a pasted value never fills the file.
const MESSAGE = 200;

/** POST /api/metrics: the page reports how long a view took to render, or an error it threw. */
export const metricsRoutes = (app: FastifyInstance, metrics: Metrics): void => {
  app
    .withTypeProvider<ZodTypeProvider>()
    .post('/api/metrics', { schema: { body: Reported, response: { 200: Recorded, ...ERRORS } } }, async ({ body }) => {
      // The browser's notice that a resize observer deferred a report to the next frame: nothing failed.
      if (body.kind === 'error' && body.message.startsWith('ResizeObserver loop')) return {};
      metrics.record(
        body.kind === 'error' ? { kind: 'error', message: printable(body.message.slice(0, MESSAGE)) } : body,
      );
      return {};
    });
};
