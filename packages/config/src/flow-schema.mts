// The schema of a flow template and of a chain: the shape of each step, the step graph, and validateFlowTemplate, which adds the checks.
import { TERMINAL_OUTCOMES, type TerminalOutcome } from '@cedarloom/contracts/trigger-events';
import { workerOf } from '@cedarloom/hosts/registry';
import { OLD_RISKS, RECHECKS, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { effectiveGateFor, FINDING_ROLES, verifyExtensionTemplate, verifyTightenOnly, verifyUnprefixed, verifyWriteDominance } from './flow-checks.mts';
import { FLOW, FLOW_RANGES, type Gate, LOOP_ROUNDS } from './flow-gates.mts';
import { assertAcyclic, canReach, canReachInclusive, isWorkspaceWriter, maxConcurrentWorkers, reachableIds, stepOutgoing, verifyLoop } from './flow-graph.mts';
import { verifyPlaceholders } from './flow-placeholders.mts';
import { TRANSITION_OUTCOMES, type TransitionOutcome } from './flow-outcomes.mts';
import {
  BRANCH_OUTCOMES,
  type BranchOutcome,
  type FanOutTarget,
  type FlowBranch,
  type FlowFloor,
  type FlowLayer,
  type FlowStep,
  type FlowTemplate,
  FlowValidationError,
  GATE_KINDS,
  type GateKind,
  MERGE_STRATEGIES,
  type MergeStrategy,
  MODEL_ROLES,
  type ModelFloor,
  type ModelRole,
  type PartialGate,
  PROGRAM,
  resolveStaticScript,
  type StaticScriptId,
  STEP_ID,
  STEP_KINDS,
  STEP_ROLES,
  type StepLoop,
  type StepRole,
  type StepTransitions,
  extensionOf,
  STEP_SKILL,
  TEMPLATE_ID,
  type StepWhen,
  WHEN_ROLES,
  WRITE_ACCESS_MODES,
  type WriteAccess,
} from './flow-steps.mts';

const MAX_FLOW_STEPS = 128;
const MAX_PARALLEL_BRANCHES = 16;
const MAX_FANOUT_TARGETS = 16;
const MAX_PARALLEL_DEPTH = 4;
// The words a run step gives at most, each at most MAX_RUN_WORD characters, and the exit codes its exits name at most.
const MAX_RUN_WORDS = 64;
const MAX_RUN_WORD = 4096;
const MAX_EXITS = 16;

export type ValidateFlowOptions = {
  risk?: Risk | undefined;
  baseFloor?: FlowFloor | undefined;
  layer?: FlowLayer | undefined;
  watcherContext?: boolean | undefined;
  maxWorkers?: number | undefined;
  modelFloor?: ModelFloor | undefined;
};
const SINGLE_LINE = /^[^\r\n]+$/;
const MAX_STAGE = 40;
const SCRIPT_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate']);
const END_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate']);
const PARALLEL_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'build', 'review', 'recheck', 'securityReview', 'fix', 'gate']);
// A step of these roles checks or repairs a write, so no label may skip it.
const WHEN_FORBIDDEN_ROLES: ReadonlySet<StepRole> = new Set(['spec', 'review', 'recheck', 'securityReview', 'fix']);
const MAX_WHEN_LABELS = 20;
const WHEN_LABEL = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,100}$/u;
export const MERGE_CHECKPOINT_ROLES: ReadonlySet<StepRole> = new Set(['review', 'recheck', 'securityReview']);
const TOP_KEYS = new Set(['$schema', 'schemaVersion', 'id', 'name', 'description', 'entry', 'gates', 'followUps', 'noReviews', 'steps']);
const SKILL_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'modelRole', 'agent', 'model', 'effort', 'skill', 'text', 'reviewCommand', 'when', 'loop', 'transitions']);
const INSTRUCTION_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'modelRole', 'agent', 'model', 'effort', 'text', 'file', 'when', 'transitions']);
const SCRIPT_KEYS = new Set(['id', 'kind', 'writeAccess', 'role', 'script', 'args', 'run', 'exits', 'when', 'transitions']);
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

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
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

