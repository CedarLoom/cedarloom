// The flow's defaults (docs/decisions/0010-flow-as-code.md) and canonical JSON flow template engine
// (docs/decisions/0013-flow-templates-and-run-journal.md): schema checks, pinned static script allowlist, code-enforced
// writeAccess, 0010 post-write dominance verification, tighten-only project floor verification, step transitions, and atomic
// planHash compare-and-write persistence.
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  type Stats,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { LayeredRule } from './flow-select.mts';
import { withLock } from './lock.mts';
import { SKILL_NAME } from './skills.mts';
import { rank, workerOf, type Agent } from '../providers/agent/contract.mts';
import type { TriggerSpec } from './triggers.mts';

export const RECHECKS = ['never', 'blocking', 'always'] as const;
export type Gate = { review: number; fixRounds: number; recheck: (typeof RECHECKS)[number]; spec: boolean; securityReview: boolean };
export const RISKS = ['routine', 'elevated', 'critical'] as const;
export type Risk = (typeof RISKS)[number];
// The highest risk class an issue's body names (`Risk: routine|elevated|critical`, also in Markdown emphasis); defaults to elevated
// when none is named, so unlabelled issues never drop to routine.
const ISSUE_RISK = /\bRisk\W{0,6}(routine|elevated|critical)\b/gi;
export function issueRisk(body: string): Risk {
  const found = [...body.matchAll(ISSUE_RISK)].map((m) => (m[1] ?? '').toLowerCase() as Risk);
  return found.length ? RISKS[Math.max(...found.map((r) => RISKS.indexOf(r)))]! : 'elevated';
}
// default: the flow template a run follows when no selection rule picks another (core/flow-plan.mts compiles it); select: those
// rules, the later layer's first (core/flow-select.mts). recheckShare: the most of a pull request's changed lines, lockfiles left out, a
// new head may move and still get a recheck of the moved files in place of a review (core/verdict.mts freshness).
// batch: the watcher's grouping of related ready issues into one flow run and one pull request (watcher/batch.mts). enabled: whether it
// groups; flow: the template or chain id each batch's run follows, per class of the batch (its highest, never critical: a critical issue
// keeps its own run); issues: the most issues in a batch; softFiles: where a batch stops taking issues, by the files its issues name; hardFiles:
// the most files a batch's diff may change before its run stops with no pull request. A label cl:batch:<name> (BATCH_LABEL) names a batch.
export const BATCH_LABEL = 'cl:batch';
export const BATCH_RISKS = ['routine', 'elevated'] as const;
export type Batch = { enabled: boolean; flow: Record<(typeof BATCH_RISKS)[number], string>; issues: number; softFiles: number; hardFiles: number };
export type Flow = { followUps: number; recheckShare: number; gates: Record<Risk, Gate>; points: Points; default: string; select: LayeredRule[]; triggers: Record<string, TriggerSpec>; batch: Batch };
// The template flow.default names, and a batch's flow until a layer names one.
const DEFAULT_TEMPLATE = 'builtin/plain';
export const FLOW: Flow & { conflictFollowUps: number } = {
  followUps: 2,
  recheckShare: 0.25,
  conflictFollowUps: 3,
  gates: {
    routine: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    elevated: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    critical: { review: 1, fixRounds: 2, recheck: 'always', spec: true, securityReview: true },
  },
  points: { ready: { before: [] }, gate: { before: [] }, followUp: { conflict: null, redCi: [] }, merge: { before: [] }, review: { before: [], findings: [] }, pr: { before: [] } },
  default: DEFAULT_TEMPLATE,
  // The shipped rule, last: critical work starts on the full flow, whatever flow.default says. A run's second pick, after a step that writes, leaves it out.
  select: [{ when: { risk: ['critical'] }, template: 'builtin/build', layer: 'default' }],
  triggers: {},
  batch: { enabled: false, flow: { routine: DEFAULT_TEMPLATE, elevated: DEFAULT_TEMPLATE }, issues: 5, softFiles: 80, hardFiles: 100 },
};
export const GATE_FIELDS = Object.keys(FLOW.gates.routine) as (keyof Gate)[];

export const FLOW_RANGES = {
  review: [0, 1] as const,
  fixRounds: [0, 5] as const,
  followUps: [0, 10] as const,
  batchIssues: [2, 20] as const,
  batchFiles: [1, 1000] as const,
};

// Why who's value of a gate field of risk is refused against before, the value found where from says, as the text after the value, or
// null where it is equal or tighter. Only more critical fix rounds are a tighter gate: for another class they are the user's to set.
export function looser<K extends keyof Gate>(risk: Risk, field: K, value: Gate[K], before: Gate[K], who = 'a project config', from = 'from the layers before it'): string | null {
  if (value === before) return null;
  const than = `is looser than ${String(before)} ${from}`;
  if (field === 'fixRounds') return risk !== 'critical' ? `differs from ${String(before)} ${from}: the fix rounds of routine and elevated work are the user's to set, in the user or local config` : value < before ? `${than}; ${who} may only raise it` : null;
  const order: readonly unknown[] = field === 'recheck' ? RECHECKS : field === 'review' ? [0, 1] : [false, true];
  return order.indexOf(value) < order.indexOf(before) ? `${than}; ${who} may only tighten it` : null;
}

export const MAX_FLOW_BYTES = 256 * 1024;
const MAX_INSTRUCTION_BYTES = 64 * 1024;
// The bytes a template's instruction files hold together, so a run's record of them (instructions.json) stays far below the artifact cap.
const MAX_INSTRUCTIONS_BYTES = 512 * 1024;
export const DEFAULT_FLOW_LOCK_WAIT_MS = 5_000;
const MAX_FLOW_STEPS = 128;
const MAX_PARALLEL_BRANCHES = 16;
const MAX_FANOUT_TARGETS = 16;
const MAX_PARALLEL_DEPTH = 4;

export const WRITE_ACCESS_MODES = ['read-only', 'workspace'] as const;
export type WriteAccess = (typeof WRITE_ACCESS_MODES)[number];

export const STEP_KINDS = ['skill', 'instruction', 'script', 'gate', 'end', 'parallel', 'fanOut', 'merge'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

const MERGE_STRATEGIES = ['pick', 'combine'] as const;
export type MergeStrategy = (typeof MERGE_STRATEGIES)[number];

export const STEP_ROLES = ['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate', 'triage', 'judge', 'analyze'] as const;
export type StepRole = (typeof STEP_ROLES)[number];

// The config's model roles (core/models.json) a step may name: the grade or candidates that role resolves to run the step.
// The monitor's roles: judge (the rubric scorers of score.mts), improve (the kaizen skill's improvement step) and analyze (the watcher's
// weekly analysis). Each spends this machine's usage, so only the defaults, the user or the local config set one.
export const MONITOR_ROLES = ['judge', 'improve', 'analyze'] as const;
export const MODEL_ROLES = ['build', 'review', 'verify', 'light', ...MONITOR_ROLES] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];
// The Claude model each role the owner set ranks at least, for a project template's steps (core/config.mts modelFloors).
export type ModelFloor = Partial<Record<ModelRole, { model: string; effort?: string | undefined }>>;

export const GATE_KINDS = ['owner', 'checks', 'review', 'spec', 'merged'] as const;
export type GateKind = (typeof GATE_KINDS)[number];

// refine: the issue goes back to shaping.
export const TERMINAL_OUTCOMES = ['done', 'merged', 'stopped', 'failed', 'escalated', 'proposals-only', 'refine'] as const;
export type TerminalOutcome = (typeof TERMINAL_OUTCOMES)[number];

const SHIPPING_OUTCOMES: ReadonlySet<TerminalOutcome> = new Set(['done', 'merged']);
export const BRANCH_SUCCESS_OUTCOMES: ReadonlySet<TerminalOutcome> = new Set(['done', 'merged', 'proposals-only']);

export const TRANSITION_OUTCOMES = ['ok', 'fail', 'findings', 'approved', 'rejected', 'escalated', 'retry'] as const;
export type TransitionOutcome = (typeof TRANSITION_OUTCOMES)[number];

// What a script step needs of its run, which the watcher's flow runner passes after the fixed and the template's args
// (watcher/flow-runner.mts): issue, the run's issue as <owner/repo#n>; issue-body, a file holding the issue's body; pr, the run's pull
// request as <n> -R <owner/repo>; repo, <owner/repo>; base, --changed and the commit the run's worktree started at, which the watcher
// fetched from its own clone, once the worktree's objects give it the clone's tree; agent-output, a file an agent step writes, which no
// runner passes yet.
export type ScriptContext = 'issue' | 'issue-body' | 'pr' | 'repo' | 'base' | 'agent-output';
// exits: the transition of each exit status a script documents; any other status, a timeout or a signal is fail.
export type StaticScriptDescriptor = {
  readonly scriptPath: string;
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
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--json') continue;
    if (a === '--status') {
      const val = args[++i];
      if (!val || !PROPOSALS_LIST_STATUSES.has(val)) return 'invalid --status value';
      continue;
    }
    if (a === '--origin') {
      const val = args[++i];
      if (!val || !PROPOSALS_LIST_ORIGINS.has(val)) return 'invalid --origin value';
      continue;
    }
    return `disallowed arg ${a}`;
  }
  return null;
}

// Static allowlist of executable plugin CLI scripts: every entry pins its subcommand via fixedArgs, requires an exact
// writeAccess matching its real capability, and validates any template-supplied args.
export const STATIC_SCRIPTS = Object.freeze({
  'risk-classes': Object.freeze({ scriptPath: 'skills/workflow/scripts/risk-classes.mts', fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS, context: null, exits: Object.freeze({ 0: 'ok' }) }),
  'ready-check': Object.freeze({ scriptPath: 'skills/workflow/scripts/text.mts', fixedArgs: Object.freeze(['ready']), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'issue-body', exits: Object.freeze({ 0: 'ok', 1: 'rejected' }) }),
  'stale-check': Object.freeze({ scriptPath: 'skills/workflow/scripts/stale.mts', fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'issue', exits: Object.freeze({ 0: 'ok', 1: 'rejected' }) }),
  'behavior-free': Object.freeze({ scriptPath: 'skills/workflow/scripts/behavior-free.mts', fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'base', exits: Object.freeze({ 0: 'approved', 1: 'ok' }) }),
  'wait-checks': Object.freeze({ scriptPath: 'skills/workflow/scripts/wait-checks.mts', fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS, context: 'pr', exits: Object.freeze({ 0: 'approved', 1: 'rejected' }) }),
  'threads-list': Object.freeze({ scriptPath: 'skills/workflow/scripts/threads.mts', fixedArgs: Object.freeze(['list']), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS, context: 'pr', exits: Object.freeze({ 0: 'ok' }) }),
  'review-prep': Object.freeze({ scriptPath: 'skills/workflow/scripts/review.mts', fixedArgs: Object.freeze(['run']), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'agent-output', exits: Object.freeze({ 0: 'ok' }) }),
  'backlog-fetch': Object.freeze({ scriptPath: 'watcher/backlog.mts', fixedArgs: Object.freeze(['fetch']), requiredWriteAccess: 'workspace', watcherSafe: false, validateArgs: NO_ARGS, context: 'repo', exits: Object.freeze({ 0: 'ok' }) }),
  'backlog-propose': Object.freeze({ scriptPath: 'watcher/backlog.mts', fixedArgs: Object.freeze(['propose']), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS, context: 'agent-output', exits: Object.freeze({ 0: 'ok' }) }),
  'proposals-list': Object.freeze({ scriptPath: 'watcher/proposals.mts', fixedArgs: Object.freeze(['list']), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: validateProposalsListArgs, context: null, exits: Object.freeze({ 0: 'ok' }) }),
} satisfies Record<string, StaticScriptDescriptor>);

export type StaticScriptId = keyof typeof STATIC_SCRIPTS;
export const STATIC_SCRIPT_IDS = Object.freeze(Object.keys(STATIC_SCRIPTS) as StaticScriptId[]);

export type StepTransitions = Partial<Record<TransitionOutcome, string>>;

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
  transitions: StepTransitions;
};
export type SkillFlowStep = WorkerKeys & { kind: 'skill'; skill: string; text?: string | undefined };
// An instruction step follows its inline text, or the markdown file it names in its template's layer's flows/instructions folder.
export type InstructionFlowStep = WorkerKeys & { kind: 'instruction' } & ({ text: string; file?: undefined } | { file: string; text?: undefined });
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
  transitions: StepTransitions;
} & (
  | { script: StaticScriptId; args?: string[] | undefined; run?: undefined; exits?: undefined }
  | { run: string[]; exits?: Partial<Record<string, TransitionOutcome>> | undefined; script?: undefined; args?: undefined }
);
// A program's name, which git.mts looks up on PATH (no folder, no leading - or .): the first word of a run step, a flow point's run step
// (core/config.mts) and a trigger's precheck.
export const PROGRAM = /^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$/;
// The words a run step gives at most, each at most MAX_RUN_WORD characters, and the exit codes its exits name at most.
const MAX_RUN_WORDS = 64;
const MAX_RUN_WORD = 4096;
const MAX_EXITS = 16;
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

