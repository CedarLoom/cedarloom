import { ProjectChange, ProjectPlanQuery } from '@cedarloom/core';
import { changeProject, watchPlan } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import type { Machine } from './route-context.ts';
import { BODIES } from './route-schema.ts';

// GET /api/projects/plan: what adding a repository or an owner by `name`, or the repository of `folder`, would bring;
// without both, of the folder the app was started in. POST /api/projects/change: adds, removes, puts back or moves one,
// then `stale` drops the answers read from the watch list, also after a failure that wrote the config.
export const projectChangeRoutes = (app: FastifyInstance, machine: Machine, stale: () => void): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { answer, output } = replies(machine.version);
  const plan = { querystring: ProjectPlanQuery, response: { 200: BODIES.watchPlan, ...ERRORS } };
  routes.get('/api/projects/plan', { schema: plan }, async ({ query: { folder, name } }, reply) =>
    answer(reply, await watchPlan(machine.exec, name === undefined ? { folder: folder ?? machine.started } : { name })),
  );
  const change = { schema: { body: BODIES.projectChange, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/projects/change', change, async ({ body }, reply) => {
    try {
      return output(reply, await changeProject(machine.exec, ProjectChange.parse(body)));
    } finally {
      stale();
    }
  });
};
