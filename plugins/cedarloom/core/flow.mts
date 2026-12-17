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
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  type Stats,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { EFFORTS, MODELS } from '../providers/agent/claude.mts';
import { CODEX_EFFORTS } from '../providers/agent/codex.mts';
import { AGENTS, LOW, VENDOR_MODEL, workerOf, type Agent } from '../providers/agent/contract.mts';
import { OPENCODE_MODEL } from '../providers/agent/opencode.mts';
import { withLock } from './lock.mts';
import { SKILL_NAME } from './skills.mts';

export const RECHECKS = ['never', 'blocking', 'always'] as const;
export type Gate = { review: number; fixRounds: number; recheck: (typeof RECHECKS)[number]; spec: boolean; securityReview: boolean };
export const RISKS = ['routine', 'elevated', 'critical'] as const;
export type Risk = (typeof RISKS)[number];
// defaultTemplate: the flow template a run follows when no selection rule picks another (core/flow-plan.mts compiles it).
export type Flow = { followUps: number; gates: Record<Risk, Gate>; points: Points; defaultTemplate: string };
export const FLOW: Flow & { conflictFollowUps: number } = {
  followUps: 2,
  conflictFollowUps: 3,
  gates: {
    routine: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    elevated: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    critical: { review: 1, fixRounds: 2, recheck: 'always', spec: true, securityReview: true },
  },
  points: { gate: { before: [] }, followUp: { conflict: null } },
  defaultTemplate: 'builtin/default',
};
export const GATE_FIELDS = Object.keys(FLOW.gates.routine) as (keyof Gate)[];

export const FLOW_RANGES = {
  review: [0, 1] as const,
  fixRounds: [0, 5] as const,
  followUps: [0, 10] as const,
};

// Why a project config's value of a gate field of risk is refused against before, the value of the layers before it, as the text after
// the value, or null where it is equal or tighter. Only more critical fix rounds are a tighter gate: for another class they are the user's to set.
export function looser<K extends keyof Gate>(risk: Risk, field: K, value: Gate[K], before: Gate[K]): string | null {
  if (value === before) return null;
  const than = `is looser than ${String(before)} from the layers before it`;
  if (field === 'fixRounds') return risk !== 'critical' ? `differs from ${String(before)} from the layers before it: the fix rounds of routine and elevated work are the user's to set` : value < before ? `${than}; a project config may only raise it` : null;
  const order: readonly unknown[] = field === 'recheck' ? RECHECKS : field === 'review' ? [0, 1] : [false, true];
  return order.indexOf(value) < order.indexOf(before) ? `${than}; a project config may only tighten it` : null;
}

export const MAX_FLOW_BYTES = 256 * 1024;
export const DEFAULT_FLOW_LOCK_WAIT_MS = 5_000;
const MAX_FLOW_STEPS = 128;
const MAX_PARALLEL_BRANCHES = 16;
const MAX_FANOUT_TARGETS = 16;
const MAX_PARALLEL_DEPTH = 4;

export const WRITE_ACCESS_MODES = ['read-only', 'workspace'] as const;
export type WriteAccess = (typeof WRITE_ACCESS_MODES)[number];

export const STEP_KINDS = ['agent', 'script', 'gate', 'terminal', 'parallel', 'fanOut', 'merge'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

const MERGE_STRATEGIES = ['pick', 'combine'] as const;
export type MergeStrategy = (typeof MERGE_STRATEGIES)[number];

export const STEP_ROLES = ['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate', 'triage', 'judge', 'analyze'] as const;
export type StepRole = (typeof STEP_ROLES)[number];

const MODEL_ROLES = ['shape', 'build', 'review', 'verify', 'light', 'judge', 'improve', 'analyze'] as const;
type ModelRole = (typeof MODEL_ROLES)[number];
type ModelGrade = 'fast' | 'standard' | 'frontier';
type GradeRow = { model: string; effort?: string | undefined };
type DefaultGrades = {
  claude: Record<ModelGrade, GradeRow>;
  codex: Record<ModelGrade, GradeRow>;
  antigravity: Record<ModelGrade, GradeRow>;
  opencode: Record<ModelGrade, GradeRow[]>;
};
type ModelsJson = {
  models: Record<'build' | 'review' | 'light' | 'judge' | 'improve' | 'analyze', ModelGrade>;
  grades: DefaultGrades;
};
const MODELS_DEFAULTS: ModelsJson = JSON.parse(readFileSync(new URL('./models.json', import.meta.url), 'utf8')) as ModelsJson;
const DEFAULT_GRADES: DefaultGrades = MODELS_DEFAULTS.grades;
const DEFAULT_MODEL_ROLE_GRADES: Readonly<Record<ModelRole, ModelGrade>> = Object.freeze({
  shape: 'frontier',
  verify: MODELS_DEFAULTS.models.review,
  ...MODELS_DEFAULTS.models,
});
const MODEL_GRADE_LIST: readonly ModelGrade[] = ['fast', 'standard', 'frontier'];

export const GATE_KINDS = ['owner', 'checks', 'review', 'spec'] as const;
export type GateKind = (typeof GATE_KINDS)[number];

export const TERMINAL_OUTCOMES = ['done', 'merged', 'stopped', 'failed', 'escalated', 'proposals-only'] as const;
export type TerminalOutcome = (typeof TERMINAL_OUTCOMES)[number];

const SHIPPING_OUTCOMES: ReadonlySet<TerminalOutcome> = new Set(['done', 'merged']);
export const BRANCH_SUCCESS_OUTCOMES: ReadonlySet<TerminalOutcome> = new Set(['done', 'merged', 'proposals-only']);

export const TRANSITION_OUTCOMES = ['ok', 'fail', 'findings', 'approved', 'rejected', 'escalated', 'retry'] as const;
export type TransitionOutcome = (typeof TRANSITION_OUTCOMES)[number];

export type StaticScriptDescriptor = {
  readonly scriptPath: string;
  readonly fixedArgs: readonly string[];
  readonly requiredWriteAccess: WriteAccess;
  readonly watcherSafe: boolean;
  readonly validateArgs: (args: readonly string[]) => string | null;
};

const NO_ARGS = (args: readonly string[]): string | null => (args.length === 0 ? null : 'does not accept custom args');
const PROPOSALS_LIST_STATUSES = new Set(['open', 'filed', 'dismissed', 'all']);
const PROPOSALS_LIST_ORIGINS = new Set(['backlog', 'kaizen', 'maintain']);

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
  'risk-classes': Object.freeze({ scriptPath: 'skills/workflow/scripts/risk-classes.mts', fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS }),
  'stale-check': Object.freeze({ scriptPath: 'skills/workflow/scripts/stale.mts', fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS }),
  'wait-checks': Object.freeze({ scriptPath: 'skills/workflow/scripts/wait-checks.mts', fixedArgs: Object.freeze([]), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS }),
  'threads-list': Object.freeze({ scriptPath: 'skills/workflow/scripts/threads.mts', fixedArgs: Object.freeze(['list']), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS }),
  'review-prep': Object.freeze({ scriptPath: 'skills/workflow/scripts/review.mts', fixedArgs: Object.freeze(['run']), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS }),
  'backlog-fetch': Object.freeze({ scriptPath: 'watcher/backlog.mts', fixedArgs: Object.freeze(['fetch']), requiredWriteAccess: 'workspace', watcherSafe: false, validateArgs: NO_ARGS }),
  'backlog-propose': Object.freeze({ scriptPath: 'watcher/backlog.mts', fixedArgs: Object.freeze(['propose']), requiredWriteAccess: 'read-only', watcherSafe: false, validateArgs: NO_ARGS }),
  'proposals-list': Object.freeze({ scriptPath: 'watcher/proposals.mts', fixedArgs: Object.freeze(['list']), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: validateProposalsListArgs }),
  // Executor supplies the issue body file path from trusted context (as stale-check/wait-checks/threads-list receive their target)
  // and maps exit 1 (body problems) to rejected vs exit 2 / spawn error to fail.
  'ready-check': Object.freeze({ scriptPath: 'skills/workflow/scripts/text.mts', fixedArgs: Object.freeze(['ready']), requiredWriteAccess: 'read-only', watcherSafe: true, validateArgs: NO_ARGS }),
} satisfies Record<string, StaticScriptDescriptor>);

