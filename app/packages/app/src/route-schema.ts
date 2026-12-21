import {
  AgentRoleEdit,
  AgentSetup,
  AttentionThresholds,
  Inventory,
  BenchAdd,
  type AppRestart,
  BenchCandidate,
  BenchPlan,
  BenchPromote,
  BenchPromoteApply,
  BenchRunPicks,
  BenchRuns,
  BenchSuites,
  CapChange,
  HoldChange,
  ModelChange,
  ModelChoices,
  ModelOverrides,
  CliCompat,
  CliFix,
  CliUpdated,
  CommandOutput,
  ConfigCompare,
  CostReport,
  ExtensionRunReply,
  ExtensionRunState,
  ExtensionActionRun,
  ExtensionApprove,
  ExtensionCatalog,
  ExtensionConfirm,
  ExtensionInstallApproved,
  ExtensionInstallUrl,
  ExtensionList,
  ExtensionSettingSet,
  ExtensionViewData,
  FeatureStates,
  FeatureSwitch,
  FeatureSwitched,
  Flow,
  FlowCatalog,
  FlowDraftBody,
  FlowList,
  FlowPreviewResult,
  FlowDeleteBody,
  FlowDeleteResult,
  FlowSaveBody,
  FlowSaveResult,
  FlowShowResult,
  FlowValidateResult,
  GateDecided,
  GateDecision,
  Improvements,
  ChoicesMade,
  LogRead,
  NeedsHumanNever,
  SettingSet,
  SettingsRead,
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
  NeedsOwner,
  OwnerStepsResult,
  QuestionAnswer,
  ProjectStates,
  QueueMove,
  RepoName,
  Report,
  Resources,
  ResourcesPast,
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
  TriggerPutBody,
  TriggerRemoved,
  TriggerRunResult,
  TriggerTestResult,
  TriggerToggleBody,
  UsageResult,
  AccountsReport,
  WatchedRepos,
  WatcherOverviewResult,
  WatcherRunsResult,
} from '@cedarloom/core';
import {
  type Spawn,
  type Start,
  type Exec,
  type ExecBytes,
  type Opened,
  rootOf,
  watchedClone,
  watchedRepos,
  type WatchedClones,
  type ConfigRead,
} from '@cedarloom/use-cases';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { type Remembered } from './last-answer.ts';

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

export const BODIES = {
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

export const read = <T extends z.ZodType>(body: T) => ({ schema: { response: { 200: body, ...ERRORS } } });

// The watch list from memory, for a read, and read now, for a write, so a clone no longer watched writes nothing.
export const watchLists = (machine: Machine, repos: Remembered<WatchedClones>) => ({
  read: async (): Promise<Opened<WatchedClones>> => (await repos()).answer,
  write: (): Promise<Opened<WatchedClones>> => watchedRepos(machine.exec),
});
export type Listed = () => Promise<Opened<WatchedClones>>;

// The real path of the clone's top of the watched repository `repo` names in the list `listed` gives, or its refusal.
export const cloneRoot = async (listed: Listed, repo: string): Promise<Opened<string>> => {
  const list = await listed();
  if (!list.ok) return list;
  const found = watchedClone(list.value.repos, repo, rootOf);
  return found === undefined
    ? { ok: false, refusal: { code: 'project.clone-unknown', params: { clone: repo } } }
    : { ok: true, value: found.root };
};
