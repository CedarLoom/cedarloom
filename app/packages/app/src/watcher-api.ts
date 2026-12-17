import {
  AgentRoleEdit,
  AgentScheduleEdit,
  AgentSetup,
  AttentionThresholds,
  BenchAdd,
  BenchCandidate,
  BenchRuns,
  BenchSuites,
  CapChange,
  CliCompat,
  CliFix,
  CommandOutput,
  ConfigCompare,
  CostReport,
  CostWindow,
  ExtensionActionPath,
  ExtensionActionRun,
  ExtensionApprove,
  ExtensionCatalog,
  ExtensionConfirm,
  ExtensionInstallApproved,
  ExtensionInstallUrl,
  ExtensionList,
  ExtensionPath,
  ExtensionSettingPath,
  ExtensionSettingSet,
  ExtensionViewData,
  ExtensionViewPath,
  FeatureStates,
  FeatureSwitch,
  FeatureSwitched,
  Flow,
  Improvements,
  ChoiceQuery,
  ChoicesMade,
  LogQuery,
  LogRead,
  OwnerAskBypass,
  SettingSet,
  SettingsRead,
  MeasureScope,
  MeasureWindow,
  MishapLog,
  NeedsOwner,
  Owner,
  OwnerStepsResult,
  QueueMove,
  RepoName,
  Report,
  type ResourceReading,
  Resources,
  ResourcesPast,
  mergeResourceHistory,
  RubricScores,
  ScoreEstimate,
  ScoreTask,
  SetupChecks,
  StartQueueResult,
  TaskList,
  type UsageReading,
  UsageResult,
  usagePast,
  WatchedRepos,
  WatcherOverviewResult,
  WatcherRuns,
} from '@cedarloom/core';
import {
  agentRoleSet,
  agentScheduleSet,
  agentSetup,
  attentionThresholds,
  benchAdd,
  benchCandidate,
  benchRuns,
  benchSuites,
  capTask,
  cliCompatibility,
  cliUpdate,
  configCompare,
  costReport,
  extensionAction,
  extensionApprove,
  extensionCatalog,
  extensionInstallApproved,
  extensionInstallUrl,
  extensionList,
  extensionRemove,
  extensionSettingSet,
  extensionUpdate,
  extensionView,
  featureStates,
  featureSwitch,
  settingSet,
  settingsRead,
  flow,
  improvements,
  mishapLog,
  choicesMade,
  logLines,
  ownerAskBypass,
  needsOwner,
  type Exec,
  changeRoots,
  rootOf,
  type WatchedClones,
  ownerSteps,
  queueMove,
  report,
  resources,
  resourcesPast,
  rubricScores,
  runCliFix,
  scoreEstimate,
  scoreTask,
  setupChecks,
  startQueue,
  taskList,
  usageReport,
  watcherCommand,
  watcherOverview,
  watcherRuns,
  watcherState,
  type ConfigRead,
} from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { lastAnswer, type Remembered } from './last-answer.ts';
import { replies } from './replies.ts';

/** What the watcher routes act on: the cedarloom and gh commands and CedarLoom's bench runs. */
export interface Machine {
  exec: Exec;
  /** The path of bench.jsonl, which may not exist. */
  bench: string;
  /** The watcher's state folder, which holds its run journals and local proposals and may not exist. */
  watcher: string;
  /** A file's text. */
  read: (path: string) => Promise<string>;
  /** Reads a cedarloom.json that cedarloom config show names, read only. */
  config: ConfigRead;
  /** Whether the app runs in the top folder of its repository, whose cedarloom.json the project config scope writes. */
  projectHere: boolean;
  /** A monotonic clock in milliseconds, for the age of a remembered answer. */
  now: () => number;
  /** This app's version, which a refusal of a command's output shape names. */
  version: string;
}