export type StaticScriptId = keyof typeof STATIC_SCRIPTS;
export const STATIC_SCRIPT_IDS = Object.freeze(Object.keys(STATIC_SCRIPTS) as StaticScriptId[]);

export type StepTransitions = Partial<Record<TransitionOutcome, string>>;

export type AgentFlowStep = {
  id: string;
  kind: 'agent';
  writeAccess: WriteAccess;
  role?: StepRole | undefined;
  modelRole?: ModelRole | undefined;
  agent?: Agent | undefined;
  model?: string | undefined;
  effort?: string | undefined;
  skill?: string | undefined;
  prompt?: string | undefined;
  transitions: StepTransitions;
};

export type ScriptFlowStep = {
  id: string;
  kind: 'script';
  writeAccess: WriteAccess;
  role?: StepRole | undefined;
  scriptId: StaticScriptId;
  args?: string[] | undefined;
  transitions: StepTransitions;
};

export type GateFlowStep = {
  id: string;
  kind: 'gate';
  writeAccess: 'read-only';
  role?: StepRole | undefined;
  gateKind: GateKind;
  transitions: StepTransitions;
};

export type TerminalFlowStep = {
  id: string;
  kind: 'terminal';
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
  prompt?: string | undefined;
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
  skill?: string | undefined;
  prompt?: string | undefined;
  transitions: StepTransitions;
};

export type FlowStep =
  | AgentFlowStep
  | ScriptFlowStep
  | GateFlowStep
  | TerminalFlowStep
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
  steps: FlowStep[];
};

export type FlowFloor = Pick<Flow, 'followUps' | 'gates'>;

type KnownModelsByAgent = Partial<Record<Agent, readonly string[]>>;

export type ValidateFlowOptions = {
  risk?: Risk | undefined;
  baseFloor?: FlowFloor | undefined;
  layer?: FlowLayer | undefined;
  watcherContext?: boolean | undefined;
  knownModels?: KnownModelsByAgent | undefined;
  maxWorkers?: number | undefined;
};

type ResolvedStepModel = {
  modelRole: ModelRole | null;
  grade: ModelGrade | null;
  agent: Agent;
  model: string;
  effort?: string | undefined;
};

type StepCandidate = { agent: Agent; model: string; effort?: string | undefined };
type StepModelRoutes = (models: string[]) => Record<string, string | null>;

type ResolveStepModelOptions = {
  agent?: Agent | undefined;
  roleGrades?: Partial<Record<ModelRole, ModelGrade>> | undefined;
  roleCandidates?: Partial<Record<ModelRole, readonly StepCandidate[]>> | undefined;
  grades?: Partial<Record<Agent, Partial<Record<ModelGrade, GradeRow | readonly GradeRow[]>>>> | undefined;
  routes?: StepModelRoutes | undefined;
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

// The flow templates the plugin ships, as skills/workflow/assets/flows/<name>.flow.json.
export const BUILTIN_TEMPLATES: readonly string[] = ['builtin/default', 'builtin/deliver', 'builtin/shape'];
const TEMPLATE_ID = /^(?:builtin\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
const STEP_ID = /^[a-z][a-z0-9-]{0,63}$/;
const SINGLE_LINE = /^[^\r\n]+$/;
const SCRIPT_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate']);
const TERMINAL_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate']);
const PARALLEL_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate']);
const MERGE_CHECKPOINT_ROLES: ReadonlySet<StepRole> = new Set(['review', 'recheck', 'securityReview']);
const TOP_KEYS = new Set(['$schema', 'schemaVersion', 'id', 'name', 'description', 'entry', 'gates', 'followUps', 'steps']);
const AGENT_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'modelRole', 'agent', 'model', 'effort', 'skill', 'prompt', 'transitions']);
const SCRIPT_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'scriptId', 'args', 'transitions']);
const GATE_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'gateKind', 'transitions']);
const TERMINAL_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'outcome']);
const PARALLEL_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'branches', 'transitions']);
const BRANCH_KEYS = new Set(['id', 'entry', 'steps']);
const FANOUT_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'skill', 'prompt', 'targets', 'transitions']);
const FANOUT_TARGET_KEYS = new Set(['agent', 'model', 'effort']);
const MERGE_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'from', 'strategy', 'skill', 'prompt', 'transitions']);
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

