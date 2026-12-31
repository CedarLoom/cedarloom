import {
  ModelChoicesQuery,
  CostGroupsQuery,
  ChoiceQuery,
  MeasureScope,
  MeasureWindow,
  TaskRunsQuery,
  TaskEventsQuery,
  ReplayQuery,
  TriageQuery,
  type ResourceReading,
  mergeResourceHistory,
} from '@cedarloom/core';
import type { Opened } from '@cedarloom/use-cases';
import {
  attentionThresholds,
  healthReport,
  cleanPlan,
  modelChoices,
  modelOverrides,
  setModel,
  costGroups,
  mergeCosts,
  flow,
  attentionMark,
  attentionMarks,
  runList,
  taskRuns,
  taskEvents,
  choicesMade,
  choicesReplayed,
  oneAtATime,
  lastTriage,
  triageRuns,
  autonomyFull,
  report,
  resources,
  resourcesPast,
  anonymousReport,
  accountsReport,
  watcherRuns,
} from '@cedarloom/use-cases';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import { type Kept, lastAnswer, type Remembered } from './last-answer.ts';
import { type Machine } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';
import { writes } from './session.ts';

// GET /api/choices: the defaults CedarLoom took in place of asking the owner in a window of the fixed list, newest first.
// GET /api/choices/as: the decisions of the last 30 days another level of autonomy would have answered otherwise, one replay at a time.
// GET /api/triage: the last triage of a repository's open tickets.
// POST /api/triage-run: triages a repository's open tickets, one run per repository at a time; GET reads its latest.
// GET /api/autonomy-full: whether the level of autonomy is full, under which the watcher asks the owner nothing.
export const choiceRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const choices = { schema: { querystring: ChoiceQuery, response: { 200: BODIES.choices, ...ERRORS } } };
  routes.get('/api/choices', choices, async ({ query }, reply) => answer(reply, await choicesMade(exec, query)));
  const replay = { schema: { querystring: ReplayQuery, response: { 200: BODIES.replayed, ...ERRORS } } };
  // Each replay reads the whole record of decisions, so they take turns, beside the app's other commands.
  const replaying = oneAtATime(exec);
  routes.get('/api/choices/as', replay, async ({ query }, reply) => {
    // The page cancels a replay once another level is picked, which then gives up its turn.
    const left = new AbortController();
    reply.raw.once('close', () => left.abort());
    return answer(reply, await choicesReplayed(replaying, query, left.signal));
  });
  const triage = { schema: { querystring: TriageQuery, response: { 200: BODIES.triage, ...ERRORS } } };
  routes.get('/api/triage', triage, async ({ query }, reply) => answer(reply, await lastTriage(exec, query)));
  const triaging = triageRuns(exec);
  const run = { 200: BODIES.triageRun, ...ERRORS };
  routes.get('/api/triage-run', { schema: { querystring: TriageQuery, response: run } }, async ({ query }, reply) =>
    answer(reply, { ok: true, value: triaging.read(query) }),
  );
  routes.post('/api/triage-run', { schema: { body: BODIES.triageStart, response: run } }, async ({ body }, reply) =>
    answer(reply, { ok: true, value: triaging.start(body) }),
  );
  routes.get('/api/autonomy-full', read(BODIES.autonomyFull), async (_req, reply) =>
    answer(reply, await autonomyFull(exec)),
  );
};

// The most milliseconds old a scan of the process table may be when it answers.
const SCAN_MS = 30_000;

// GET /api/accounts: each agent's accounts as their providers read them, with the watcher's readings of the last 24 hours, kept.
// It answers with its last read while a fresh one runs. A write, or the end of a command the page follows, may have switched
// or changed an account, so either drops that answer and the next request waits for a new read.
export const accountsRoute = (app: FastifyInstance, machine: Machine, log: (error: unknown) => void) => {
  const { exec, stored, version, spawn } = machine;
  const { kept } = replies(version);
  const accounts = lastAnswer(() => accountsReport(exec), machine, stored.of('accounts', BODIES.accounts));
  app.get('/api/accounts', read(BODIES.accounts), async (_req, reply) => kept(reply, await accounts()));
  // A request the guard or its schema refuses never gets to preHandler, so it drops nothing.
  const admitted = new WeakSet<FastifyRequest>();
  app.addHook('preHandler', async (req) => {
    if (writes(req)) admitted.add(req);
  });
  app.addHook('onSend', async (req) => {
    if (admitted.has(req)) accounts.reset(log);
  });
  const followed: Machine['spawn'] = (command, args) => {
    const child = spawn(command, args);
    // Registered first, so the answer is gone before the page learns that the command ended.
    void child?.exited.then(() => accounts.reset(log));
    return child;
  };
  return { reset: accounts.reset, spawn: followed };
};

