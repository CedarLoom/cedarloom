// Runtime execution engine for flow templates with parallel branches, multi-agent fan-out, merge steps, and worker-limit accounting.
import { lstatSync, mkdtempSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, parse, sep } from 'node:path';
import {
  BRANCH_SUCCESS_OUTCOMES,
  FLOW,
  FLOW_RANGES,
  FlowAccessError,
  FlowValidationError,
  GATE_FIELDS,
  nextStep,
  RECHECKS,
  RISKS,
  TRANSITION_OUTCOMES,
  validateFlowTemplate,
  type AgentFlowStep,
  type FanOutFlowStep,
  type FanOutTarget,
  type FlowBranch,
  type FlowStep,
  type FlowTemplate,
  type Gate,
  type GateFlowStep,
  type MergeFlowStep,
  type MergeStrategy,
  type ParallelFlowStep,
  type Risk,
  type ScriptFlowStep,
  type StepRole,
  type TerminalOutcome,
  type TransitionOutcome,
  type ValidateFlowOptions,
  type WriteAccess,
} from './flow.mts';
import type { FlowPlan } from './flow-plan.mts';
import type { Agent } from '../providers/agent/contract.mts';

const TRANSITION_SET = new Set<string>(TRANSITION_OUTCOMES);
const FANOUT_TARGET_SUCCESS_OUTCOMES: ReadonlySet<TransitionOutcome> = new Set(['ok', 'approved', 'findings']);
const MERGE_PICK_SUCCESS_OUTCOMES: ReadonlySet<TransitionOutcome> = new Set(['ok', 'approved', 'findings']);
const MERGE_CHECKPOINT_ROLES: ReadonlySet<StepRole> = new Set(['review', 'recheck', 'securityReview']);
const MAX_SYMLINK_HOPS = 40;
const CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';

// Bounded concurrency pool counting every parallel branch and fan-out target against worker limits.
export class WorkerLimiter {
  readonly limit: number;
  private active = 0;
  private peak = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new FlowValidationError('maxWorkers must be a positive integer');
    }
    this.limit = limit;
  }

  get inFlight(): number {
    return this.active;
  }

  get peakActive(): number {
    return this.peak;
  }

  async acquire(): Promise<() => void> {
    if (this.active < this.limit && this.waiters.length === 0) {
      this.active++;
    } else {
      await new Promise<void>((resolveWait) => {
        this.waiters.push(resolveWait);
      });
    }
    if (this.active > this.peak) this.peak = this.active;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        // Transfer the active slot directly to the next FIFO waiter so no newcomer can slip past the limit.
        next();
      } else {
        this.active--;
      }
    };
  }
}

export type StepOutcome = {
  outcome: TransitionOutcome;
  output?: unknown;
};

export type MergeOutcome = StepOutcome & {
  selectedIndex?: number | undefined;
};

export type LeafFlowStep = AgentFlowStep | ScriptFlowStep | GateFlowStep;

export type StepRunContext = {
  step: LeafFlowStep;
  branchId: string | null;
  writeAccess: WriteAccess;
};

export type FanOutTargetContext = {
  step: FanOutFlowStep;
  branchId: string | null;
  target: FanOutTarget;
  index: number;
  workspace: string;
  writeAccess: WriteAccess;
};

export type FanOutTargetResult = {
  index: number;
  agent: Agent;
  model: string;
  effort?: string | undefined;
  workspace: string;
  status: 'ok' | 'fail';
  outcome: TransitionOutcome;
  output?: unknown;
  error?: string | undefined;
};

export type MergeRunContext = {
  step: MergeFlowStep;
  fromStep: FanOutFlowStep;
  strategy: MergeStrategy;
  results: readonly FanOutTargetResult[];
  writeAccess: WriteAccess;
};

export type BranchRunResult = {
  branchId: string;
  status: 'ok' | 'fail';
  terminalStepId: string | null;
  terminalOutcome: TerminalOutcome | null;
  stepsExecuted: string[];
  error?: string | undefined;
};

