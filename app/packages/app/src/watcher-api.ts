import {
  AgentRoleEdit,
  AgentSetup,
  AttentionThresholds,
  Inventory,
  BenchAdd,
  type BenchScope,
  type AppRestart,
  BenchCandidate,
  BenchPlan,
  BenchPromote,
  BenchPromoteApply,
  BenchPromotePicks,
  BenchRunPicks,
  BenchRuns,
  BenchSuites,
  CapChange,
  HoldChange,
  ModelChange,
  ModelChoices,
  ModelChoicesQuery,
  ModelOverrides,
  CliCompat,
  CliFix,
  CliUpdated,
  CommandOutput,
  ConfigCompare,
  type ConfigScope,
  CostReport,
  CostWindow,
  ExtensionActionPath,
  ExtensionRunPath,
  ExtensionRunReply,
  ExtensionRunState,
  ExtensionActionRun,
  ExtensionApprove,
  ExtensionCatalog,
  ExtensionConfirm,
  ExtensionInstallApproved,
  ExtensionInstallUrl,
  ExtensionList,
  ExtensionPath,
  ExtensionSettingPath,
  extractCliVersion,
  ExtensionSettingSet,
  ExtensionViewData,
  ExtensionViewPath,
  FeatureStates,
  FeatureSwitch,
  FeatureSwitched,
  Flow,
  FlowCatalog,
  FlowDraftBody,
  FlowId,
  FlowList,
  FlowPreviewResult,
  FlowDeleteBody,
  FlowDeleteResult,
  FlowSaveBody,
  FlowSaveResult,
  type FlowScope,
  FlowShowResult,
  FlowValidateResult,
  GateDecided,
  GateDecision,
  Improvements,
  ChoiceQuery,
  ChoicesMade,
  LogQuery,
  LogRead,
  NeedsHumanNever,
  SettingSet,
  SettingsRead,
  MeasureScope,
  MeasureWindow,
  MishapLog,
  AttentionMark,
  AttentionMarks,
  DismissType,
  ProposalDismissed,
  ProposalRestored,
  ProposalFiled,
  ProposalId,
  ProposalList,
  RunListResult,
  TaskRuns,
  TaskRunsQuery,
  NeedsOwner,
  Owner,
  OwnerStepsResult,
  QuestionAnswer,
  ProjectStates,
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
  TriggerDisabled,
  TriggerEnabled,
  TriggerEvents,
  TriggerPreview,
  TriggerPreviewBody,
  TriggerList,
  TriggerNameParam,
  TriggerPutBody,
  TriggerRemoved,
  TriggerRunResult,
  TriggerTestResult,
  TriggerToggleBody,
  type UsageReading,
  UsageResult,
  AccountsReport,
  usagePast,
  WatchedRepos,
  WatcherOverviewResult,
  WatcherRunsResult,
} from '@cedarloom/core';
import {
  agentRoleSet,
  agentSetup,
  attentionThresholds,
  inventory,
  benchAdd,
  benchPlan,
  benchPromote,
  benchPromoteApply,
  benchStart,
  benchCandidate,
  benchRuns,
  benchRunState,
  benchSuites,
  capTask,
  holdIssue,
  modelChoices,
  modelOverrides,
  setModel,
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
  extensionRevoke,
  extensionRunStart,
  extensionRuns,
  type Spawn,
  type Start,
  featureStates,
  featureSwitch,
  settingSet,
  settingsRead,
  flow,
  flowCatalog,
  flowDelete,
  flowList,
  flowPreview,
  flowSave,
  flowShow,
  flowValidate,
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
  triggerDisable,
  triggerEnable,
  triggerPut,
  triggerRemove,
  triggerRun,
  triggersEvents,
  triggersPreview,
  triggersList,
  triggerTest,
  choicesMade,
  logLines,
  needsHumanNever,
  needsOwner,
  projectStates,
  type Exec,
  type ExecBytes,
  changeRoots,
  type Opened,
  rootOf,
  watchedClone,
  watchedRepos,
  type WatchedClones,
  ownerSteps,
  questionAnswer,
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
  accountsReport,
  watcherCommand,
  watcherOverview,
  watcherRuns,
  watcherState,
  type ConfigRead,
} from '@cedarloom/use-cases';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CloneQuery, ERRORS } from './api.ts';
import { lastAnswer, type Remembered } from './last-answer.ts';
import { replies } from './replies.ts';

/** What the watcher routes act on: the cedarloom and gh commands and CedarLoom's bench runs. */
export interface Machine {
  exec: Exec;
  /** Runs the cedarloom and gh commands in a folder: a watched repository's clone. */
  execIn: (cwd: string) => Exec;
  /** Runs a cedarloom command that prints bytes, such as a run's artifact. */
  execBytes: ExecBytes;
  /** Starts a cedarloom command the page follows while it runs: a long-running extension action. */
  spawn: Spawn;
  /** The path of bench.jsonl, which may not exist. */
  bench: string;
  /** The path of bench-run.json, the latest suite run's state, which may not exist. */
  benchState: string;
  /** Whether a process runs. */
  alive: (pid: number, started: string) => Promise<boolean>;
  /** Starts a cedarloom command in a folder on its own, past this app's exit: a bench run. */
  startIn: (cwd: string) => Start;
  /** The watcher's state folder, which holds its run journals and local proposals and may not exist. */
  watcher: string;
  /** A file's text. */
  read: (path: string) => Promise<string>;
  /** Reads a cedarloom.json that cedarloom config show names, read only. */
  config: ConfigRead;
  /** A monotonic clock in milliseconds, for the age of a remembered answer. */
  now: () => number;
  /** This app's version, which a refusal of a command's output shape names. */
  version: string;
  /** The app's restart at a version: the answer for the browser, and the handover to start once that answer is sent. */
  restart: (version: string) => Promise<{ answer: AppRestart; handOver?: () => void } | null>;
}