export type EndFlowStep = {
  id: string;
  kind: 'end';
  writeAccess: 'read-only';
  role?: StepRole | undefined;
  outcome: TerminalOutcome;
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

export type FlowStep =
  | AgentFlowStep
  | ScriptFlowStep
  | GateFlowStep
  | EndFlowStep
  | ParallelFlowStep
  | FanOutFlowStep
  | MergeFlowStep;

export type PartialGate = Partial<Gate>;
export type FlowLayer = 'builtin' | 'user' | 'project';

export type FlowTemplate = {
  $schema?: string | undefined;
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  entry: string;
  gates?: Partial<Record<Risk, PartialGate>> | undefined;
  followUps?: number | undefined;
  // The template runs no review, security review, fix or recheck step: the watcher's review follow-up reviews its elevated or critical pull request.
  watcherReviews?: true | undefined;
  steps: FlowStep[];
};

export type FlowFloor = Pick<Flow, 'followUps' | 'gates'>;

export type ValidateFlowOptions = {
  risk?: Risk | undefined;
  baseFloor?: FlowFloor | undefined;
  layer?: FlowLayer | undefined;
  watcherContext?: boolean | undefined;
  maxWorkers?: number | undefined;
  modelFloor?: ModelFloor | undefined;
};

export type FlowPreview = {
  template: FlowTemplate;
  previousPlanHash: string | null;
  nextPlanHash: string;
  changed: boolean;
  stepsAdded: string[];
  stepsRemoved: string[];
  stepsChanged: string[];
};

export class FlowValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlowValidationError';
  }
}

export class FlowAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlowAccessError';
  }
}

export class FlowPlanHashMismatchError extends Error {
  readonly expectedPlanHash: string | null;
  readonly actualPlanHash: string | null;

  constructor(expectedPlanHash: string | null, actualPlanHash: string | null) {
    super(`flow template planHash mismatch: expected ${expectedPlanHash ?? 'null'}, actual ${actualPlanHash ?? 'null'}`);
    this.name = 'FlowPlanHashMismatchError';
    this.expectedPlanHash = expectedPlanHash;
    this.actualPlanHash = actualPlanHash;
  }
}

// The shipped flow templates flow.default may name (skills/workflow/assets/flows/<name>.flow.json): not builtin/maintain or
// builtin/backlog, which build nothing for an issue.
export const BUILTIN_TEMPLATES: readonly string[] = ['builtin/build', 'builtin/plain', 'builtin/shape'];
export const TEMPLATE_ID = /^(?:builtin\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
export const STEP_ID = /^[a-z][a-z0-9-]{0,63}$/;
const SINGLE_LINE = /^[^\r\n]+$/;
const SCRIPT_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate']);
const END_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate']);
const PARALLEL_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate']);
const MERGE_CHECKPOINT_ROLES: ReadonlySet<StepRole> = new Set(['review', 'recheck', 'securityReview']);
const FINDING_ROLES: readonly StepRole[] = ['review', 'securityReview', 'recheck'];
const TOP_KEYS = new Set(['$schema', 'schemaVersion', 'id', 'name', 'description', 'entry', 'gates', 'followUps', 'watcherReviews', 'steps']);
const SKILL_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'modelRole', 'agent', 'model', 'effort', 'skill', 'text', 'transitions']);
const INSTRUCTION_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'modelRole', 'agent', 'model', 'effort', 'text', 'file', 'transitions']);
const SCRIPT_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'script', 'args', 'run', 'exits', 'transitions']);
const GATE_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'gateKind', 'transitions']);
const END_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'outcome']);
const PARALLEL_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'branches', 'transitions']);
const BRANCH_KEYS = new Set(['id', 'entry', 'steps']);
const FANOUT_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'skill', 'text', 'targets', 'transitions']);
const FANOUT_TARGET_KEYS = new Set(['agent', 'model', 'effort']);
const MERGE_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'from', 'strategy', 'modelRole', 'agent', 'model', 'effort', 'skill', 'text', 'transitions']);
const PARTIAL_GATE_KEYS = new Set(['review', 'fixRounds', 'recheck', 'spec', 'securityReview']);
const RISK_KEY_SET = new Set<string>(RISKS);
const TRANSITION_SET = new Set<string>(TRANSITION_OUTCOMES);

const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIntInRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
function codePointLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const cp = s.codePointAt(i)!;
    if (cp > 0xffff) i++;
    n++;
  }
  return n;
}

function rejectUnknownKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>, at: string): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) throw new FlowValidationError(`${at}: unknown key ${k}`);
  }
}

export function resolveStaticScript(script: string): StaticScriptDescriptor {
  if (!Object.hasOwn(STATIC_SCRIPTS, script)) {
    throw new FlowValidationError(`unknown static script: ${script}`);
  }
  return STATIC_SCRIPTS[script as StaticScriptId];
}

// Recursively sorts object keys so canonical serialization and planHash are invariant to JSON key order.
export function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (isObject(value)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) out[k] = canonicalValue(value[k]);
    }
    return out;
  }
  return value;
}

export function canonicalFlowJson(template: FlowTemplate): string {
  return JSON.stringify(canonicalValue(template));
}

export function planHashOf(template: FlowTemplate): string {
  return createHash('sha256').update(canonicalFlowJson(template)).digest('hex');
}

function validateTransitions(raw: unknown, at: string): StepTransitions {
  if (!isObject(raw)) throw new FlowValidationError(`${at}.transitions: must be an object`);
  const entries = Object.entries(raw);
  if (entries.length === 0) throw new FlowValidationError(`${at}.transitions: must have at least one transition`);
  const out: StepTransitions = {};
  for (const [k, v] of entries) {
    if (!TRANSITION_SET.has(k)) throw new FlowValidationError(`${at}.transitions: unknown outcome ${k}`);
    if (typeof v !== 'string' || !STEP_ID.test(v)) throw new FlowValidationError(`${at}.transitions.${k}: invalid target step id`);
    out[k as TransitionOutcome] = v;
  }
  return out;
}

function validatePartialGate(raw: unknown, at: string): PartialGate {
  if (!isObject(raw)) throw new FlowValidationError(`${at}: must be an object`);
  rejectUnknownKeys(raw, PARTIAL_GATE_KEYS, at);
  const out: PartialGate = {};
  if (raw['review'] !== undefined) {
    if (!isIntInRange(raw['review'], FLOW_RANGES.review[0], FLOW_RANGES.review[1])) {
      throw new FlowValidationError(`${at}.review: must be ${FLOW_RANGES.review[0]} or ${FLOW_RANGES.review[1]}`);
    }
    out.review = raw['review'];
  }
  if (raw['fixRounds'] !== undefined) {
    if (!isIntInRange(raw['fixRounds'], FLOW_RANGES.fixRounds[0], FLOW_RANGES.fixRounds[1])) {
      throw new FlowValidationError(`${at}.fixRounds: must be ${FLOW_RANGES.fixRounds[0]}..${FLOW_RANGES.fixRounds[1]}`);
    }
    out.fixRounds = raw['fixRounds'];
  }
  if (raw['recheck'] !== undefined) {
    if (typeof raw['recheck'] !== 'string' || !(RECHECKS as readonly string[]).includes(raw['recheck'])) {
      throw new FlowValidationError(`${at}.recheck: must be one of ${RECHECKS.join(', ')}`);
    }
    out.recheck = raw['recheck'] as Gate['recheck'];
  }
  if (raw['spec'] !== undefined) {
    if (typeof raw['spec'] !== 'boolean') throw new FlowValidationError(`${at}.spec: must be boolean`);
    out.spec = raw['spec'];
  }
  if (raw['securityReview'] !== undefined) {
    if (typeof raw['securityReview'] !== 'boolean') throw new FlowValidationError(`${at}.securityReview: must be boolean`);
    out.securityReview = raw['securityReview'];
  }
  return out;
}

const AGGREGATE_TRANSITION_SET: ReadonlySet<string> = new Set(['ok', 'fail']);
const GATE_PASS_OUTCOMES: ReadonlySet<TransitionOutcome> = new Set(['ok', 'approved']);
const CHECKPOINT_PASS_OUTCOMES: ReadonlySet<TransitionOutcome> = new Set(['ok', 'approved', 'findings']);

function validateAggregateTransitions(raw: unknown, at: string): StepTransitions {
  const transitions = validateTransitions(raw, at);
  for (const k of Object.keys(transitions)) {
    if (!AGGREGATE_TRANSITION_SET.has(k)) {
      throw new FlowValidationError(`${at}.transitions: aggregate step only supports ok and fail transitions, got ${k}`);
    }
  }
  if (transitions.ok === undefined) {
    throw new FlowValidationError(`${at}.transitions: aggregate step must define an ok transition`);
  }
  return transitions;
}

// An instruction file's name: relative plain names below flows/instructions, the last ending in .md; no segment starts with a dot, so
// no .. and no hidden file.
const INSTRUCTION_FILE = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*\/){0,7}[A-Za-z0-9_][A-Za-z0-9_.-]*\.md$/;

function validateInstructionName(raw: unknown, at: string): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !isInstructionName(raw)) {
    throw new FlowValidationError(`${at} must be a relative path of plain names ending in .md, without .. or a leading /`);
  }
  return raw;
}

// A run step's command: a program's name on PATH, then its arguments, each one word of an argument list that no shell splits.
function validateRun(raw: unknown, at: string): string[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_RUN_WORDS || !raw.every((a) => typeof a === 'string' && a.length <= MAX_RUN_WORD && !a.includes('\0'))) {
    throw new FlowValidationError(`${at}: must be a list of 1 to ${MAX_RUN_WORDS} strings without NUL, each at most ${MAX_RUN_WORD} characters`);
  }
  if (!PROGRAM.test(raw[0] as string)) throw new FlowValidationError(`${at}[0]: must be a program's name on PATH`);
  return [...(raw as string[])];
}

// A run step's exit codes, 0 to 255, each mapped to a transition.
function validateExits(raw: unknown, at: string): Partial<Record<string, TransitionOutcome>> | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw) || Object.keys(raw).length === 0 || Object.keys(raw).length > MAX_EXITS) throw new FlowValidationError(`${at}: must map 1 to ${MAX_EXITS} exit codes to transitions`);
  const exits: Partial<Record<string, TransitionOutcome>> = {};
  for (const [code, outcome] of Object.entries(raw)) {
    if (!/^(?:0|[1-9][0-9]{0,2})$/.test(code) || Number(code) > 255) throw new FlowValidationError(`${at}.${code}: must be an exit code from 0 to 255`);
    if (typeof outcome !== 'string' || !(TRANSITION_OUTCOMES as readonly string[]).includes(outcome)) throw new FlowValidationError(`${at}.${code}: must be one of ${TRANSITION_OUTCOMES.join(', ')}`);
    exits[code] = outcome as TransitionOutcome;
  }
  return exits;
}

function validateSkillAndText(raw: Record<string, unknown>, at: string): { skill?: string; text?: string } {
  let skill: string | undefined;
  if (raw['skill'] !== undefined) {
    if (typeof raw['skill'] !== 'string' || !SKILL_NAME.test(raw['skill'])) {
      throw new FlowValidationError(`${at}.skill: invalid skill name`);
    }
    skill = raw['skill'];
  }
  let text: string | undefined;
  if (raw['text'] !== undefined) {
    if (typeof raw['text'] !== 'string' || raw['text'].trim().length === 0) {
      throw new FlowValidationError(`${at}.text: must be a non-empty string`);
    }
    text = raw['text'];
  }
  return {
    ...(skill !== undefined ? { skill } : {}),
    ...(text !== undefined ? { text } : {}),
  };
}

function validateFanOutTarget(raw: unknown, at: string): FanOutTarget {
  if (!isObject(raw)) throw new FlowValidationError(`${at}: must be an object`);
  rejectUnknownKeys(raw, FANOUT_TARGET_KEYS, at);
  const agentName = raw['agent'];
  const model = raw['model'];
  const effort = raw['effort'];
  if (typeof agentName !== 'string') throw new FlowValidationError(`${at}.agent: must be a string`);
  if (typeof model !== 'string' || model.length === 0) throw new FlowValidationError(`${at}.model: must be a non-empty string`);
  if (effort !== undefined && (typeof effort !== 'string' || effort.length === 0)) {
    throw new FlowValidationError(`${at}.effort: must be a non-empty string`);
  }
  let checked: ReturnType<typeof workerOf>;
  try {
    checked = workerOf({ agent: agentName, model, ...(effort !== undefined ? { effort } : {}) });
  } catch (e) {
    throw new FlowValidationError(`${at}: ${(e as Error).message}`);
  }
  return {
    agent: checked.agent,
    model: checked.model!,
    ...(checked.effort !== undefined ? { effort: checked.effort } : {}),
  };
}

// What an agent or merge step runs on: its modelRole, and its own agent, model and effort, checked as a fanOut target is.
function validateStepModel(raw: Record<string, unknown>, at: string): { modelRole?: ModelRole } & Partial<FanOutTarget> {
  const modelRole = raw['modelRole'];
  if (modelRole !== undefined && !(MODEL_ROLES as readonly unknown[]).includes(modelRole)) {
    throw new FlowValidationError(`${at}.modelRole: must be one of ${MODEL_ROLES.join(', ')}`);
  }
  const own = raw['agent'] === undefined && raw['model'] === undefined && raw['effort'] === undefined ? {} : validateFanOutTarget({ agent: raw['agent'], model: raw['model'], ...(raw['effort'] !== undefined ? { effort: raw['effort'] } : {}) }, at);
  return { ...(modelRole !== undefined ? { modelRole: modelRole as ModelRole } : {}), ...own };
}

