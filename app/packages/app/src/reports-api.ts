import {
  ModelChoicesQuery,
  CostWindow,
  ChoiceQuery,
  MeasureScope,
  MeasureWindow,
  TaskRunsQuery,
  Report,
  type ResourceReading,
  mergeResourceHistory,
  ScoreTask,
  type UsageReading,
  usagePast,
} from '@cedarloom/core';
import {
  attentionThresholds,
  modelChoices,
  modelOverrides,
  setModel,
  costReport,
  flow,
  gateDecide,
  improvements,
  mishapLog,
  attentionMark,
  attentionMarks,
  proposalDismiss,
  proposalRestore,
  proposalFile,
  proposalList,
  runList,
  taskRuns,
  choicesMade,
  needsHumanNever,
  report,
  resources,
  resourcesPast,
  rubricScores,
  scoreEstimate,
  scoreTask,
  usageReport,
  accountsReport,
  watcherRuns,
} from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import { lastAnswer, type Remembered } from './last-answer.ts';
import { type Machine, BODIES, read } from './route-schema.ts';

// GET /api/choices: the defaults CedarLoom took in place of asking the owner in a window of the fixed list, newest first.
// GET /api/needs-human-never: whether needsHuman is never, under which the watcher asks the owner nothing.
export const choiceRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const choices = { schema: { querystring: ChoiceQuery, response: { 200: BODIES.choices, ...ERRORS } } };
  routes.get('/api/choices', choices, async ({ query }, reply) => answer(reply, await choicesMade(exec, query)));
  routes.get('/api/needs-human-never', read(BODIES.needsHumanNever), async (_req, reply) =>
    answer(reply, await needsHumanNever(exec)),
  );
};

// GET /api/usage: each account's use against its usage lines, with the readings of the last 24 hours this server took.
// GET /api/watcher/runs: whether the watcher runs, since when, and its runs of the last 7 days. Both read only local files.
// GET /api/resources: what CedarLoom uses on the machine, in total and by component, from the process table; with /past,
// also the watcher's readings of the last 24 hours.
export const usageRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  // shortcut: cedarloom usage gives only the last reading, so the readings live in this server's memory, taken while a
  // page asks; read them from cedarloom once it prints its readings of the day.
  let past: UsageReading[] = [];
  let resourceReadings: ResourceReading[] = [];
  routes.get('/api/usage', read(BODIES.usage), async (_req, reply) => {
    const done = await usageReport(exec);
    if (!done.ok) return answer(reply, done);
    past = usagePast(past, done.value);
    return { ...done.value, past };
  });
  routes.get('/api/accounts', read(BODIES.accounts), async (_req, reply) => answer(reply, await accountsReport(exec)));
  routes.get('/api/watcher/runs', read(BODIES.runs), async (_req, reply) => answer(reply, await watcherRuns(exec)));
  routes.get('/api/resources', read(BODIES.resources), async (_req, reply) => {
    const done = await resources(exec);
    if (done.ok) resourceReadings = mergeResourceHistory(resourceReadings, [], done.value);
    return answer(reply, done);
  });
  routes.get('/api/resources/past', read(BODIES.resourcesPast), async (_req, reply) => {
    const done = await resourcesPast(exec);
    if (!done.ok) return answer(reply, done);
    resourceReadings = mergeResourceHistory(resourceReadings, done.value.past, done.value);
    return { ...done.value, past: resourceReadings };
  });
};

// A read of a window as ?since=7d: only these values reach the command line.
const windowRead = <T extends z.ZodType>(body: T) => ({
  schema: { querystring: z.strictObject({ since: MeasureWindow }), response: { 200: body, ...ERRORS } },
});

// A scope of one value arrives as a string, of several as an array.
const scopeOf = ({ repo, owner }: MeasureScope): { repos: string[]; owners: string[] } => ({
  repos: repo === undefined ? [] : [repo].flat(),
  owners: owner === undefined ? [] : [owner].flat(),
});