const BODIES = {
  config: ConfigCompare.meta({ id: 'ConfigCompare' }),
  agents: AgentSetup.meta({ id: 'AgentSetup' }),
  agentRole: AgentRoleEdit.meta({ id: 'AgentRoleEdit' }),
  thresholds: AttentionThresholds.meta({ id: 'AttentionThresholds' }),
  inventory: Inventory.meta({ id: 'Inventory' }),
  steps: OwnerStepsResult.meta({ id: 'OwnerSteps' }),
  needsOwner: NeedsOwner.meta({ id: 'NeedsOwner' }),
  repos: WatchedRepos.meta({ id: 'WatchedRepos' }),
  projects: ProjectStates.meta({ id: 'ProjectStates' }),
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
  proposals: ProposalList.meta({ id: 'ProposalList' }),
  journal: RunListResult.meta({ id: 'RunList' }),
  gate: GateDecision.meta({ id: 'GateDecision' }),
  answer: QuestionAnswer.meta({ id: 'QuestionAnswer' }),
  gateDecided: GateDecided.meta({ id: 'GateDecided' }),
  taskRuns: TaskRuns.meta({ id: 'TaskRuns' }),
  proposal: z.strictObject({ id: ProposalId }).meta({ id: 'ProposalPick' }),
  dismiss: z.strictObject({ id: ProposalId, type: DismissType }).meta({ id: 'ProposalDismiss' }),
  filed: ProposalFiled.meta({ id: 'ProposalFiled' }),
  dismissed: ProposalDismissed.meta({ id: 'ProposalDismissed' }),
  restored: ProposalRestored.meta({ id: 'ProposalRestored' }),
  marks: AttentionMarks.meta({ id: 'AttentionMarks' }),
  mark: AttentionMark.meta({ id: 'AttentionMark' }),
  bench: BenchRuns.meta({ id: 'BenchRuns' }),
  benchAdd: BenchAdd.meta({ id: 'BenchAdd' }),
  benchPicks: BenchRunPicks.meta({ id: 'BenchRunPicks' }),
  benchPlan: BenchPlan.meta({ id: 'BenchPlan' }),
  promote: BenchPromote.meta({ id: 'BenchPromote' }),
  promoteApply: BenchPromoteApply.meta({ id: 'BenchPromoteApply' }),
  benchStarted: z.strictObject({ started: z.literal(true) }).meta({ id: 'BenchStarted' }),
  suites: BenchSuites.meta({ id: 'BenchSuites' }),
  candidate: BenchCandidate.meta({ id: 'BenchCandidate' }),
  move: QueueMove.meta({ id: 'QueueMove' }),
  features: FeatureStates.meta({ id: 'FeatureStates' }),
  settings: SettingsRead.meta({ id: 'SettingsRead' }),
  set: SettingSet.meta({ id: 'SettingSet' }),
  switch: FeatureSwitch.meta({ id: 'FeatureSwitch' }),
  switched: FeatureSwitched.meta({ id: 'FeatureSwitched' }),
  cap: CapChange.meta({ id: 'CapChange' }),
  hold: HoldChange.meta({ id: 'HoldChange' }),
  models: ModelOverrides.meta({ id: 'ModelOverrides' }),
  modelChoices: ModelChoices.meta({ id: 'ModelChoices' }),
  modelChange: ModelChange.meta({ id: 'ModelChange' }),
  cliCompat: CliCompat.meta({ id: 'CliCompat' }),
  cliUpdated: CliUpdated.meta({ id: 'CliUpdated' }),
  fix: CliFix.meta({ id: 'CliFix' }),
  logs: LogRead.meta({ id: 'LogRead' }),
  usage: UsageResult.meta({ id: 'Usage' }),
  accounts: AccountsReport.meta({ id: 'Accounts' }),
  runs: WatcherRunsResult.meta({ id: 'WatcherRuns' }),
  resources: Resources.meta({ id: 'Resources' }),
  resourcesPast: ResourcesPast.meta({ id: 'ResourcesPast' }),
  choices: ChoicesMade.meta({ id: 'ChoicesMade' }),
  needsHumanNever: NeedsHumanNever.meta({ id: 'NeedsHumanNever' }),
  extensions: ExtensionList.meta({ id: 'ExtensionList' }),
  extensionCatalog: ExtensionCatalog.meta({ id: 'ExtensionCatalog' }),
  extensionView: ExtensionViewData.meta({ id: 'ExtensionViewData' }),
  extensionRun: ExtensionActionRun.meta({ id: 'ExtensionActionRun' }),
  extensionRunState: ExtensionRunState.meta({ id: 'ExtensionRunState' }),
  extensionRunReply: ExtensionRunReply.meta({ id: 'ExtensionRunReply' }),
  extensionSet: ExtensionSettingSet.meta({ id: 'ExtensionSettingSet' }),
  extensionInstallApproved: ExtensionInstallApproved.meta({ id: 'ExtensionInstallApproved' }),
  extensionInstallUrl: ExtensionInstallUrl.meta({ id: 'ExtensionInstallUrl' }),
  extensionApprove: ExtensionApprove.meta({ id: 'ExtensionApprove' }),
  extensionConfirm: ExtensionConfirm.meta({ id: 'ExtensionConfirm' }),
  triggerList: TriggerList.meta({ id: 'TriggerList' }),
  triggerEvents: TriggerEvents.meta({ id: 'TriggerEvents' }),
  triggerPreview: TriggerPreview.meta({ id: 'TriggerPreview' }),
  triggerPreviewBody: TriggerPreviewBody.meta({ id: 'TriggerPreviewBody' }),
  triggerEnabled: TriggerEnabled.meta({ id: 'TriggerEnabled' }),
  triggerDisabled: TriggerDisabled.meta({ id: 'TriggerDisabled' }),
  triggerTest: TriggerTestResult.meta({ id: 'TriggerTestResult' }),
  triggerRun: TriggerRunResult.meta({ id: 'TriggerRunResult' }),
  triggerRemoved: TriggerRemoved.meta({ id: 'TriggerRemoved' }),
  triggerToggle: TriggerToggleBody.meta({ id: 'TriggerToggleBody' }),
  triggerPut: TriggerPutBody.meta({ id: 'TriggerPutBody' }),
  flowList: FlowList.meta({ id: 'FlowList' }),
  flowCatalog: FlowCatalog.meta({ id: 'FlowCatalog' }),
  flowShow: FlowShowResult.meta({ id: 'FlowShowResult' }),
  flowDraft: FlowDraftBody.meta({ id: 'FlowDraftBody' }),
  flowSave: FlowSaveBody.meta({ id: 'FlowSaveBody' }),
  flowValidate: FlowValidateResult.meta({ id: 'FlowValidateResult' }),
  flowPreview: FlowPreviewResult.meta({ id: 'FlowPreviewResult' }),
  flowSaved: FlowSaveResult.meta({ id: 'FlowSaveResult' }),
  flowDelete: FlowDeleteBody.meta({ id: 'FlowDeleteBody' }),
  flowDeleted: FlowDeleteResult.meta({ id: 'FlowDeleteResult' }),
};