// A step's when, on a step that an unmet when may skip: one with an ok transition, which the run then takes, of no role that checks a write.
function validateWhen(raw: unknown, at: string, role: StepRole | undefined, transitions: StepTransitions): StepWhen | undefined {
  if (raw === undefined) return undefined;
  if (role !== undefined && WHEN_FORBIDDEN_ROLES.has(role)) throw new FlowValidationError(`${at}.when: a step with role=${role} always runs`);
  if (transitions.ok === undefined) throw new FlowValidationError(`${at}.when: the step needs an ok transition, which the run takes where it is skipped`);
  if (!isObject(raw)) throw new FlowValidationError(`${at}.when: must be an object`);
  rejectUnknownKeys(raw, new Set(['labels']), `${at}.when`);
  const labels = raw['labels'];
  if (!isObject(labels)) throw new FlowValidationError(`${at}.when.labels: must be an object`);
  rejectUnknownKeys(labels, new Set(['has', 'lacks']), `${at}.when.labels`);
  const list = (key: 'has' | 'lacks'): string[] | undefined => {
    const value = labels[key];
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length < 1 || value.length > MAX_WHEN_LABELS || !value.every((l): l is string => typeof l === 'string' && WHEN_LABEL.test(l) && l.trim() !== '')) {
      throw new FlowValidationError(`${at}.when.labels.${key}: must list 1 to ${MAX_WHEN_LABELS} labels of 1 to 100 characters`);
    }
    // shortcut: a template does not know a repository's own labels.risk prefix; read it here if templates with one appear.
    for (const [old, now] of Object.entries(OLD_RISKS)) if (value.some((l) => l.toLowerCase() === `cl:risk:${old}`)) throw new FlowValidationError(`${at}.when.labels.${key}: the risk label cl:risk:${old} is now cl:risk:${now}`);
    const unknown = value.find((l) => l.startsWith('@') && !(WHEN_ROLES as readonly string[]).includes(l.slice(1)));
    if (unknown !== undefined) throw new FlowValidationError(`${at}.when.labels.${key}: ${unknown} names no label role: one of ${WHEN_ROLES.map((r) => `@${r}`).join(', ')}`);
    return [...value];
  };
  const has = list('has'), lacks = list('lacks');
  if (has === undefined && lacks === undefined) throw new FlowValidationError(`${at}.when.labels: must name has or lacks`);
  return { labels: { ...(has === undefined ? {} : { has }), ...(lacks === undefined ? {} : { lacks }) } };
}