export function resolveStaticScript(scriptId: string): StaticScriptDescriptor {
  if (!Object.hasOwn(STATIC_SCRIPTS, scriptId)) {
    throw new FlowValidationError(`unknown static scriptId: ${scriptId}`);
  }
  return STATIC_SCRIPTS[scriptId as StaticScriptId];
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

function defaultGradeModels(agent: Exclude<Agent, 'claude'>): string[] {
  if (agent === 'opencode') {
    return [...new Set(MODEL_GRADE_LIST.flatMap((g) => DEFAULT_GRADES.opencode[g].map((r) => r.model)))];
  }
  return [...new Set(MODEL_GRADE_LIST.map((g) => DEFAULT_GRADES[agent][g].model))];
}

function knownModelSet(agent: Agent, knownModels?: KnownModelsByAgent): Set<string> {
  if (agent === 'claude') return new Set(MODELS);
  const set = new Set(defaultGradeModels(agent));
  const extra = knownModels?.[agent];
  if (extra) {
    for (const m of extra) {
      if (typeof m !== 'string') continue;
      if (agent === 'codex' && VENDOR_MODEL.test(m)) set.add(m);
      else if (agent === 'antigravity' && VENDOR_MODEL.test(m) && !LOW.test(m)) set.add(m);
      else if (agent === 'opencode' && OPENCODE_MODEL.test(m)) set.add(m);
    }
  }
  return set;
}

function validateStepModel(
  agent: Agent,
  model: string | undefined,
  effort: string | undefined,
  at: string,
  knownModels?: KnownModelsByAgent,
): void {
  if (model !== undefined) {
    if (agent === 'antigravity' && LOW.test(model)) {
      throw new FlowValidationError(`${at}.model: ${model} names an effort below medium`);
    }
    const known = knownModelSet(agent, knownModels);
    if (!known.has(model)) {
      throw new FlowValidationError(`${at}.model: unknown model ${model} for ${agent}`);
    }
  }
  if (effort !== undefined) {
    if (agent === 'claude' && !EFFORTS.includes(effort)) {
      throw new FlowValidationError(`${at}.effort: must be one of ${EFFORTS.join(', ')} for claude`);
    }
    if (agent === 'codex' && !CODEX_EFFORTS.includes(effort)) {
      throw new FlowValidationError(`${at}.effort: must be one of ${CODEX_EFFORTS.join(', ')} for codex`);
    }
    if (agent === 'antigravity') {
      throw new FlowValidationError(`${at}.effort: antigravity encodes effort in the model name`);
    }
    if (agent === 'opencode' && !(VENDOR_MODEL.test(effort) && !LOW.test(effort))) {
      throw new FlowValidationError(`${at}.effort: must be a valid non-low variant for opencode`);
    }
  }
}

function pickGradeRow(
  agent: Agent,
  rawRow: GradeRow | readonly GradeRow[] | undefined,
  routes?: StepModelRoutes,
): GradeRow | undefined {
  if (!rawRow) return undefined;
  if (!Array.isArray(rawRow)) return rawRow as GradeRow;
  if (rawRow.length === 0) return undefined;
  if (agent === 'opencode' && routes) {
    const map = routes(rawRow.map((r) => r.model));
    for (const r of rawRow) {
      const routed = map[r.model];
      if (typeof routed === 'string' && routed.length > 0) {
        return { model: routed, ...(r.effort !== undefined ? { effort: r.effort } : {}) };
      }
    }
  }
  return rawRow[0];
}

export function resolveStepModel(step: AgentFlowStep, opts: ResolveStepModelOptions = {}): ResolvedStepModel {
  const modelRole: ModelRole | null = step.modelRole ?? null;
  const explicitClaudePin = step.agent === undefined && (step.model !== undefined || step.effort !== undefined);
  const configuredCandidates = modelRole !== null ? opts.roleCandidates?.[modelRole] : undefined;
  let agent: Agent = step.agent ?? (explicitClaudePin ? 'claude' : (opts.agent ?? 'claude'));
  let matchedCandidate = configuredCandidates?.find((c) => c.agent === agent);
  if (!matchedCandidate && !explicitClaudePin && step.agent === undefined && opts.agent === undefined && configuredCandidates && configuredCandidates.length > 0) {
    matchedCandidate = configuredCandidates[0];
    if (matchedCandidate) agent = matchedCandidate.agent;
  }
  const configuredGrade = modelRole !== null ? opts.roleGrades?.[modelRole] : undefined;
  const grade: ModelGrade | null = modelRole !== null
    ? (configuredGrade ?? (matchedCandidate ? null : DEFAULT_MODEL_ROLE_GRADES[modelRole]))
    : (step.model === undefined ? 'frontier' : null);
  const lookupGrade: ModelGrade = grade ?? 'frontier';
  let baseRow: GradeRow | undefined;
  if (matchedCandidate) {
    baseRow = { model: matchedCandidate.model, ...(matchedCandidate.effort !== undefined ? { effort: matchedCandidate.effort } : {}) };
  } else {
    const rawRow = opts.grades?.[agent]?.[lookupGrade] ?? DEFAULT_GRADES[agent][lookupGrade];
    baseRow = pickGradeRow(agent, rawRow, step.model !== undefined ? undefined : opts.routes);
  }
  if (!baseRow) throw new FlowValidationError(`step ${step.id}: no default model for ${agent} grade ${lookupGrade}`);
  const model = step.model ?? baseRow.model;
  const effort = agent === 'antigravity' ? undefined : (step.effort ?? baseRow.effort);
  return {
    modelRole,
    grade,
    agent,
    model,
    ...(effort !== undefined ? { effort } : {}),
  };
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

function validateSkillAndPrompt(raw: Record<string, unknown>, at: string): { skill?: string; prompt?: string } {
  let skill: string | undefined;
  if (raw['skill'] !== undefined) {
    if (typeof raw['skill'] !== 'string' || !SKILL_NAME.test(raw['skill'])) {
      throw new FlowValidationError(`${at}.skill: invalid skill name`);
    }
    skill = raw['skill'];
  }
  let prompt: string | undefined;
  if (raw['prompt'] !== undefined) {
    if (typeof raw['prompt'] !== 'string' || raw['prompt'].trim().length === 0) {
      throw new FlowValidationError(`${at}.prompt: must be a non-empty string`);
    }
    prompt = raw['prompt'];
  }
  return {
    ...(skill !== undefined ? { skill } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
  };
}

function validateFanOutTarget(raw: unknown, at: string, knownModels?: KnownModelsByAgent): FanOutTarget {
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
  validateStepModel(checked.agent, checked.model, checked.effort, at, knownModels);
  return {
    agent: checked.agent,
    model: checked.model!,
    ...(checked.effort !== undefined ? { effort: checked.effort } : {}),
  };
}

function validateStep(raw: unknown, idx: number, prefix: string, depth: number, stepBudget: { remaining: number }, knownModels?: KnownModelsByAgent): FlowStep {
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
    case 'agent': {
      rejectUnknownKeys(raw, AGENT_KEYS, at);
      if (role === 'gate') throw new FlowValidationError(`${at}.role: agent steps cannot declare role=gate`);
      let modelRole: ModelRole | undefined;
      if (raw['modelRole'] !== undefined) {
        if (typeof raw['modelRole'] !== 'string' || !(MODEL_ROLES as readonly string[]).includes(raw['modelRole'])) {
          throw new FlowValidationError(`${at}.modelRole: unknown model role ${String(raw['modelRole'])}`);
        }
        modelRole = raw['modelRole'] as ModelRole;
      }
      let agent: Agent | undefined;
      if (raw['agent'] !== undefined) {
        if (typeof raw['agent'] !== 'string' || !(AGENTS as readonly string[]).includes(raw['agent'])) {
          throw new FlowValidationError(`${at}.agent: unknown agent ${String(raw['agent'])}`);
        }
        agent = raw['agent'] as Agent;
      }
      let model: string | undefined;
      if (raw['model'] !== undefined) {
        if (typeof raw['model'] !== 'string' || raw['model'].trim().length === 0 || /\s/.test(raw['model']) || raw['model'].length > 193) {
          throw new FlowValidationError(`${at}.model: must be a non-empty string without whitespace`);
        }
        model = raw['model'];
      }
      let effort: string | undefined;
      if (raw['effort'] !== undefined) {
        if (typeof raw['effort'] !== 'string' || raw['effort'].trim().length === 0 || /\s/.test(raw['effort']) || raw['effort'].length > 64) {
          throw new FlowValidationError(`${at}.effort: must be a non-empty string without whitespace`);
        }
        effort = raw['effort'];
      }
      validateStepModel(agent ?? 'claude', model, effort, at, knownModels);
      const sp = validateSkillAndPrompt(raw, at);
      const transitions = validateTransitions(raw['transitions'], at);
      return {
        id,
        kind: 'agent',
        writeAccess: writeAccess as WriteAccess,
        ...(role !== undefined ? { role } : {}),
        ...(modelRole !== undefined ? { modelRole } : {}),
        ...(agent !== undefined ? { agent } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(effort !== undefined ? { effort } : {}),
        ...sp,
        transitions,
      };
    }
    case 'script': {
      rejectUnknownKeys(raw, SCRIPT_KEYS, at);
      if (role !== undefined && SCRIPT_FORBIDDEN_ROLES.has(role)) {
        throw new FlowValidationError(`${at}.role: script steps cannot declare role=${role}`);
      }
      const scriptId = raw['scriptId'];
      if (typeof scriptId !== 'string') throw new FlowValidationError(`${at}.scriptId: must be a static script id`);
      const desc = resolveStaticScript(scriptId);
      if (writeAccess !== desc.requiredWriteAccess) {
        throw new FlowValidationError(`${at}: static script ${scriptId} requires writeAccess=${desc.requiredWriteAccess}`);
      }
      let args: string[] | undefined;
      if (raw['args'] !== undefined) {
        if (!Array.isArray(raw['args']) || !raw['args'].every((a) => typeof a === 'string' && !a.includes('\0'))) {
          throw new FlowValidationError(`${at}.args: must be an array of strings without NUL`);
        }
        const argErr = desc.validateArgs(raw['args'] as string[]);
        if (argErr !== null) throw new FlowValidationError(`${at}.args: script ${scriptId} ${argErr}`);
        args = [...(raw['args'] as string[])];
      }
      const transitions = validateTransitions(raw['transitions'], at);
      return {
        id,
        kind: 'script',
        writeAccess,
        ...(role !== undefined ? { role } : {}),
        scriptId: scriptId as StaticScriptId,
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
    case 'terminal': {
      rejectUnknownKeys(raw, TERMINAL_KEYS, at);
      if (writeAccess !== 'read-only') throw new FlowValidationError(`${at}.writeAccess: terminal steps must be read-only`);
      if (role !== undefined && TERMINAL_FORBIDDEN_ROLES.has(role)) {
        throw new FlowValidationError(`${at}.role: terminal steps cannot declare role=${role}`);
      }
      const outcome = raw['outcome'];
      if (typeof outcome !== 'string' || !(TERMINAL_OUTCOMES as readonly string[]).includes(outcome)) {
        throw new FlowValidationError(`${at}.outcome: must be one of ${TERMINAL_OUTCOMES.join(', ')}`);
      }
      return {
        id,
        kind: 'terminal',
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
      let anyBranchWrites = false;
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
        const bSteps = parseStepGraph(bRaw['steps'], bEntry, `${bAt}.`, depth + 1, stepBudget, knownModels);
        if (bSteps.some((s) => isWorkspaceWriter(s))) anyBranchWrites = true;
        branches.push({ id: bId, entry: bEntry, steps: bSteps });
      }
      const requiredAccess: WriteAccess = anyBranchWrites ? 'workspace' : 'read-only';
      if (writeAccess !== requiredAccess) {
        throw new FlowValidationError(`${at}.writeAccess: parallel step with ${anyBranchWrites ? 'writing' : 'read-only'} branches requires writeAccess=${requiredAccess}`);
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
      const sp = validateSkillAndPrompt(raw, at);
      const rawTargets = raw['targets'];
      if (!Array.isArray(rawTargets) || rawTargets.length < 2 || rawTargets.length > MAX_FANOUT_TARGETS) {
        throw new FlowValidationError(`${at}.targets: must be an array of 2..${MAX_FANOUT_TARGETS} agent/model targets`);
      }
      const targets = rawTargets.map((t, ti) => validateFanOutTarget(t, `${at}.targets[${ti}]`, knownModels));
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
      const sp = validateSkillAndPrompt(raw, at);
      const transitions = validateTransitions(raw['transitions'], at);
      return {
        id,
        kind: 'merge',
        writeAccess: writeAccess as WriteAccess,
        ...(role !== undefined ? { role } : {}),
        from,
        strategy: strategy as MergeStrategy,
        ...sp,
        transitions,
      };
    }
    default:
      throw new FlowValidationError(`${at}.kind: unsupported step kind`);
  }
}

function stepEdges(step: FlowStep): [TransitionOutcome, string][] {
  if (step.kind === 'terminal') return [];
  const edges: [TransitionOutcome, string][] = [];
  for (const [outcome, target] of Object.entries(step.transitions)) {
    if (typeof target === 'string') edges.push([outcome as TransitionOutcome, target]);
  }
  return edges;
}

function stepOutgoing(step: FlowStep): string[] {
  return stepEdges(step).map(([, target]) => target);
}

function isShippingTerminal(step: FlowStep): boolean {
  return step.kind === 'terminal' && SHIPPING_OUTCOMES.has(step.outcome);
}

function isBranchSuccessTerminal(step: FlowStep): boolean {
  return step.kind === 'terminal' && BRANCH_SUCCESS_OUTCOMES.has(step.outcome);
}

function isGatePassEdge(from: FlowStep, outcome: TransitionOutcome): boolean {
  return from.kind === 'gate' && from.writeAccess === 'read-only' && GATE_PASS_OUTCOMES.has(outcome);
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

// Returns true iff every path from branch.entry to any branch-success terminal executes a guaranteed non-fix workspace writer.
function branchAlwaysWritesNonFix(branch: FlowBranch): boolean {
  const byId = new Map(branch.steps.map((s) => [s.id, s]));
  if (!canReachInclusive(byId, branch.entry, isBranchSuccessTerminal)) return false;
  // A branch with no success path that avoids a guaranteed non-fix writer always writes before succeeding.
  const visited = new Set<string>();
  const dfsCanSucceedWithoutWrite = (id: string): boolean => {
    if (visited.has(id)) return false;
    visited.add(id);
    const step = byId.get(id);
    if (!step) return false;
    if (isBranchSuccessTerminal(step)) return true;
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
  if (s.kind === 'script') return resolveStaticScript(s.scriptId).requiredWriteAccess === 'workspace';
  if (s.kind === 'parallel') return s.branches.some((b) => b.steps.some((bs) => isWorkspaceWriter(bs)));
  return false;
}

function tighterRecheck(a: Gate['recheck'], b: Gate['recheck']): Gate['recheck'] {
  return RECHECKS.indexOf(a) >= RECHECKS.indexOf(b) ? a : b;
}

// A fix step's approved outcome: its round fixed no Blocking finding. Only at recheck blocking may that outcome skip the recheck; at any
// other recheck it leads where the step's ok outcome leads.
export function fixAt(step: FlowStep, recheck: Gate['recheck']): FlowStep {
  if (step.kind === 'terminal' || step.role !== 'fix' || recheck === 'blocking' || step.transitions.approved === undefined || step.transitions.ok === undefined) return step;
  return { ...step, transitions: { ...step.transitions, approved: step.transitions.ok } };
}

export function effectiveGateFor(template: FlowTemplate, risk: Risk, baseFloor: FlowFloor, enforceFloor: boolean): Gate {
  const base = baseFloor.gates[risk];
  const over = template.gates?.[risk];
  if (!over) return { ...base };
  if (!enforceFloor) return { ...base, ...over };
  return {
    review: Math.max(base.review, over.review ?? base.review),
    fixRounds: risk === 'critical' ? Math.max(base.fixRounds, over.fixRounds ?? base.fixRounds) : (over.fixRounds ?? base.fixRounds),
    recheck: over.recheck !== undefined ? tighterRecheck(base.recheck, over.recheck) : base.recheck,
    spec: base.spec || (over.spec ?? false),
    securityReview: base.securityReview || (over.securityReview ?? false),
  };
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
  return s.kind === 'agent' && s.writeAccess === 'read-only' && s.role !== undefined && roles.includes(s.role);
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
      if (!canReach(byId, s.id, isBranchSuccessTerminal)) continue;
      if (s.kind === 'parallel') {
        if (s.transitions.ok !== undefined && !allWritingBranchesGated(s) && canReachInclusive(byId, s.transitions.ok, isBranchSuccessTerminal, undefined, isGatePassEdge)) {
          return false;
        }
        for (const [outcome, nextId] of stepEdges(s)) {
          if (outcome === 'ok') continue;
          if (canReachInclusive(byId, nextId, isBranchSuccessTerminal, undefined, isGatePassEdge)) return false;
        }
      } else if (canReach(byId, s.id, isBranchSuccessTerminal, undefined, isGatePassEdge)) {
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
  const byId = new Map(steps.map((s) => [s.id, fixAt(s, gate.recheck)]));
  const reachable = reachableIds(byId, entry);
  const isEnd = branchPath === null ? isShippingTerminal : isBranchSuccessTerminal;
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

  // No reachable gate may route a non-passing outcome (rejected/fail/escalated/etc.) to a shipping/branch-success terminal without a subsequent passing gate.
  for (const s of steps) {
    if (!reachable.has(s.id) || s.kind !== 'gate') continue;
    for (const [outcome, nextId] of stepEdges(s)) {
      if (GATE_PASS_OUTCOMES.has(outcome)) continue;
      if (canReachInclusive(byId, nextId, isEnd, undefined, isGatePassEdge)) {
        throw new FlowValidationError(`${where}: gate step ${s.id} (${outcome} path) can reach a ${endLabel} terminal without a passing read-only gate step`);
      }
    }
  }

  const writers = steps.filter((s) => reachable.has(s.id) && isWorkspaceWriter(s) && canReach(byId, s.id, isEnd));
  for (const w of writers) {
    if (w.kind === 'parallel') {
      // Branch-internal checkpoints only apply along `ok` (where every branch completed at a branch-success terminal).
      if (branchPath === null && w.transitions.ok !== undefined && !allWritingBranchesGated(w)) {
        if (canReachInclusive(byId, w.transitions.ok, isShippingTerminal, undefined, isGatePassEdge)) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} can reach a shipping terminal without a passing read-only gate step`);
        }
      }
      // On any non-`ok` transition (e.g. `fail`), a writing branch may have modified the workspace before failing/throwing,
      // so the failure path must pass full review, securityReview, recheck (if any fix branch exists), and gate checkpoints.
      const hasFix = parallelHasFixWriter(w);
      for (const [outcome, nextId] of stepEdges(w)) {
        if (outcome === 'ok') continue;
        if (!canReachInclusive(byId, nextId, isEnd)) continue;
        if (branchPath === null && canReachInclusive(byId, nextId, isShippingTerminal, undefined, isGatePassEdge)) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) can reach a shipping terminal without a passing read-only gate step`);
        }
        if (gate.review > 0 && canReachInclusive(byId, nextId, isEnd, undefined, checkpointEdgeFor(nextId, true, ['review']))) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) can reach a ${endLabel} terminal without a passing fresh read-only review step`);
        }
        if (gate.securityReview && canReachInclusive(byId, nextId, isEnd, undefined, checkpointEdgeFor(nextId, true, ['securityReview']))) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) can reach a ${endLabel} terminal without a passing fresh read-only securityReview step`);
        }
        if (hasFix && gate.recheck !== 'never' && canReachInclusive(byId, nextId, isEnd, undefined, checkpointEdgeFor(nextId, true, ['recheck', 'review']))) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) with fix branch can reach a ${endLabel} terminal without a passing fresh read-only recheck step`);
        }
      }
      continue;
    }
    if (branchPath === null && canReach(byId, w.id, isShippingTerminal, undefined, isGatePassEdge)) {
      throw new FlowValidationError(`${where}: workspace step ${w.id} can reach a shipping terminal without a passing read-only gate step`);
    }
    if (w.role === 'fix') {
      if (gate.review > 0 && hasFixPreDominanceBypass(byId, entry, w.id, ['review'])) {
        throw new FlowValidationError(`${where}: fix step ${w.id} is reachable without a prior guaranteed workspace write followed by a passing fresh read-only review step`);
      }
      if (gate.securityReview && hasFixPreDominanceBypass(byId, entry, w.id, ['securityReview'])) {
        throw new FlowValidationError(`${where}: fix step ${w.id} is reachable without a prior guaranteed workspace write followed by a passing fresh read-only securityReview step`);
      }
      // Every outcome of a fix round passes a recheck, except at recheck blocking a round that fixed no Blocking finding (approved).
      const fix = byId.get(w.id) ?? w;
      const outcomes = fix.kind === 'terminal' ? {} : fix.transitions;
      // The skip needs an ok outcome beside it for the rounds that fixed a Blocking finding.
      const rechecked = (outcomes.approved === undefined || outcomes.ok !== undefined) && Object.entries(outcomes)
        .filter(([outcome]) => !(gate.recheck === 'blocking' && outcome === 'approved'))
        .every(([, to]) => typeof to !== 'string' || !canReachInclusive(byId, to, isEnd, undefined, checkpointEdgeFor(w.id, false, ['recheck', 'review'])));
      if (gate.recheck !== 'never' && !rechecked) {
        throw new FlowValidationError(`${where}: fix step ${w.id} can reach a ${endLabel} terminal without a read-only recheck step`);
      }
    } else {
      if (gate.review > 0 && canReach(byId, w.id, isEnd, undefined, checkpointEdgeFor(w.id, false, ['review']))) {
        throw new FlowValidationError(`${where}: workspace step ${w.id} can reach a ${endLabel} terminal without a passing fresh read-only review step`);
      }
      if (gate.securityReview && canReach(byId, w.id, isEnd, undefined, checkpointEdgeFor(w.id, false, ['securityReview']))) {
        throw new FlowValidationError(`${where}: workspace step ${w.id} can reach a ${endLabel} terminal without a passing fresh read-only securityReview step`);
      }
    }
  }
}

// 0010 post-write dominance verification: no workspace-writing path (including any writing parallel branch, fanOut or merge)
// can reach a shipping/branch-success terminal bypassing read-only review, recheck (after fix), securityReview, or a passing gate step.
export function verifyWriteDominance(
  template: FlowTemplate,
  opts: { risk?: Risk | undefined; baseFloor?: FlowFloor | undefined; enforceFloor?: boolean | undefined } = {},
): void {
  const baseFloor = opts.baseFloor ?? FLOW;
  const enforceFloor = opts.enforceFloor ?? (opts.baseFloor !== undefined);
  const risksToCheck: readonly Risk[] = opts.risk ? [opts.risk] : RISKS;

  for (const risk of risksToCheck) {
    const gate = effectiveGateFor(template, risk, baseFloor, enforceFloor);
    verifyGraphDominance(template.steps, template.entry, gate, risk, null);
  }
}

// Peak concurrent worker slots demanded by a step or step graph (every parallel branch and fanOut target counts).
function stepWorkerDemand(step: FlowStep): number {
  switch (step.kind) {
    case 'agent':
    case 'merge':
      return 1;
    case 'fanOut':
      return step.targets.length;
    case 'parallel':
      return step.branches.reduce((sum, b) => sum + Math.max(1, graphWorkerDemand(b.steps)), 0);
    case 'script':
    case 'gate':
    case 'terminal':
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

function verifyWatcherScripts(steps: readonly FlowStep[], prefix: string): void {
  for (const step of steps) {
    if (step.kind === 'script') {
      const desc = resolveStaticScript(step.scriptId);
      if (!desc.watcherSafe) {
        throw new FlowValidationError(`${prefix}step ${step.id}: project template cannot run script ${step.scriptId} at a watcher point`);
      }
      if (step.args && step.args.length > 0) {
        throw new FlowValidationError(`${prefix}step ${step.id}: project template cannot pass custom args to script ${step.scriptId} at a watcher point`);
      }
    } else if (step.kind === 'parallel') {
      for (const b of step.branches) {
        verifyWatcherScripts(b.steps, `${prefix}${step.id}/${b.id}: `);
      }
    }
  }
}

function verifyProjectAgents(steps: readonly FlowStep[], prefix: string): void {
  for (const step of steps) {
    if (step.kind === 'agent' && step.agent !== undefined && step.agent !== 'claude') {
      throw new FlowValidationError(`${prefix}step ${step.id}: project template may only target claude, not ${step.agent}`);
    }
    if (step.kind === 'fanOut') {
      for (const target of step.targets) {
        if (target.agent !== 'claude') {
          throw new FlowValidationError(`${prefix}step ${step.id}: project template may only target claude, not ${target.agent}`);
        }
      }
    }
    if (step.kind === 'parallel') {
      for (const b of step.branches) {
        verifyProjectAgents(b.steps, `${prefix}${step.id}/${b.id}: `);
      }
    }
  }
}

// Tighten-only verification: project templates may never loosen gates/followUps against baseFloor, claim builtin/* ids, target
// non-claude agents, or run non-watcherSafe commands/args at watcher points.
export function verifyTightenOnly(
  template: FlowTemplate,
  baseFloor: FlowFloor = FLOW,
  opts: { layer?: FlowLayer | undefined; watcherContext?: boolean | undefined } = {},
): void {
  const layer = opts.layer ?? 'project';
  if (layer !== 'builtin' && template.id.startsWith('builtin/')) {
    throw new FlowValidationError(`layer ${layer}: template id ${template.id} must not use reserved builtin/ prefix`);
  }
  if (template.followUps !== undefined && template.followUps > baseFloor.followUps) {
    throw new FlowValidationError(`followUps ${template.followUps} exceeds floor ${baseFloor.followUps}; a project template may only tighten it`);
  }
  if (template.gates) {
    for (const risk of RISKS) {
      const over = template.gates[risk];
      if (!over) continue;
      for (const field of GATE_FIELDS) {
        const val = over[field];
        if (val === undefined) continue;
        const problem = looser(risk, field, val as never, baseFloor.gates[risk][field] as never);
        if (problem !== null) {
          throw new FlowValidationError(`gates.${risk}.${field}: ${problem}`);
        }
      }
    }
  }
  if (layer === 'project') {
    verifyProjectAgents(template.steps, '');
    if (opts.watcherContext === true) {
      verifyWatcherScripts(template.steps, '');
    }
  }
}

function assertAcyclic(byId: ReadonlyMap<string, FlowStep>, entry: string, prefix: string): void {
  // 0 = unvisited, 1 = visiting (on stack), 2 = done.
  // Allow only the bounded fix-recheck retry edge (read-only recheck --findings--> fix), bounded by flow.gates.<risk>.fixRounds.
  const color = new Map<string, number>();
  const dfs = (id: string): void => {
    color.set(id, 1);
    const step = byId.get(id);
    if (step) {
      for (const [outcome, nextId] of stepEdges(step)) {
        const next = byId.get(nextId);
        if (step.writeAccess === 'read-only' && step.role === 'recheck' && outcome === 'findings' && next?.role === 'fix') {
          continue;
        }
        const c = color.get(nextId) ?? 0;
        if (c === 1) throw new FlowValidationError(`${prefix}step ${id}: cycle detected via ${nextId}`);
        if (c === 0) dfs(nextId);
      }
    }
    color.set(id, 2);
  };
  dfs(entry);
}

function parseStepGraph(
  rawSteps: unknown,
  entry: string,
  prefix: string,
  depth: number,
  stepBudget: { remaining: number },
  knownModels?: KnownModelsByAgent,
): FlowStep[] {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0 || rawSteps.length > MAX_FLOW_STEPS) {
    throw new FlowValidationError(`${prefix}steps: must be a non-empty array of 1..${MAX_FLOW_STEPS} steps`);
  }
  stepBudget.remaining -= rawSteps.length;
  if (stepBudget.remaining < 0) {
    throw new FlowValidationError(`flow.steps: total steps across template and parallel branches exceeds ${MAX_FLOW_STEPS}`);
  }
  const steps = rawSteps.map((s, i) => validateStep(s, i, prefix, depth, stepBudget, knownModels));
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

  // Verify all steps are reachable from entry, acyclic, and every non-terminal step can reach some terminal step.
  const reachable = reachableIds(byId, entry);
  for (const s of steps) {
    if (!reachable.has(s.id)) throw new FlowValidationError(`${prefix}step ${s.id}: unreachable from entry ${entry}`);
    if (s.kind !== 'terminal' && !canReach(byId, s.id, (t) => t.kind === 'terminal')) {
      throw new FlowValidationError(`${prefix}step ${s.id}: cannot reach any terminal step`);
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
function parseFlowTemplateStructure(raw: unknown, knownModels?: KnownModelsByAgent): FlowTemplate {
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

  const steps = parseStepGraph(raw['steps'], raw['entry'], 'flow.', 0, { remaining: MAX_FLOW_STEPS }, knownModels);

  return {
    ...(raw['$schema'] !== undefined ? { $schema: raw['$schema'] } : {}),
    schemaVersion: 1,
    id: raw['id'],
    name: raw['name'],
    description: raw['description'],
    entry: raw['entry'],
    ...(gates !== undefined ? { gates } : {}),
    ...(followUps !== undefined ? { followUps } : {}),
    steps,
  };
}

// Validates canonical schema, step graph structure, cycles, merge/fanOut pairing, worker limits, 0010 post-write dominance,
// and (for project layer) tighten-only floors.
export function validateFlowTemplate(raw: unknown, opts: ValidateFlowOptions = {}): FlowTemplate {
  const template = parseFlowTemplateStructure(raw, opts.knownModels);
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
    verifyTightenOnly(template, effectiveFloor, { layer: 'project', watcherContext: opts.watcherContext });
  } else if (opts.layer === 'user' && template.id.startsWith('builtin/')) {
    throw new FlowValidationError(`layer user: template id ${template.id} must not use reserved builtin/ prefix`);
  }

  verifyWriteDominance(template, { risk: opts.risk, baseFloor: effectiveFloor, enforceFloor: checkProjectTighten });
  return template;
}

// Code-enforced writeAccess guard for step execution.
export function assertStepWriteAccess(step: Pick<FlowStep, 'id' | 'writeAccess'>, required: WriteAccess): void {
  if (required === 'workspace' && step.writeAccess !== 'workspace') {
    throw new FlowAccessError(`step ${step.id} is read-only and cannot perform workspace writes`);
  }
}

// Pure step transition evaluator.
export function nextStep(graph: Pick<FlowTemplate, 'steps'> | FlowBranch, currentStepId: string, outcome: TransitionOutcome): FlowStep {
  const byId = new Map(graph.steps.map((s) => [s.id, s]));
  const cur = byId.get(currentStepId);
  if (!cur) throw new FlowValidationError(`unknown current step: ${currentStepId}`);
  if (cur.kind === 'terminal') throw new FlowValidationError(`step ${currentStepId} is terminal and has no transitions`);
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

function readBoundedFlowBytes(file: string): Buffer | null {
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
    if (st.size > MAX_FLOW_BYTES) throw new FlowValidationError(`${file}: exceeds ${MAX_FLOW_BYTES} byte limit`);
    const chunks: Buffer[] = [];
    let total = 0;
    const chunkSize = 65_536;
    const scratch = Buffer.allocUnsafe(chunkSize);
    for (;;) {
      const remaining = MAX_FLOW_BYTES + 1 - total;
      const n = readSync(fd, scratch, 0, Math.min(chunkSize, remaining), null);
      if (n === 0) break;
      total += n;
      if (total > MAX_FLOW_BYTES) throw new FlowValidationError(`${file}: exceeds ${MAX_FLOW_BYTES} byte limit`);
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
function inspectExistingFlow(existingBytes: Buffer, knownModels?: KnownModelsByAgent): { template: FlowTemplate | null; planHash: string } {
  try {
    const parsed: unknown = JSON.parse(UTF8_DECODER.decode(existingBytes));
    const template = parseFlowTemplateStructure(parsed, knownModels);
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
        const existing = inspectExistingFlow(existingBytes, opts.knownModels);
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
    const currentPlanHash = existingBytes === null ? null : inspectExistingFlow(existingBytes, opts.knownModels).planHash;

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

// The hook points (docs/decisions/0010-flow-as-code.md), each set as flow.points.<step>.<point>. Per point: runner, where its steps run;
// kinds, the step kinds it takes and the config layers each kind may come from (run: a program and its arguments, container: a command
// line in the repository's dev container, ext: an extension's check); effects, what a step may do; timeout, each step's in minutes;
// fails, whether a failed step stops the step it guards (closed) or is only logged (open); wired, whether this version runs its steps.
// A project config takes no run step at a watcher point: a cloned repository must not choose a command the watcher runs on this machine.
// Each layer sets at most MAX_STEPS steps per point.
export const POINT_STEP_KINDS = ['run', 'container', 'ext'] as const;
type PointStepKind = (typeof POINT_STEP_KINDS)[number];
export type PointLayer = 'user' | 'local' | 'project';
type Point = { runner: string; kinds: Partial<Record<PointStepKind, PointLayer[]>>; effects: string; timeout: number; fails: 'closed' | 'open' | 'open, closed at critical' | 'closed, bypass per step'; wired: boolean };
export const MAX_STEPS = 5;
const EVERY: PointLayer[] = ['user', 'local', 'project'];
const OWNERS: PointLayer[] = ['user', 'local'];
export const POINTS = {
  'ready.before': { runner: 'the watcher, before a start', kinds: { run: OWNERS, container: EVERY, ext: EVERY }, effects: 'a hold', timeout: 5, fails: 'closed', wired: false },
  'gate.before': { runner: 'gate.mts, before the gate command', kinds: { run: EVERY }, effects: 'a failed gate; files it rewrites are named to be committed', timeout: 5, fails: 'closed', wired: true },
  'review.before': { runner: 'review.mts, before the reviewers', kinds: { run: EVERY, ext: EVERY }, effects: 'context for the reviewers', timeout: 5, fails: 'open, closed at critical', wired: false },
  'review.findings': { runner: 'review.mts, after the reviewers', kinds: { run: EVERY, ext: EVERY }, effects: 'findings', timeout: 5, fails: 'open, closed at critical', wired: false },
  'pr.before': { runner: 'text.mts pr', kinds: { run: EVERY, ext: EVERY }, effects: 'a hold', timeout: 5, fails: 'closed', wired: false },
  'followUp.redCi': { runner: 'the watcher, on a red check', kinds: { run: OWNERS, container: EVERY, ext: EVERY }, effects: 'context for the follow-up', timeout: 5, fails: 'open', wired: false },
  'followUp.conflict': { runner: 'the watcher, in the dev container of a conflict in generated files only', kinds: { container: ['project'] }, effects: 'regenerated generated files, pushed once its gate passes', timeout: 30, fails: 'open', wired: true },
  'merge.before': { runner: 'the watcher, after the built-in merge checks', kinds: { run: OWNERS, container: EVERY, ext: EVERY }, effects: 'a hold', timeout: 5, fails: 'closed, bypass per step', wired: false },
} as const satisfies Record<string, Point>;
export type PointName = keyof typeof POINTS;
export const POINT_NAMES = Object.keys(POINTS) as PointName[];
// A gate.before step: run, a program on PATH and its arguments, gets the changed files its files pathspecs match (all without files).
export type RunStep = { run: string[]; files?: string[] };
// followUp.conflict: steps regenerate the conflicting generated files and may rewrite only them; then gate checks the result and may
// change no tracked file.
type ContainerStep = { container: string };
export type Conflict = { steps: ContainerStep[]; gate: ContainerStep };
// The points as resolved: each step with the layer that set it, the layers in order user, local, project.
export type Points = { gate: { before: (RunStep & { layer: PointLayer })[] }; followUp: { conflict: (Conflict & { layer: 'project' }) | null } };
