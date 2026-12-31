// What a flow template is made of: its steps, their kinds, roles and outcomes, and the pinned allowlist of scripts a step may run.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { TERMINAL_OUTCOMES } from '@cedarloom/contracts/trigger-events';
import type { Agent } from '@cedarloom/hosts/registry';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import type { Risk } from '@cedarloom/shared/ranks';
import type { Flow } from './flow-gates.mts';
import type { Gate } from './gates.mts';
import type { TransitionOutcome } from './flow-outcomes.mts';

export const WRITE_ACCESS_MODES = ['read-only', 'workspace'] as const;
export type WriteAccess = (typeof WRITE_ACCESS_MODES)[number];

export const STEP_KINDS = ['skill', 'instruction', 'script', 'gate', 'end', 'parallel', 'fanOut', 'merge'] as const;

export const MERGE_STRATEGIES = ['pick', 'combine'] as const;
export type MergeStrategy = (typeof MERGE_STRATEGIES)[number];

export const STEP_ROLES = ['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate', 'triage', 'judge', 'analyze'] as const;
export type StepRole = (typeof STEP_ROLES)[number];

// The config's model roles (packages/config/src/models.json) a step may name: the grade or candidates that role resolves to run the step.
// The roles CedarLoom's own calls run on: judge (the rubric scorers of score.mts), improve (the kaizen skill's improvement step), analyze (the
// weekly analysis, builtin/analyze) and triage (a ticket's risk class, triage.mts). Each spends this machine's usage, so only the defaults, the
// user or the local config set one.
export const MONITOR_ROLES = ['judge', 'improve', 'analyze', 'triage'] as const;
export const MODEL_ROLES = ['build', 'review', 'verify', 'light', ...MONITOR_ROLES] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];
// The Claude model each role the owner set ranks at least, for a project template's steps (packages/config/src/config.mts modelFloors).
export type ModelFloor = Partial<Record<ModelRole, { model: string; effort?: string | undefined }>>;

export const GATE_KINDS = ['owner', 'checks', 'review', 'spec', 'merged'] as const;
export type GateKind = (typeof GATE_KINDS)[number];
export const BRANCH_SUCCESS_OUTCOMES: ReadonlySet<BranchOutcome> = new Set(['done', 'merged', 'proposals-only']);
// How an end step of a parallel branch ends it: as a run ends, or with findings, which the parallel step's findings transition takes on.
export const BRANCH_OUTCOMES = [...TERMINAL_OUTCOMES, 'findings'] as const;
export type BranchOutcome = (typeof BRANCH_OUTCOMES)[number];

// What a script step needs of its run, which the watcher's flow runner passes after the fixed and the template's args
// (packages/watcher/src/flow-runner.mts): issue, the run's issue as <owner/repo#n>; issue-body, a file holding the issue's body; pr, the run's pull
// request as <n> -R <owner/repo>; repo, <owner/repo>; base, --changed and the commit the run's worktree started at, which the watcher
// fetched from its own clone, once the worktree's objects give it the clone's tree; agent-output, a file an agent step writes, which no
// runner passes yet.
type ScriptContext = 'issue' | 'issue-body' | 'pr' | 'repo' | 'base' | 'agent-output';
// exits: the transition of each exit status a script documents; any other status, a timeout or a signal is fail.
export type StaticScriptDescriptor = {
  // null: the watcher's flow runner does the step itself (packages/watcher/src/runs/scripts.mts).
  readonly scriptPath: string | null;
  readonly fixedArgs: readonly string[];
  readonly requiredWriteAccess: WriteAccess;
  readonly watcherSafe: boolean;
  readonly validateArgs: (args: readonly string[]) => string | null;
  readonly context: ScriptContext | null;
  readonly exits: Readonly<Record<number, TransitionOutcome>>;
};

const NO_ARGS = (args: readonly string[]): string | null => (args.length === 0 ? null : 'does not accept custom args');
const PROPOSALS_LIST_STATUSES = new Set(['open', 'filed', 'dismissed', 'all']);
const PROPOSALS_LIST_ORIGINS = new Set(['backlog', 'kaizen']);

function validateProposalsListArgs(args: readonly string[]): string | null {
  let values;
  try { ({ values } = parseArgs({ args: [...args], options: { json: { type: 'boolean' }, status: { type: 'string' }, origin: { type: 'string' } } })); } catch (e) { return `disallowed args: ${(e as Error).message}`; }
  if (values.status !== undefined && !PROPOSALS_LIST_STATUSES.has(values.status)) return 'invalid --status value';
  if (values.origin !== undefined && !PROPOSALS_LIST_ORIGINS.has(values.origin)) return 'invalid --origin value';
  return null;
}