export type FlowStepTrace = {
  stepId: string;
  kind: FlowStep['kind'];
  outcome?: TransitionOutcome | TerminalOutcome | undefined;
  output?: unknown;
  branches?: BranchRunResult[] | undefined;
  fanOutResults?: FanOutTargetResult[] | undefined;
  selectedIndex?: number | undefined;
};

export type FlowExecutionResult = {
  templateId: string;
  terminalStepId: string;
  terminalOutcome: TerminalOutcome;
  stepsExecuted: string[];
  trace: FlowStepTrace[];
  outputs: ReadonlyMap<string, unknown>;
  limiter: WorkerLimiter;
};

export type ExecuteFlowOptions = {
  validate?: ValidateFlowOptions | undefined;
  maxWorkers?: number | undefined;
  limiter?: WorkerLimiter | undefined;
  workspaceRoot?: string | undefined;
  createWorkspace?: ((step: FanOutFlowStep, target: FanOutTarget, index: number, branchId: string | null) => string | Promise<string>) | undefined;
  cleanupWorkspace?: ((workspace: string) => void | Promise<void>) | undefined;
  runStep: (ctx: StepRunContext) => StepOutcome | Promise<StepOutcome>;
  runFanOutTarget?: ((ctx: FanOutTargetContext) => StepOutcome | Promise<StepOutcome>) | undefined;
  runMerge?: ((ctx: MergeRunContext) => MergeOutcome | Promise<MergeOutcome>) | undefined;
};

function assertStepOutcome(stepId: string, raw: unknown): StepOutcome {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new FlowValidationError(`step ${stepId}: handler must return an outcome object`);
  }
  const rec = raw as Record<string, unknown>;
  const outcome = rec['outcome'];
  if (typeof outcome !== 'string' || !TRANSITION_SET.has(outcome)) {
    throw new FlowValidationError(`step ${stepId}: invalid transition outcome ${String(outcome)}`);
  }
  return { outcome: outcome as TransitionOutcome, output: rec['output'] };
}

function assertMergeOutcome(stepId: string, raw: unknown): MergeOutcome {
  const base = assertStepOutcome(stepId, raw);
  const selectedIndex = (raw as Record<string, unknown>)['selectedIndex'];
  if (selectedIndex !== undefined && typeof selectedIndex !== 'number') {
    throw new FlowValidationError(`step ${stepId}: selectedIndex must be an integer`);
  }
  return { ...base, ...(selectedIndex !== undefined ? { selectedIndex } : {}) };
}

function splitPathSegments(p: string): { root: string; segments: string[] } {
  const parsed = parse(p);
  const rest = p.slice(parsed.root.length);
  const segments = rest.split(/[\\/]+/).filter((s) => s.length > 0);
  return { root: parsed.root, segments };
}