function validateStep(raw: unknown, idx: number, prefix: string, depth: number, stepBudget: { remaining: number }): FlowStep {
  const at = `${prefix}steps[${idx}]`;
  if (!isObject(raw)) throw new FlowValidationError(`${at}: must be an object`);
  const id = raw['id'];
  if (typeof id !== 'string' || !STEP_ID.test(id)) throw new FlowValidationError(`${at}.id: invalid step id`);
  const kind = raw['kind'];
  if (typeof kind !== 'string' || !(STEP_KINDS as readonly string[]).includes(kind)) {
    throw new FlowValidationError(`${at}.kind: must be one of ${STEP_KINDS.join(', ')}`);
  }
  const writeAccess = raw['writeAccess'];
  if (typeof writeAccess !== 'string' || !(WRITE_ACCESS_MODES as readonly string[]).includes(writeAccess)) {
    throw new FlowValidationError(`${at}.writeAccess: must be read-only or workspace`);
  }
  let role: StepRole | undefined;
  if (raw['role'] !== undefined) {
    if (typeof raw['role'] !== 'string' || !(STEP_ROLES as readonly string[]).includes(raw['role'])) {
      throw new FlowValidationError(`${at}.role: invalid step role`);
    }
    role = raw['role'] as StepRole;
  }

  switch (kind) {
    case 'skill':
    case 'instruction': {
      rejectUnknownKeys(raw, kind === 'skill' ? SKILL_KEYS : INSTRUCTION_KEYS, at);
      if (role === 'gate') throw new FlowValidationError(`${at}.role: ${kind} steps cannot declare role=gate`);
      // A review records its verdict as the workflow skill's review step does, which an instruction step does not load.
      if (kind === 'instruction' && role !== undefined && FINDING_ROLES.includes(role)) {
        throw new FlowValidationError(`${at}.role: instruction steps cannot declare role=${role}: a review step names its skill`);
      }
      const { skill, text } = validateSkillAndText(raw, at);
      if (kind === 'skill' && skill === undefined) throw new FlowValidationError(`${at}.skill: required for a skill step`);
      const file = kind === 'instruction' ? validateInstructionName(raw['file'], `${prefix}step ${id}: file`) : undefined;
      if (kind === 'instruction' && (text === undefined) === (file === undefined)) {
        throw new FlowValidationError(`${prefix}step ${id}: an instruction step takes exactly one of file and text`);
      }
      const runsOn = validateStepModel(raw, at);
      const transitions = validateTransitions(raw['transitions'], at);
      const keys = { id, writeAccess: writeAccess as WriteAccess, ...(role !== undefined ? { role } : {}), ...runsOn, transitions };
      if (kind === 'skill') return { ...keys, kind, skill: skill!, ...(text !== undefined ? { text } : {}) };
      return file !== undefined ? { ...keys, kind: 'instruction', file } : { ...keys, kind: 'instruction', text: text! };
    }
    case 'script': {
      rejectUnknownKeys(raw, SCRIPT_KEYS, at);
      if (role !== undefined && SCRIPT_FORBIDDEN_ROLES.has(role)) {
        throw new FlowValidationError(`${at}.role: script steps cannot declare role=${role}`);
      }
      if ((raw['run'] === undefined) === (raw['script'] === undefined)) {
        throw new FlowValidationError(`${prefix}step ${id}: a script step takes exactly one of script and run`);
      }
      if (raw['run'] !== undefined) {
        if (raw['args'] !== undefined) throw new FlowValidationError(`${at}.args: a run step gives its arguments in run`);
        const run = validateRun(raw['run'], `${at}.run`);
        const exits = validateExits(raw['exits'], `${at}.exits`);
        const transitions = validateTransitions(raw['transitions'], at);
        return { id, kind: 'script', writeAccess: writeAccess as WriteAccess, ...(role !== undefined ? { role } : {}), run, ...(exits !== undefined ? { exits } : {}), transitions };
      }
      if (raw['exits'] !== undefined) throw new FlowValidationError(`${at}.exits: only a run step maps its exit codes`);
      const script = raw['script'];
      if (typeof script !== 'string') throw new FlowValidationError(`${at}.script: must be a static script id`);
      const desc = resolveStaticScript(script);
      if (writeAccess !== desc.requiredWriteAccess) {
        throw new FlowValidationError(`${at}: static script ${script} requires writeAccess=${desc.requiredWriteAccess}`);
      }
      let args: string[] | undefined;
      if (raw['args'] !== undefined) {
        if (!Array.isArray(raw['args']) || !raw['args'].every((a) => typeof a === 'string' && !a.includes('\0'))) {
          throw new FlowValidationError(`${at}.args: must be an array of strings without NUL`);
        }
        args = [...(raw['args'] as string[])];
      }
      // A step without args runs the script with none, which its own rule may refuse.
      const argErr = desc.validateArgs(args ?? []);
      if (argErr !== null) throw new FlowValidationError(`${at}.args: script ${script} ${argErr}`);
      const transitions = validateTransitions(raw['transitions'], at);
      return {
        id,
        kind: 'script',
        writeAccess,
        ...(role !== undefined ? { role } : {}),
        script: script as StaticScriptId,
        ...(args !== undefined ? { args } : {}),
        transitions,
      };
    }
    case 'gate': {
      rejectUnknownKeys(raw, GATE_KEYS, at);
      if (writeAccess !== 'read-only') throw new FlowValidationError(`${at}.writeAccess: gate steps must be read-only`);
      if (role !== undefined && role !== 'gate') {
        throw new FlowValidationError(`${at}.role: gate steps may only declare role=gate`);
      }
      const gateKind = raw['gateKind'];
      if (typeof gateKind !== 'string' || !(GATE_KINDS as readonly string[]).includes(gateKind)) {
        throw new FlowValidationError(`${at}.gateKind: must be one of ${GATE_KINDS.join(', ')}`);
      }
      const transitions = validateTransitions(raw['transitions'], at);
      return {
        id,
        kind: 'gate',
        writeAccess: 'read-only',
        ...(role !== undefined ? { role } : {}),
        gateKind: gateKind as GateKind,
        transitions,
      };
    }
    case 'end': {
      rejectUnknownKeys(raw, END_KEYS, at);
      if (writeAccess !== 'read-only') throw new FlowValidationError(`${at}.writeAccess: end steps must be read-only`);
      if (role !== undefined && END_FORBIDDEN_ROLES.has(role)) {
        throw new FlowValidationError(`${at}.role: end steps cannot declare role=${role}`);
      }
      const outcome = raw['outcome'];
      if (typeof outcome !== 'string' || !(TERMINAL_OUTCOMES as readonly string[]).includes(outcome)) {
        throw new FlowValidationError(`${at}.outcome: must be one of ${TERMINAL_OUTCOMES.join(', ')}`);
      }
      return {
        id,
        kind: 'end',
        writeAccess: 'read-only',
        ...(role !== undefined ? { role } : {}),
        outcome: outcome as TerminalOutcome,
      };
    }
    case 'parallel': {
      rejectUnknownKeys(raw, PARALLEL_KEYS, at);
      if (role !== undefined && PARALLEL_FORBIDDEN_ROLES.has(role)) {
        throw new FlowValidationError(`${at}.role: parallel steps cannot declare role=${role}`);
      }
      if (depth >= MAX_PARALLEL_DEPTH) {
        throw new FlowValidationError(`${at}: parallel nesting exceeds max depth ${MAX_PARALLEL_DEPTH}`);
      }
      const rawBranches = raw['branches'];
      if (!Array.isArray(rawBranches) || rawBranches.length < 2 || rawBranches.length > MAX_PARALLEL_BRANCHES) {
        throw new FlowValidationError(`${at}.branches: must be an array of 2..${MAX_PARALLEL_BRANCHES} branches`);
      }
      const seenBranchIds = new Set<string>();
      const branches: FlowBranch[] = [];
      let writingBranches = 0;
      for (let bi = 0; bi < rawBranches.length; bi++) {
        const bRaw = rawBranches[bi];
        const bAt = `${at}.branches[${bi}]`;
        if (!isObject(bRaw)) throw new FlowValidationError(`${bAt}: must be an object`);
        rejectUnknownKeys(bRaw, BRANCH_KEYS, bAt);
        const bId = bRaw['id'];
        if (typeof bId !== 'string' || !STEP_ID.test(bId)) throw new FlowValidationError(`${bAt}.id: invalid branch id`);
        if (seenBranchIds.has(bId)) throw new FlowValidationError(`${at}.branches: duplicate branch id ${bId}`);
        seenBranchIds.add(bId);
        const bEntry = bRaw['entry'];
        if (typeof bEntry !== 'string' || !STEP_ID.test(bEntry)) throw new FlowValidationError(`${bAt}.entry: invalid step id`);
        const bSteps = parseStepGraph(bRaw['steps'], bEntry, `${bAt}.`, depth + 1, stepBudget);
        if (bSteps.some((s) => isWorkspaceWriter(s))) writingBranches++;
        branches.push({ id: bId, entry: bEntry, steps: bSteps });
      }
      // The branches share the run's one workspace, so at most one writes it; work that writes in several runs as a fanOut, each target in a
      // workspace of its own.
      if (writingBranches > 1) throw new FlowValidationError(`${at}.branches: ${writingBranches} branches write the workspace; at most one may`);
      const requiredAccess: WriteAccess = writingBranches > 0 ? 'workspace' : 'read-only';
      if (writeAccess !== requiredAccess) {
        throw new FlowValidationError(`${at}.writeAccess: parallel step with ${writingBranches > 0 ? 'writing' : 'read-only'} branches requires writeAccess=${requiredAccess}`);
      }
      const transitions = validateAggregateTransitions(raw['transitions'], at);
      return {
        id,
        kind: 'parallel',
        writeAccess: requiredAccess,
        ...(role !== undefined ? { role } : {}),
        branches,
        transitions,
      };
    }
    case 'fanOut': {
      rejectUnknownKeys(raw, FANOUT_KEYS, at);
      if (role === 'gate') throw new FlowValidationError(`${at}.role: fanOut steps cannot declare role=gate`);
      const sp = validateSkillAndText(raw, at);
      const rawTargets = raw['targets'];
      if (!Array.isArray(rawTargets) || rawTargets.length < 2 || rawTargets.length > MAX_FANOUT_TARGETS) {
        throw new FlowValidationError(`${at}.targets: must be an array of 2..${MAX_FANOUT_TARGETS} agent/model targets`);
      }
      const targets = rawTargets.map((t, ti) => validateFanOutTarget(t, `${at}.targets[${ti}]`));
      const transitions = validateAggregateTransitions(raw['transitions'], at);
      return {
        id,
        kind: 'fanOut',
        writeAccess: writeAccess as WriteAccess,
        ...(role !== undefined ? { role } : {}),
        ...sp,
        targets,
        transitions,
      };
    }
    case 'merge': {
      rejectUnknownKeys(raw, MERGE_KEYS, at);
      if (role === 'gate') throw new FlowValidationError(`${at}.role: merge steps cannot declare role=gate`);
      const from = raw['from'];
      if (typeof from !== 'string' || !STEP_ID.test(from)) {
        throw new FlowValidationError(`${at}.from: must be a valid fanOut step id`);
      }
      const strategy = raw['strategy'];
      if (typeof strategy !== 'string' || !(MERGE_STRATEGIES as readonly string[]).includes(strategy)) {
        throw new FlowValidationError(`${at}.strategy: must be one of ${MERGE_STRATEGIES.join(', ')}`);
      }
      const sp = validateSkillAndText(raw, at);
      const runsOn = validateStepModel(raw, at);
      const transitions = validateTransitions(raw['transitions'], at);
      return {
        id,
        kind: 'merge',
        writeAccess: writeAccess as WriteAccess,
        ...(role !== undefined ? { role } : {}),
        from,
        strategy: strategy as MergeStrategy,
        ...runsOn,
        ...sp,
        transitions,
      };
    }
    default:
      throw new FlowValidationError(`${at}.kind: unsupported step kind`);
  }
}

function stepEdges(step: FlowStep): [TransitionOutcome, string][] {
  if (step.kind === 'end') return [];
  const edges: [TransitionOutcome, string][] = [];
  for (const [outcome, target] of Object.entries(step.transitions)) {
    if (typeof target === 'string') edges.push([outcome as TransitionOutcome, target]);
  }
  return edges;
}

function stepOutgoing(step: FlowStep): string[] {
  return stepEdges(step).map(([, target]) => target);
}

function isShippingEnd(step: FlowStep): boolean {
  return step.kind === 'end' && SHIPPING_OUTCOMES.has(step.outcome);
}

function isBranchSuccessEnd(step: FlowStep): boolean {
  return step.kind === 'end' && BRANCH_SUCCESS_OUTCOMES.has(step.outcome);
}

// The gate of 0010's floor is the changed-files check: an owner, review or spec gate passes no write on.
function isGatePassEdge(from: FlowStep, outcome: TransitionOutcome): boolean {
  return from.kind === 'gate' && from.gateKind === 'checks' && from.writeAccess === 'read-only' && GATE_PASS_OUTCOMES.has(outcome);
}

// Reachability from startId in the step graph, skipping blocked edges and nodes matching blocked(step).
function canReach(
  byId: ReadonlyMap<string, FlowStep>,
  startId: string,
  target: (step: FlowStep) => boolean,
  blocked: (step: FlowStep) => boolean = () => false,
  blockedEdge: (from: FlowStep, outcome: TransitionOutcome, to: FlowStep) => boolean = () => false,
): boolean {
  const visited = new Set<string>([startId]);
  const queue: string[] = [startId];
  while (queue.length > 0) {
    const curId = queue.shift()!;
    const step = byId.get(curId);
    if (!step) continue;
    for (const [outcome, nextId] of stepEdges(step)) {
      const next = byId.get(nextId);
      if (!next) continue;
      if (blockedEdge(step, outcome, next)) continue;
      if (target(next)) return true;
      if (blocked(next)) continue;
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      queue.push(nextId);
    }
  }
  return false;
}