// Child processes: this package never imports the watcher's.
const BACKLOG = fileURLToPath(new URL('../../watcher/src/backlog.mts', import.meta.url));
const PROPOSALS = fileURLToPath(new URL('../../watcher/src/proposals.mts', import.meta.url));
const MISHAP_DATA = fileURLToPath(new URL('../../watcher/src/mishap-data.mts', import.meta.url));
// Static allowlist of executable plugin CLI scripts: every entry pins its subcommand via fixedArgs, requires an exact
// writeAccess matching its real capability, and validates any template-supplied args.
export const STATIC_SCRIPTS = Object.freeze({
  'risk-classes': Object.freeze({ scriptPath: join(PLUGIN, 'skills/workflow/scripts/risk-classes.mts'), fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS, context: null, exits: Object.freeze({ 0: 'ok' }) }),
  'ready-check': Object.freeze({ scriptPath: join(PLUGIN, 'skills/workflow/scripts/text.mts'), fixedArgs: Object.freeze(['ready']), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'issue-body', exits: Object.freeze({ 0: 'ok', 1: 'rejected' }) }),
  'stale-check': Object.freeze({ scriptPath: join(PLUGIN, 'skills/workflow/scripts/stale.mts'), fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'issue', exits: Object.freeze({ 0: 'ok', 1: 'rejected' }) }),
  'behavior-free': Object.freeze({ scriptPath: join(PLUGIN, 'skills/workflow/scripts/behavior-free.mts'), fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'base', exits: Object.freeze({ 0: 'approved', 1: 'ok' }) }),
  'wait-checks': Object.freeze({ scriptPath: join(PLUGIN, 'skills/workflow/scripts/wait-checks.mts'), fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS, context: 'pr', exits: Object.freeze({ 0: 'approved', 1: 'rejected' }) }),
  'threads-list': Object.freeze({ scriptPath: join(PLUGIN, 'skills/workflow/scripts/threads.mts'), fixedArgs: Object.freeze(['list']), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS, context: 'pr', exits: Object.freeze({ 0: 'ok' }) }),
  'review-prep': Object.freeze({ scriptPath: join(PLUGIN, 'skills/workflow/scripts/review.mts'), fixedArgs: Object.freeze(['run']), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'agent-output', exits: Object.freeze({ 0: 'ok' }) }),
  'backlog-fetch': Object.freeze({ scriptPath: BACKLOG, fixedArgs: Object.freeze(['fetch']), requiredWriteAccess: 'workspace', watcherSafe: false, validateArgs: NO_ARGS, context: 'repo', exits: Object.freeze({ 0: 'ok' }) }),
  'backlog-propose': Object.freeze({ scriptPath: BACKLOG, fixedArgs: Object.freeze(['propose']), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'agent-output', exits: Object.freeze({ 0: 'ok' }) }),
  // Sets the risk and priority labels the run's ticket lacks, and asks its owner where the text is too thin to build from; in a run of no
  // ticket, those of the repository's open tickets, asking nothing.
  triage: Object.freeze({ scriptPath: null, fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: null, exits: Object.freeze({ 0: 'ok' }) }),
  // Writes the ticket of the run's shared draft to the tracker: rejected where someone changed the ticket since the run read it.
  'write-ticket': Object.freeze({ scriptPath: null, fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'issue', exits: Object.freeze({ 0: 'ok', 1: 'rejected' }) }),
  // This machine's mishap causes no decision or open issue of the repository covers, with its measures: rejected where none is left.
  'mishap-data': Object.freeze({ scriptPath: MISHAP_DATA, fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'repo', exits: Object.freeze({ 0: 'ok', 3: 'rejected' }) }),
  'proposals-list': Object.freeze({ scriptPath: PROPOSALS, fixedArgs: Object.freeze(['list']), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: validateProposalsListArgs, context: null, exits: Object.freeze({ 0: 'ok' }) }),
} satisfies Record<string, StaticScriptDescriptor>);

export type StaticScriptId = keyof typeof STATIC_SCRIPTS;
export const STATIC_SCRIPT_IDS = Object.freeze(Object.keys(STATIC_SCRIPTS) as StaticScriptId[]);

export type StepTransitions = Partial<Record<TransitionOutcome, string>>;

// The labels a step's ticket must have, all of them, and must lack, each, for the step to run: a label's name, or @<role> for a label whose
// name the config sets (WHEN_ROLES); @risk is a risk label of any class (packages/config/src/flow-when.mts).
export const WHEN_ROLES = ['refine', 'risk'] as const;
export type WhenRole = (typeof WHEN_ROLES)[number];
export type StepWhen = { labels: { has?: string[] | undefined; lacks?: string[] | undefined } };