// Canonicalizes a workspace path in true left-to-right filesystem order: follows every existing or dangling symlink
// before collapsing `..` segments, preserves OS canonical casing via realpathSync.native, and rejects symlink loops.
function canonicalWorkspacePath(raw: unknown, stepId: string, index: number): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new FlowValidationError(`step ${stepId}: fanOut target ${index} workspace must be a non-empty path`);
  }
  let curRoot: string;
  let resolvedSegs: string[];
  const queue: string[] = [];

  if (isAbsolute(raw)) {
    const { root, segments } = splitPathSegments(raw);
    curRoot = root;
    resolvedSegs = [];
    queue.push(...segments);
  } else {
    const cwd = realpathSync.native(process.cwd());
    const { root, segments: cwdSegs } = splitPathSegments(cwd);
    const { segments: relSegs } = splitPathSegments(raw);
    curRoot = root;
    resolvedSegs = [...cwdSegs];
    queue.push(...relSegs);
  }

  let hops = 0;
  let missingPrefix = false;
  while (queue.length > 0) {
    const seg = queue.shift()!;
    if (seg === '.') continue;
    if (seg === '..') {
      if (resolvedSegs.length > 0) resolvedSegs.pop();
      if (missingPrefix) {
        // Re-check whether the popped parent exists on disk.
        const parentPath = resolvedSegs.length > 0 ? join(curRoot, ...resolvedSegs) : curRoot;
        try {
          lstatSync(parentPath);
          missingPrefix = false;
        } catch {
          /* still missing */
        }
      }
      continue;
    }
    resolvedSegs.push(seg);
    if (missingPrefix) continue;
    const candidate = join(curRoot, ...resolvedSegs);
    try {
      const st = lstatSync(candidate);
      if (st.isSymbolicLink()) {
        hops++;
        if (hops > MAX_SYMLINK_HOPS) {
          throw new FlowValidationError(`step ${stepId}: fanOut target ${index} workspace symlink loop`);
        }
        const linkTarget = readlinkSync(candidate);
        if (isAbsolute(linkTarget)) {
          const { root, segments } = splitPathSegments(linkTarget);
          curRoot = root;
          resolvedSegs = [];
          queue.unshift(...segments);
        } else {
          resolvedSegs.pop();
          const { segments } = splitPathSegments(linkTarget);
          queue.unshift(...segments);
        }
        continue;
      }
      const nativePath = realpathSync.native(candidate);
      const { root, segments } = splitPathSegments(nativePath);
      curRoot = root;
      resolvedSegs = segments;
    } catch (e) {
      if (e instanceof FlowValidationError) throw e;
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ELOOP') {
        throw new FlowValidationError(`step ${stepId}: fanOut target ${index} workspace symlink loop`);
      }
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        missingPrefix = true;
        continue;
      }
      throw e;
    }
  }
  return resolvedSegs.length > 0 ? join(curRoot, ...resolvedSegs) : curRoot;
}

function workspaceComparisonKey(canonicalPath: string): string {
  if (process.platform === 'darwin') return canonicalPath.normalize('NFD').toLowerCase();
  if (CASE_INSENSITIVE_FS) return canonicalPath.toLowerCase();
  return canonicalPath;
}

function pathsOverlap(a: string, b: string): boolean {
  const ka = workspaceComparisonKey(a);
  const kb = workspaceComparisonKey(b);
  if (ka === kb) return true;
  const aPrefix = ka.endsWith(sep) ? ka : `${ka}${sep}`;
  const bPrefix = kb.endsWith(sep) ? kb : `${kb}${sep}`;
  return ka.startsWith(bPrefix) || kb.startsWith(aPrefix);
}

function defaultCreateWorkspace(step: FanOutFlowStep, index: number, root?: string): string {
  const base = root ?? tmpdir();
  const dir = mkdtempSync(join(base, `cedarloom-fanout-${step.id}-${index}-`));
  return realpathSync.native(dir);
}

type RunResources = {
  readonly usedWorkspaces: Set<string>;
  readonly createdWorkspaces: string[];
  readonly customWorkspaces: string[];
};

type GraphRunOutput = {
  terminalStepId: string;
  terminalOutcome: TerminalOutcome;
  stepsExecuted: string[];
  trace: FlowStepTrace[];
  outputs: Map<string, unknown>;
};

