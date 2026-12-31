import { HookNameParam } from '@cedarloom/core';
import { hookList, hookTest, notifyTest } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import type { Machine } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';

// GET /api/hooks: the senders of incoming webhooks with their addresses. POST /api/notify/test and /api/hooks/:name/test:
// the tests of where notices go and of one sender.
export const deliveryRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/hooks', read(BODIES.hooks), async (_req, reply) => answer(reply, await hookList(exec)));
  routes.post('/api/notify/test', read(BODIES.notifyTest), async (_req, reply) =>
    answer(reply, await notifyTest(exec)),
  );
  routes.post(
    '/api/hooks/:name/test',
    { schema: { params: HookNameParam, response: { 200: BODIES.hookTest, ...ERRORS } } },
    async ({ params }, reply) => answer(reply, await hookTest(exec, params.name)),
  );
};
