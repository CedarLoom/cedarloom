import { HookNameParam } from '@cedarloom/core';
import { chatDisconnect, chatPairing, chatSlackApp, hookList, hookTest, notifyTest } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import type { Machine } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';

// GET /api/chat/slack-app: the description of the Slack app. GET /api/chat/pairing reads the latest connect of a chat service,
// POST starts one and POST /api/chat/pairing/stop cancels it. POST /api/chat/disconnect ends a service's connection.
const chatRoutes = (app: FastifyInstance, { exec, spawn, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const pairing = chatPairing(spawn);
  // A connect must not outlive the app.
  app.addHook('onClose', async () => {
    pairing.stop();
  });
  routes.get('/api/chat/slack-app', read(BODIES.chatApp), async (_req, reply) =>
    answer(reply, await chatSlackApp(exec)),
  );
  const response = { 200: BODIES.chatPairing, ...ERRORS };
  routes.get('/api/chat/pairing', { schema: { response } }, async (_req, reply) =>
    answer(reply, { ok: true, value: pairing.read() }),
  );
  routes.post('/api/chat/pairing', { schema: { body: BODIES.chatConnect, response } }, async ({ body }, reply) =>
    answer(reply, pairing.start(body)),
  );
  routes.post('/api/chat/pairing/stop', { schema: { response } }, async (_req, reply) =>
    answer(reply, { ok: true, value: pairing.stop() }),
  );
  const disconnect = { schema: { body: BODIES.chatService, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/chat/disconnect', disconnect, async ({ body }, reply) =>
    answer(reply, await chatDisconnect(exec, body.service)),
  );
};

// GET /api/hooks: the senders of incoming webhooks with their addresses. POST /api/notify/test and /api/hooks/:name/test:
// the tests of where notices go and of one sender.
export const deliveryRoutes = (app: FastifyInstance, machine: Machine): void => {
  chatRoutes(app, machine);
  const { exec, version } = machine;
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
