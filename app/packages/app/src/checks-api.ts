import { CheckEdit, CheckNew, CheckPick, CheckTry } from '@cedarloom/core';
import { checkCopy, checkEdit, checkEstimate, checkNew, checkReset, checks, checkTrial } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import { type Machine } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';

// GET /api/checks: every check with its switch and cost. GET /api/checks/trial: what a trial would grade and cost; POST runs it,
// which calls the judge and saves no score. POST /api/checks writes your check of a sentence, /copy your copy of a built-in one,
// /edit its rubric and /reset removes the copy.
export const checkRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer, output } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/checks', read(BODIES.checks), async (_req, reply) => answer(reply, await checks(exec)));
  const estimate = { schema: { querystring: CheckTry, response: { 200: BODIES.checkTrialEstimate, ...ERRORS } } };
  routes.get('/api/checks/trial', estimate, async ({ query }, reply) =>
    answer(reply, await checkEstimate(exec, query)),
  );
  const trial = { schema: { body: CheckTry, response: { 200: BODIES.checkTrial, ...ERRORS } } };
  routes.post('/api/checks/trial', trial, async ({ body }, reply) => answer(reply, await checkTrial(exec, body)));
  const response = { 200: BODIES.output, ...ERRORS };
  routes.post('/api/checks', { schema: { body: CheckNew, response } }, async ({ body }, reply) =>
    output(reply, await checkNew(exec, body)),
  );
  routes.post('/api/checks/copy', { schema: { body: CheckPick, response } }, async ({ body }, reply) =>
    output(reply, await checkCopy(exec, body)),
  );
  routes.post('/api/checks/edit', { schema: { body: CheckEdit, response } }, async ({ body }, reply) =>
    output(reply, await checkEdit(exec, body)),
  );
  routes.post('/api/checks/reset', { schema: { body: CheckPick, response } }, async ({ body }, reply) =>
    output(reply, await checkReset(exec, body)),
  );
};
