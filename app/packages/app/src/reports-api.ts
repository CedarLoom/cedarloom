import {
  ModelChoicesQuery,
  type CostGroups,
  CostGroupsQuery,
  type CostJobs,
  type MergeCosts,
  ChoiceQuery,
  MeasureScope,
  MeasureWindow,
  TaskRunsQuery,
  TriageQuery,
  Report,
  type ResourceReading,
  mergeResourceHistory,
  type UsageReading,
  usagePast,
} from '@cedarloom/core';
import {
  attentionThresholds,
  healthReport,
  modelChoices,
  modelOverrides,
  setModel,
  costGroups,
  costJobs,
  mergeCosts,
  flow,
  gateDecide,
  attentionMark,
  attentionMarks,
  runList,
  taskRuns,
  choicesMade,
  lastTriage,
  needsHumanNever,
  report,
  resources,
  resourcesPast,
  anonymousReport,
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
import { type Machine } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';

// GET /api/choices: the defaults CedarLoom took in place of asking the owner in a window of the fixed list, newest first.
// GET /api/triage: the last triage of a repository's open tickets.
// GET /api/needs-human-never: whether needsHuman is never, under which the watcher asks the owner nothing.
export const choiceRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const choices = { schema: { querystring: ChoiceQuery, response: { 200: BODIES.choices, ...ERRORS } } };
  routes.get('/api/choices', choices, async ({ query }, reply) => answer(reply, await choicesMade(exec, query)));
  const triage = { schema: { querystring: TriageQuery, response: { 200: BODIES.triage, ...ERRORS } } };
  routes.get('/api/triage', triage, async ({ query }, reply) => answer(reply, await lastTriage(exec, query)));
  routes.get('/api/needs-human-never', read(BODIES.needsHumanNever), async (_req, reply) =>
    answer(reply, await needsHumanNever(exec)),
  );
};

// The most milliseconds old a scan of the process table may be when it answers.
const SCAN_MS = 30_000;

// GET /api/usage: each account's use against its usage lines, with the readings of the last 24 hours this server took.
// GET /api/watcher/runs: whether the watcher runs, since when, and its runs of the last 7 days. GET /api/health: each
// check of cedarloom health. GET /api/export: the anonymous report, which the page shows before it saves it. All four read
// only local files.
// GET /api/resources: what CedarLoom uses on the machine, in total and by component, from the process table; with /past,
// also the watcher's readings of the last 24 hours.
export const usageRoutes = (app: FastifyInstance, { exec, now, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  // shortcut: cedarloom usage gives only the last reading, so the readings live in this server's memory, taken while a
  // page asks; read them from cedarloom once it prints its readings of the day.
  let past: UsageReading[] = [];
  let resourceReadings: ResourceReading[] = [];
  let scan: { at: number; read: ReturnType<typeof resources> } | undefined;
  // One process scan answers every open page for a while; a failed one is read again at the next request.
  const scanned = async (): ReturnType<typeof resources> => {
    if (scan === undefined || now() - scan.at >= SCAN_MS) scan = { at: now(), read: resources(exec) };
    const { read: running } = scan;
    const done = await running.catch((error: unknown) => {
      scan = undefined;
      throw error;
    });
    if (!done.ok) scan = undefined;
    return done;
  };
  routes.get('/api/usage', read(BODIES.usage), async (_req, reply) => {
    const done = await usageReport(exec);
    if (!done.ok) return answer(reply, done);
    past = usagePast(past, done.value);
    return { ...done.value, past };
  });
  routes.get('/api/accounts', read(BODIES.accounts), async (_req, reply) => answer(reply, await accountsReport(exec)));
  routes.get('/api/health', read(BODIES.health), async (_req, reply) => answer(reply, await healthReport(exec)));
  routes.get('/api/export', read(BODIES.export), async (_req, reply) => answer(reply, await anonymousReport(exec)));
  routes.get('/api/watcher/runs', read(BODIES.runs), async (_req, reply) => answer(reply, await watcherRuns(exec)));
  routes.get('/api/resources', read(BODIES.resources), async (_req, reply) => {
    const done = await scanned();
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
export const windowRead = <T extends z.ZodType>(body: T) => ({
  schema: { querystring: z.strictObject({ since: MeasureWindow }), response: { 200: body, ...ERRORS } },
});

// A scope of one value arrives as a string, of several as an array.
export const scopeOf = ({ repo, owner }: MeasureScope): { repos: string[]; owners: string[] } => ({
  repos: repo === undefined ? [] : [repo].flat(),
  owners: owner === undefined ? [] : [owner].flat(),
});

// The remembered read of a key, made at its first request.
const rememberedAt = <K, T>(
  reads: Map<K, { read: Remembered<T> }>,
  key: K,
  make: () => Remembered<T>,
): { read: Remembered<T> } => {
  const found = reads.get(key) ?? { read: make() };
  reads.set(key, found);
  return found;
};

// GET /api/cost: what a merged pull request of a scope cost per week. GET /api/cost/jobs: the jobs that ended in a window.
// GET /api/metrics: the measures of a window for a scope. GET /api/cost/groups: the tokens, time and cost of a
// window per plugin, skill, subagent, MCP server, model or account. GET /api/report: the usage report's data of a window.
export const measureRoutes = (
  app: FastifyInstance,
  { exec, now, version }: Machine,
  reset: ((log: (error: unknown) => void) => void)[],
): void => {
  const { answer, kept } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  // The scope as ?repo=a/b&owner=c: only these values reach the command line. The cost of each scope asked answers with
  // its last read while a fresh one runs.
  // shortcut: keeps one answer per scope until the app ends, drop the oldest once scopes grow past a user's picks.
  const costs = new Map<string, { read: Remembered<MergeCosts> }>();
  const cost = { schema: { querystring: MeasureScope, response: { 200: BODIES.cost, ...ERRORS } } };
  routes.get('/api/cost', cost, async ({ query }, reply) => {
    const scoped = scopeOf(query);
    const key = JSON.stringify(scoped);
    return kept(reply, await rememberedAt(costs, key, () => lastAnswer(() => mergeCosts(exec, scoped), now)).read());
  });
  const jobs = new Map<MeasureWindow, { read: Remembered<CostJobs> }>();
  routes.get('/api/cost/jobs', windowRead(BODIES.costJobs), async ({ query: { since } }, reply) => {
    return kept(reply, await rememberedAt(jobs, since, () => lastAnswer(() => costJobs(exec, since), now)).read());
  });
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
  // Each window and group is a report of its own, remembered the same way.
  const groups = new Map<string, { read: Remembered<CostGroups> }>();
  reset.push((log) => {
    for (const { read: remembered } of [...reads.values(), ...costs.values(), ...jobs.values(), ...groups.values()])
      remembered.reset(log);
  });
  routes.get('/api/report', windowRead(BODIES.report), async ({ query: { since } }, reply) => {
    return kept(reply, await rememberedAt(reads, since, () => lastAnswer(() => report(exec, since), now)).read());
  });
  const grouped = {
    schema: { querystring: CostGroupsQuery, response: { 200: BODIES.costGroups, ...ERRORS } },
  };
  routes.get('/api/cost/groups', grouped, async ({ query }, reply) => {
    const key = `${query.since} ${query.by}`;
    return kept(reply, await rememberedAt(groups, key, () => lastAnswer(() => costGroups(exec, query), now)).read());
  });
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