// The run keys of a step an agent's worker runs: a skill step, which follows its skill and the text it adds, or an instruction step,
// which follows its text alone.
type WorkerKeys = {
  id: string;
  writeAccess: WriteAccess;
  role?: StepRole | undefined;
  // The config's model role the step runs on, unless the step names its own agent, model and effort, which then win.
  modelRole?: ModelRole | undefined;
  agent?: Agent | undefined;
  model?: string | undefined;
  effort?: string | undefined;
  when?: StepWhen | undefined;
  transitions: StepTransitions;
};
// reviewCommand: whether a review or security review step uses its agent's own review command, over flow.reviewCommand.
// loop: the step is the first review of the template's review loop (flow-graph.mts loopOf), of at most rounds rounds.
export type StepLoop = { rounds: number };
type SkillFlowStep = WorkerKeys & { kind: 'skill'; skill: string; text?: string | undefined; reviewCommand?: boolean | undefined; loop?: StepLoop | undefined };
// An instruction step follows its inline text, or the markdown file it names in its template's layer's flows/instructions folder.
type InstructionFlowStep = WorkerKeys & { kind: 'instruction' } & ({ text: string; file?: undefined } | { file: string; text?: undefined });
// A step a worker runs: a skill or instruction step.
export type AgentFlowStep = SkillFlowStep | InstructionFlowStep;
export const isAgentStep = (s: { kind: string }): s is AgentFlowStep => s.kind === 'skill' || s.kind === 'instruction';

// A script step runs a registered script with its args, or the owner's own command: run, a program on PATH and its arguments, with exits,
// the transition of each exit code it names (by default 0 ok); any other exit code fails it.
export type ScriptFlowStep = {
  id: string;
  kind: 'script';
  writeAccess: WriteAccess;
  role?: StepRole | undefined;
  when?: StepWhen | undefined;
  transitions: StepTransitions;
} & (
  | { script: StaticScriptId; args?: string[] | undefined; run?: undefined; exits?: undefined }
  | { run: string[]; exits?: Partial<Record<string, TransitionOutcome>> | undefined; script?: undefined; args?: undefined }
);
// A program's name, which git.mts looks up on PATH (no folder, no leading - or .): the first word of a run step, a flow point's run step
// (packages/config/src/config.mts) and a trigger's precheck.
export const PROGRAM = /^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$/;
// The when of a step that has one: only an agent or script step takes it.
export const whenOf = (step: FlowStep): StepWhen | undefined => (isAgentStep(step) || step.kind === 'script' ? step.when : undefined);
// The transition of each exit code of a script step: a registered script's, or a run step's exits, by default 0 ok.
export const exitsOf = (step: ScriptFlowStep): Partial<Record<string, TransitionOutcome>> =>
  step.run !== undefined ? (step.exits ?? { 0: 'ok' }) : resolveStaticScript(step.script).exits;

export type GateFlowStep = {
  id: string;
  kind: 'gate';
  writeAccess: 'read-only';
  role?: StepRole | undefined;
  gateKind: GateKind;
  transitions: StepTransitions;
};

type EndFlowStep = {
  id: string;
  kind: 'end';
  writeAccess: 'read-only';
  role?: StepRole | undefined;
  outcome: BranchOutcome;
};

export type FlowBranch = {
  id: string;
  entry: string;
  steps: FlowStep[];
};

export type ParallelFlowStep = {
  id: string;
  kind: 'parallel';
  writeAccess: WriteAccess;
  role?: StepRole | undefined;
  branches: FlowBranch[];
  transitions: StepTransitions;
};

export type FanOutTarget = {
  agent: Agent;
  model: string;
  effort?: string | undefined;
};

export type FanOutFlowStep = {
  id: string;
  kind: 'fanOut';
  writeAccess: WriteAccess;
  role?: StepRole | undefined;
  skill?: string | undefined;
  text?: string | undefined;
  targets: FanOutTarget[];
  transitions: StepTransitions;
};

export type MergeFlowStep = {
  id: string;
  kind: 'merge';
  writeAccess: WriteAccess;
  role?: StepRole | undefined;
  from: string;
  strategy: MergeStrategy;
  // As a skill or instruction step's: the config's model role it runs on, unless it names its own agent, model and effort, which then win.
  modelRole?: ModelRole | undefined;
  agent?: Agent | undefined;
  model?: string | undefined;
  effort?: string | undefined;
  skill?: string | undefined;
  text?: string | undefined;
  transitions: StepTransitions;
};