// Each watched repository with the real path of its clone where that is a working tree's top, as Changes takes it.
const shown = ({ repos, findings }: WatchedClones): WatchedRepos => ({
  repos: repos.map((entry) => ({
    repo: entry.repo,
    paused: entry.paused,
    clone: changeRoots([entry], rootOf)[0]?.root ?? null,
  })),
  findings,
});

// The most seconds old an answer may be that a request's Cache-Control: max-age takes; a header without it takes any.
const maxAgeOf = (header: string | undefined): number | undefined => {
  const seconds = /(?:^|,)\s*max-age=(\d+)\s*(?:,|$)/i.exec(header ?? '')?.[1];
  return seconds === undefined ? undefined : Number(seconds);
};

const read = <T extends z.ZodType>(body: T) => ({ schema: { response: { 200: body, ...ERRORS } } });

// The watch list from memory, for a read, and read now, for a write, so a clone no longer watched writes nothing.
const watchLists = (machine: Machine, repos: Remembered<WatchedClones>) => ({
  read: async (): Promise<Opened<WatchedClones>> => (await repos()).answer,
  write: (): Promise<Opened<WatchedClones>> => watchedRepos(machine.exec),
});
type Listed = () => Promise<Opened<WatchedClones>>;

// The real path of the clone's top of the watched repository `repo` names in the list `listed` gives, or its refusal.
const cloneRoot = async (listed: Listed, repo: string): Promise<Opened<string>> => {
  const list = await listed();
  if (!list.ok) return list;
  const found = watchedClone(list.value.repos, repo, rootOf);
  return found === undefined
    ? { ok: false, refusal: { code: 'project.clone-unknown', params: { clone: repo } } }
    : { ok: true, value: found.root };
};

// The commands in the watched clone of `repo`, whose suite folder the project scope is, or null without one.
const benchClone = async (machine: Machine, listed: Listed, repo: string): Promise<Opened<Exec | null>> => {
  const root = await cloneRoot(listed, repo);
  if (root.ok) return { ok: true, value: machine.execIn(root.value) };
  return root.refusal.code === 'project.clone-unknown' ? { ok: true, value: null } : root;
};

// The commands of a bench route over an issue's repository: in its clone, else in the home folder for the user scope.
const benchIn = async (machine: Machine, listed: Listed, repo: string, scope: BenchScope): Promise<Opened<Exec>> => {
  const cloned = await benchClone(machine, listed, repo);
  if (!cloned.ok) return cloned;
  if (cloned.value !== null) return { ok: true, value: cloned.value };
  if (scope === 'user') return { ok: true, value: machine.exec };
  return {
    ok: false,
    refusal: { code: 'config.scope', params: { key: 'bench', scope, reason: 'no_repo', layer: null } },
  };
};

const repoOf = (issue: string): string => issue.slice(0, issue.indexOf('#'));
const BenchSuitesQuery = z.strictObject({ repo: RepoName });

// The commands of a flow route: in the clone `clone` names (from memory for reads, fresh for writes), else in the home
// folder where only the user scope applies.
const flowExec = async (
  machine: Machine,
  listed: Listed,
  clone: string | undefined,
  scope?: FlowScope,
): Promise<Opened<Exec>> => {
  if (clone !== undefined) {
    const root = await cloneRoot(listed, clone);
    if (!root.ok) return { ok: false, refusal: root.refusal };
    return { ok: true, value: machine.execIn(root.value) };
  }
  if (scope === 'project') {
    return {
      ok: false,
      refusal: { code: 'config.scope', params: { key: 'flows', scope, reason: 'no_repo', layer: null } },
    };
  }
  return { ok: true, value: machine.exec };
};

const FlowShowQuery = CloneQuery.extend({ id: FlowId });