const BODIES = {
  config: ConfigCompare.meta({ id: 'ConfigCompare' }),
  agents: AgentSetup.meta({ id: 'AgentSetup' }),
  agentRole: AgentRoleEdit.meta({ id: 'AgentRoleEdit' }),
  agentSchedule: AgentScheduleEdit.meta({ id: 'AgentScheduleEdit' }),
  thresholds: AttentionThresholds.meta({ id: 'AttentionThresholds' }),
  steps: OwnerStepsResult.meta({ id: 'OwnerSteps' }),
  needsOwner: NeedsOwner.meta({ id: 'NeedsOwner' }),
  repos: WatchedRepos.meta({ id: 'WatchedRepos' }),
  output: CommandOutput.meta({ id: 'CommandOutput' }),
  repo: z.strictObject({ repo: RepoName }).meta({ id: 'WatchedRepo' }),
  report: Report.meta({ id: 'Report' }),
  overview: WatcherOverviewResult.meta({ id: 'WatcherOverview' }),
  queue: StartQueueResult.meta({ id: 'StartQueue' }),
  setup: SetupChecks.meta({ id: 'SetupChecks' }),
  tasks: TaskList.meta({ id: 'TaskList' }),
  cost: CostReport.meta({ id: 'CostReport' }),
  flow: Flow.meta({ id: 'Flow' }),
  scores: RubricScores.meta({ id: 'RubricScores' }),
  scoreTask: ScoreTask.meta({ id: 'ScoreTask' }),
  scoreEstimate: ScoreEstimate.meta({ id: 'ScoreEstimate' }),
  improvements: Improvements.meta({ id: 'Improvements' }),
  mishaps: MishapLog.meta({ id: 'MishapLog' }),
  bench: BenchRuns.meta({ id: 'BenchRuns' }),
  benchAdd: BenchAdd.meta({ id: 'BenchAdd' }),
  suites: BenchSuites.meta({ id: 'BenchSuites' }),
  candidate: BenchCandidate.meta({ id: 'BenchCandidate' }),
  move: QueueMove.meta({ id: 'QueueMove' }),
  features: FeatureStates.meta({ id: 'FeatureStates' }),
  settings: SettingsRead.meta({ id: 'SettingsRead' }),
  set: SettingSet.meta({ id: 'SettingSet' }),
  switch: FeatureSwitch.meta({ id: 'FeatureSwitch' }),
  switched: FeatureSwitched.meta({ id: 'FeatureSwitched' }),
  cap: CapChange.meta({ id: 'CapChange' }),
  cliCompat: CliCompat.meta({ id: 'CliCompat' }),
  fix: CliFix.meta({ id: 'CliFix' }),
  logs: LogRead.meta({ id: 'LogRead' }),
  usage: UsageResult.meta({ id: 'Usage' }),
  runs: WatcherRuns.meta({ id: 'WatcherRuns' }),
  resources: Resources.meta({ id: 'Resources' }),
  resourcesPast: ResourcesPast.meta({ id: 'ResourcesPast' }),
  choices: ChoicesMade.meta({ id: 'ChoicesMade' }),
  bypass: OwnerAskBypass.meta({ id: 'OwnerAskBypass' }),
  extensions: ExtensionList.meta({ id: 'ExtensionList' }),
  extensionCatalog: ExtensionCatalog.meta({ id: 'ExtensionCatalog' }),
  extensionView: ExtensionViewData.meta({ id: 'ExtensionViewData' }),
  extensionRun: ExtensionActionRun.meta({ id: 'ExtensionActionRun' }),
  extensionSet: ExtensionSettingSet.meta({ id: 'ExtensionSettingSet' }),
  extensionInstallApproved: ExtensionInstallApproved.meta({ id: 'ExtensionInstallApproved' }),
  extensionInstallUrl: ExtensionInstallUrl.meta({ id: 'ExtensionInstallUrl' }),
  extensionApprove: ExtensionApprove.meta({ id: 'ExtensionApprove' }),
  extensionConfirm: ExtensionConfirm.meta({ id: 'ExtensionConfirm' }),
};

// Each watched repository without its clone's path, which stays in the server, and whether Changes can show its changes.
const shown = ({ repos, findings }: WatchedClones): WatchedRepos => ({
  repos: repos.map((entry) => ({
    repo: entry.repo,
    paused: entry.paused,
    changes: changeRoots([entry], rootOf).length === 1,
  })),
  findings,
});