async function runGraph(
  graph: { entry: string; steps: readonly FlowStep[] },
  branchId: string | null,
  limiter: WorkerLimiter,
  holdSlot: boolean,
  opts: ExecuteFlowOptions,
  resources: RunResources,
): Promise<GraphRunOutput> {
  const byId = new Map(graph.steps.map((s) => [s.id, s]));
  const fanOutByStep = new Map<string, { step: FanOutFlowStep; results: FanOutTargetResult[] }>();
  const stepsExecuted: string[] = [];
  const trace: FlowStepTrace[] = [];
  const outputs = new Map<string, unknown>();

  let releaseHeld: (() => void) | null = holdSlot ? await limiter.acquire() : null;
  const releaseIfHeld = () => {
    if (releaseHeld) {
      const fn = releaseHeld;
      releaseHeld = null;
      fn();
    }
  };
  const reacquireIfNeeded = async () => {
    if (holdSlot && !releaseHeld) {
      releaseHeld = await limiter.acquire();
    }
  };

  try {
    let cur = byId.get(graph.entry);
    if (!cur) throw new FlowValidationError(`unknown entry step: ${graph.entry}`);

    for (;;) {
      stepsExecuted.push(cur.id);
      if (cur.kind === 'terminal') {
        trace.push({ stepId: cur.id, kind: 'terminal', outcome: cur.outcome });
        return {
          terminalStepId: cur.id,
          terminalOutcome: cur.outcome,
          stepsExecuted,
          trace,
          outputs,
        };
      }

      let outcome: TransitionOutcome;
      if (cur.kind === 'parallel') {
        // Release the enclosing branch slot before spawning child branches so nested parallel never deadlocks the limiter.
        releaseIfHeld();
        const branches = await runParallelBranches(cur, limiter, opts, resources);
        const allOk = branches.every((b) => b.status === 'ok');
        outcome = allOk ? 'ok' : 'fail';
        outputs.set(cur.id, branches);
        trace.push({ stepId: cur.id, kind: 'parallel', outcome, branches });
        await reacquireIfNeeded();
      } else if (cur.kind === 'fanOut') {
        releaseIfHeld();
        const fanOutResults = await runFanOutTargets(cur, branchId, limiter, opts, resources);
        fanOutByStep.set(cur.id, { step: cur, results: fanOutResults });
        const anySucceeded = fanOutResults.some((r) => r.status === 'ok');
        outcome = anySucceeded ? 'ok' : 'fail';
        outputs.set(cur.id, fanOutResults);
        trace.push({ stepId: cur.id, kind: 'fanOut', outcome, fanOutResults });
        await reacquireIfNeeded();
      } else if (cur.kind === 'merge') {
        if (!opts.runMerge) {
          throw new FlowValidationError(`step ${cur.id}: runMerge handler is required to execute merge steps`);
        }
        const entry = fanOutByStep.get(cur.from);
        if (!entry) {
          throw new FlowValidationError(`step ${cur.id}: missing fanOut results for ${cur.from}`);
        }
        if (cur.role !== undefined && MERGE_CHECKPOINT_ROLES.has(cur.role) && !entry.results.some((r) => r.status === 'ok')) {
          throw new FlowValidationError(`step ${cur.id}: checkpoint merge requires at least one successful target from ${cur.from}`);
        }
        const releaseMerge = holdSlot ? null : await limiter.acquire();
        let rawRes: unknown;
        try {
          rawRes = await opts.runMerge({
            step: cur,
            fromStep: entry.step,
            strategy: cur.strategy,
            results: entry.results,
            writeAccess: cur.writeAccess,
          });
        } finally {
          if (releaseMerge) releaseMerge();
        }
        const res = assertMergeOutcome(cur.id, rawRes);
        outcome = res.outcome;
        if (cur.strategy === 'combine') {
          if (res.selectedIndex !== undefined) {
            throw new FlowValidationError(`step ${cur.id}: combine merge must not set selectedIndex`);
          }
        } else {
          const requiresWinner = MERGE_PICK_SUCCESS_OUTCOMES.has(outcome);
          if (requiresWinner && res.selectedIndex === undefined) {
            throw new FlowValidationError(`step ${cur.id}: pick merge must return a selectedIndex on ${outcome}`);
          }
          if (res.selectedIndex !== undefined) {
            if (!Number.isSafeInteger(res.selectedIndex) || res.selectedIndex < 0 || res.selectedIndex >= entry.results.length) {
              throw new FlowValidationError(`step ${cur.id}: selectedIndex ${String(res.selectedIndex)} out of range 0..${entry.results.length - 1}`);
            }
            if (requiresWinner && entry.results[res.selectedIndex]!.status !== 'ok') {
              throw new FlowValidationError(`step ${cur.id}: pick merge cannot select failed target ${res.selectedIndex}`);
            }
          }
        }
        outputs.set(cur.id, res.output);
        trace.push({
          stepId: cur.id,
          kind: 'merge',
          outcome,
          output: res.output,
          ...(res.selectedIndex !== undefined ? { selectedIndex: res.selectedIndex } : {}),
        });
      } else {
        const releaseLeaf = holdSlot || cur.kind !== 'agent' ? null : await limiter.acquire();
        let rawRes: unknown;
        try {
          rawRes = await opts.runStep({ step: cur, branchId, writeAccess: cur.writeAccess });
        } finally {
          if (releaseLeaf) releaseLeaf();
        }
        const res = assertStepOutcome(cur.id, rawRes);
        outcome = res.outcome;
        outputs.set(cur.id, res.output);
        trace.push({ stepId: cur.id, kind: cur.kind, outcome, output: res.output });
      }

      cur = nextStep({ steps: [...graph.steps] }, cur.id, outcome);
    }
  } finally {
    releaseIfHeld();
  }
}

