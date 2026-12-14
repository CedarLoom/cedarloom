import {
  AgentSetup,
  AttentionThresholds,
  BenchAdd,
  BenchRuns,
  CapChange,
  type Code,
  CommandOutput,
  ConfigCompare,
  CostReport,
  CostWindow,
  Flow,
  MeasureScope,
  MeasureWindow,
  NeedsOwner,
  Owner,
  OwnerStepsResult,
  QueueMove,
  type Refusal,
  RepoName,
  SetupChecks,
  StartQueueResult,
  TaskList,
  WatchedRepos,
  WatcherOverviewResult,
  WatcherShortcuts,
} from '@cedarloom/core';
import {
  agentSetup,
  attentionThresholds,
  benchAdd,
  benchRuns,
  capTask,
  configCompare,
  costReport,
  flow,
  needsOwner,
  type Exec,
  type Opened,
  ownerSteps,
  queueMove,
  setupChecks,
  startQueue,
  taskList,
  watchedRepos,
  watcherCommand,
  watcherOverview,
  watcherShortcuts,
} from '@cedarloom/use-cases';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { type Kept, lastAnswer } from './last-answer.ts';

/** What the watcher routes act on: the cedarloom and gh commands, CedarLoom's usage report and its opener, and its bench runs. */
export interface Machine {
  exec: Exec;
  /** The path of the usage report, which may not exist. */
  report: string;
  /** The path of bench.jsonl, which may not exist. */
  bench: string;
  exists: (path: string) => boolean;
  /** A file's text. */
  read: (path: string) => Promise<string>;
  /** Opens a file in its default program. */
  open: (path: string) => void;
  /** A monotonic clock in milliseconds, for the age of a remembered answer. */
  now: () => number;
  /** This app's version, which a refusal of a command's output shape names. */
  version: string;
}

const BODIES = {
  config: ConfigCompare.meta({ id: 'ConfigCompare' }),
  agents: AgentSetup.meta({ id: 'AgentSetup' }),
  thresholds: AttentionThresholds.meta({ id: 'AttentionThresholds' }),
  steps: OwnerStepsResult.meta({ id: 'OwnerSteps' }),
  needsOwner: NeedsOwner.meta({ id: 'NeedsOwner' }),
  shortcuts: WatcherShortcuts.meta({ id: 'WatcherShortcuts' }),
  repos: WatchedRepos.meta({ id: 'WatchedRepos' }),
  output: CommandOutput.meta({ id: 'CommandOutput' }),
  repo: z.strictObject({ repo: RepoName }).meta({ id: 'WatchedRepo' }),
  report: z.strictObject({ path: z.string() }).meta({ id: 'ReportOpened' }),
  overview: WatcherOverviewResult.meta({ id: 'WatcherOverview' }),
  queue: StartQueueResult.meta({ id: 'StartQueue' }),
  setup: SetupChecks.meta({ id: 'SetupChecks' }),
  tasks: TaskList.meta({ id: 'TaskList' }),
  cost: CostReport.meta({ id: 'CostReport' }),
  flow: Flow.meta({ id: 'Flow' }),
  bench: BenchRuns.meta({ id: 'BenchRuns' }),
  benchAdd: BenchAdd.meta({ id: 'BenchAdd' }),
  move: QueueMove.meta({ id: 'QueueMove' }),
  cap: CapChange.meta({ id: 'CapChange' }),
};

// A command that is not installed is no fault of the request; one that failed is a fault of the command.
const STATUS: Partial<Record<Code, number>> = { 'command.missing': 503, 'report.missing': 404 };

// The replies of the routes; a refusal of a command's output shape names this app's version beside the command's.
const replies = (version: string) => {
  const named = (refusal: Refusal): Refusal =>
    refusal.code === 'command.shape' ? { ...refusal, params: { ...refusal.params, app: version } } : refusal;
  const refuse = (reply: FastifyReply, refusal: Refusal): FastifyReply =>
    reply.code(STATUS[refusal.code] ?? 502).send(named(refusal));
  // The value a read or command gave, or its refusal; a command's value is what it printed.
  const answer = <T>(reply: FastifyReply, done: Opened<T>) => (done.ok ? done.value : refuse(reply, done.refusal));
  const output = (reply: FastifyReply, done: Opened<string>) =>
    done.ok ? { output: done.value } : refuse(reply, done.refusal);
  // An answer from memory carries its age in seconds and, when the read after it failed, that refusal as URI-encoded JSON.
  const kept = <T>(reply: FastifyReply, { answer: done, age, failure }: Kept<T>) => {
    if (age !== null) reply.header('age', String(age));
    if (failure !== null) reply.header('cedarloom-failure', encodeURIComponent(JSON.stringify(named(failure))));
    return answer(reply, done);
  };
  return { refuse, answer, output, kept };
};

const read = <T extends z.ZodType>(body: T) => ({ schema: { response: { 200: body, ...ERRORS } } });

