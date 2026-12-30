import {
  CheckEdit,
  CheckNew,
  CheckPick,
  CheckTry,
  JudgeWrong,
  KaizenRunPath,
  MeasureScope,
  MeasureWindow,
  OwnerScore,
  ScoreTask,
} from '@cedarloom/core';
import {
  causesPlan,
  checkCopy,
  checkEdit,
  checkEstimate,
  checkNew,
  checkReset,
  checks,
  checkTrial,
  improvements,
  judgeWrong,
  kaizenAuto,
  kaizenRuns,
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
// the owner's own score of a task, and their verdict that a judge got a check wrong. GET /api/kaizen-auto: what Kaizen does by
// itself, and what waits while it is off.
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
  routes.get('/api/kaizen-auto', read(BODIES.kaizenAuto), async (_req, reply) => answer(reply, await kaizenAuto(exec)));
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

// GET /api/causes/plan: each project with failures and what finding their causes would take, without calling a model. POST
// /api/kaizen-runs/score grades tasks and /api/kaizen-runs/causes finds a project's causes, each as a run the page follows; GET
// /api/kaizen-runs/{kind} reads the latest of its kind and POST /api/kaizen-runs/{kind}/stop stops it.
export const kaizenRunRoutes = (app: FastifyInstance, { exec, spawn, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const runs = kaizenRuns(spawn);
  // A run must not outlive the app: its close, on a stop or a self-restart, stops every run still going.
  app.addHook('onClose', async () => runs.close());
  routes.get('/api/causes/plan', windowRead(BODIES.causesPlan), async ({ query: { since } }, reply) =>
    answer(reply, await causesPlan(exec, since)),
  );
  const response = { 200: BODIES.kaizenRun, ...ERRORS };
  routes.post('/api/kaizen-runs/score', { schema: { body: BODIES.scoreTasks, response } }, async ({ body }, reply) =>
    answer(reply, runs.score(body)),
  );
  routes.post('/api/kaizen-runs/causes', { schema: { body: BODIES.causesFind, response } }, async ({ body }, reply) =>
    answer(reply, runs.causes(body)),
  );
  const one = { schema: { params: KaizenRunPath, response } };
  routes.get('/api/kaizen-runs/:kind', one, async ({ params }, reply) =>
    answer(reply, { ok: true, value: runs.read(params.kind) }),
  );
  routes.post('/api/kaizen-runs/:kind/stop', one, async ({ params }, reply) =>
    answer(reply, { ok: true, value: runs.stop(params.kind) }),
  );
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
