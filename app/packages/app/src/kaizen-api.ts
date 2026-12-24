import { JudgeWrong, MeasureScope, MeasureWindow, OwnerScore, ScoreTask } from '@cedarloom/core';
import {
  improvements,
  judgeWrong,
  mishapLog,
  ownerScore,
  proposalDismiss,
  proposalRestore,
  proposalFile,
  proposalList,
  rubricScores,
  scoreEstimate,
  scoreTasks,
  scoreUnscored,
} from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import { type Machine } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';
import { scopeOf, windowRead } from './reports-api.ts';

// GET /api/scores and /api/improvements: the rubric scores and the kaizen skill's ranked causes of a window. GET
// /api/mishaps: the mishap log by cause. GET /api/score/estimate: what grading one task would run and its estimated
// tokens, without calling the judge. GET /api/score/unscored: the same for each finished task without a score row. POST
// /api/score: grades the due jobs of one or more tasks with the rubric judge. POST /api/score/mine and /api/score/wrong: keep
// the owner's own score of a task, and their verdict that a judge got a check wrong.
export const kaizenRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer, output } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const scores = {
    schema: {
      querystring: MeasureScope.extend({ since: MeasureWindow }),
      response: { 200: BODIES.scores, ...ERRORS },
    },
  };
  routes.get('/api/scores', scores, async ({ query: { since, ...scope } }, reply) =>
    answer(reply, await rubricScores(exec, since, scopeOf(scope))),
  );
  routes.get('/api/improvements', windowRead(BODIES.improvements), async ({ query: { since } }, reply) =>
    answer(reply, await improvements(exec, since)),
  );
  routes.get('/api/mishaps', read(BODIES.mishaps), async (_req, reply) => answer(reply, await mishapLog(exec)));
  // Only a checked owner/repo#n reaches the command line.
  const estimate = { schema: { querystring: ScoreTask, response: { 200: BODIES.scoreEstimate, ...ERRORS } } };
  routes.get('/api/score/estimate', estimate, async ({ query }, reply) =>
    answer(reply, await scoreEstimate(exec, query)),
  );
  routes.get('/api/score/unscored', read(BODIES.scoreUnscored), async (_req, reply) =>
    answer(reply, await scoreUnscored(exec)),
  );
  const runScore = { schema: { body: BODIES.scoreTasks, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/score', runScore, async ({ body }, reply) => output(reply, await scoreTasks(exec, body)));
  const mine = { schema: { body: OwnerScore, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/score/mine', mine, async ({ body }, reply) => output(reply, await ownerScore(exec, body)));
  const wrong = { schema: { body: JudgeWrong, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/score/wrong', wrong, async ({ body }, reply) => output(reply, await judgeWrong(exec, body)));
};

// GET /api/proposals: the watcher's local proposals. POST /api/proposals/file files one as an issue in its repository,
// POST /api/proposals/dismiss dismisses one as wontfix, fixed or wrong, POST /api/proposals/restore opens a dismissed one
// again; only a checked proposal id and type reach a command line.
export const proposalRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/proposals', read(BODIES.proposals), async (_req, reply) => answer(reply, await proposalList(exec)));
  const file = { schema: { body: BODIES.proposal, response: { 200: BODIES.filed, ...ERRORS } } };
  routes.post('/api/proposals/file', file, async ({ body }, reply) => answer(reply, await proposalFile(exec, body.id)));
  const dismiss = { schema: { body: BODIES.dismiss, response: { 200: BODIES.dismissed, ...ERRORS } } };
  routes.post('/api/proposals/dismiss', dismiss, async ({ body }, reply) =>
    answer(reply, await proposalDismiss(exec, body.id, body.type)),
  );
  const restore = { schema: { body: BODIES.proposal, response: { 200: BODIES.restored, ...ERRORS } } };
  routes.post('/api/proposals/restore', restore, async ({ body }, reply) =>
    answer(reply, await proposalRestore(exec, body.id)),
  );
};