// The most seconds old an answer may be that a request's Cache-Control: max-age takes; a header without it takes any.
const maxAgeOf = (header: string | undefined): number | undefined => {
  const seconds = /(?:^|,)\s*max-age=(\d+)\s*(?:,|$)/i.exec(header ?? '')?.[1];
  return seconds === undefined ? undefined : Number(seconds);
};

const read = <T extends z.ZodType>(body: T) => ({ schema: { response: { 200: body, ...ERRORS } } });

// GET /api/bench: the bench's recorded runs. GET /api/bench/suites: the suites of the user and project suite folders.
// GET /api/bench/candidate: what adding the task of an issue to a suite of a scope would add. POST /api/bench/add: adds it.
const benchRoutes = (app: FastifyInstance, machine: Machine): void => {
  const { answer, output } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/bench', read(BODIES.bench), async (_req, reply) =>
    answer(reply, await benchRuns(machine.bench, machine.read)),
  );
  routes.get('/api/bench/suites', read(BODIES.suites), async (_req, reply) =>
    answer(reply, await benchSuites(machine.exec)),
  );
  // Only a checked issue, suite name and scope reach the command line.
  const candidate = { schema: { querystring: BenchAdd, response: { 200: BODIES.candidate, ...ERRORS } } };
  routes.get('/api/bench/candidate', candidate, async ({ query }, reply) =>
    answer(reply, await benchCandidate(machine.exec, query)),
  );
  const add = { schema: { body: BODIES.benchAdd, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/bench/add', add, async ({ body }, reply) => output(reply, await benchAdd(machine.exec, body)));
};

// GET /api/agents: model roles and scheduled runs. POST /api/agents/role and /schedule: writes through cedarloom config set.
const agentRoutes = (app: FastifyInstance, { exec, projectHere, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/agents', read(BODIES.agents), async (_req, reply) =>
    answer(reply, await agentSetup(exec, projectHere)),
  );
  const role = { schema: { body: BODIES.agentRole, response: { 200: BODIES.agents, ...ERRORS } } };
  routes.post('/api/agents/role', role, async ({ body }, reply) =>
    answer(reply, await agentRoleSet(exec, projectHere, body)),
  );
  const schedule = { schema: { body: BODIES.agentSchedule, response: { 200: BODIES.agents, ...ERRORS } } };
  routes.post('/api/agents/schedule', schedule, async ({ body }, reply) =>
    answer(reply, await agentScheduleSet(exec, projectHere, body)),
  );
};

// GET /api/features: each feature switch and its state. POST /api/features/switch: turns one on or off in a config scope.
const featureRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/features', read(BODIES.features), async (_req, reply) => answer(reply, await featureStates(exec)));
  // Only a feature config show lists, a scope of config set and true or false reach the command line.
  const change = { schema: { body: BODIES.switch, response: { 200: BODIES.switched, ...ERRORS } } };
  routes.post('/api/features/switch', change, async ({ body }, reply) =>
    answer(reply, await featureSwitch(exec, body)),
  );
};

// GET /api/settings: cedarloom's config schema and each scope's settings. POST /api/settings: sets or removes one in a scope.
const settingsRoutes = (app: FastifyInstance, { exec, config, projectHere, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/settings', read(BODIES.settings), async (_req, reply) =>
    answer(reply, await settingsRead(exec, config, projectHere)),
  );
  // Only a key the schema names as a field of the scope, an entry the scope holds and a JSON value reach the command line.
  const set = { schema: { body: BODIES.set, response: { 200: BODIES.settings, ...ERRORS } } };
  routes.post('/api/settings', set, async ({ body }, reply) =>
    answer(reply, await settingSet(exec, config, projectHere, body)),
  );
};

type Serialize = <T>(run: () => Promise<T>) => Promise<T>;

const createSerializer = (): Serialize => {
  let queue: Promise<void> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
};