// GET /api/flows, /catalog, /show and POST /api/flows/validate, /preview, /save, /delete: flow templates via `cedarloom flow`.
const flowRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const run = async <T>(
    listed: Listed,
    clone: string | undefined,
    scope: FlowScope | undefined,
    use: (exec: Exec) => Promise<Opened<T>>,
  ): Promise<Opened<T>> => {
    const exec = await flowExec(machine, listed, clone, scope);
    return exec.ok ? use(exec.value) : { ok: false, refusal: exec.refusal };
  };
  routes.get('/api/flows', cloneRead(BODIES.flowList), async ({ query }, reply) =>
    answer(reply, await run(lists.read, query.clone, undefined, flowList)),
  );
  routes.get('/api/flows/catalog', cloneRead(BODIES.flowCatalog), async ({ query }, reply) =>
    answer(reply, await run(lists.read, query.clone, undefined, flowCatalog)),
  );
  const show = { schema: { querystring: FlowShowQuery, response: { 200: BODIES.flowShow, ...ERRORS } } };
  routes.get('/api/flows/show', show, async ({ query }, reply) =>
    answer(reply, await run(lists.read, query.clone, undefined, (exec) => flowShow(exec, query.id))),
  );
  routes.post(
    '/api/flows/validate',
    cloneWrite(BODIES.flowDraft, BODIES.flowValidate),
    async ({ query, body }, reply) =>
      answer(reply, await run(lists.read, query.clone, body.scope, (exec) => flowValidate(exec, body))),
  );
  routes.post('/api/flows/preview', cloneWrite(BODIES.flowDraft, BODIES.flowPreview), async ({ query, body }, reply) =>
    answer(reply, await run(lists.read, query.clone, body.scope, (exec) => flowPreview(exec, body))),
  );
  routes.post('/api/flows/save', cloneWrite(BODIES.flowSave, BODIES.flowSaved), async ({ query, body }, reply) =>
    answer(reply, await run(lists.write, query.clone, body.scope, (exec) => flowSave(exec, body))),
  );
  routes.post('/api/flows/delete', cloneWrite(BODIES.flowDelete, BODIES.flowDeleted), async ({ query, body }, reply) =>
    answer(reply, await run(lists.write, query.clone, body.scope, (exec) => flowDelete(exec, body))),
  );
};

// GET /api/bench: the bench's recorded runs. GET /api/bench/suites: the suites of the user suite folder and of the
// project's in the clone of the repository `repo`, without one the user's alone. GET /api/bench/candidate: what adding the
// task of an issue to a suite of a scope would add. POST /api/bench/add: adds it. Both run where benchIn says.
// GET /api/bench/promote: the comparison of a suite's held-out runs in the clone of its repository. POST: applies the models changes
// it suggests now for one risk class, only where they are the ones the client confirmed.
const promoteRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const compare = { schema: { querystring: BenchPromotePicks, response: { 200: BODIES.promote, ...ERRORS } } };
  routes.get('/api/bench/promote', compare, async ({ query }, reply) => {
    const root = await cloneRoot(lists.read, query.repo);
    return answer(reply, root.ok ? await benchPromote(machine.execIn(root.value), query.suite) : root);
  });
  const apply = { schema: { body: BODIES.promoteApply, response: { 200: BODIES.promote, ...ERRORS } } };
  // One Apply at a time, so a request's check and its build and reviewer writes are not interleaved with another's.
  const serialize = createSerializer();
  routes.post('/api/bench/promote', apply, async ({ body }, reply) => {
    const root = await cloneRoot(lists.write, body.repo);
    return answer(reply, root.ok ? await serialize(() => benchPromoteApply(machine.execIn(root.value), body)) : root);
  });
};

// POST /api/bench/plan: the runs a bench run of the picks would start. POST /api/bench/run: starts it. Both run in the clone of
// the picks' repository, which bench run needs.
const benchRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer, output, refuse } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const paths = { path: machine.bench, statePath: machine.benchState };
  routes.get('/api/bench', read(BODIES.bench), async (_req, reply) =>
    answer(reply, await benchRuns(paths, machine.read, machine.alive)),
  );
  // Only checked picks reach the command line.
  const plan = { schema: { body: BODIES.benchPicks, response: { 200: BODIES.benchPlan, ...ERRORS } } };
  routes.post('/api/bench/plan', plan, async ({ body }, reply) => {
    const root = await cloneRoot(lists.read, body.repo);
    return answer(reply, root.ok ? await benchPlan(machine.execIn(root.value), body) : root);
  });
  const start = { schema: { body: BODIES.benchPicks, response: { 200: BODIES.benchStarted, ...ERRORS } } };
  routes.post('/api/bench/run', start, async ({ body }, reply) => {
    const root = await cloneRoot(lists.write, body.repo);
    if (!root.ok) return answer(reply, root);
    const readState = async () => (await benchRunState(machine.benchState, machine.read, machine.alive)).state;
    return answer(reply, await benchStart(machine.startIn(root.value), readState, body));
  });
  const suites = { schema: { querystring: BenchSuitesQuery, response: { 200: BODIES.suites, ...ERRORS } } };
  routes.get('/api/bench/suites', suites, async ({ query }, reply) => {
    const cloned = await benchClone(machine, lists.read, query.repo);
    if (!cloned.ok) return answer(reply, cloned);
    if (cloned.value !== null) return answer(reply, await benchSuites(cloned.value));
    // Without a clone only the user suites apply, even where the home folder is itself a repository.
    const listed = await benchSuites(machine.exec);
    if (!listed.ok) return answer(reply, listed);
    const user = listed.value.suites.filter(({ scope }) => scope === 'user');
    return answer(reply, { ok: true, value: { ...listed.value, suites: user } });
  });
  // Only a checked issue, suite name and scope reach the command line.
  const candidate = { schema: { querystring: BenchAdd, response: { 200: BODIES.candidate, ...ERRORS } } };
  routes.get('/api/bench/candidate', candidate, async ({ query }, reply) => {
    const exec = await benchIn(machine, lists.read, repoOf(query.issue), query.scope);
    if (!exec.ok) return refuse(reply, exec.refusal);
    return answer(reply, await benchCandidate(exec.value, query));
  });
  const add = { schema: { body: BODIES.benchAdd, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/bench/add', add, async ({ body }, reply) => {
    const exec = await benchIn(machine, lists.write, repoOf(body.issue), body.scope);
    return output(reply, exec.ok ? await benchAdd(exec.value, body) : exec);
  });
};

/** A config write's key and scope, which a write without a watched repository may only make in the user scope. */
interface Written {
  key: string;
  scope: ConfigScope;
}

/** Runs a config read, or the write `written`, in a watched repository's clone, or in the home folder without one. */
type InClone = <T extends { repo: string | null }>(
  clone: string | undefined,
  use: (exec: Exec) => Promise<Opened<T>>,
  written?: Written,
) => Promise<Opened<T>>;