// Same as canReach, but also checks startId itself as a target or blocker.
function canReachInclusive(
  byId: ReadonlyMap<string, FlowStep>,
  startId: string,
  target: (step: FlowStep) => boolean,
  blocked: (step: FlowStep) => boolean = () => false,
  blockedEdge: (from: FlowStep, outcome: TransitionOutcome, to: FlowStep) => boolean = () => false,
): boolean {
  const start = byId.get(startId);
  if (!start) return false;
  if (target(start)) return true;
  if (blocked(start)) return false;
  return canReach(byId, startId, target, blocked, blockedEdge);
}

// Returns true iff every path from branch.entry to any branch-success end step executes a guaranteed non-fix workspace writer.
function branchAlwaysWritesNonFix(branch: FlowBranch): boolean {
  const byId = new Map(branch.steps.map((s) => [s.id, s]));
  if (!canReachInclusive(byId, branch.entry, isBranchSuccessEnd)) return false;
  // A branch with no success path that avoids a guaranteed non-fix writer always writes before succeeding.
  const visited = new Set<string>();
  const dfsCanSucceedWithoutWrite = (id: string): boolean => {
    if (visited.has(id)) return false;
    visited.add(id);
    const step = byId.get(id);
    if (!step) return false;
    if (isBranchSuccessEnd(step)) return true;
    if (step.kind !== 'parallel' && isGuaranteedNonFixWriter(step)) return false;
    for (const [outcome, nextId] of stepEdges(step)) {
      if (step.kind === 'parallel' && outcome === 'ok' && isGuaranteedNonFixWriter(step)) continue;
      if (dfsCanSucceedWithoutWrite(nextId)) return true;
    }
    return false;
  };
  return !dfsCanSucceedWithoutWrite(branch.entry);
}

function isGuaranteedNonFixWriter(s: FlowStep): boolean {
  if (s.role === 'fix') return false;
  if (s.kind === 'parallel') return s.branches.some((b) => branchAlwaysWritesNonFix(b));
  return isWorkspaceWriter(s);
}

// Checks whether ANY path from entry to targetId fails to satisfy: visit a guaranteed non-fix workspace writer strictly
// BEFORE visiting a fresh checkpoint (agent checkpoint, or merge checkpoint whose fanOut ran after the latest write)
// exiting via a passing checkpoint outcome. Bounded to O(|V| * (|V| + |E|)) states (no exponential bitmask blowup).
function hasFixPreDominanceBypass(
  byId: ReadonlyMap<string, FlowStep>,
  entryId: string,
  targetId: string,
  roles: readonly StepRole[],
): boolean {
  // State: (stepId, token) where token is:
  //   'none'  = no guaranteed non-fix workspace write yet
  //   'w:<id>' = latest non-fix write completed at step <id> (exclusive start)
  //   'i:<id>' = latest guaranteed parallel write completed along ok into <id> (inclusive start)
  //   'ok'    = latest write was followed by a fresh passing checkpoint
  if (!byId.has(entryId)) return true;

  const visited = new Set<string>([`${entryId}|none`]);
  const queue: [string, string][] = [[entryId, 'none']];

  for (let head = 0; head < queue.length; head++) {
    const [curId, token] = queue[head]!;
    if (curId === targetId) {
      if (token !== 'ok') return true;
      continue;
    }
    const step = byId.get(curId);
    if (!step) continue;

    for (const [outcome, nextId] of stepEdges(step)) {
      if (!byId.has(nextId)) continue;
      // A run reaches the re-review edge only after a review it recorded, so only past a passing one here.
      if (token !== 'ok' && isReReviewEdge(step, outcome, byId.get(nextId))) continue;
      let nextToken = token;

      if (step.kind === 'parallel') {
        if (outcome === 'ok' && isGuaranteedNonFixWriter(step)) {
          nextToken = `i:${nextId}`;
        } else if (isWorkspaceWriter(step)) {
          // Invalidate earlier review/fanOut freshness while preserving a guaranteed prior write (if any).
          nextToken = token === 'none' ? 'none' : `i:${nextId}`;
        }
      } else if (isGuaranteedNonFixWriter(step)) {
        // Any intervening non-fix write invalidates earlier fanOut/checkpoint freshness and sets a new boundary.
        nextToken = `w:${step.id}`;
      } else if ((token.startsWith('w:') || token.startsWith('i:')) && CHECKPOINT_PASS_OUTCOMES.has(outcome)) {
        if (isAgentCheckpoint(step, roles)) {
          nextToken = 'ok';
        } else if (isMergeCheckpoint(step, byId, roles)) {
          const inclusive = token.startsWith('i:');
          const startId = token.slice(2);
          if (isFreshMergeAfter(byId, startId, inclusive, step, roles)) {
            nextToken = 'ok';
          }
        }
      }

      const key = `${nextId}|${nextToken}`;
      if (visited.has(key)) continue;
      visited.add(key);
      queue.push([nextId, nextToken]);
    }
  }
  return false;
}

function parallelHasFixWriter(step: ParallelFlowStep): boolean {
  for (const b of step.branches) {
    const bById = new Map(b.steps.map((s) => [s.id, s]));
    const reachable = reachableIds(bById, b.entry);
    for (const s of b.steps) {
      if (!reachable.has(s.id)) continue;
      if (s.kind === 'parallel' && parallelHasFixWriter(s)) return true;
      if (isWorkspaceWriter(s) && s.role === 'fix') return true;
    }
  }
  return false;
}

function isWorkspaceWriter(s: FlowStep): boolean {
  if (s.writeAccess === 'workspace') return true;
  if (s.kind === 'script') return s.run === undefined && resolveStaticScript(s.script).requiredWriteAccess === 'workspace';
  if (s.kind === 'parallel') return s.branches.some((b) => b.steps.some((bs) => isWorkspaceWriter(bs)));
  return false;
}

// Whether a run of risk under gate may skip its review on the behavior-free script's verdict: a routine run that has a review and no
// security review, as skills/workflow/SKILL.md step 3 does.
export const skipsReview = (risk: Risk, gate: Gate): boolean => risk === 'routine' && gate.review > 0 && !gate.securityReview;

const isBehaviorFree = (step: FlowStep): boolean => step.kind === 'script' && step.script === 'behavior-free';

// A step as a run of risk under gate takes it. A fix step's approved outcome means its round fixed no Blocking finding and rejected no
// finding or review bot comment: only at recheck blocking may it skip the recheck. The behavior-free script's approved outcome means the
// change is behavior-free: only where skipsReview may it skip the review. Elsewhere either outcome leads where the step's ok outcome leads.
export function stepAt(step: FlowStep, risk: Risk, gate: Gate): FlowStep {
  if (step.kind === 'end' || step.transitions.approved === undefined || step.transitions.ok === undefined) return step;
  const kept = step.role === 'fix' ? gate.recheck === 'blocking' : isBehaviorFree(step) ? skipsReview(risk, gate) : true;
  return kept ? step : { ...step, transitions: { ...step.transitions, approved: step.transitions.ok } };
}

// The steps a run of risk under floor follows, as stepAt gives them, in parallel branches too. Without a risk class, no approved outcome
// skips a recheck or a review.
export function templateAt(template: FlowTemplate, risk: Risk | undefined, floor: FlowFloor = FLOW): FlowTemplate {
  const gate = risk === undefined ? FLOW.gates.critical : effectiveGateFor(template, risk, floor);
  const at = (steps: readonly FlowStep[]): FlowStep[] => steps.map((s) => {
    const step = stepAt(s, risk ?? 'critical', gate);
    return step.kind === 'parallel' ? { ...step, branches: step.branches.map((b) => ({ ...b, steps: at(b.steps) })) } : step;
  });
  return { ...template, steps: at(template.steps) };
}

// The gate of risk a run of template gets under floor, the config's flow.gates. A template may only tighten it: a looser value, or routine
// and elevated fix rounds other than the config's, is refused.
export function effectiveGateFor(template: FlowTemplate, risk: Risk, floor: FlowFloor): Gate {
  const base = floor.gates[risk];
  const over = template.gates?.[risk] ?? {};
  for (const field of GATE_FIELDS) {
    const value = over[field];
    const problem = value === undefined ? null : looser(risk, field, value, base[field], 'a flow template', "in the config's flow.gates");
    if (problem !== null) throw new FlowValidationError(`template ${template.id}: gates.${risk}.${field}: ${String(value)} ${problem}`);
  }
  // Each value the template sets is now the config's or tighter.
  return { ...base, ...Object.fromEntries(Object.entries(over).filter(([, value]) => value !== undefined)) };
}

function reachableIds(byId: ReadonlyMap<string, FlowStep>, entry: string): Set<string> {
  const reachable = new Set<string>([entry]);
  const bfs: string[] = [entry];
  while (bfs.length > 0) {
    const cur = byId.get(bfs.shift()!);
    if (!cur) continue;
    for (const nextId of stepOutgoing(cur)) {
      if (!reachable.has(nextId)) {
        reachable.add(nextId);
        bfs.push(nextId);
      }
    }
  }
  return reachable;
}

function isAgentCheckpoint(s: FlowStep, roles: readonly StepRole[]): boolean {
  return isAgentStep(s) && s.writeAccess === 'read-only' && s.role !== undefined && roles.includes(s.role);
}

function isMergeCheckpoint(s: FlowStep, byId: ReadonlyMap<string, FlowStep>, roles: readonly StepRole[]): s is MergeFlowStep {
  if (s.kind !== 'merge' || s.writeAccess !== 'read-only' || s.role === undefined || !roles.includes(s.role)) return false;
  const src = byId.get(s.from);
  return src !== undefined && src.kind === 'fanOut' && src.writeAccess === 'read-only' && src.role === s.role;
}

// A merge checkpoint `m` is fresh after writer `writerId` (or inclusive start `startId`) iff `m.from` executes
// after that write and every path from that write to `m` passes through `m.from`.
function isFreshMergeAfter(
  byId: ReadonlyMap<string, FlowStep>,
  startId: string,
  inclusiveStart: boolean,
  candidate: FlowStep,
  roles: readonly StepRole[],
): boolean {
  if (!isMergeCheckpoint(candidate, byId, roles)) return false;
  if (candidate.id === startId) return false;
  const reachesFanOut = inclusiveStart
    ? canReachInclusive(byId, startId, (n) => n.id === candidate.from)
    : canReach(byId, startId, (n) => n.id === candidate.from);
  if (!reachesFanOut) return false;
  const bypassesFanOut = inclusiveStart
    ? canReachInclusive(byId, startId, (n) => n.id === candidate.id, (n) => n.id === candidate.from)
    : canReach(byId, startId, (n) => n.id === candidate.id, (n) => n.id === candidate.from);
  return !bypassesFanOut;
}

function allWritingBranchesGated(step: ParallelFlowStep): boolean {
  for (const branch of step.branches) {
    const byId = new Map(branch.steps.map((s) => [s.id, s]));
    const reachable = reachableIds(byId, branch.entry);
    for (const s of branch.steps) {
      if (!reachable.has(s.id) || !isWorkspaceWriter(s)) continue;
      if (!canReach(byId, s.id, isBranchSuccessEnd)) continue;
      if (s.kind === 'parallel') {
        if (s.transitions.ok !== undefined && !allWritingBranchesGated(s) && canReachInclusive(byId, s.transitions.ok, isBranchSuccessEnd, undefined, isGatePassEdge)) {
          return false;
        }
        for (const [outcome, nextId] of stepEdges(s)) {
          if (outcome === 'ok') continue;
          if (canReachInclusive(byId, nextId, isBranchSuccessEnd, undefined, isGatePassEdge)) return false;
        }
      } else if (canReach(byId, s.id, isBranchSuccessEnd, undefined, isGatePassEdge)) {
        return false;
      }
    }
  }
  return true;
}