// A step's loop, on the review step a review loop starts at; its rounds, LOOP_ROUNDS where it names none.
function validateLoop(raw: unknown, at: string, role: StepRole | undefined, writeAccess: string): StepLoop | undefined {
  if (raw === undefined) return undefined;
  if (role !== 'review' || writeAccess !== 'read-only') throw new FlowValidationError(`${at}.loop: only a read-only step with role=review starts a review loop`);
  if (!isObject(raw)) throw new FlowValidationError(`${at}.loop: must be an object`);
  rejectUnknownKeys(raw, new Set(['rounds']), `${at}.loop`);
  const rounds = raw['rounds'] === undefined ? LOOP_ROUNDS : raw['rounds'], [min, max] = FLOW_RANGES.loopRounds;
  if (!isIntInRange(rounds, min, max)) throw new FlowValidationError(`${at}.loop.rounds: must be ${min}..${max}`);
  return { rounds };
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

function validateAggregateTransitions(raw: unknown, at: string, outcomes: readonly string[] = ['ok', 'fail']): StepTransitions {
  const transitions = validateTransitions(raw, at);
  for (const k of Object.keys(transitions)) {
    if (!outcomes.includes(k)) {
      throw new FlowValidationError(`${at}.transitions: aggregate step only supports ${outcomes.join(', ')} transitions, got ${k}`);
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
    if (typeof raw['skill'] !== 'string' || !STEP_SKILL.test(raw['skill'])) {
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

// A step with its stage, the name of the part of the flow it is shown in, which no run reads (runHashOf).
function validateStep(raw: unknown, idx: number, prefix: string, depth: number, stepBudget: { remaining: number }): FlowStep {
  const at = `${prefix}steps[${idx}]`;
  if (!isObject(raw)) throw new FlowValidationError(`${at}: must be an object`);
  const { stage, ...rest } = raw;
  const step = validateStepKind(rest, at, prefix, depth, stepBudget);
  if (stage === undefined) return step;
  if (depth > 0 || step.kind === 'end') throw new FlowValidationError(`${at}.stage: an end step and a step of a parallel branch take no stage`);
  if (typeof stage !== 'string' || stage.trim().length === 0 || codePointLength(stage) > MAX_STAGE || !SINGLE_LINE.test(stage)) {
    throw new FlowValidationError(`${at}.stage: must be one non-empty line of 1..${MAX_STAGE} characters`);
  }
  return { ...step, stage };
}

function validateStepKind(raw: Record<string, unknown>, at: string, prefix: string, depth: number, stepBudget: { remaining: number }): FlowStep {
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
      // A review records its verdict as its skill says, which an instruction step does not load.
      if (kind === 'instruction' && role !== undefined && FINDING_ROLES.includes(role)) {
        throw new FlowValidationError(`${at}.role: instruction steps cannot declare role=${role}: a review step names its skill`);
      }
      const { skill, text } = validateSkillAndText(raw, at);
      if (kind === 'skill' && skill === undefined) throw new FlowValidationError(`${at}.skill: required for a skill step`);
      const reviewCommand = raw['reviewCommand'];
      if (reviewCommand !== undefined && typeof reviewCommand !== 'boolean') throw new FlowValidationError(`${at}.reviewCommand: must be true or false`);
      if (reviewCommand !== undefined && role !== 'review' && role !== 'securityReview') throw new FlowValidationError(`${at}.reviewCommand: only a review or securityReview step takes it`);
      const file = kind === 'instruction' ? validateInstructionName(raw['file'], `${prefix}step ${id}: file`) : undefined;
      if (kind === 'instruction' && (text === undefined) === (file === undefined)) {
        throw new FlowValidationError(`${prefix}step ${id}: an instruction step takes exactly one of file and text`);
      }
      const runsOn = validateStepModel(raw, at);
      const transitions = validateTransitions(raw['transitions'], at);
      const when = validateWhen(raw['when'], at, role, transitions);
      const keys = { id, writeAccess: writeAccess as WriteAccess, ...(role !== undefined ? { role } : {}), ...runsOn, ...(when !== undefined ? { when } : {}), transitions };
      if (kind === 'skill') {
        const loop = validateLoop(raw['loop'], at, role, writeAccess);
        return { ...keys, kind, skill: skill!, ...(text !== undefined ? { text } : {}), ...(reviewCommand !== undefined ? { reviewCommand } : {}), ...(loop !== undefined ? { loop } : {}) };
      }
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
        const when = validateWhen(raw['when'], at, role, transitions);
        return { id, kind: 'script', writeAccess: writeAccess as WriteAccess, ...(role !== undefined ? { role } : {}), run, ...(exits !== undefined ? { exits } : {}), ...(when !== undefined ? { when } : {}), transitions };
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
      const when = validateWhen(raw['when'], at, role, transitions);
      return {
        id,
        kind: 'script',
        writeAccess,
        ...(role !== undefined ? { role } : {}),
        script: script as StaticScriptId,
        ...(args !== undefined ? { args } : {}),
        ...(when !== undefined ? { when } : {}),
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
      const outcomes: readonly string[] = depth > 0 ? BRANCH_OUTCOMES : TERMINAL_OUTCOMES;
      if (typeof outcome !== 'string' || !outcomes.includes(outcome)) {
        throw new FlowValidationError(`${at}.outcome: must be one of ${outcomes.join(', ')}`);
      }
      return {
        id,
        kind: 'end',
        writeAccess: 'read-only',
        ...(role !== undefined ? { role } : {}),
        outcome: outcome as BranchOutcome,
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
      const transitions = validateAggregateTransitions(raw['transitions'], at, ['ok', 'findings', 'fail']);
      if (branches.some((b) => b.steps.some((s) => s.kind === 'end' && s.outcome === 'findings')) !== (transitions.findings !== undefined)) {
        throw new FlowValidationError(`${at}.transitions: a findings transition and a branch's end step with outcome findings come together`);
      }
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
export function parseFlowTemplateStructure(raw: unknown): FlowTemplate {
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
    for (const [old, now] of Object.entries(OLD_RISKS)) if (raw['gates'][old] !== undefined) throw new FlowValidationError(`flow.gates.${old}: the risk class "${old}" is now "${now}"`);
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

  if (raw['noReviews'] !== undefined && raw['noReviews'] !== true) throw new FlowValidationError('flow.noReviews: must be true');
  const steps = parseStepGraph(raw['steps'], raw['entry'], 'flow.', 0, { remaining: MAX_FLOW_STEPS });
  verifyLoop(steps, 'flow.');

  return {
    ...(raw['$schema'] !== undefined ? { $schema: raw['$schema'] } : {}),
    schemaVersion: 1,
    id: raw['id'],
    name: raw['name'],
    description: raw['description'],
    entry: raw['entry'],
    ...(gates !== undefined ? { gates } : {}),
    ...(followUps !== undefined ? { followUps } : {}),
    ...(raw['noReviews'] === true ? { noReviews: true as const } : {}),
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
    if (opts.layer === 'user') verifyUnprefixed(template, 'user');
    if (opts.layer === 'extension') verifyExtensionTemplate(template);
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

// Whether a flow document is a chain and not a template, which takes no key chain.
export const isChain = (raw: unknown): boolean => isObject(raw) && Object.hasOwn(raw, 'chain');

// Checks a chain document's shape; a builtin/ id only in the builtin layer, and an extension ships no chain.
export function validateChain(raw: unknown, layer: FlowLayer): FlowChain {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new FlowValidationError('a flow chain must be an object');
  const c = raw as Record<string, unknown>;
  const extra = Object.keys(c).find((k) => !CHAIN_KEYS.includes(k));
  if (extra !== undefined) throw new FlowValidationError(`flow chain: ${JSON.stringify(extra)}: unknown key, expected one of ${CHAIN_KEYS.join(', ')}`);
  if (c['schemaVersion'] !== 1) throw new FlowValidationError('flow chain: schemaVersion must be 1');
  const { id, name, description, chain } = c;
  if (typeof id !== 'string' || !TEMPLATE_ID.test(id)) throw new FlowValidationError('flow chain: id must be a flow id, as builtin/full');
  if (id.startsWith('builtin/') !== (layer === 'builtin') || extensionOf(id) !== null) throw new FlowValidationError(`flow chain ${id}: a builtin chain's id starts with builtin/, any other's has no prefix`);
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

// Whether name is an instruction file's name a step may give.
export const isInstructionName = (name: string): boolean => name.length <= 255 && INSTRUCTION_FILE.test(name);