// stage: the name of the part of the flow the app shows the step in, which changes no run.
export type FlowStep = (
  | AgentFlowStep
  | ScriptFlowStep
  | GateFlowStep
  | EndFlowStep
  | ParallelFlowStep
  | FanOutFlowStep
  | MergeFlowStep
) & { stage?: string | undefined };

// Who acts in a step: the agent that does the work, a reviewer that did not write it, the watcher, or the human an owner or spec gate waits for.
export type Actor = 'agent' | 'reviewer' | 'watcher' | 'human';
const REVIEWS: ReadonlySet<StepRole | undefined> = new Set<StepRole>(['review', 'securityReview', 'recheck']);
// Whether a flow has a review step, a branch's included.
export const hasReview = (steps: readonly FlowStep[]): boolean => steps.some((s) => s.role === 'review' || s.role === 'securityReview' || (s.kind === 'parallel' && s.branches.some((b) => hasReview(b.steps))));
// merges: whether the watcher merges the run's pull request itself (the merge row does not ask at its risk); else its merged gate waits for the
// human. null for a step in which nobody acts: an end, and a parallel step, whose branches' steps act.
export function actorOf(step: FlowStep, merges: boolean): Actor | null {
  if (step.kind === 'end' || step.kind === 'parallel') return null;
  if (step.kind === 'script') return 'watcher';
  if (step.kind !== 'gate') return REVIEWS.has(step.role) ? 'reviewer' : 'agent';
  return step.gateKind === 'owner' || step.gateKind === 'spec' || (step.gateKind === 'merged' && !merges) ? 'human' : 'watcher';
}

export type PartialGate = Partial<Gate>;
export type FlowLayer = 'builtin' | 'extension' | 'user' | 'project';

export type FlowTemplate = {
  $schema?: string | undefined;
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  entry: string;
  gates?: Partial<Record<Risk, PartialGate>> | undefined;
  followUps?: number | undefined;
  // The template runs no review, security review, fix or recheck step at any class, and the watcher's review follow-up reviews none of its pull requests.
  noReviews?: true | undefined;
  steps: FlowStep[];
};

export type FlowFloor = Pick<Flow, 'followUps' | 'gates'>;

export class FlowValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlowValidationError';
  }
}

// The shipped flow templates flow.default may name (skills/workflow/assets/flows/<name>.flow.json): not builtin/maintain,
// builtin/backlog, builtin/triage, builtin/analyze or builtin/fix-pull-request, which build nothing for an issue.
export const BUILTIN_TEMPLATES: readonly string[] = ['builtin/implement-review', 'builtin/implement', 'builtin/refine', 'builtin/shape'];
// A template's id: builtin/<name> of one that ships with CedarLoom, <extension id>/<name> of an extension's, a name alone of the user's or a project's.
export const TEMPLATE_ID = /^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
// A step's skill: <name>, or <extension id>/<name> of a skill that extension ships.
export const STEP_SKILL = /^(?:(?!builtin\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\/)?[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The id of the extension that ships the template or skill of name, null for one no extension ships. */
export const extensionOf = (name: string): string | null => (name.includes('/') && !name.startsWith('builtin/') ? name.slice(0, name.indexOf('/')) : null);
export const STEP_ID = /^[a-z][a-z0-9-]{0,63}$/;

export function resolveStaticScript(script: string): StaticScriptDescriptor {
  if (!Object.hasOwn(STATIC_SCRIPTS, script)) {
    throw new FlowValidationError(`unknown static script: ${script}`);
  }
  return STATIC_SCRIPTS[script as StaticScriptId];
}

// Pure step transition evaluator.
export function nextStep(graph: Pick<FlowTemplate, 'steps'> | FlowBranch, currentStepId: string, outcome: TransitionOutcome): FlowStep {
  const byId = new Map(graph.steps.map((s) => [s.id, s]));
  const cur = byId.get(currentStepId);
  if (!cur) throw new FlowValidationError(`unknown current step: ${currentStepId}`);
  if (cur.kind === 'end') throw new FlowValidationError(`step ${currentStepId} is an end step and has no transitions`);
  if (!Object.hasOwn(cur.transitions, outcome)) {
    throw new FlowValidationError(`step ${currentStepId}: no transition for outcome ${String(outcome)}`);
  }
  const targetId = cur.transitions[outcome];
  if (!targetId) throw new FlowValidationError(`step ${currentStepId}: no transition for outcome ${String(outcome)}`);
  const target = byId.get(targetId);
  if (!target) throw new FlowValidationError(`step ${currentStepId}: unknown transition target ${targetId}`);
  return target;
}