const userOnlyRefusal = (written: Written | undefined): Opened<never> | null =>
  written !== undefined && written.scope !== 'user'
    ? {
        ok: false,
        refusal: {
          code: 'config.scope',
          params: { key: written.key, scope: written.scope, reason: 'no_repo', layer: null },
        },
      }
    : null;

// Without a watched repository only the user scope applies, even where the home folder is itself a repository.
const userOnly = async <T extends { repo: string | null }>(
  run: () => Promise<Opened<T>>,
  written: Written | undefined,
): Promise<Opened<T>> => {
  const denied = userOnlyRefusal(written);
  if (denied !== null) return denied;
  const done = await run();
  return done.ok ? { ok: true, value: { ...done.value, repo: null } } : done;
};

/**
 * The config routes' commands: in the clone of the watched repository `clone` names, from the watch list in memory for a
 * read and read now for a write; in the home folder without one, where only the user scope applies.
 */
const inClones = (
  machine: Machine,
  lists: ReturnType<typeof watchLists>,
): { read: InClone; write: InClone; folder: (clone: string | undefined) => Promise<Opened<string | null>> } => {
  const inClone =
    (listed: Listed): InClone =>
    async (clone, use, written) => {
      if (clone === undefined) return userOnly(() => use(machine.exec), written);
      const root = await cloneRoot(listed, clone);
      return root.ok ? use(machine.execIn(root.value)) : root;
    };
  return {
    read: inClone(lists.read),
    write: inClone(lists.write),
    // The real path of the clone's top, or null for the home folder without one.
    folder: async (clone) => (clone === undefined ? { ok: true, value: null } : cloneRoot(lists.read, clone)),
  };
};

const cloneRead = <T extends z.ZodType>(body: T) => ({
  schema: { querystring: CloneQuery, response: { 200: body, ...ERRORS } },
});
const cloneWrite = <B extends z.ZodType, T extends z.ZodType>(body: B, answered: T) => ({
  schema: { querystring: CloneQuery, body, response: { 200: answered, ...ERRORS } },
});

// GET /api/agents: model roles. POST /api/agents/role: writes through cedarloom config set.
const agentRoutes = (app: FastifyInstance, { version }: Machine, clones: ReturnType<typeof inClones>): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/agents', cloneRead(BODIES.agents), async ({ query }, reply) =>
    answer(reply, await clones.read(query.clone, agentSetup)),
  );
  routes.post('/api/agents/role', cloneWrite(BODIES.agentRole, BODIES.agents), async ({ query, body }, reply) =>
    answer(
      reply,
      await clones.write(query.clone, (exec) => agentRoleSet(exec, body), {
        key: `models.${body.role}`,
        scope: body.scope,
      }),
    ),
  );
};

// Runs a trigger command in the watched clone (when named) or the home folder, rejecting non-user writes without a clone.
const triggerExec = async (
  machine: Machine,
  listed: Listed,
  clone: string | undefined,
  written?: Written,
): Promise<Opened<Exec>> => {
  if (clone === undefined) {
    const denied = userOnlyRefusal(written);
    return denied ?? { ok: true, value: machine.exec };
  }
  const root = await cloneRoot(listed, clone);
  return root.ok ? { ok: true, value: machine.execIn(root.value) } : { ok: false, refusal: root.refusal };
};

const triggerNamed = <T extends z.ZodType>(body: T) => ({
  schema: { params: TriggerNameParam, querystring: CloneQuery, response: { 200: body, ...ERRORS } },
});
const triggerNamedWrite = <B extends z.ZodType, T extends z.ZodType>(body: B, answered: T) => ({
  schema: { params: TriggerNameParam, querystring: CloneQuery, body, response: { 200: answered, ...ERRORS } },
});

const triggerRunner =
  (machine: Machine) =>
  async <T>(
    listed: Listed,
    clone: string | undefined,
    use: (exec: Exec) => Promise<Opened<T>>,
    written?: Written,
  ): Promise<Opened<T>> => {
    const exec = await triggerExec(machine, listed, clone, written);
    return exec.ok ? use(exec.value) : { ok: false, refusal: exec.refusal };
  };

const triggerKey = (name: string, scope: ConfigScope, suffix = ''): Written => ({
  key: `flow.triggers.${name}${suffix}`,
  scope,
});

// Without a clone only the default and user-layer triggers apply, and `repo` stays null even when the home folder is a git repository.
const maskUserList = (clone: string | undefined, done: Opened<TriggerList>): Opened<TriggerList> =>
  !done.ok || clone !== undefined
    ? done
    : {
        ok: true,
        value: { repo: null, triggers: done.value.triggers.filter((t) => t.layer === 'default' || t.layer === 'user') },
      };

// Without a clone the CLI runs in the app's own folder: its repository's labels are no user-scope trigger's.
const maskUserEvents = (clone: string | undefined, done: Opened<TriggerEvents>): Opened<TriggerEvents> =>
  !done.ok || clone !== undefined
    ? done
    : { ok: true, value: { ...done.value, repo: null, labels: null, labelsError: null } };

const missingCloneRefusal = (action: 'test' | 'run' | 'preview', name: string): Opened<never> => ({
  ok: false,
  refusal: {
    code: 'trigger.refused',
    params: { name, reason: `a watched repository clone is required to ${action} a trigger` },
  },
});

const triggerInClone =
  (run: ReturnType<typeof triggerRunner>) =>
  <T>(
    listed: Listed,
    clone: string | undefined,
    target: { action: 'test' | 'run' | 'preview'; name: string },
    use: (e: Exec) => Promise<Opened<T>>,
  ) =>
    clone === undefined ? Promise.resolve(missingCloneRefusal(target.action, target.name)) : run(listed, clone, use);