async function runParallelBranches(
  step: ParallelFlowStep,
  limiter: WorkerLimiter,
  opts: ExecuteFlowOptions,
  resources: RunResources,
): Promise<BranchRunResult[]> {
  const settled = await Promise.allSettled(
    step.branches.map(async (branch: FlowBranch): Promise<BranchRunResult> => {
      const out = await runGraph(branch, branch.id, limiter, true, opts, resources);
      const ok = BRANCH_SUCCESS_OUTCOMES.has(out.terminalOutcome);
      return {
        branchId: branch.id,
        status: ok ? 'ok' : 'fail',
        terminalStepId: out.terminalStepId,
        terminalOutcome: out.terminalOutcome,
        stepsExecuted: out.stepsExecuted,
      };
    }),
  );

  // Contract/validation/access errors always fail closed rather than collapsing into soft branch failures.
  for (const entry of settled) {
    if (entry.status === 'rejected' && (entry.reason instanceof FlowValidationError || entry.reason instanceof FlowAccessError)) {
      throw entry.reason;
    }
  }

  return settled.map((entry, idx) => {
    const branch = step.branches[idx]!;
    if (entry.status === 'fulfilled') return entry.value;
    return {
      branchId: branch.id,
      status: 'fail',
      terminalStepId: null,
      terminalOutcome: null,
      stepsExecuted: [],
      error: entry.reason instanceof Error ? entry.reason.message : String(entry.reason),
    };
  });
}