// Extension catalog and serialized lifecycle mutations: install from catalog or URL, approve, update and remove through cedarloom ext.
const extensionManageRoutes = (app: FastifyInstance, { exec, version }: Machine, serialize: Serialize): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/extensions/catalog', read(BODIES.extensionCatalog), async (_req, reply) =>
    answer(reply, await extensionCatalog(exec)),
  );
  const installApproved = {
    schema: { body: BODIES.extensionInstallApproved, response: { 200: BODIES.extensions, ...ERRORS } },
  };
  routes.post('/api/extensions/install-approved', installApproved, async ({ body }, reply) =>
    answer(reply, await serialize(() => extensionInstallApproved(exec, body))),
  );
  const installUrl = {
    schema: { body: BODIES.extensionInstallUrl, response: { 200: BODIES.extensions, ...ERRORS } },
  };
  routes.post('/api/extensions/install-url', installUrl, async ({ body }, reply) =>
    answer(reply, await serialize(() => extensionInstallUrl(exec, body))),
  );
  const approve = {
    schema: { params: ExtensionPath, body: BODIES.extensionApprove, response: { 200: BODIES.extensions, ...ERRORS } },
  };
  routes.post('/api/extensions/:id/approve', approve, async ({ params, body }, reply) =>
    answer(reply, await serialize(() => extensionApprove(exec, params, body))),
  );
  const mutate = {
    schema: { params: ExtensionPath, body: BODIES.extensionConfirm, response: { 200: BODIES.extensions, ...ERRORS } },
  };
  routes.post('/api/extensions/:id/update', mutate, async ({ params }, reply) =>
    answer(reply, await serialize(() => extensionUpdate(exec, params))),
  );
  routes.post('/api/extensions/:id/remove', mutate, async ({ params }, reply) =>
    answer(reply, await serialize(() => extensionRemove(exec, params))),
  );
};

// GET /api/extensions and /api/extensions/catalog: installed extensions and the approved catalog.
// POST /api/extensions/install-approved, /install-url, /{id}/approve, /{id}/update, /{id}/remove and /{id}/settings/{setting}:
// serialized mutations through cedarloom ext. GET /api/extensions/{id}/views/{view} and POST /api/extensions/{id}/actions/{action}:
// views and confirmed actions of approved extensions.
const extensionRoutes = (app: FastifyInstance, machine: Machine): void => {
  const { exec, version } = machine;
  const { answer, output } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const serialize = createSerializer();
  routes.get('/api/extensions', read(BODIES.extensions), async (_req, reply) =>
    answer(reply, await extensionList(exec)),
  );
  extensionManageRoutes(app, machine, serialize);
  // Only an id and a view the list names reach the command line, as the command that view names.
  const view = { schema: { params: ExtensionViewPath, response: { 200: BODIES.extensionView, ...ERRORS } } };
  routes.get('/api/extensions/:id/views/:view', view, async ({ params }, reply) =>
    answer(reply, await extensionView(exec, params)),
  );
  // Only an action the list names runs, and only with the owner's confirmation in the body.
  const run = {
    schema: { params: ExtensionActionPath, body: BODIES.extensionRun, response: { 200: BODIES.output, ...ERRORS } },
  };
  routes.post('/api/extensions/:id/actions/:action', run, async ({ params, body }, reply) =>
    output(reply, await extensionAction(exec, params, body)),
  );
  // Only a setting the list names and a JSON value reach the command line.
  const set = {
    schema: {
      params: ExtensionSettingPath,
      body: BODIES.extensionSet,
      response: { 200: BODIES.extensions, ...ERRORS },
    },
  };
  routes.post('/api/extensions/:id/settings/:setting', set, async ({ params, body }, reply) =>
    answer(reply, await serialize(() => extensionSettingSet(exec, params, body))),
  );
};

// GET /api/choices: the defaults CedarLoom took in place of asking the owner in a window of the fixed list, newest first.
// GET /api/bypass: whether ownerAsk is bypass, under which the watcher asks the owner nothing.
const choiceRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const choices = { schema: { querystring: ChoiceQuery, response: { 200: BODIES.choices, ...ERRORS } } };
  routes.get('/api/choices', choices, async ({ query }, reply) => answer(reply, await choicesMade(exec, query)));
  routes.get('/api/bypass', read(BODIES.bypass), async (_req, reply) => answer(reply, await ownerAskBypass(exec)));
};

