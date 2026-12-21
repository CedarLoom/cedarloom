import { CommandOutput, History, HistoryQuery, HistoryRevert } from '@cedarloom/core';
import { historyEntries, historyRevert } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import type { Machine } from './route-context.ts';

/**
 * GET /api/history: what was done and what happened in a window of the fixed list, newest first, as `cedarloom history`
 * reads it. POST /api/history/revert: reverts a config write the history holds, through the CLI's own config set.
 */
export const historyRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer, output } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const list = { schema: { querystring: HistoryQuery, response: { 200: History.meta({ id: 'History' }), ...ERRORS } } };
  routes.get('/api/history', list, async ({ query }, reply) => answer(reply, await historyEntries(exec, query)));
  const revert = {
    schema: { body: HistoryRevert.meta({ id: 'HistoryRevert' }), response: { 200: CommandOutput, ...ERRORS } },
  };
  routes.post('/api/history/revert', revert, async ({ body }, reply) =>
    output(reply, await historyRevert(exec, body)),
  );
};