// GET /api/watcher/runs: whether the watcher runs, since when, and its runs of the last 7 days. GET /api/health: each
// check of cedarloom health. GET /api/clean: what cedarloom clean would remove and keep. GET /api/export: the anonymous report, which the page shows before it saves it. The others read
// only local files.
// GET /api/resources: what CedarLoom uses on the machine, in total and by component, from the process table; with /past,
// also the watcher's readings of the last 24 hours.
export const usageRoutes = (app: FastifyInstance, { exec, now, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  let resourceReadings: ResourceReading[] = [];
  let scan: { at: number; read: ReturnType<typeof resources> } | undefined;
  // One process scan answers every open page for a while; a failed one is read again at the next request.
  const scanned = async (): ReturnType<typeof resources> => {
    if (scan === undefined || now() - scan.at >= SCAN_MS) scan = { at: now(), read: resources(exec) };
    const { read: running } = scan;
    const done = await running.catch((error: unknown) => {
      // A newer scan may have replaced this one by now.
      if (scan?.read === running) scan = undefined;
      throw error;
    });
    if (!done.ok && scan?.read === running) scan = undefined;
    return done;
  };
  routes.get('/api/health', read(BODIES.health), async (_req, reply) => answer(reply, await healthReport(exec)));
  routes.get('/api/clean', read(BODIES.clean), async (_req, reply) => answer(reply, await cleanPlan(exec)));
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

// The remembered reads of one route, one per key its request names, stored as `name` and that key.
// shortcut: keeps one answer per key until the app ends, drop the oldest once keys grow past a user's picks.
export const readsOf = <T>(name: string, schema: z.ZodType<T>, { stored, ...machine }: Machine) => {
  // The read is a fixed method, so no call goes to a value a request's key looked up.
  const reads = new Map<string, { read: Remembered<T> }>();
  return {
    answer: (key: string, readNew: () => Promise<Opened<T>>): Promise<Kept<T>> => {
      const remembered = reads.get(key) ?? { read: lastAnswer(readNew, machine, stored.of(`${name} ${key}`, schema)) };
      reads.set(key, remembered);
      return remembered.read();
    },
    reset: (log: (error: unknown) => void): void => {
      for (const remembered of reads.values()) remembered.read.reset(log);
    },
    // Also for a key no request asked for since the start, which reset does not know.
    dropStored: (key: string): void => stored.of(`${name} ${key}`, schema).drop(),
  };
};

// GET /api/cost: what a merged pull request of a scope cost per week. GET /api/metrics: the measures of a window for a scope. GET /api/cost/groups: the tokens, time and cost of a
// window per plugin, skill, subagent, MCP server, model or account. GET /api/report: the usage report's data of a window.
export const measureRoutes = (
  app: FastifyInstance,
  machine: Machine,
  reset: ((log: (error: unknown) => void) => void)[],
): void => {
  const { exec } = machine;
  const { answer, kept } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  // The scope as ?repo=a/b&owner=c: only these values reach the command line. The cost of each scope asked answers with
  // its last read while a fresh one runs.
  const costs = readsOf('cost', BODIES.cost, machine);
  const cost = { schema: { querystring: MeasureScope, response: { 200: BODIES.cost, ...ERRORS } } };
  routes.get('/api/cost', cost, async ({ query }, reply) => {
    const scoped = scopeOf(query);
    return kept(reply, await costs.answer(JSON.stringify(scoped), () => mergeCosts(exec, scoped)));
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
  // cedarloom report takes a minute or more, so each window answers with its last read while a fresh one runs.
  const reports = readsOf('report', BODIES.report, machine);
  // Each window and group is a report of its own, remembered the same way.
  const groups = readsOf('cost-groups', BODIES.costGroups, machine);
  reset.push(costs.reset, reports.reset, groups.reset);
  routes.get('/api/report', windowRead(BODIES.report), async ({ query: { since } }, reply) =>
    kept(reply, await reports.answer(since, () => report(exec, since))),
  );
  const grouped = {
    schema: { querystring: CostGroupsQuery, response: { 200: BODIES.costGroups, ...ERRORS } },
  };
  routes.get('/api/cost/groups', grouped, async ({ query }, reply) =>
    kept(reply, await groups.answer(`${query.since} ${query.by}`, () => costGroups(exec, query))),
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
// GET /api/task-runs: the runs of one task, each with its steps and verdicts;
// GET /api/task-events: what happened in one task, in time order.
export const journalRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/journal', read(BODIES.journal), async (_req, reply) => answer(reply, await runList(exec)));
  routes.get('/api/runs', windowRead(BODIES.journal), async ({ query: { since } }, reply) =>
    answer(reply, await runList(exec, since)),
  );
  const runs = { schema: { querystring: TaskRunsQuery, response: { 200: BODIES.taskRuns, ...ERRORS } } };
  const events = { schema: { querystring: TaskEventsQuery, response: { 200: BODIES.taskEvents, ...ERRORS } } };
  routes.get('/api/task-events', events, async ({ query }, reply) => answer(reply, await taskEvents(exec, query)));
  routes.get('/api/task-runs', runs, async ({ query }, reply) => {
    const { repo, tracker, issue, pr, start, end } = query;
    return answer(
      reply,
      await taskRuns(exec, {
        repo,
        tracker: tracker ?? null,
        issue: numberOf(issue),
        pr: numberOf(pr),
        start,
        end: end ?? null,
      }),
    );
  });
};