// GET /api/usage: each account's use against its usage lines, with the readings of the last 24 hours this server took.
// GET /api/watcher/runs: whether the watcher runs, since when, and its runs of the last 7 days. Both read only local files.
// GET /api/resources: what CedarLoom uses on the machine, in total and by component, from the process table; with /past,
// also the watcher's readings of the last 24 hours.
const usageRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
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

// GET /api/cost and /api/flow: the measures of a window for a scope. GET /api/report: the usage report's data of a window.
const measureRoutes = (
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
  routes.get('/api/flow', window, async ({ query: { since, ...scope } }, reply) =>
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
const kaizenRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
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

// GET /api/watcher, /api/watcher/logs, /api/watcher/list and /api/watcher/repos: the watcher's status, its last log lines,
// its workers and its repositories, each read on its own; the repositories wait for a fresh read when the last one is older
// than the request's Cache-Control: max-age. GET /api/needs-owner: the needs-owner pull requests of owners.
// POST /api/watcher/poll, /api/watcher/pause and /api/watcher/resume: the commands that change only the local watcher; a
// pause or resume answers once the repositories are read anew. POST /api/watcher/cap: sets the usage caps of a task's jobs.
const shortcutRoutes = (
  app: FastifyInstance,
  { exec, now, version }: Machine,
  repos: Remembered<WatchedClones>,
  controls: { log: (error: unknown) => void; reset: ((log: (error: unknown) => void) => void)[] },
): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { answer, output, kept } = replies(version);
  const status = lastAnswer(() => watcherState(exec, 'status'), now);
  controls.reset.push(status.reset);
  routes.get('/api/watcher', read(BODIES.output), async (_req, reply) => kept(reply, await status()));
  for (const part of ['logs', 'list'] as const) {
    routes.get(`/api/watcher/${part}`, read(BODIES.output), async (_req, reply) =>
      answer(reply, await watcherState(exec, part)),
    );
  }
  routes.get('/api/watcher/repos', read(BODIES.repos), async ({ headers }, reply) => {
    const listed = await repos(maxAgeOf(headers['cache-control']));
    return kept(reply, {
      ...listed,
      answer: listed.answer.ok ? { ok: true, value: shown(listed.answer.value) } : listed.answer,
    });
  });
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
    routes.post(`/api/watcher/${command}`, repo, async ({ body }, reply) => {
      const done = await watcherCommand(exec, [command, body.repo]);
      // The repositories in memory hold the state before the change; the next GET answers with the new one.
      if (done.ok) await repos.renew(controls.log);
      return output(reply, done);
    });
  }
  // A new cap lets a task's jobs spend more usage: only a checked task and value reach the command line.
  const cap = { schema: { body: BODIES.cap, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/cap', cap, async ({ body }, reply) => output(reply, await capTask(exec, body)));
};

// GET /api/cli/compat: the installed CLI's version against the app's range. POST /api/cli/update and /api/fix: the CLI's
// update and its allowlisted fix actions; a successful update or watcher start/stop drops every kept answer, so the next read is fresh.
const cliRoutes = (
  app: FastifyInstance,
  { exec, version }: Machine,
  controls: { log: (error: unknown) => void; reset: ((log: (error: unknown) => void) => void)[] },
): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { output } = replies(version);
  routes.get('/api/cli/compat', read(BODIES.cliCompat), async () => cliCompatibility(exec, version));
  const forgetAnswers = (): void => {
    for (const clear of controls.reset) clear(controls.log);
  };
  routes.post('/api/cli/update', read(BODIES.output), async (_req, reply) => {
    const done = await cliUpdate(exec);
    if (done.ok) forgetAnswers();
    return output(reply, done);
  });
  // Only allowlisted, schema-checked cedarloom CLI fix actions reach the command line.
  const fix = { schema: { body: BODIES.fix, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/fix', fix, async ({ body }, reply) => {
    const done = await runCliFix(exec, body);
    if (done.ok && (body.kind === 'update' || body.kind === 'watcher-start' || body.kind === 'watcher-stop')) {
      forgetAnswers();
    }
    return output(reply, done);
  });
};

/**
 * The watcher routes and the bench routes:
 * GET /api/config, /api/agents, /api/thresholds, /api/todo, /api/watcher (the watcher's status), /api/watcher/logs,
 * /api/watcher/list, /api/watcher/repos, /api/needs-owner, /api/overview, /api/queue, /api/setup, /api/tasks, /api/cost,
 * /api/flow, /api/report, /api/scores, /api/score/estimate, /api/improvements, /api/mishaps, /api/features, /api/usage, /api/watcher/runs, /api/resources, /api/resources/past and
 * /api/logs (the watcher's log lines of a window and least level), /api/choices, /api/bypass, /api/bench/suites and
 * /api/bench/candidate: the reads of the cedarloom command and gh. GET /api/bench: the bench's recorded runs.
 * The config, todo, status, repos, overview, setup and report reads take seconds, most of them crawling GitHub: they answer at
 * once with their last answer and start a fresh read at most once a minute.
 * POST /api/watcher/poll, /api/watcher/pause, /api/watcher/resume and /api/queue/move: the commands that change only the local
 * watcher and its queue. POST /api/bench/add: adds a task to a bench suite of a scope. POST /api/score: grades one task's due
 * jobs with the rubric judge. POST /api/features/switch: turns a feature on or off in a config scope.
 */
export const watcherRoutes = (
  app: FastifyInstance,
  machine: Machine,
  repos: Remembered<WatchedClones>,
  log: (error: unknown) => void,
): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { exec } = machine;
  const { refuse, answer, kept } = replies(machine.version);
  const config = lastAnswer(() => configCompare(exec), machine.now);
  routes.get('/api/config', read(BODIES.config), async (_req, reply) => kept(reply, await config()));
  agentRoutes(app, machine);
  extensionRoutes(app, machine);
  routes.get('/api/thresholds', read(BODIES.thresholds), async (_req, reply) =>
    answer(reply, await attentionThresholds(exec)),
  );
  const todo = lastAnswer(() => ownerSteps(exec), machine.now);
  routes.get('/api/todo', read(BODIES.steps), async (_req, reply) => kept(reply, await todo()));
  const overview = lastAnswer(() => watcherOverview(exec), machine.now);
  routes.get('/api/overview', read(BODIES.overview), async (_req, reply) => kept(reply, await overview()));
  routes.get('/api/queue', read(BODIES.queue), async (_req, reply) => answer(reply, await startQueue(exec)));
  const setup = lastAnswer(() => setupChecks(exec), machine.now);
  routes.get('/api/setup', read(BODIES.setup), async (_req, reply) => kept(reply, await setup()));
  routes.get('/api/tasks', read(BODIES.tasks), async (_req, reply) => answer(reply, await taskList(exec)));
  // Only a window and a level of the fixed lists reach the command line.
  const logs = { schema: { querystring: LogQuery, response: { 200: BODIES.logs, ...ERRORS } } };
  routes.get('/api/logs', logs, async ({ query }, reply) => answer(reply, await logLines(exec, query)));
  const reset = [config.reset, todo.reset, overview.reset, setup.reset, repos.reset];
  shortcutRoutes(app, machine, repos, { log, reset });
  cliRoutes(app, machine, { log, reset });
  measureRoutes(app, machine, reset);
  kaizenRoutes(app, machine);
  benchRoutes(app, machine);
  featureRoutes(app, machine);
  settingsRoutes(app, machine);
  usageRoutes(app, machine);
  choiceRoutes(app, machine);
  // The queue after the move: its unreached entries show it at once, its start order after the watcher's next poll.
  const move = { schema: { body: BODIES.move, response: { 200: BODIES.queue, ...ERRORS } } };
  routes.post('/api/queue/move', move, async ({ body }, reply) => {
    const moved = await queueMove(exec, body);
    return moved.ok ? answer(reply, await startQueue(exec)) : refuse(reply, moved.refusal);
  });
};