function verifyGraphDominance(
  steps: readonly FlowStep[],
  entry: string,
  gate: Gate,
  risk: Risk,
  branchPath: string | null,
): void {
  const byId = new Map(steps.map((s) => [s.id, stepAt(s, risk, gate)]));
  const reachable = reachableIds(byId, entry);
  const isEnd = branchPath === null ? isShippingEnd : isBranchSuccessEnd;
  const endLabel = branchPath === null ? 'shipping' : 'branch-success';
  const where = branchPath === null ? `dominance (${risk})` : `dominance (${risk}): writing branch ${branchPath}`;

  const checkpointEdgeFor = (startId: string, inclusiveStart: boolean, roles: readonly StepRole[]) =>
    (from: FlowStep, outcome: TransitionOutcome): boolean => {
      const outcomeOk = CHECKPOINT_PASS_OUTCOMES.has(outcome) || (from.role === 'recheck' && outcome === 'escalated');
      return outcomeOk && (isAgentCheckpoint(from, roles) || isFreshMergeAfter(byId, startId, inclusiveStart, from, roles));
    };

  // Recursively verify every reachable parallel step's branches first.
  for (const s of steps) {
    if (reachable.has(s.id) && s.kind === 'parallel') {
      for (const b of s.branches) {
        const subPath = branchPath === null ? `${s.id}/${b.id}` : `${branchPath}/${s.id}/${b.id}`;
        verifyGraphDominance(b.steps, b.entry, gate, risk, subPath);
      }
    }
  }

  // No reachable gate may route a non-passing outcome (rejected/fail/escalated/etc.) to a shipping/branch-success end step without a subsequent
  // passing gate of its kind: a later checks gate does not overrule a rejecting owner.
  for (const s of steps) {
    if (!reachable.has(s.id) || s.kind !== 'gate') continue;
    const passesAgain = (from: FlowStep, outcome: TransitionOutcome) => from.kind === 'gate' && from.gateKind === s.gateKind && GATE_PASS_OUTCOMES.has(outcome);
    for (const [outcome, nextId] of stepEdges(s)) {
      if (GATE_PASS_OUTCOMES.has(outcome)) continue;
      if (canReachInclusive(byId, nextId, isEnd, undefined, passesAgain)) {
        throw new FlowValidationError(`${where}: gate step ${s.id} (${outcome} path) can reach a ${endLabel} end step without a passing read-only ${s.gateKind} gate step`);
      }
    }
  }

  // While the gate has fix rounds, a review's findings reach no end but through a fix step that writes: a template that leaves out the
  // fix, or leads the findings past it, would ship them with fewer fix rounds than the config's.
  if (gate.review > 0 && gate.fixRounds > 0) {
    const fixes = (n: FlowStep) => n.role === 'fix' && isWorkspaceWriter(n);
    for (const s of steps) {
      if (!reachable.has(s.id) || s.kind === 'end' || s.transitions.findings === undefined) continue;
      if (!isAgentCheckpoint(s, FINDING_ROLES) && !isMergeCheckpoint(s, byId, FINDING_ROLES)) continue;
      if (canReachInclusive(byId, s.transitions.findings, isEnd, fixes)) {
        throw new FlowValidationError(`${where}: ${s.role} step ${s.id} (findings path) can reach a ${endLabel} end step without a fix step that writes`);
      }
    }
  }

  const writers = steps.filter((s) => reachable.has(s.id) && isWorkspaceWriter(s) && canReach(byId, s.id, isEnd));
  for (const w of writers) {
    if (w.kind === 'parallel') {
      // Branch-internal checkpoints only apply along `ok` (where every branch completed at a branch-success end step).
      if (branchPath === null && w.transitions.ok !== undefined && !allWritingBranchesGated(w)) {
        if (canReachInclusive(byId, w.transitions.ok, isShippingEnd, undefined, isGatePassEdge)) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} can reach a shipping end step without a passing read-only gate step`);
        }
      }
      // On any non-`ok` transition (e.g. `fail`), a writing branch may have modified the workspace before failing/throwing,
      // so the failure path must pass full review, securityReview, recheck (if any fix branch exists), and gate checkpoints.
      const hasFix = parallelHasFixWriter(w);
      for (const [outcome, nextId] of stepEdges(w)) {
        if (outcome === 'ok') continue;
        if (!canReachInclusive(byId, nextId, isEnd)) continue;
        if (branchPath === null && canReachInclusive(byId, nextId, isShippingEnd, undefined, isGatePassEdge)) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) can reach a shipping end step without a passing read-only gate step`);
        }
        if (gate.review > 0 && canReachInclusive(byId, nextId, isEnd, undefined, checkpointEdgeFor(nextId, true, ['review']))) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) can reach a ${endLabel} end step without a passing fresh read-only review step`);
        }
        if (gate.securityReview && canReachInclusive(byId, nextId, isEnd, undefined, checkpointEdgeFor(nextId, true, ['securityReview']))) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) can reach a ${endLabel} end step without a passing fresh read-only securityReview step`);
        }
        if (hasFix && gate.recheck !== 'never' && canReachInclusive(byId, nextId, isEnd, undefined, checkpointEdgeFor(nextId, true, ['recheck', 'review']))) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) with fix branch can reach a ${endLabel} end step without a passing fresh read-only recheck step`);
        }
      }
      continue;
    }
    if (branchPath === null && canReach(byId, w.id, isShippingEnd, undefined, isGatePassEdge)) {
      throw new FlowValidationError(`${where}: workspace step ${w.id} can reach a shipping end step without a passing read-only gate step`);
    }
    if (w.role === 'fix') {
      if (gate.review > 0 && hasFixPreDominanceBypass(byId, entry, w.id, ['review'])) {
        throw new FlowValidationError(`${where}: fix step ${w.id} is reachable without a prior guaranteed workspace write followed by a passing fresh read-only review step`);
      }
      if (gate.securityReview && hasFixPreDominanceBypass(byId, entry, w.id, ['securityReview'])) {
        throw new FlowValidationError(`${where}: fix step ${w.id} is reachable without a prior guaranteed workspace write followed by a passing fresh read-only securityReview step`);
      }
      // Every outcome of a fix round passes a recheck, except at recheck blocking a round that fixed no Blocking finding and rejected none
      // (approved).
      const fix = byId.get(w.id) ?? w;
      const outcomes = fix.kind === 'end' ? {} : fix.transitions;
      // The skip needs an ok outcome beside it for the rounds that fixed a Blocking finding.
      const rechecked = (outcomes.approved === undefined || outcomes.ok !== undefined) && Object.entries(outcomes)
        .filter(([outcome]) => !(gate.recheck === 'blocking' && outcome === 'approved'))
        .every(([, to]) => typeof to !== 'string' || !canReachInclusive(byId, to, isEnd, undefined, checkpointEdgeFor(w.id, false, ['recheck', 'review'])));
      if (gate.recheck !== 'never' && !rechecked) {
        throw new FlowValidationError(`${where}: fix step ${w.id} can reach a ${endLabel} end step without a read-only recheck step`);
      }
    } else {
      // The behavior-free script's approved outcome stands in for the review where skipsReview, outside parallel branches: as a review,
      // never as a recheck or a review before a fix.
      const review = checkpointEdgeFor(w.id, false, ['review']);
      const verdict = branchPath === null && skipsReview(risk, gate);
      // The verdict needs an ok outcome beside it, for a change it does not pass.
      const reviewOrVerdict = (from: FlowStep, outcome: TransitionOutcome) => review(from, outcome) || (verdict && isBehaviorFree(from) && outcome === 'approved' && from.kind !== 'end' && from.transitions.ok !== undefined);
      if (gate.review > 0 && canReach(byId, w.id, isEnd, undefined, reviewOrVerdict)) {
        throw new FlowValidationError(`${where}: workspace step ${w.id} can reach a ${endLabel} end step without a passing fresh read-only review step`);
      }
      if (gate.securityReview && canReach(byId, w.id, isEnd, undefined, checkpointEdgeFor(w.id, false, ['securityReview']))) {
        throw new FlowValidationError(`${where}: workspace step ${w.id} can reach a ${endLabel} end step without a passing fresh read-only securityReview step`);
      }
    }
  }
}

// 0010 post-write dominance verification: no workspace-writing path (including any writing parallel branch, fanOut or merge)
// can reach a shipping/branch-success end step bypassing read-only review, recheck (after fix), securityReview, or a passing gate step.
// The template's gates are held to baseFloor, the config's flow.gates, else the defaults.
export function verifyWriteDominance(
  template: FlowTemplate,
  opts: { risk?: Risk | undefined; baseFloor?: FlowFloor | undefined } = {},
): void {
  const baseFloor = opts.baseFloor ?? FLOW;
  const risksToCheck: readonly Risk[] = opts.risk ? [opts.risk] : RISKS;

  for (const risk of risksToCheck) {
    const floor = effectiveGateFor(template, risk, baseFloor);
    // The watcher's review follow-up stands in for the reviews the template leaves out, and adds a security pass at critical only.
    if (template.watcherReviews && floor.securityReview && risk !== 'critical') {
      throw new FlowValidationError(`dominance (${risk}): template ${template.id} leaves its reviews to the watcher, which makes a security pass at critical only, and flow.gates.${risk}.securityReview asks for one`);
    }
    const gate: Gate = template.watcherReviews ? { ...floor, review: 0, securityReview: false, recheck: 'never' } : floor;
    verifyGraphDominance(template.steps, template.entry, gate, risk, null);
  }
}

// Peak concurrent worker slots demanded by a step or step graph (every parallel branch and fanOut target counts).
function stepWorkerDemand(step: FlowStep): number {
  switch (step.kind) {
    case 'skill':
    case 'instruction':
    case 'merge':
      return 1;
    case 'fanOut':
      return step.targets.length;
    case 'parallel':
      return step.branches.reduce((sum, b) => sum + Math.max(1, graphWorkerDemand(b.steps)), 0);
    case 'script':
    case 'gate':
    case 'end':
      return 0;
  }
}

function graphWorkerDemand(steps: readonly FlowStep[]): number {
  let peak = 0;
  for (const s of steps) {
    const demand = stepWorkerDemand(s);
    if (demand > peak) peak = demand;
  }
  return peak;
}

export function maxConcurrentWorkers(template: FlowTemplate): number {
  return graphWorkerDemand(template.steps);
}

// A project template runs no owner's command: a cloned repository must not choose a command that runs on this machine, as at a point.
function verifyNoCommands(steps: readonly FlowStep[], prefix: string): void {
  for (const step of steps) {
    if (step.kind === 'script' && step.run !== undefined) throw new FlowValidationError(`${prefix}step ${step.id}: a project template cannot run a command (run)`);
    if (step.kind === 'parallel') for (const b of step.branches) verifyNoCommands(b.steps, `${prefix}${step.id}/${b.id}: `);
  }
}

function verifyWatcherScripts(steps: readonly FlowStep[], prefix: string): void {
  for (const step of steps) {
    if (step.kind === 'script' && step.run === undefined) {
      const desc = resolveStaticScript(step.script);
      if (!desc.watcherSafe) {
        throw new FlowValidationError(`${prefix}step ${step.id}: project template cannot run script ${step.script} at a watcher point`);
      }
      if (step.args && step.args.length > 0) {
        throw new FlowValidationError(`${prefix}step ${step.id}: project template cannot pass custom args to script ${step.script} at a watcher point`);
      }
    } else if (step.kind === 'parallel') {
      for (const b of step.branches) {
        verifyWatcherScripts(b.steps, `${prefix}${step.id}/${b.id}: `);
      }
    }
  }
}

// The model role a step's review role runs on, where the step names none.
const roleOf = (role: StepRole | undefined): ModelRole => (role === 'review' || role === 'securityReview' ? 'review' : role === 'recheck' ? 'verify' : 'build');

// A cloned repository must not send code to an agent the owner did not choose, nor weaken a check or a worker, as in a project config's
// models: a project template's agent and merge steps and fanOut targets name Claude models only, and what a step runs on, its own model, else its
// modelRole's, ranks at least floor's model of the role its review role runs on; no step runs on a monitor role. Without a floor, a step
// names no model.
function verifyProjectModels(steps: readonly FlowStep[], prefix: string, floor: ModelFloor | undefined): void {
  for (const step of steps) {
    if (step.kind === 'parallel') for (const b of step.branches) verifyProjectModels(b.steps, `${prefix}${step.id}/${b.id}: `, floor);
    if (!isAgentStep(step) && step.kind !== 'fanOut' && step.kind !== 'merge') continue;
    const at = `${prefix}step ${step.id}: a project template`;
    const own = step.kind === 'fanOut' ? step.targets : step.agent === undefined ? [] : [{ agent: step.agent, model: step.model!, effort: step.effort }];
    const other = own.find((t) => t.agent !== 'claude');
    if (other !== undefined) throw new FlowValidationError(`${at} names Claude models only, not ${other.agent}`);
    const modelRole = step.kind === 'fanOut' ? undefined : step.modelRole;
    if (own.length === 0 && modelRole === undefined) continue;
    if (floor === undefined) throw new FlowValidationError(`${at} names a model, and no model floor of the owner's was given to check it against`);
    if (modelRole !== undefined && (MONITOR_ROLES as readonly string[]).includes(modelRole)) throw new FlowValidationError(`${at} cannot run a step on the ${modelRole} role`);
    const base = roleOf(step.role);
    const under = floor[base];
    const runs = own.length > 0 ? own : [floor[modelRole!]].filter((c) => c !== undefined);
    const low = under === undefined ? undefined : runs.find((c) => rank(c) < rank(under));
    if (low !== undefined) throw new FlowValidationError(`${at} runs a step on claude ${[low.model, low.effort].filter(Boolean).join(' ')}, below the owner's ${base} role`);
  }
}

// Tighten-only verification: project templates may never loosen gates/followUps against baseFloor, claim builtin/* ids, or
// run non-watcherSafe commands/args at watcher points.
export function verifyTightenOnly(
  template: FlowTemplate,
  baseFloor: FlowFloor = FLOW,
  opts: { layer?: FlowLayer | undefined; watcherContext?: boolean | undefined; modelFloor?: ModelFloor | undefined } = {},
): void {
  const layer = opts.layer ?? 'project';
  if (layer === 'project' && template.watcherReviews) throw new FlowValidationError('watcherReviews: a project template cannot leave its reviews to the watcher');
  if (layer !== 'builtin' && template.id.startsWith('builtin/')) {
    throw new FlowValidationError(`layer ${layer}: template id ${template.id} must not use reserved builtin/ prefix`);
  }
  if (template.followUps !== undefined && template.followUps > baseFloor.followUps) {
    throw new FlowValidationError(`followUps ${template.followUps} exceeds floor ${baseFloor.followUps}; a project template may only tighten it`);
  }
  for (const risk of RISKS) effectiveGateFor(template, risk, baseFloor);
  if (layer === 'project') {
    verifyNoCommands(template.steps, '');
    verifyProjectModels(template.steps, '', opts.modelFloor);
  }
  if (layer === 'project' && opts.watcherContext === true) {
    verifyWatcherScripts(template.steps, '');
  }
}