async function runFanOutTargets(
  step: FanOutFlowStep,
  branchId: string | null,
  limiter: WorkerLimiter,
  opts: ExecuteFlowOptions,
  resources: RunResources,
): Promise<FanOutTargetResult[]> {
  if (!opts.runFanOutTarget) {
    throw new FlowValidationError(`step ${step.id}: runFanOutTarget handler is required to execute fanOut steps`);
  }
  const runTarget = opts.runFanOutTarget;

  // Allocate and verify a distinct, non-overlapping canonical workspace per target across the entire run.
  const workspaces: string[] = [];
  for (let i = 0; i < step.targets.length; i++) {
    const target = step.targets[i]!;
    let ws: string;
    const isCustom = opts.createWorkspace !== undefined;
    if (opts.createWorkspace) {
      ws = await opts.createWorkspace(step, target, i, branchId);
    } else {
      ws = defaultCreateWorkspace(step, i, opts.workspaceRoot);
    }
    const canonical = canonicalWorkspacePath(ws, step.id, i);
    for (const existing of resources.usedWorkspaces) {
      if (pathsOverlap(canonical, existing)) {
        if (!isCustom) {
          try { rmSync(canonical, { recursive: true, force: true }); } catch { /* best-effort */ }
        }
        throw new FlowValidationError(`step ${step.id}: fanOut target ${i} must run in its own isolated workspace`);
      }
    }
    resources.usedWorkspaces.add(canonical);
    if (isCustom) resources.customWorkspaces.push(ws);
    else resources.createdWorkspaces.push(canonical);
    workspaces.push(canonical);
  }

  const settled = await Promise.allSettled(
    step.targets.map(async (target, index): Promise<FanOutTargetResult> => {
      const workspace = workspaces[index]!;
      const release = await limiter.acquire();
      try {
        const rawRes = await runTarget({
          step,
          branchId,
          target,
          index,
          workspace,
          writeAccess: step.writeAccess,
        });
        const res = assertStepOutcome(step.id, rawRes);
        const ok = FANOUT_TARGET_SUCCESS_OUTCOMES.has(res.outcome);
        return {
          index,
          agent: target.agent,
          model: target.model,
          ...(target.effort !== undefined ? { effort: target.effort } : {}),
          workspace,
          status: ok ? 'ok' : 'fail',
          outcome: res.outcome,
          output: res.output,
        };
      } finally {
        release();
      }
    }),
  );

  for (const entry of settled) {
    if (entry.status === 'rejected' && (entry.reason instanceof FlowValidationError || entry.reason instanceof FlowAccessError)) {
      throw entry.reason;
    }
  }

  return settled.map((entry, index) => {
    const target = step.targets[index]!;
    const workspace = workspaces[index]!;
    if (entry.status === 'fulfilled') return entry.value;
    return {
      index,
      agent: target.agent,
      model: target.model,
      ...(target.effort !== undefined ? { effort: target.effort } : {}),
      workspace,
      status: 'fail',
      outcome: 'fail',
      error: entry.reason instanceof Error ? entry.reason.message : String(entry.reason),
    };
  });
}

function isCompiledFlowPlan(raw: unknown): raw is FlowPlan {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
  const o = raw as Record<string, unknown>;
  return o['schemaVersion'] === undefined
    && typeof o['template'] === 'string'
    && typeof o['planHash'] === 'string'
    && typeof o['risk'] === 'string'
    && (RISKS as readonly string[]).includes(o['risk'])
    && typeof o['gate'] === 'object'
    && o['gate'] !== null
    && !Array.isArray(o['gate'])
    && typeof o['entry'] === 'string'
    && Array.isArray(o['steps']);
}

function validatePlanGate(raw: unknown): Gate {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new FlowValidationError('plan.gate: must be an object');
  }
  const g = raw as Record<string, unknown>;
  for (const k of Object.keys(g)) {
    if (!(GATE_FIELDS as readonly string[]).includes(k)) {
      throw new FlowValidationError(`plan.gate: unknown key ${k}`);
    }
  }
  const review = g['review'];
  if (typeof review !== 'number' || !Number.isSafeInteger(review) || review < FLOW_RANGES.review[0] || review > FLOW_RANGES.review[1]) {
    throw new FlowValidationError(`plan.gate.review: must be ${FLOW_RANGES.review[0]} or ${FLOW_RANGES.review[1]}`);
  }
  const fixRounds = g['fixRounds'];
  if (typeof fixRounds !== 'number' || !Number.isSafeInteger(fixRounds) || fixRounds < FLOW_RANGES.fixRounds[0] || fixRounds > FLOW_RANGES.fixRounds[1]) {
    throw new FlowValidationError(`plan.gate.fixRounds: must be ${FLOW_RANGES.fixRounds[0]}..${FLOW_RANGES.fixRounds[1]}`);
  }
  const recheck = g['recheck'];
  if (typeof recheck !== 'string' || !(RECHECKS as readonly string[]).includes(recheck)) {
    throw new FlowValidationError(`plan.gate.recheck: must be one of ${RECHECKS.join(', ')}`);
  }
  const spec = g['spec'];
  if (typeof spec !== 'boolean') throw new FlowValidationError('plan.gate.spec: must be boolean');
  const securityReview = g['securityReview'];
  if (typeof securityReview !== 'boolean') throw new FlowValidationError('plan.gate.securityReview: must be boolean');
  return { review, fixRounds, recheck: recheck as Gate['recheck'], spec, securityReview };
}