// GET /api/cost and /api/metrics: the measures of a window for a scope. GET /api/report: the usage report's data of a window.
export const measureRoutes = (
  app: FastifyInstance,
  { exec, now, version }: Machine,
  reset: ((log: (error: unknown) => void) => void)[],
): void => {
  const { answer, kept } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  // The window as ?since=7d&by=day, the scope as ?repo=a/b&owner=c: only these values reach the command line.
  const cost = {
    schema: { querystring: CostWindow.extend(MeasureScope.shape), response: { 200: BODIES.cost, ...ERRORS } },
  };
  routes.get('/api/cost', cost, async ({ query: { since, by, ...scope } }, reply) =>
    answer(reply, await costReport(exec, { since, by }, scopeOf(scope))),
  );
  const window = {
    schema: {
      querystring: MeasureScope.extend({ since: MeasureWindow }),
      response: { 200: BODIES.flow, ...ERRORS },
    },
  };
  routes.get('/api/metrics', window, async ({ query: { since, ...scope } }, reply) =>
    answer(reply, await flow(exec, since, scopeOf(scope))),
  );
  // cedarloom report takes a minute or more, so each window answers with its last read while a fresh one runs. The read is
  // a fixed method, so no call goes to a value a request's key looked up.
  const reads = new Map<MeasureWindow, { read: Remembered<Report> }>();
  reset.push((log) => {
    for (const { read: remembered } of reads.values()) remembered.reset(log);
  });
  routes.get('/api/report', windowRead(BODIES.report), async ({ query: { since } }, reply) => {
    const remembered = reads.get(since) ?? { read: lastAnswer(() => report(exec, since), now) };
    reads.set(since, remembered);
    return kept(reply, await remembered.read());
  });
};

// GET /api/scores and /api/improvements: the rubric scores and the kaizen skill's ranked causes of a window. GET
// /api/mishaps: the mishap log by cause. GET /api/score/estimate: what grading one task would run and its estimated
// tokens, without calling the judge. POST /api/score: grades one task's due jobs with the rubric judge.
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
  const runScore = { schema: { body: BODIES.scoreTask, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/score', runScore, async ({ body }, reply) => output(reply, await scoreTask(exec, body)));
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

// GET /api/thresholds: what makes an entry ask for the owner. GET /api/attention: the owner's seen and resolved marks.
// POST /api/attention marks entries seen or resolved, or restores them; only checked entry ids reach the command line.
// GET /api/models: the owner's model overrides. GET /api/model-choices: what an issue's class allows. POST /api/models sets
// or clears one as the app's: only an issue reference and texts of the choices' form reach the command line.
export const modelRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/models', read(BODIES.models), async (_req, reply) => answer(reply, await modelOverrides(exec)));
  const choices = { schema: { querystring: ModelChoicesQuery, response: { 200: BODIES.modelChoices, ...ERRORS } } };
  routes.get('/api/model-choices', choices, async ({ query }, reply) =>
    answer(reply, await modelChoices(exec, query.issue)),
  );
  const model = { schema: { body: BODIES.modelChange, response: { 200: BODIES.models, ...ERRORS } } };
  routes.post('/api/models', model, async ({ body }, reply) => answer(reply, await setModel(exec, body)));
};

export const attentionRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/thresholds', read(BODIES.thresholds), async (_req, reply) =>
    answer(reply, await attentionThresholds(exec)),
  );
  routes.get('/api/attention', read(BODIES.marks), async (_req, reply) => answer(reply, await attentionMarks(exec)));
  const mark = { schema: { body: BODIES.mark, response: { 200: BODIES.marks, ...ERRORS } } };
  routes.post('/api/attention', mark, async ({ body }, reply) =>
    answer(reply, await attentionMark(exec, body.action, body.ids)),
  );
};

// The issue or pull request number of a task runs query.
const numberOf = (text: string | undefined): number | null => (text === undefined ? null : Number(text));

// GET /api/journal: the open runs of the watcher's run journal, each with its task, risk, running step and gates, and
// GET /api/runs?since=7d: those and the runs that ended in the window;
// GET /api/task-runs: the runs of one task, each with its steps and verdicts. POST /api/gate approves or rejects the open
// owner gate of a pull request at the full head hash the request names.
export const journalRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/journal', read(BODIES.journal), async (_req, reply) => answer(reply, await runList(exec)));
  routes.get('/api/runs', windowRead(BODIES.journal), async ({ query: { since } }, reply) =>
    answer(reply, await runList(exec, since)),
  );
  const gate = { schema: { body: BODIES.gate, response: { 200: BODIES.gateDecided, ...ERRORS } } };
  routes.post('/api/gate', gate, async ({ body }, reply) => answer(reply, await gateDecide(exec, body)));
  const runs = { schema: { querystring: TaskRunsQuery, response: { 200: BODIES.taskRuns, ...ERRORS } } };
  routes.get('/api/task-runs', runs, async ({ query }, reply) => {
    const { repo, issue, pr, start, end } = query;
    return answer(
      reply,
      await taskRuns(exec, { repo, issue: numberOf(issue), pr: numberOf(pr), start, end: end ?? null }),
    );
  });
};