// GET /api/bench: the bench's recorded runs. POST /api/bench/add: adds the task of an issue to the bench's default suite.
const benchRoutes = (app: FastifyInstance, machine: Machine): void => {
  const { answer, output } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/bench', read(BODIES.bench), async (_req, reply) =>
    answer(reply, await benchRuns(machine.bench, machine.read)),
  );
  const add = { schema: { body: BODIES.benchAdd, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/bench/add', add, async ({ body }, reply) => output(reply, await benchAdd(machine.exec, body)));
};

// A scope of one value arrives as a string, of several as an array.
const scopeOf = ({ repo, owner }: MeasureScope): { repos: string[]; owners: string[] } => ({
  repos: repo === undefined ? [] : [repo].flat(),
  owners: owner === undefined ? [] : [owner].flat(),
});

// GET /api/cost and /api/flow: the measures of a window for a scope.
const measureRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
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
  routes.get('/api/flow', window, async ({ query: { since, ...scope } }, reply) =>
    answer(reply, await flow(exec, since, scopeOf(scope))),
  );
};

/**
 * The watcher routes and the bench routes:
 * GET /api/config, /api/agents, /api/thresholds, /api/todo, /api/watcher, /api/watcher/repos, /api/needs-owner, /api/overview, /api/queue, /api/setup,
 * /api/tasks, /api/cost and /api/flow: the reads of the cedarloom command and gh. GET /api/bench: the bench's recorded runs.
 * The overview and setup reads, which take seconds, answer at once with their last answer while a fresh read runs.
 * POST /api/watcher/poll, /api/watcher/pause, /api/watcher/resume and /api/queue/move: the commands that change only the local
 * watcher and its queue. POST /api/watcher/cap: sets the usage caps of a task's jobs. POST /api/bench/add: adds a task to the bench's default suite. POST /api/report: opens the usage report.
 */
export const watcherRoutes = (app: FastifyInstance, machine: Machine): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { exec } = machine;
  const { refuse, answer, output, kept } = replies(machine.version);
  routes.get('/api/config', read(BODIES.config), async (_req, reply) => answer(reply, await configCompare(exec)));
  routes.get('/api/agents', read(BODIES.agents), async (_req, reply) => answer(reply, await agentSetup(exec)));
  routes.get('/api/thresholds', read(BODIES.thresholds), async (_req, reply) =>
    answer(reply, await attentionThresholds(exec)),
  );
  routes.get('/api/todo', read(BODIES.steps), async (_req, reply) => answer(reply, await ownerSteps(exec)));
  routes.get('/api/watcher', read(BODIES.shortcuts), async (_req, reply) =>
    answer(reply, await watcherShortcuts(exec)),
  );
  routes.get('/api/watcher/repos', read(BODIES.repos), async (_req, reply) => answer(reply, await watchedRepos(exec)));
  // One owner or several, as ?owner=a&owner=b; at most 10, since gh's search query has a length limit.
  const owners = z.strictObject({ owner: z.union([Owner, z.array(Owner).min(1).max(10)]) });
  const pulls = { schema: { querystring: owners, response: { 200: BODIES.needsOwner, ...ERRORS } } };
  routes.get('/api/needs-owner', pulls, async ({ query: { owner } }, reply) =>
    answer(reply, await needsOwner(exec, typeof owner === 'string' ? [owner] : owner)),
  );
  routes.post('/api/watcher/poll', read(BODIES.output), async (_req, reply) =>
    output(reply, await watcherCommand(exec, ['poll'])),
  );
  const repo = { schema: { body: BODIES.repo, response: { 200: BODIES.output, ...ERRORS } } };
  for (const command of ['pause', 'resume'] as const) {
    routes.post(`/api/watcher/${command}`, repo, async ({ body }, reply) =>
      output(reply, await watcherCommand(exec, [command, body.repo])),
    );
  }
  // A new cap lets a task's jobs spend more usage: only a checked task and value reach the command line.
  const cap = { schema: { body: BODIES.cap, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/cap', cap, async ({ body }, reply) => output(reply, await capTask(exec, body)));
  const overview = lastAnswer(() => watcherOverview(exec), machine.now);
  routes.get('/api/overview', read(BODIES.overview), async (_req, reply) => kept(reply, await overview()));
  routes.get('/api/queue', read(BODIES.queue), async (_req, reply) => answer(reply, await startQueue(exec)));
  const setup = lastAnswer(() => setupChecks(exec), machine.now);
  routes.get('/api/setup', read(BODIES.setup), async (_req, reply) => kept(reply, await setup()));
  routes.get('/api/tasks', read(BODIES.tasks), async (_req, reply) => answer(reply, await taskList(exec)));
  measureRoutes(app, machine);
  benchRoutes(app, machine);
  // The queue after the move: its unreached entries show it at once, its start order after the watcher's next poll.
  const move = { schema: { body: BODIES.move, response: { 200: BODIES.queue, ...ERRORS } } };
  routes.post('/api/queue/move', move, async ({ body }, reply) => {
    const moved = await queueMove(exec, body);
    return moved.ok ? answer(reply, await startQueue(exec)) : refuse(reply, moved.refusal);
  });
  routes.post('/api/report', read(BODIES.report), async (_req, reply) => {
    const path = machine.report;
    if (!machine.exists(path)) return refuse(reply, { code: 'report.missing', params: { path } });
    machine.open(path);
    return { path };
  });
};