// The re-review edges of a checks or merged gate (--findings--> recheck, --retry--> review): a run takes one only once it recorded
// verdicts, for a head a follow-up moved past them, once per head (flow-runner.mts restand).
const isReReviewEdge = (step: FlowStep, outcome: string, next: FlowStep | undefined): boolean =>
  step.kind === 'gate' && (step.gateKind === 'checks' || step.gateKind === 'merged') &&
  ((outcome === 'findings' && next?.role === 'recheck') || (outcome === 'retry' && next?.role === 'review'));

function assertAcyclic(byId: ReadonlyMap<string, FlowStep>, entry: string, prefix: string): void {
  // 0 = unvisited, 1 = visiting (on stack), 2 = done.
  // Allow only the bounded fix-recheck retry edge (read-only recheck --findings--> workspace fix), bounded by flow.gates.<risk>.fixRounds,
  // which executeFlow counts, and the re-review edges of a checks or merged gate (isReReviewEdge), which a run takes once per head it
  // did not judge yet. Every step is a start, so a cycle behind those edges is found too.
  const color = new Map<string, number>();
  const dfs = (id: string): void => {
    color.set(id, 1);
    const step = byId.get(id);
    if (step) {
      for (const [outcome, nextId] of stepEdges(step)) {
        const next = byId.get(nextId);
        if (step.writeAccess === 'read-only' && step.role === 'recheck' && outcome === 'findings' && next?.role === 'fix' && isWorkspaceWriter(next)) {
          continue;
        }
        if (isReReviewEdge(step, outcome, next)) continue;
        const c = color.get(nextId) ?? 0;
        if (c === 1) throw new FlowValidationError(`${prefix}step ${id}: cycle detected via ${nextId}`);
        if (c === 0) dfs(nextId);
      }
    }
    color.set(id, 2);
  };
  for (const id of [entry, ...byId.keys()]) if (!color.has(id)) dfs(id);
}

function parseStepGraph(
  rawSteps: unknown,
  entry: string,
  prefix: string,
  depth: number,
  stepBudget: { remaining: number },
): FlowStep[] {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0 || rawSteps.length > MAX_FLOW_STEPS) {
    throw new FlowValidationError(`${prefix}steps: must be a non-empty array of 1..${MAX_FLOW_STEPS} steps`);
  }
  stepBudget.remaining -= rawSteps.length;
  if (stepBudget.remaining < 0) {
    throw new FlowValidationError(`flow.steps: total steps across template and parallel branches exceeds ${MAX_FLOW_STEPS}`);
  }
  const steps = rawSteps.map((s, i) => validateStep(s, i, prefix, depth, stepBudget));
  const byId = new Map<string, FlowStep>();
  for (const s of steps) {
    if (byId.has(s.id)) throw new FlowValidationError(`${prefix}duplicate step id: ${s.id}`);
    byId.set(s.id, s);
  }
  if (!byId.has(entry)) throw new FlowValidationError(`${prefix}entry: unknown step ${entry}`);

  // Verify every transition target exists.
  for (const s of steps) {
    for (const target of stepOutgoing(s)) {
      if (!byId.has(target)) throw new FlowValidationError(`${prefix}step ${s.id}: transition targets unknown step ${target}`);
    }
  }

  // Verify all steps are reachable from entry, acyclic, and every step but an end can reach an end step.
  const reachable = reachableIds(byId, entry);
  for (const s of steps) {
    if (!reachable.has(s.id)) throw new FlowValidationError(`${prefix}step ${s.id}: unreachable from entry ${entry}`);
    if (s.kind !== 'end' && !canReach(byId, s.id, (t) => t.kind === 'end')) {
      throw new FlowValidationError(`${prefix}step ${s.id}: cannot reach any end step`);
    }
  }
  assertAcyclic(byId, entry, prefix);

  // Verify every merge step references a dominating fanOut step in the same graph and never spoofs review checkpoints.
  for (const s of steps) {
    if (s.kind !== 'merge') continue;
    const src = byId.get(s.from);
    if (!src || src.kind !== 'fanOut') {
      throw new FlowValidationError(`${prefix}step ${s.id}: merge step requires a fanOut step ${s.from}`);
    }
    if (s.id === entry || (s.from !== entry && canReach(byId, entry, (n) => n.id === s.id, (n) => n.id === s.from))) {
      throw new FlowValidationError(`${prefix}step ${s.id}: merge step is reachable without first executing fanOut step ${s.from}`);
    }
    if (s.role !== undefined && MERGE_CHECKPOINT_ROLES.has(s.role)) {
      if (s.writeAccess !== 'read-only' || src.writeAccess !== 'read-only' || src.role !== s.role) {
        throw new FlowValidationError(`${prefix}step ${s.id}: merge step with role=${s.role} must be read-only and merge a read-only fanOut with role=${s.role}`);
      }
      if (src.transitions.fail !== undefined && canReachInclusive(byId, src.transitions.fail, (n) => n.id === s.id)) {
        throw new FlowValidationError(`${prefix}step ${s.id}: checkpoint merge step cannot be reached from ${s.from}.fail`);
      }
    }
  }

  return steps;
}

// Structural and graph validation (independent of layer policy/baseFloor), used both by validateFlowTemplate and when reading
// an existing on-disk template for compare-and-write preview/save so policy tightening never deadlocks template upgrades.
function parseFlowTemplateStructure(raw: unknown): FlowTemplate {
  if (!isObject(raw)) throw new FlowValidationError('flow template must be a JSON object');
  rejectUnknownKeys(raw, TOP_KEYS, 'flow');
  if (raw['$schema'] !== undefined && (typeof raw['$schema'] !== 'string' || raw['$schema'].length === 0)) {
    throw new FlowValidationError('flow.$schema: must be a non-empty string');
  }
  if (raw['schemaVersion'] !== 1) throw new FlowValidationError('flow.schemaVersion: must be 1');
  if (typeof raw['id'] !== 'string' || !TEMPLATE_ID.test(raw['id'])) throw new FlowValidationError('flow.id: invalid template id');
  if (typeof raw['name'] !== 'string' || raw['name'].trim().length === 0 || codePointLength(raw['name']) > 120 || !SINGLE_LINE.test(raw['name'])) {
    throw new FlowValidationError('flow.name: must be one non-empty line of 1..120 characters');
  }
  if (typeof raw['description'] !== 'string' || raw['description'].trim().length === 0 || codePointLength(raw['description']) > 500) {
    throw new FlowValidationError('flow.description: must be a non-empty string of 1..500 characters');
  }
  if (typeof raw['entry'] !== 'string' || !STEP_ID.test(raw['entry'])) throw new FlowValidationError('flow.entry: invalid step id');

  let gates: Partial<Record<Risk, PartialGate>> | undefined;
  if (raw['gates'] !== undefined) {
    if (!isObject(raw['gates'])) throw new FlowValidationError('flow.gates: must be an object');
    rejectUnknownKeys(raw['gates'], RISK_KEY_SET, 'flow.gates');
    gates = {};
    for (const r of RISKS) {
      if (raw['gates'][r] !== undefined) gates[r] = validatePartialGate(raw['gates'][r], `flow.gates.${r}`);
    }
  }

  let followUps: number | undefined;
  if (raw['followUps'] !== undefined) {
    if (!isIntInRange(raw['followUps'], FLOW_RANGES.followUps[0], FLOW_RANGES.followUps[1])) {
      throw new FlowValidationError(`flow.followUps: must be ${FLOW_RANGES.followUps[0]}..${FLOW_RANGES.followUps[1]}`);
    }
    followUps = raw['followUps'];
  }

  if (raw['watcherReviews'] !== undefined && raw['watcherReviews'] !== true) throw new FlowValidationError('flow.watcherReviews: must be true');
  const steps = parseStepGraph(raw['steps'], raw['entry'], 'flow.', 0, { remaining: MAX_FLOW_STEPS });

  return {
    ...(raw['$schema'] !== undefined ? { $schema: raw['$schema'] } : {}),
    schemaVersion: 1,
    id: raw['id'],
    name: raw['name'],
    description: raw['description'],
    entry: raw['entry'],
    ...(gates !== undefined ? { gates } : {}),
    ...(followUps !== undefined ? { followUps } : {}),
    ...(raw['watcherReviews'] === true ? { watcherReviews: true as const } : {}),
    steps,
  };
}

// Validates canonical schema, step graph structure, cycles, merge/fanOut pairing, worker limits and 0010 post-write dominance, holds the
// template's gates to baseFloor (else the defaults) for every layer, and applies the other tighten-only rules for the project layer.
export function validateFlowTemplate(raw: unknown, opts: ValidateFlowOptions = {}): FlowTemplate {
  const template = parseFlowTemplateStructure(raw);
  if (opts.maxWorkers !== undefined) {
    if (!Number.isSafeInteger(opts.maxWorkers) || opts.maxWorkers < 1) {
      throw new FlowValidationError('maxWorkers must be a positive integer');
    }
    const demand = maxConcurrentWorkers(template);
    if (demand > opts.maxWorkers) {
      throw new FlowValidationError(`flow requires ${demand} concurrent worker slots, exceeding limit ${opts.maxWorkers}`);
    }
  }
  const effectiveFloor = opts.baseFloor ?? FLOW;
  const checkProjectTighten = opts.layer === 'project' || (opts.layer === undefined && opts.baseFloor !== undefined);
  if (checkProjectTighten) {
    verifyTightenOnly(template, effectiveFloor, { layer: 'project', watcherContext: opts.watcherContext, modelFloor: opts.modelFloor });
  } else {
    if (opts.layer === 'user' && template.id.startsWith('builtin/')) throw new FlowValidationError(`layer user: template id ${template.id} must not use reserved builtin/ prefix`);
    for (const risk of RISKS) effectiveGateFor(template, risk, effectiveFloor);
  }

  verifyWriteDominance(template, { risk: opts.risk, baseFloor: effectiveFloor });
  verifyPlaceholders(template.steps, template.entry, '', new Map());
  return template;
}

// A flow chain (<id>.chain.json beside the templates): two or three flow templates, by id, that its runs follow one after another on
// the same work, each a run of its own. A chain names no chain, itself included: the loader checks each link is a template.
export type FlowChain = { $schema?: string | undefined; schemaVersion: 1; id: string; name: string; description: string; chain: string[] };
// The outcomes a chain's run goes on from to its next link: done (shape files its ticket) and merged.
export const CHAIN_GO_ON: readonly TerminalOutcome[] = ['done', 'merged'];
const CHAIN_KEYS = ['$schema', 'schemaVersion', 'id', 'name', 'description', 'chain'];