function validateExecutableInput(rawTemplate: unknown, validate?: ValidateFlowOptions): FlowTemplate {
  if (!isCompiledFlowPlan(rawTemplate)) {
    return validateFlowTemplate(rawTemplate, validate);
  }
  const plan = rawTemplate;
  const risk: Risk = plan.risk;
  if (validate?.risk !== undefined && validate.risk !== risk) {
    throw new FlowValidationError(`plan.risk (${risk}) does not match validate.risk (${validate.risk})`);
  }
  const gate = validatePlanGate(plan.gate);
  const followUps = plan.followUps;
  if (typeof followUps !== 'number' || !Number.isSafeInteger(followUps) || followUps < FLOW_RANGES.followUps[0] || followUps > FLOW_RANGES.followUps[1]) {
    throw new FlowValidationError(`plan.followUps: must be ${FLOW_RANGES.followUps[0]}..${FLOW_RANGES.followUps[1]}`);
  }
  const compiled: FlowTemplate = {
    schemaVersion: 1,
    id: plan.template,
    name: plan.template,
    description: `Compiled ${plan.template} (${risk})`,
    entry: plan.entry,
    gates: { [risk]: gate },
    followUps,
    steps: plan.steps,
  };
  if (validate?.baseFloor !== undefined) {
    const floorGate = validate.baseFloor.gates[risk];
    const normalizedFloorGate: Gate = floorGate.review === 0
      ? { ...floorGate, fixRounds: 0, recheck: 'never', securityReview: false }
      : floorGate;
    const baseFloor = {
      followUps: validate.baseFloor.followUps,
      gates: { ...validate.baseFloor.gates, [risk]: normalizedFloorGate },
    };
    return validateFlowTemplate(compiled, { ...validate, risk, baseFloor });
  }
  const layer = validate?.layer ?? (plan.template.startsWith('builtin/') ? 'builtin' : 'user');
  const baseFloor = {
    followUps,
    gates: { ...FLOW.gates, [risk]: gate },
  };
  return validateFlowTemplate(compiled, { ...validate, layer, risk, baseFloor });
}

// Executes a validated flow template or compiled FlowPlan from entry to a terminal step, supporting parallel groups,
// fanOut workspaces, merge steps, and bounded worker concurrency.
export async function executeFlow(rawTemplate: unknown, opts: ExecuteFlowOptions): Promise<FlowExecutionResult> {
  if (opts.limiter !== undefined && opts.maxWorkers !== undefined) {
    throw new FlowValidationError('specify either limiter or maxWorkers, not both');
  }
  const template = validateExecutableInput(rawTemplate, opts.validate);
  const limiter = opts.limiter ?? new WorkerLimiter(opts.maxWorkers ?? 16);
  const resources: RunResources = {
    usedWorkspaces: new Set<string>(),
    createdWorkspaces: [],
    customWorkspaces: [],
  };

  try {
    const out = await runGraph(template, null, limiter, false, opts, resources);
    return {
      templateId: template.id,
      terminalStepId: out.terminalStepId,
      terminalOutcome: out.terminalOutcome,
      stepsExecuted: out.stepsExecuted,
      trace: out.trace,
      outputs: out.outputs,
      limiter,
    };
  } finally {
    for (const ws of resources.createdWorkspaces) {
      try {
        rmSync(ws, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup of temp fanOut workspace */
      }
    }
    if (opts.cleanupWorkspace) {
      const cleanup = opts.cleanupWorkspace;
      await Promise.allSettled(resources.customWorkspaces.map(async (ws) => cleanup(ws)));
    }
  }
}