// POST /api/triggers/preview: a draft's matches in a watched clone, as a dry run.
const triggerPreviewRoute = (
  app: FastifyInstance,
  version: string,
  lists: ReturnType<typeof watchLists>,
  run: ReturnType<typeof triggerRunner>,
): void => {
  const { answer } = replies(version);
  const inWatched = triggerInClone(run);
  const route = cloneWrite(BODIES.triggerPreviewBody, BODIES.triggerPreview);
  app
    .withTypeProvider<ZodTypeProvider>()
    .post('/api/triggers/preview', route, async ({ query, body }, reply) =>
      answer(
        reply,
        await inWatched(lists.read, query.clone, { action: 'preview', name: 'preview' }, (e) =>
          triggersPreview(e, body),
        ),
      ),
    );
};

const triggerActionRoutes = (
  app: FastifyInstance,
  version: string,
  lists: ReturnType<typeof watchLists>,
  run: ReturnType<typeof triggerRunner>,
): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const inWatched = triggerInClone(run);
  const remove = triggerNamedWrite(BODIES.triggerToggle, BODIES.triggerRemoved);
  routes.get('/api/triggers/events', cloneRead(BODIES.triggerEvents), async ({ query }, reply) =>
    answer(reply, maskUserEvents(query.clone, await run(lists.read, query.clone, triggersEvents))),
  );
  routes.post('/api/triggers/:name/remove', remove, async ({ params, query, body }, reply) =>
    answer(
      reply,
      await run(
        lists.write,
        query.clone,
        (e) => triggerRemove(e, params.name, body.scope),
        triggerKey(params.name, body.scope),
      ),
    ),
  );
  routes.post('/api/triggers/:name/test', triggerNamed(BODIES.triggerTest), async ({ params, query }, reply) =>
    answer(
      reply,
      await inWatched(lists.read, query.clone, { action: 'test', name: params.name }, (e) =>
        triggerTest(e, params.name),
      ),
    ),
  );
  routes.post('/api/triggers/:name/run', triggerNamed(BODIES.triggerRun), async ({ params, query }, reply) =>
    answer(
      reply,
      await inWatched(lists.write, query.clone, { action: 'run', name: params.name }, (e) =>
        triggerRun(e, params.name),
      ),
    ),
  );
};

// GET /api/triggers and /api/triggers/events, POST /api/triggers/preview and /api/triggers/:name/{enable,disable,remove,test,run},
// PUT /api/triggers/:name.
const triggerRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const run = triggerRunner(machine);
  const on = triggerNamedWrite(BODIES.triggerToggle, BODIES.triggerEnabled);
  const off = triggerNamedWrite(BODIES.triggerToggle, BODIES.triggerDisabled);
  const put = triggerNamedWrite(BODIES.triggerPut, BODIES.triggerList);
  routes.get('/api/triggers', cloneRead(BODIES.triggerList), async ({ query }, reply) =>
    answer(reply, maskUserList(query.clone, await run(lists.read, query.clone, triggersList))),
  );
  routes.post('/api/triggers/:name/enable', on, async ({ params, query, body }, reply) =>
    answer(
      reply,
      await run(
        lists.write,
        query.clone,
        (e) => triggerEnable(e, params.name, body.scope),
        triggerKey(params.name, body.scope, '.enabled'),
      ),
    ),
  );
  routes.post('/api/triggers/:name/disable', off, async ({ params, query, body }, reply) =>
    answer(
      reply,
      await run(
        lists.write,
        query.clone,
        (e) => triggerDisable(e, params.name, body.scope),
        triggerKey(params.name, body.scope, '.enabled'),
      ),
    ),
  );
  routes.put('/api/triggers/:name', put, async ({ params, query, body }, reply) =>
    answer(
      reply,
      maskUserList(
        query.clone,
        await run(
          lists.write,
          query.clone,
          (e) => triggerPut(e, machine.config, params.name, body),
          triggerKey(params.name, body.scope),
        ),
      ),
    ),
  );
  triggerActionRoutes(app, machine.version, lists, run);
  triggerPreviewRoute(app, machine.version, lists, run);
};

// GET /api/features: each feature switch and its state. POST /api/features/switch: turns one on or off in a config scope.
const featureRoutes = (app: FastifyInstance, { version }: Machine, clones: ReturnType<typeof inClones>): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/features', cloneRead(BODIES.features), async ({ query }, reply) =>
    answer(reply, await clones.read(query.clone, featureStates)),
  );
  // Only a feature config show lists or one of its parts, a scope of config set and true or false reach the command line.
  routes.post('/api/features/switch', cloneWrite(BODIES.switch, BODIES.switched), async ({ query, body }, reply) =>
    answer(
      reply,
      await clones.write(query.clone, (exec) => featureSwitch(exec, body), {
        key: body.part ?? `features.${body.feature}`,
        scope: body.scope,
      }),
    ),
  );
};

// GET /api/settings: cedarloom's config schema and each scope's settings. POST /api/settings: sets or removes one in a scope.
const settingsRoutes = (
  app: FastifyInstance,
  { config, version }: Machine,
  clones: ReturnType<typeof inClones>,
): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/settings', cloneRead(BODIES.settings), async ({ query }, reply) =>
    answer(reply, await clones.read(query.clone, (exec) => settingsRead(exec, config))),
  );
  // Only a key the schema names as a field of the scope, an entry the scope holds and a JSON value reach the command line.
  routes.post('/api/settings', cloneWrite(BODIES.set, BODIES.settings), async ({ query, body }, reply) =>
    answer(
      reply,
      await clones.write(query.clone, (exec) => settingSet(exec, config, body), {
        key: body.path.join('.'),
        scope: body.scope,
      }),
    ),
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
  const revoke = {
    schema: {
      params: ExtensionActionPath,
      body: BODIES.extensionConfirm,
      response: { 200: BODIES.extensions, ...ERRORS },
    },
  };
  routes.post('/api/extensions/:id/actions/:action/revoke', revoke, async ({ params }, reply) =>
    answer(reply, await serialize(() => extensionRevoke(exec, params))),
  );
};