// Checks a chain document's shape; a builtin/ id only in the builtin layer.
export function validateChain(raw: unknown, layer: FlowLayer): FlowChain {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new FlowValidationError('a flow chain must be an object');
  const c = raw as Record<string, unknown>;
  const extra = Object.keys(c).find((k) => !CHAIN_KEYS.includes(k));
  if (extra !== undefined) throw new FlowValidationError(`flow chain: ${JSON.stringify(extra)}: unknown key, expected one of ${CHAIN_KEYS.join(', ')}`);
  if (c['schemaVersion'] !== 1) throw new FlowValidationError('flow chain: schemaVersion must be 1');
  const { id, name, description, chain } = c;
  if (typeof id !== 'string' || !TEMPLATE_ID.test(id)) throw new FlowValidationError('flow chain: id must be a flow id, as builtin/full');
  if (id.startsWith('builtin/') !== (layer === 'builtin')) throw new FlowValidationError(`flow chain ${id}: only the builtin layer takes the builtin/ prefix`);
  if (typeof name !== 'string' || name.trim().length === 0 || codePointLength(name) > 120 || !SINGLE_LINE.test(name)) throw new FlowValidationError(`flow chain ${id}: name must be one non-empty line of 1..120 characters`);
  if (typeof description !== 'string' || description.trim().length === 0 || codePointLength(description) > 500) throw new FlowValidationError(`flow chain ${id}: description must be a non-empty string of 1..500 characters`);
  if (!Array.isArray(chain) || chain.length < 2 || chain.length > 3) throw new FlowValidationError(`flow chain ${id}: chain must list 2 or 3 flow ids`);
  for (const link of chain) {
    if (typeof link !== 'string' || !TEMPLATE_ID.test(link)) throw new FlowValidationError(`flow chain ${id}: ${JSON.stringify(link)} is no flow id`);
    if (link === id) throw new FlowValidationError(`flow chain ${id}: names itself`);
  }
  if (new Set(chain).size !== chain.length) throw new FlowValidationError(`flow chain ${id}: names a flow twice`);
  return { ...(typeof c['$schema'] === 'string' ? { $schema: c['$schema'] } : {}), schemaVersion: 1, id, name, description, chain: chain as string[] };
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

function assertDirMode(path: string, st: Stats, strictGroupWrite: boolean): void {
  if (st.isSymbolicLink() || !st.isDirectory()) throw new FlowValidationError(`${path}: not a real directory`);
  const forbidden = strictGroupWrite ? 0o022 : 0o002;
  if ((st.mode & forbidden) !== 0) {
    throw new FlowValidationError(`${path}: directory has unsafe write permissions`);
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
    throw new FlowValidationError(`${path}: directory is not owned by the current user`);
  }
}

function rejectRawTraversal(path: string): void {
  const parts = path.split(/[\\/]/);
  if (parts.includes('..')) {
    throw new FlowValidationError(`${path}: path must not contain .. traversal segments`);
  }
}

type VerifiedFlowFile = {
  readonly file: string;
  readonly parent: string;
  readonly dev: number;
  readonly ino: number;
  readonly realRoot: string | null;
};

// Verifies parent directories and returns the canonical target path plus parent inode identity so callers can re-verify
// containment inside locks, after reads, and immediately before atomic rename (Node.js lacks openat/renameat syscalls).
function resolveVerifiedFlowFile(
  file: string,
  opts: { rootDir?: string | undefined; create: boolean; strictGroupWrite: boolean },
): VerifiedFlowFile | null {
  rejectRawTraversal(file);
  const absFile = resolve(file);
  const fileName = basename(absFile);
  if (!fileName || fileName === '.' || fileName === '..') {
    throw new FlowValidationError(`${file}: invalid flow file name`);
  }
  const parent = dirname(absFile);
  if (opts.rootDir !== undefined) {
    rejectRawTraversal(opts.rootDir);
    const absRoot = resolve(opts.rootDir);
    let rootStat: Stats;
    try {
      rootStat = lstatSync(absRoot);
    } catch (e) {
      if (!opts.create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    assertDirMode(absRoot, rootStat, opts.strictGroupWrite);
    const relFile = relative(absRoot, absFile);
    if (!relFile || relFile.startsWith('..') || isAbsolute(relFile)) {
      throw new FlowValidationError(`${file}: escapes root ${opts.rootDir}`);
    }
    const relParent = relative(absRoot, parent);
    const segments = relParent ? relParent.split(sep).filter(Boolean) : [];
    const realRoot = realpathSync(absRoot);
    let cur = absRoot;
    let parentStat: Stats = rootStat;
    for (const seg of segments) {
      if (seg === '.' || seg === '..') throw new FlowValidationError(`${file}: escapes root ${opts.rootDir}`);
      cur = join(cur, seg);
      if (opts.create) {
        try {
          mkdirSync(cur, { mode: 0o700 });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        }
      }
      try {
        parentStat = lstatSync(cur);
      } catch (e) {
        if (!opts.create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
      }
      assertDirMode(cur, parentStat, opts.strictGroupWrite);
    }
    const realParent = realpathSync(cur);
    if (realParent !== realRoot && !realParent.startsWith(`${realRoot}${sep}`)) {
      throw new FlowValidationError(`${file}: escapes root ${opts.rootDir}`);
    }
    return { file: join(realParent, fileName), parent: realParent, dev: parentStat.dev, ino: parentStat.ino, realRoot };
  }

  // Without rootDir, create first when opts.create is true (avoiding lstat-then-mkdir race) then verify non-symlink parent.
  if (opts.create) {
    mkdirSync(parent, { recursive: true, mode: 0o700 });
  }
  let st: Stats;
  try {
    st = lstatSync(parent);
  } catch (e) {
    if (!opts.create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  assertDirMode(parent, st, opts.strictGroupWrite);
  const realParent = realpathSync(parent);
  return { file: join(realParent, fileName), parent: realParent, dev: st.dev, ino: st.ino, realRoot: null };
}

function assertVerifiedParentUnchanged(
  originalFile: string,
  expected: VerifiedFlowFile,
  opts: { rootDir?: string | undefined; strictGroupWrite: boolean },
): void {
  const rechecked = resolveVerifiedFlowFile(originalFile, {
    rootDir: opts.rootDir,
    create: false,
    strictGroupWrite: opts.strictGroupWrite,
  });
  if (
    rechecked === null ||
    rechecked.file !== expected.file ||
    rechecked.parent !== expected.parent ||
    rechecked.dev !== expected.dev ||
    rechecked.ino !== expected.ino ||
    rechecked.realRoot !== expected.realRoot
  ) {
    throw new FlowValidationError(`${originalFile}: parent directory changed during flow operation`);
  }
}

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function readBoundedFlowBytes(file: string, limit = MAX_FLOW_BYTES): Buffer | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new FlowValidationError(`${file}: not a regular file`);
    if (st.size > limit) throw new FlowValidationError(`${file}: exceeds ${limit} byte limit`);
    const chunks: Buffer[] = [];
    let total = 0;
    const chunkSize = 65_536;
    const scratch = Buffer.allocUnsafe(chunkSize);
    for (;;) {
      const remaining = limit + 1 - total;
      const n = readSync(fd, scratch, 0, Math.min(chunkSize, remaining), null);
      if (n === 0) break;
      total += n;
      if (total > limit) throw new FlowValidationError(`${file}: exceeds ${limit} byte limit`);
      chunks.push(Buffer.from(scratch.subarray(0, n)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    closeSync(fd);
  }
}

// Computes the compare-and-write hash of an existing flow file without requiring it to still validate.
// Structurally valid templates use their canonical planHash (matching load/save/validate); corrupt or invalid files
// fall back to SHA-256 of their raw bytes so preview and save --expect can still replace them safely under CAS.
function inspectExistingFlow(existingBytes: Buffer): { template: FlowTemplate | null; planHash: string } {
  try {
    const parsed: unknown = JSON.parse(UTF8_DECODER.decode(existingBytes));
    const template = parseFlowTemplateStructure(parsed);
    return { template, planHash: planHashOf(template) };
  } catch (e) {
    if (e instanceof TypeError || e instanceof SyntaxError || e instanceof FlowValidationError) {
      return {
        template: null,
        planHash: createHash('sha256').update(existingBytes).digest('hex'),
      };
    }
    throw e;
  }
}

function formatFlowForDisk(template: FlowTemplate): string {
  const formatted = `${JSON.stringify(canonicalValue(template), null, 2)}\n`;
  if (Buffer.byteLength(formatted, 'utf8') > MAX_FLOW_BYTES) {
    throw new FlowValidationError(`flow template serialized size exceeds ${MAX_FLOW_BYTES} byte limit`);
  }
  return formatted;
}

// The variables a step takes as {{name}} (docs/workflow.md, Variables): the run's own, each checked against its pattern when filled,
// and those of an earlier step: its outcome, the file of its output, and its summary, the one-line text its worker wrote, untrusted.
export const RUN_VARIABLES = ['repo', 'issue', 'branch', 'base', 'risk', 'run'] as const;
export const STEP_VARIABLE_FIELDS = ['outcome', 'output', 'summary'] as const;
type Variable = { name: string; step?: string; field?: (typeof STEP_VARIABLE_FIELDS)[number]; untrusted: boolean };
// The step kinds that record each field a later step may name: an outcome, an output, a worker's summary. A parallel or fanOut step's
// branches and targets end on their own, so it records none.
const FIELD_KINDS: Record<(typeof STEP_VARIABLE_FIELDS)[number], readonly string[]> = {
  outcome: ['skill', 'instruction', 'script', 'gate', 'merge'],
  output: ['script'],
  summary: ['skill', 'instruction', 'merge'],
};
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const STEP_VARIABLE = /^steps\.([a-z][a-z0-9-]{0,63})\.(outcome|output|summary)$/;

// The variable a placeholder names, or null for no variable.
export function variableOf(name: string): Variable | null {
  if ((RUN_VARIABLES as readonly string[]).includes(name)) return { name, untrusted: false };
  const m = STEP_VARIABLE.exec(name);
  return m ? { name, step: m[1]!, field: m[2] as NonNullable<Variable['field']>, untrusted: m[2] === 'summary' } : null;
}

// The names inside each {{...}} of text, in order.
const placeholdersOf = (text: string): string[] => [...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '');

// The steps whose output a later step's command arguments, text or instruction file names, in parallel branches too: only their output is
// kept. fileText: an instruction file's text by its name.
export function namedOutputs(steps: readonly FlowStep[], fileText: (file: string) => string): Set<string> {
  const named = new Set<string>();
  for (const step of steps) {
    if (step.kind === 'parallel') for (const b of step.branches) for (const id of namedOutputs(b.steps, fileText)) named.add(id);
    const texts = [...placeholderTexts(step).map(([, text]) => text), ...(step.kind === 'instruction' && step.file !== undefined ? [fileText(step.file)] : [])];
    for (const name of texts.flatMap(placeholdersOf)) {
      const v = variableOf(name);
      if (v?.field === 'output' && v.step !== undefined) named.add(v.step);
    }
  }
  return named;
}

// text with each {{name}} replaced by value(name), in one pass: a value is never read for placeholders again.
export const fillPlaceholders = (text: string, value: (name: string) => string): string => text.replace(PLACEHOLDER, (_, name: string) => value(name));

// Whether step x runs before step y on every path from entry to y: y cannot be reached without passing x.
const alwaysBefore = (byId: ReadonlyMap<string, FlowStep>, entry: string, x: string, y: string): boolean =>
  x !== y && !canReachInclusive(byId, entry, (s) => s.id === y, (s) => s.id === x);

// The strings of step that take placeholders, each with where it sits: a worker step's text, a run step's arguments, a registered
// script's args.
function placeholderTexts(step: FlowStep): [where: 'text' | 'run' | 'args', text: string][] {
  if ((isAgentStep(step) || step.kind === 'fanOut' || step.kind === 'merge') && step.text !== undefined) return [['text', step.text]];
  if (step.kind === 'script') return step.run !== undefined ? step.run.slice(1).map((a) => ['run', a]) : (step.args ?? []).map((a) => ['args', a]);
  return [];
}

// Checks the placeholders of steps, a template's or a parallel branch's from entry: each names a variable; a registered script's args take
// none; an untrusted one sits in a worker step's text alone; and a step variable names a step that always runs before, in its own graph or, under a parallel step,
// one that always runs before that step (outer). files: an instruction file's text by its step's place, checked as its step's text.
// place: the steps' place as instructionFilesOf names it, <parallel>/<branch>/ under a parallel step. outer: the kind of each step that
// always runs before, by id. A run checks its compiled plan from its own entry again (watcher/flow-runner.mts planOf), as risk drops steps.
export function verifyPlaceholders(steps: readonly FlowStep[], entry: string, prefix: string, outer: ReadonlyMap<string, string>, files: ReadonlyMap<string, string> = new Map(), place = ''): void {
  const byId = new Map(steps.map((s) => [s.id, s]));
  for (const step of steps) {
    const earlier = new Map([...outer, ...steps.filter((x) => alwaysBefore(byId, entry, x.id, step.id)).map((x): [string, string] => [x.id, x.kind])]);
    const file = step.kind === 'instruction' && step.file !== undefined ? files.get(`${place}${step.id}`) : undefined;
    const texts: [string, string][] = [...placeholderTexts(step), ...(file === undefined ? [] : [['text', file] as [string, string]])];
    for (const [where, text] of texts) {
      for (const name of placeholdersOf(text)) {
        const at = `${prefix}step ${step.id}: {{${name}}}`;
        const v = variableOf(name);
        if (!v) throw new FlowValidationError(`${at} names no variable: one of ${RUN_VARIABLES.join(', ')}, or steps.<id>.${STEP_VARIABLE_FIELDS.join('|')}`);
        if (where === 'args') throw new FlowValidationError(`${at}: a registered script's args take no placeholder`);
        if (v.untrusted && where !== 'text') throw new FlowValidationError(`${at} is untrusted: only a worker step's text takes it, as data`);
        if (v.step !== undefined && !earlier.has(v.step)) throw new FlowValidationError(`${at} names step ${v.step}, which does not always run before it`);
        const kind = v.step === undefined ? undefined : earlier.get(v.step);
        if (kind !== undefined && v.field !== undefined && !FIELD_KINDS[v.field].includes(kind)) throw new FlowValidationError(`${at} names step ${v.step}, a ${kind} step, which records no ${v.field}`);
      }
    }
    if (step.kind === 'parallel') for (const b of step.branches) verifyPlaceholders(b.steps, b.entry, `${prefix}${step.id}/${b.id}: `, earlier, files, `${place}${step.id}/${b.id}/`);
  }
}

// An instruction file a template's step names, as read: its text and the sha256 of its bytes.
export type InstructionFile = { step: string; file: string; path: string; text: string; sha256: string };

// The instruction files a template's steps name, the steps of its parallel branches too, each step by its place: its id, under a
// parallel step <parallel>/<branch>/<id>, as a step id is unique within its own branch alone.
export function instructionFilesOf(steps: readonly FlowStep[], prefix = ''): { step: string; file: string }[] {
  return steps.flatMap((s) => (s.kind === 'parallel' ? s.branches.flatMap((b) => instructionFilesOf(b.steps, `${prefix}${s.id}/${b.id}/`)) : s.kind === 'instruction' && s.file !== undefined ? [{ step: `${prefix}${s.id}`, file: s.file }] : []));
}

// Reads the instruction files template names from folder's instructions folder: each folder below rootDir a real folder of the user's,
// the file a regular file of at most MAX_INSTRUCTION_BYTES of UTF-8, opened without following a link, so a template reads no file of
// another layer. trusted: a builtin template's folder, the plugin's install, which another account may own (a system-wide install); its
// file is still opened without following a link.
export type InstructionFolder = { folder: string; rootDir: string; strictGroupWrite: boolean; trusted?: boolean };
export function readInstructionFiles(template: FlowTemplate, opts: InstructionFolder): InstructionFile[] {
  // A branch step's error names its place as the template's other errors do: <parallel>/<branch>: step <id>.
  const label = (step: string) => (step.includes('/') ? `${step.slice(0, step.lastIndexOf('/'))}: step ${step.slice(step.lastIndexOf('/') + 1)}: ` : `step ${step}: `);
  const read = instructionFilesOf(template.steps).map(({ step, file }) => ({ step, ...readInstructionFile(file, opts, label(step)) }));
  const bytes = [...new Map(read.map((r) => [r.file, Buffer.byteLength(r.text)])).values()].reduce((a, b) => a + b, 0);
  if (bytes > MAX_INSTRUCTIONS_BYTES) throw new FlowValidationError(`the instruction files of template ${template.id} hold ${bytes} bytes together, more than ${MAX_INSTRUCTIONS_BYTES}`);
  // A file's placeholders are its step's text's.
  verifyPlaceholders(template.steps, template.entry, '', new Map(), new Map(read.map((r) => [r.step, r.text])));
  return read;
}

// Whether name is an instruction file's name a step may give.
// The file-system errors that mean an instruction file cannot be used, as no retry changes them.
const UNUSABLE_FILE = new Set(['EACCES', 'EPERM', 'ELOOP', 'ENOTDIR', 'EISDIR', 'ENXIO']);

export const isInstructionName = (name: string): boolean => name.length <= 255 && INSTRUCTION_FILE.test(name);

// One instruction file below opts.folder's instructions folder, read as readInstructionFiles reads it; an error names it after label.
export function readInstructionFile(file: string, opts: InstructionFolder, label = ''): { file: string; path: string; text: string; sha256: string } {
  const path = join(opts.folder, 'instructions', ...file.split('/'));
  try {
    const verified = opts.trusted ? null : resolveVerifiedFlowFile(path, { rootDir: opts.rootDir, create: false, strictGroupWrite: opts.strictGroupWrite });
    if (!opts.trusted && verified === null) throw new FlowValidationError('does not exist');
    const bytes = readBoundedFlowBytes(verified?.file ?? path, MAX_INSTRUCTION_BYTES);
    if (verified !== null) assertVerifiedParentUnchanged(path, verified, { rootDir: opts.rootDir, strictGroupWrite: opts.strictGroupWrite });
    if (bytes === null) throw new FlowValidationError('does not exist');
    const text = UTF8_DECODER.decode(bytes);
    if (!/\S/.test(text)) throw new FlowValidationError('holds no text');
    return { file, path, text, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch (e) {
    // A file this user may not open, a link, or no file names the step and the file; an error that may clear up (EMFILE, EIO) is thrown
    // as it is, so the run's start is tried again.
    if (e instanceof FlowValidationError || e instanceof TypeError || UNUSABLE_FILE.has(String((e as NodeJS.ErrnoException).code))) {
      throw new FlowValidationError(`${label}instruction file ${file}: ${(e as Error).message}`);
    }
    throw e;
  }
}

export function loadFlowTemplate(
  file: string,
  opts: ValidateFlowOptions & { rootDir?: string | undefined } = {},
): { template: FlowTemplate; planHash: string; canonicalJson: string } {
  const strictGroupWrite = opts.layer === 'user';
  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: false, strictGroupWrite });
  if (verified === null) throw new FlowValidationError(`${file}: does not exist`);
  const rawBytes = readBoundedFlowBytes(verified.file);
  assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
  if (rawBytes === null) throw new FlowValidationError(`${file}: does not exist`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(UTF8_DECODER.decode(rawBytes));
  } catch (e) {
    throw new FlowValidationError(`${file}: invalid JSON (${(e as Error).message})`);
  }
  const template = validateFlowTemplate(parsed, opts);
  const canonicalJson = canonicalFlowJson(template);
  return { template, planHash: planHashOf(template), canonicalJson };
}

export function previewFlowTemplate(
  raw: unknown,
  opts: ValidateFlowOptions & { file?: string | undefined; rootDir?: string | undefined } = {},
): FlowPreview {
  const template = validateFlowTemplate(raw, opts);
  formatFlowForDisk(template);
  const nextPlanHash = planHashOf(template);

  let previous: FlowTemplate | null = null;
  let previousPlanHash: string | null = null;
  if (opts.file !== undefined) {
    const strictGroupWrite = opts.layer === 'user';
    const verified = resolveVerifiedFlowFile(opts.file, { rootDir: opts.rootDir, create: false, strictGroupWrite });
    if (verified !== null) {
      const existingBytes = readBoundedFlowBytes(verified.file);
      assertVerifiedParentUnchanged(opts.file, verified, { rootDir: opts.rootDir, strictGroupWrite });
      if (existingBytes !== null) {
        const existing = inspectExistingFlow(existingBytes);
        previous = existing.template;
        previousPlanHash = existing.planHash;
      }
    }
  }

  const prevMap = new Map((previous?.steps ?? []).map((s) => [s.id, JSON.stringify(canonicalValue(s))]));
  const nextMap = new Map(template.steps.map((s) => [s.id, JSON.stringify(canonicalValue(s))]));
  const stepsAdded = [...nextMap.keys()].filter((id) => !prevMap.has(id));
  const stepsRemoved = [...prevMap.keys()].filter((id) => !nextMap.has(id));
  const stepsChanged = [...nextMap.entries()].filter(([id, val]) => prevMap.has(id) && prevMap.get(id) !== val).map(([id]) => id);

  return {
    template,
    previousPlanHash,
    nextPlanHash,
    changed: previous === null || previousPlanHash !== nextPlanHash,
    stepsAdded,
    stepsRemoved,
    stepsChanged,
  };
}

export function saveFlowTemplate(
  file: string,
  raw: unknown,
  opts: ValidateFlowOptions & {
    expectedPlanHash: string | null;
    rootDir?: string | undefined;
    lockWaitMs?: number | undefined;
  },
): { file: string; template: FlowTemplate; previousPlanHash: string | null; planHash: string } {
  if (opts.layer === 'builtin') {
    throw new FlowValidationError('builtin flow templates are read-only and cannot be saved');
  }
  // Preserve opts.layer verbatim so omitted layer + baseFloor enforces project tightening consistently with validate/preview/load.
  const template = validateFlowTemplate(raw, opts);
  if (template.id.startsWith('builtin/')) {
    throw new FlowValidationError('builtin flow templates are read-only and cannot be saved');
  }
  const formatted = formatFlowForDisk(template);
  const nextPlanHash = planHashOf(template);
  const strictGroupWrite = opts.layer === 'user';

  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: true, strictGroupWrite })!;

  return withLock(`${verified.file}.lock`, () => {
    assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
    const existingBytes = readBoundedFlowBytes(verified.file);
    const currentPlanHash = existingBytes === null ? null : inspectExistingFlow(existingBytes).planHash;

    if (opts.expectedPlanHash !== currentPlanHash) {
      throw new FlowPlanHashMismatchError(opts.expectedPlanHash, currentPlanHash);
    }

    const tmp = `${verified.file}.${process.pid}.${randomUUID()}.tmp`;
    let tmpCreated = false;
    let renamed = false;
    try {
      const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW | NONBLOCK, 0o600);
      tmpCreated = true;
      try {
        const tmpStat = fstatSync(fd);
        if (!tmpStat.isFile() || tmpStat.dev !== verified.dev) {
          throw new FlowValidationError(`${tmp}: unexpected temporary file target`);
        }
        writeFileSync(fd, formatted);
      } finally {
        closeSync(fd);
      }
      assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
      renameSync(tmp, verified.file);
      renamed = true;
    } finally {
      if (tmpCreated && !renamed) rmSync(tmp, { force: true });
    }

    return { file: verified.file, template, previousPlanHash: currentPlanHash, planHash: nextPlanHash };
  }, opts.lockWaitMs ?? DEFAULT_FLOW_LOCK_WAIT_MS);
}

// Deletes a user or project template file while its planHash is expectedPlanHash, under the lock save takes. A missing file is a
// mismatch against null; a link, a builtin template or a parent that changed meanwhile is refused.
export function deleteFlowTemplate(
  file: string,
  opts: { layer: 'user' | 'project'; expectedPlanHash: string; rootDir?: string | undefined; lockWaitMs?: number | undefined },
): { file: string; deletedPlanHash: string } {
  const strictGroupWrite = opts.layer === 'user';
  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: false, strictGroupWrite });
  if (verified === null) throw new FlowPlanHashMismatchError(opts.expectedPlanHash, null);
  return withLock(`${verified.file}.lock`, () => {
    assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
    const existingBytes = readBoundedFlowBytes(verified.file);
    if (existingBytes === null) throw new FlowPlanHashMismatchError(opts.expectedPlanHash, null);
    const existing = inspectExistingFlow(existingBytes);
    if (existing.template?.id.startsWith('builtin/')) {
      throw new FlowValidationError('builtin flow templates are read-only and cannot be deleted');
    }
    if (existing.planHash !== opts.expectedPlanHash) throw new FlowPlanHashMismatchError(opts.expectedPlanHash, existing.planHash);
    assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
    // unlink removes the entry itself: a link put there since the read goes, never its target.
    unlinkSync(verified.file);
    return { file: verified.file, deletedPlanHash: existing.planHash };
  }, opts.lockWaitMs ?? DEFAULT_FLOW_LOCK_WAIT_MS);
}

// The hook points (docs/decisions/0010-flow-as-code.md), each set as flow.points.<step>.<point>. Per point: runner, where its steps run;
// kinds, the step kinds it takes and the config layers each kind may come from (run: a program and its arguments, container: a command
// line in the repository's dev container, ext: an extension's check); effects, what a step may do; timeout, each step's in seconds;
// fails, whether a failed step stops the step it guards (closed) or is only logged (open).
// A project config takes no run step at a watcher point: a cloned repository must not choose a command the watcher runs on this machine.
// Each layer sets at most MAX_STEPS steps per point.
export const POINT_STEP_KINDS = ['run', 'container', 'ext'] as const;
type PointStepKind = (typeof POINT_STEP_KINDS)[number];
export type PointLayer = 'user' | 'owner' | 'local' | 'project';
type Point = { runner: string; kinds: Partial<Record<PointStepKind, PointLayer[]>>; effects: string; timeout: number; fails: 'closed' | 'open' | 'open, closed at critical' | 'closed, atNever per step' };
export const MAX_STEPS = 5;
const EVERY: PointLayer[] = ['user', 'owner', 'local', 'project'];
const OWNERS: PointLayer[] = ['user', 'owner', 'local'];
export const POINTS = {
  'ready.before': { runner: 'the watcher, before a ready issue\'s worker starts', kinds: { run: OWNERS, ext: EVERY }, effects: 'a hold', timeout: 30, fails: 'closed' },
  'gate.before': { runner: 'gate.mts, before the gate command', kinds: { run: EVERY }, effects: 'a failed gate; files it rewrites are named to be committed', timeout: 300, fails: 'closed' },
  'review.before': { runner: 'review.mts, before the reviewers', kinds: { run: EVERY, ext: EVERY }, effects: 'context for the reviewers', timeout: 300, fails: 'open, closed at critical' },
  'review.findings': { runner: 'review.mts findings, after the reviewers', kinds: { run: EVERY, ext: EVERY }, effects: 'raised finding severities', timeout: 300, fails: 'open, closed at critical' },
  'pr.before': { runner: 'gate.mts, after the gate passed', kinds: { run: EVERY, ext: EVERY }, effects: 'a failed gate, so the session opens no pull request', timeout: 300, fails: 'closed' },
  'followUp.redCi': { runner: 'the watcher, before a follow-up on red checks starts', kinds: { run: OWNERS, ext: EVERY }, effects: 'context for the follow-up', timeout: 30, fails: 'open' },
  'followUp.conflict': { runner: 'the watcher, in the dev container of a conflict in generated files only', kinds: { container: ['project'] }, effects: 'regenerated generated files, pushed once its gate passes', timeout: 1800, fails: 'open' },
  'merge.before': { runner: 'the watcher, after the built-in merge checks', kinds: { run: OWNERS, ext: EVERY }, effects: 'a hold', timeout: 30, fails: 'closed, atNever per step' },
} as const satisfies Record<string, Point>;
export type PointName = keyof typeof POINTS;
export const POINT_NAMES = Object.keys(POINTS) as PointName[];
// A gate.before step: run, a program on PATH and its arguments, gets the changed files its files pathspecs match (all without files).
export type RunStep = { run: string[]; files?: string[] };
// followUp.conflict: steps regenerate the conflicting generated files and may rewrite only them; then gate checks the result and may
// change no tracked file.
type ContainerStep = { container: string };
export type Conflict = { steps: ContainerStep[]; gate: ContainerStep };
// A step of a point core/point-step.mts runs: run, a program on PATH and its arguments, or ext, an approved extension's check
// (<extension id>/<check>), with the layer that set it.
export type PointStep = ({ run: string[] } | { ext: string }) & { layer: PointLayer };
// A merge.before step's atNever: at needsHuman never, whether its hold keeps the pull request open (hold) or the merge goes past it (merge).
export const AT_NEVER = ['hold', 'merge'] as const;
export type MergeStep = PointStep & { atNever: (typeof AT_NEVER)[number] };
// The points as resolved: each step with the layer that set it, the layers in order user, owner, local, project.
export type Points = { ready: { before: PointStep[] }; gate: { before: (RunStep & { layer: PointLayer })[] }; followUp: { conflict: (Conflict & { layer: 'project' }) | null; redCi: PointStep[] }; merge: { before: MergeStep[] }; review: { before: PointStep[]; findings: PointStep[] }; pr: { before: PointStep[] } };