// POST /api/extensions/{id}/actions/{action}/runs starts a confirmed long-running action as a run the page follows; GET
// /api/extension-runs/{run} reads it, POST /api/extension-runs/{run}/reply answers its question, and /stop stops it.
const extensionRunRoutes = (app: FastifyInstance, { exec, spawn, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const runs = extensionRuns(spawn, randomUUID);
  // A run must not outlive the app: its close, on a stop or a self-restart, stops every run still going.
  app.addHook('onClose', async () => runs.close());
  const state = { 200: BODIES.extensionRunState, ...ERRORS };
  const start = { schema: { params: ExtensionActionPath, body: BODIES.extensionRun, response: state } };
  routes.post('/api/extensions/:id/actions/:action/runs', start, async ({ params, body }, reply) =>
    answer(reply, await extensionRunStart(exec, runs, params, body)),
  );
  routes.get(
    '/api/extension-runs/:run',
    { schema: { params: ExtensionRunPath, response: state } },
    async ({ params }, reply) => answer(reply, runs.read(params.run)),
  );
  const answered = { schema: { params: ExtensionRunPath, body: BODIES.extensionRunReply, response: state } };
  routes.post('/api/extension-runs/:run/reply', answered, async ({ params, body }, reply) =>
    answer(reply, runs.reply(params.run, body.value, body.ask)),
  );
  routes.post(
    '/api/extension-runs/:run/stop',
    { schema: { params: ExtensionRunPath, response: state } },
    async ({ params }, reply) => answer(reply, runs.stop(params.run)),
  );
};

// GET /api/extensions and /api/extensions/catalog: installed extensions and the approved catalog.
// POST /api/extensions/install-approved, /install-url, /{id}/approve, /{id}/update, /{id}/remove and /{id}/settings/{setting}:
// and /{id}/actions/{action}/revoke: serialized mutations through cedarloom ext. GET /api/extensions/{id}/views/{view} and POST
// /api/extensions/{id}/actions/{action}: views and confirmed or granted actions of approved extensions.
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
  // Only an action the list names runs, and only with the owner's confirmation in the body or its grant for the approved commit.
  const run = {
    schema: { params: ExtensionActionPath, body: BODIES.extensionRun, response: { 200: BODIES.output, ...ERRORS } },
  };
  routes.post('/api/extensions/:id/actions/:action', run, async ({ params, body }, reply) =>
    output(reply, await extensionAction(exec, params, body)),
  );
  extensionRunRoutes(app, machine);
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
// GET /api/needs-human-never: whether needsHuman is never, under which the watcher asks the owner nothing.
const choiceRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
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

// GET /api/proposals: the watcher's local proposals. POST /api/proposals/file files one as an issue in its repository,
// POST /api/proposals/dismiss dismisses one as wontfix, fixed or wrong, POST /api/proposals/restore opens a dismissed one
// again; only a checked proposal id and type reach a command line.
const proposalRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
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
const modelRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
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

const attentionRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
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
const journalRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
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
  // A hold keeps an issue from starting until it is lifted: only a checked issue reaches the command line.
  const hold = { schema: { body: BODIES.hold, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/watcher/hold', hold, async ({ body }, reply) => output(reply, await holdIssue(exec, body)));
};

// GET /api/cli/compat: the installed command's version against the app's. POST /api/cli/update and /api/fix: the CLI's
// update, the only route that runs it, and its allowlisted fix actions; a successful update or watcher start/stop drops every
// kept answer, so the next read is fresh.
const cliRoutes = (
  app: FastifyInstance,
  { exec, version, restart }: Machine,
  controls: { log: (error: unknown) => void; reset: ((log: (error: unknown) => void) => void)[] },
): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { output, refuse } = replies(version);
  routes.get('/api/cli/compat', read(BODIES.cliCompat), async () => cliCompatibility(exec, version));
  const forgetAnswers = (): void => {
    for (const clear of controls.reset) clear(controls.log);
  };
  // An update that leaves the command at another version than the app restarts the app at that version, once the answer
  // that says so is sent.
  routes.post('/api/cli/update', read(BODIES.cliUpdated), async (_req, reply) => {
    const done = await cliUpdate(exec);
    if (!done.ok) return refuse(reply, done.refusal);
    forgetAnswers();
    const compat = await cliCompatibility(exec, version);
    const target = compat.status === 'mismatch' && compat.version !== null ? extractCliVersion(compat.version) : null;
    const planned = target === null ? null : await restart(target);
    if (planned?.handOver !== undefined) reply.raw.once('finish', planned.handOver);
    return { output: done.value, restart: planned?.answer ?? null };
  });
  // Only allowlisted, schema-checked cedarloom CLI fix actions reach the command line.
  const fix = { schema: { body: BODIES.fix, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/fix', fix, async ({ body }, reply) => {
    const done = await runCliFix(exec, body);
    if (done.ok && (body.kind === 'watcher-start' || body.kind === 'watcher-stop')) {
      forgetAnswers();
    }
    return output(reply, done);
  });
};

// POST /api/answer: posts the owner's choice on the open question of a todo step with `cedarloom answer`. Only a checked
// owner/repo#n, letter and question id reach the command line. A posted answer closes the question and a refusal says the
// steps changed (a newer question, a reply already there), so `stale` drops the steps read before either.
const answerRoute = (app: FastifyInstance, { exec, version }: Machine, stale: () => void): void => {
  const { output } = replies(version);
  const schema = { body: BODIES.answer, response: { 200: BODIES.output, ...ERRORS } };
  app.withTypeProvider<ZodTypeProvider>().post('/api/answer', { schema }, async ({ body }, reply) => {
    const done = await questionAnswer(exec, body);
    stale();
    return output(reply, done);
  });
};

// GET /api/projects: GitHub's state of every watched repository, in one read kept like the overview's.
const projectRoute = (
  app: FastifyInstance,
  { exec, now, version }: Machine,
  repos: Remembered<WatchedClones>,
): Remembered<ProjectStates> => {
  // The watch list's warning that it could not list an owner's repositories stays with the answer.
  const projects = lastAnswer(async () => {
    const listed = (await repos()).answer;
    if (!listed.ok) return listed;
    const states = await projectStates(
      exec,
      listed.value.repos.map(({ repo }) => repo),
    );
    if (!states.ok) return states;
    return { ok: true, value: { ...states.value, findings: [...listed.value.findings, ...states.value.findings] } };
  }, now);
  const { kept } = replies(version);
  app
    .withTypeProvider<ZodTypeProvider>()
    .get('/api/projects', read(BODIES.projects), async (_req, reply) => kept(reply, await projects()));
  return projects;
};

// GET /api/config: each folder's comparison, of a picked clone or of the home folder, kept like the overview's, one per
// watched clone; answers the function that resets them all.
const configRoute = (
  app: FastifyInstance,
  machine: Machine,
  clones: ReturnType<typeof inClones>,
): ((log: (error: unknown) => void) => void) => {
  const { answer, kept } = replies(machine.version);
  const compares = new Map<string, Remembered<ConfigCompare>>();
  app.withTypeProvider<ZodTypeProvider>().get('/api/config', cloneRead(BODIES.config), async ({ query }, reply) => {
    const folder = await clones.folder(query.clone);
    if (!folder.ok) return answer(reply, folder);
    const { value: root } = folder;
    const exec = root === null ? machine.exec : machine.execIn(root);
    const compare = compares.get(root ?? '') ?? lastAnswer(() => configCompare(exec), machine.now);
    compares.set(root ?? '', compare);
    return kept(reply, await compare());
  });
  return (log) => {
    for (const compare of compares.values()) compare.reset(log);
  };
};

/**
 * The watcher routes and the bench routes:
 * GET /api/config, /api/agents, /api/thresholds, /api/inventory, /api/todo, /api/watcher (the watcher's status), /api/watcher/logs,
 * /api/watcher/list, /api/watcher/repos, /api/needs-owner, /api/overview, /api/projects, /api/queue, /api/setup, /api/tasks, /api/cost,
 * /api/metrics, /api/report, /api/scores, /api/score/estimate, /api/improvements, /api/mishaps, /api/features, /api/usage, /api/watcher/runs, /api/resources, /api/resources/past and
 * /api/logs (the watcher's log lines of a window and least level), /api/choices, /api/needs-human-never, /api/bench/suites and
 * /api/bench/candidate: the reads of the cedarloom command and gh. GET /api/bench: the bench's recorded runs.
 * The config, todo, status, repos, overview, projects, setup and report reads take seconds, most of them crawling GitHub: they answer at
 * once with their last answer and start a fresh read at most once a minute.
 * POST /api/watcher/poll, /api/watcher/pause, /api/watcher/resume and /api/queue/move: the commands that change only the local
 * watcher and its queue. POST /api/bench/add: adds a task to a bench suite of a scope. POST /api/bench/plan and
 * /api/bench/run: plan and start a bench run of picked tasks and configurations. POST /api/score: grades one task's due
 * jobs with the rubric judge. POST /api/features/switch: turns a feature on or off in a config scope. POST /api/answer:
 * posts the owner's choice on the open question of a todo step with `cedarloom answer`.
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
  const lists = watchLists(machine, repos);
  const clones = inClones(machine, lists);
  const resetCompares = configRoute(app, machine, clones);
  agentRoutes(app, machine, clones);
  triggerRoutes(app, machine, lists);
  extensionRoutes(app, machine);
  routes.get('/api/inventory', read(BODIES.inventory), async (_req, reply) => answer(reply, await inventory(exec)));
  const todo = lastAnswer(() => ownerSteps(exec), machine.now);
  routes.get('/api/todo', read(BODIES.steps), async (_req, reply) => kept(reply, await todo()));
  answerRoute(app, machine, () => todo.reset(log));
  const overview = lastAnswer(() => watcherOverview(exec), machine.now);
  routes.get('/api/overview', read(BODIES.overview), async (_req, reply) => kept(reply, await overview()));
  const projects = projectRoute(app, machine, repos);
  routes.get('/api/queue', read(BODIES.queue), async (_req, reply) => answer(reply, await startQueue(exec)));
  const setup = lastAnswer(() => setupChecks(exec), machine.now);
  routes.get('/api/setup', read(BODIES.setup), async (_req, reply) => kept(reply, await setup()));
  routes.get('/api/tasks', read(BODIES.tasks), async (_req, reply) => answer(reply, await taskList(exec)));
  // Only a window and a level of the fixed lists reach the command line.
  const logs = { schema: { querystring: LogQuery, response: { 200: BODIES.logs, ...ERRORS } } };
  routes.get('/api/logs', logs, async ({ query }, reply) => answer(reply, await logLines(exec, query)));
  const reset = [resetCompares, todo.reset, overview.reset, projects.reset, setup.reset, repos.reset];
  shortcutRoutes(app, machine, repos, { log, reset });
  cliRoutes(app, machine, { log, reset });
  measureRoutes(app, machine, reset);
  kaizenRoutes(app, machine);
  proposalRoutes(app, machine);
  attentionRoutes(app, machine);
  modelRoutes(app, machine);
  journalRoutes(app, machine);
  flowRoutes(app, machine, lists);
  benchRoutes(app, machine, lists);
  promoteRoutes(app, machine, lists);
  featureRoutes(app, machine, clones);
  settingsRoutes(app, machine, clones);
  usageRoutes(app, machine);
  choiceRoutes(app, machine);
  // The queue after the move: its unreached entries show it at once, its start order after the watcher's next poll.
  const move = { schema: { body: BODIES.move, response: { 200: BODIES.queue, ...ERRORS } } };
  routes.post('/api/queue/move', move, async ({ body }, reply) => {
    const moved = await queueMove(exec, body);
    return moved.ok ? answer(reply, await startQueue(exec)) : refuse(reply, moved.refusal);
  });
};
