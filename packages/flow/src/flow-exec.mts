// Runtime execution engine for flow templates with parallel branches, multi-agent fan-out, merge steps, and worker-limit accounting.
// executeFlow runs a template from entry to an end step in one call. advanceFlow runs a compiled plan as far as it can: a handler
// that answers STEP_PENDING stops its branch there, and a later call, given the steps completed before (onComplete hands each over
// as it ends), replays them without running them again and calls the waiting handlers anew.
import { lstatSync, mkdtempSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, parse, sep } from 'node:path';
import type { TerminalOutcome } from '@cedarloom/contracts/trigger-events';
import {
  BRANCH_SUCCESS_OUTCOMES,
  canReachInclusive,
  effectiveGateFor,
  FLOW,
  FlowAccessError,
  FlowValidationError,
  isAgentStep,
  loopOf,
  loopRounds,
  nextStep,
  TRANSITION_OUTCOMES,
  templateAt,
  validateFlowTemplate,
  type AgentFlowStep,
  type BranchOutcome,
  type FanOutFlowStep,
  type FanOutTarget,
  type FlowBranch,
  type FlowStep,
  type GateFlowStep,
  type MergeFlowStep,
  type MergeStrategy,
  type ParallelFlowStep,
  type ScriptFlowStep,
  type StepRole,
  type TransitionOutcome,
  type ValidateFlowOptions,
  type WriteAccess,
} from '@cedarloom/config/flow';
import { diskFold } from '@cedarloom/shared/fold';
import type { Agent } from '@cedarloom/hosts/registry';
import type { FlowPlan } from './flow-plan.mts';
import { WorkerLimiter } from './worker-limiter.mts';

const TRANSITION_SET = new Set<string>(TRANSITION_OUTCOMES);
const FANOUT_TARGET_SUCCESS_OUTCOMES: ReadonlySet<TransitionOutcome> = new Set(['ok', 'approved', 'findings']);
const MERGE_PICK_SUCCESS_OUTCOMES: ReadonlySet<TransitionOutcome> = new Set(['ok', 'approved', 'findings']);
const MERGE_CHECKPOINT_ROLES: ReadonlySet<StepRole> = new Set(['review', 'recheck', 'securityReview']);
const MAX_SYMLINK_HOPS = 40;

type StepOutcome = {
  outcome: TransitionOutcome;
  output?: unknown;
};

type MergeOutcome = StepOutcome & {
  selectedIndex?: number | undefined;
};

// A handler's answer that its step waits on something outside the process, such as a job or an owner's gate: advanceFlow stops the
// step's branch there and calls the handler again on its next call; executeFlow refuses it.
export const STEP_PENDING: unique symbol = Symbol('cedarloom.flow.stepPending');
type Pending = typeof STEP_PENDING;

// Where a handler's step ran: branchPath names the parallel branches it ran in, outermost first, each "<parallel step>:<branch>";
// target, a fanOut target's index.
type WaitingStep = { step: string; branchPath: string[]; target?: number | undefined };
// A step a handler ended, as onComplete gives it and advanceFlow's completed takes it back, in the order the steps ended. A handler
// that threw gives error, which a replay throws again, so a branch fails as it did. round: the review loop's it ran in.
export type CompletedStep = WaitingStep & { round?: number | undefined } & ({ outcome: TransitionOutcome; output?: unknown; selectedIndex?: number | undefined } | { error: string });

export type LeafFlowStep = AgentFlowStep | ScriptFlowStep | GateFlowStep;

// occurrence: 1 the first time the run reaches the step at its branchPath (and target), 2 the next time a loop brings it back, so a
// waiting handler finds the job it started for this occurrence.
type StepRunContext = {
  step: LeafFlowStep;
  branchId: string | null;
  branchPath: readonly string[];
  occurrence: number;
  writeAccess: WriteAccess;
};

type FanOutTargetContext = {
  step: FanOutFlowStep;
  branchId: string | null;
  branchPath: readonly string[];
  occurrence: number;
  target: FanOutTarget;
  index: number;
  workspace: string;
  writeAccess: WriteAccess;
};

type FanOutTargetResult = {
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
  branchPath: readonly string[];
  occurrence: number;
  fromStep: FanOutFlowStep;
  strategy: MergeStrategy;
  results: readonly FanOutTargetResult[];
  writeAccess: WriteAccess;
};

type BranchRunResult = {
  branchId: string;
  status: 'ok' | 'findings' | 'fail';
  terminalStepId: string | null;
  terminalOutcome: BranchOutcome | null;
  stepsExecuted: string[];
  error?: string | undefined;
};

type FlowStepTrace = {
  stepId: string;
  kind: FlowStep['kind'];
  outcome?: TransitionOutcome | BranchOutcome | undefined;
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
  // occurrence: as in FanOutTargetContext, so a fanOut a loop reaches again gets workspaces of its own.
  createWorkspace?: ((step: FanOutFlowStep, target: FanOutTarget, index: number, branchId: string | null, occurrence: number) => string | Promise<string>) | undefined;
  cleanupWorkspace?: ((workspace: string) => void | Promise<void>) | undefined;
  runStep: (ctx: StepRunContext) => StepOutcome | Promise<StepOutcome>;
  runFanOutTarget?: ((ctx: FanOutTargetContext) => StepOutcome | Promise<StepOutcome>) | undefined;
  runMerge?: ((ctx: MergeRunContext) => MergeOutcome | Promise<MergeOutcome>) | undefined;
};

type Answer<T> = T | Pending | Promise<T | Pending>;

// advanceFlow's options: the handlers may answer STEP_PENDING. completed: the steps onComplete gave on earlier calls for this run.
// entry: the step to start at instead of the plan's, with the plan's fix rounds. createWorkspace must give a fanOut target the same
// workspace for the same occurrence on each call. cleanupWorkspace runs once the run is done; after a call that throws, the run's
// workspaces are the caller's to remove.
export type AdvanceFlowOptions = {
  maxWorkers?: number | undefined;
  limiter?: WorkerLimiter | undefined;
  createWorkspace?: ExecuteFlowOptions['createWorkspace'];
  cleanupWorkspace?: ExecuteFlowOptions['cleanupWorkspace'];
  runStep: (ctx: StepRunContext) => Answer<StepOutcome>;
  runFanOutTarget?: ((ctx: FanOutTargetContext) => Answer<StepOutcome>) | undefined;
  runMerge?: ((ctx: MergeRunContext) => Answer<MergeOutcome>) | undefined;
  completed?: readonly CompletedStep[] | undefined;
  entry?: string | undefined;
  // Records a step as it ends, before the run goes on: a step it has not recorded runs again on the next call.
  onComplete: (step: CompletedStep) => void | Promise<void>;
};

export type AdvanceResult = { status: 'waiting'; waitingSteps: WaitingStep[] } | ({ status: 'done' } & FlowExecutionResult);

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

// A merge's answer, checked against the results of its fanOut.
function checkMerge(step: MergeFlowStep, results: readonly FanOutTargetResult[], raw: unknown): MergeOutcome {
  const res = assertMergeOutcome(step.id, raw);
  if (step.strategy === 'combine') {
    if (res.selectedIndex !== undefined) {
      throw new FlowValidationError(`step ${step.id}: combine merge must not set selectedIndex`);
    }
    return res;
  }
  const requiresWinner = MERGE_PICK_SUCCESS_OUTCOMES.has(res.outcome);
  if (requiresWinner && res.selectedIndex === undefined) {
    throw new FlowValidationError(`step ${step.id}: pick merge must return a selectedIndex on ${res.outcome}`);
  }
  if (res.selectedIndex !== undefined) {
    if (!Number.isSafeInteger(res.selectedIndex) || res.selectedIndex < 0 || res.selectedIndex >= results.length) {
      throw new FlowValidationError(`step ${step.id}: selectedIndex ${String(res.selectedIndex)} out of range 0..${results.length - 1}`);
    }
    if (requiresWinner && results[res.selectedIndex]!.status !== 'ok') {
      throw new FlowValidationError(`step ${step.id}: pick merge cannot select failed target ${res.selectedIndex}`);
    }
  }
  return res;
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

function pathsOverlap(a: string, b: string): boolean {
  const ka = diskFold(a);
  const kb = diskFold(b);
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
  // The fix rounds of the run's gate, and those it leaves: a fix step past them, or in the last round of its loop, ends the run escalated.
  readonly fixRounds: number;
  fixRoundsLeft: number;
  readonly usedWorkspaces: Set<string>;
  readonly createdWorkspaces: string[];
  readonly customWorkspaces: string[];
};

// A failure of onComplete: the run cannot record a step, so it stops, never a branch's soft failure.
class RecordError extends Error {}

// Errors that end the run rather than fail a branch or target.
const fatal = (e: unknown) => e instanceof FlowValidationError || e instanceof FlowAccessError || e instanceof RecordError;

// One call's walk of a run: its handlers and resources, and for advanceFlow the replay of earlier steps and the steps that wait.
type Walk = {
  readonly opts: {
    runStep: (ctx: StepRunContext) => unknown;
    runFanOutTarget?: ((ctx: FanOutTargetContext) => unknown) | undefined;
    runMerge?: ((ctx: MergeRunContext) => unknown) | undefined;
    createWorkspace?: ExecuteFlowOptions['createWorkspace'];
    workspaceRoot?: string | undefined;
  };
  readonly limiter: WorkerLimiter;
  readonly resources: RunResources;
  readonly resumable: boolean;
  // The completed steps by place (key), in the order of their occurrences, and how many occurrences of each place the walk reached.
  readonly replay: Map<string, CompletedStep[]>;
  readonly reached: Map<string, number>;
  readonly waiting: WaitingStep[];
  readonly onComplete?: ((step: CompletedStep) => void | Promise<void>) | undefined;
};

const placeKey = (at: WaitingStep) => JSON.stringify([at.branchPath, at.step, at.target ?? null]);

async function record(walk: Walk, step: CompletedStep): Promise<void> {
  if (!walk.onComplete) return;
  try {
    await walk.onComplete(step);
  } catch (e) {
    throw new RecordError(`step ${step.step}: cannot record its end: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// The next occurrence of the step at a place: its number, and its answer from an earlier call when there is one.
function reach(walk: Walk, at: WaitingStep): { occurrence: number; replayed: CompletedStep | undefined } {
  const key = placeKey(at);
  const occurrence = (walk.reached.get(key) ?? 0) + 1;
  walk.reached.set(key, occurrence);
  return { occurrence, replayed: walk.replay.get(key)?.[occurrence - 1] };
}

// The round of the review loop that a step ended in the next time the walk reaches it, undefined where it has not.
const nextRoundOf = (walk: Walk, step: string, branchPath: readonly string[], key = placeKey({ step, branchPath: [...branchPath] })) => walk.replay.get(key)?.[walk.reached.get(key) ?? 0]?.round;

// The answer of one occurrence of a handler's step: replayed, else the handler's, checked and recorded; null while it waits. A replayed
// or recorded throw throws again.
async function answer<T extends StepOutcome>(walk: Walk, at: WaitingStep, replayed: CompletedStep | undefined, call: () => Promise<unknown>, check: (raw: unknown) => T): Promise<T | null> {
  if (replayed) {
    if ('error' in replayed) throw new Error(replayed.error);
    return check(replayed);
  }
  let raw: unknown;
  try {
    raw = await call();
  } catch (e) {
    if (!fatal(e)) await record(walk, { ...at, error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
  if (raw === STEP_PENDING) {
    if (!walk.resumable) throw new FlowValidationError(`step ${at.step}: a handler may answer STEP_PENDING only under advanceFlow`);
    walk.waiting.push(at);
    return null;
  }
  const res = check(raw);
  await record(walk, { ...at, outcome: res.outcome, output: res.output, ...('selectedIndex' in res && res.selectedIndex !== undefined ? { selectedIndex: res.selectedIndex as number } : {}) });
  return res;
}

type GraphRunOutput = {
  terminalStepId: string;
  terminalOutcome: BranchOutcome;
  stepsExecuted: string[];
  trace: FlowStepTrace[];
  outputs: Map<string, unknown>;
};

// How a run ends: only a branch's end step may have the outcome findings (flow-schema.mts).
const runOutcome = ({ terminalOutcome }: GraphRunOutput) => terminalOutcome as TerminalOutcome;

// Runs a graph to its end step; null when a step of it, or of a branch or target it started, waits.
async function runGraph(
  graph: { entry: string; steps: readonly FlowStep[] },
  branchId: string | null,
  branchPath: readonly string[],
  holdSlot: boolean,
  walk: Walk,
): Promise<GraphRunOutput | null> {
  const { limiter, resources, opts } = walk;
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
    // The round of the review loop the run is in: a fix of the loop leads to the next, any other way to its first review starts anew.
    const loop = loopOf(graph.steps);
    let round = 0, from: string | null = null, recorded: number | undefined;

    for (;;) {
      if (cur.id === loop?.first.id) {
        [round, recorded] = [from === loop.fix.id ? round + 1 : 1, nextRoundOf(walk, cur.id, branchPath)];
      } else if (loop?.ids.has(cur.id) && cur.id !== loop.fix.id && recorded !== undefined) {
        // A round that is over, as later steps ended, ran without this step, which only the class raised since asks for: the next round runs it.
        const over = [...walk.replay].some(([key, steps]) => steps.length > (walk.reached.get(key) ?? 0));
        if (over && nextRoundOf(walk, cur.id, branchPath) !== recorded) {
          cur = nextStep({ steps: [...graph.steps] }, cur.id, cur.role !== 'review' && cur.role !== 'securityReview' ? 'ok' : nextRoundOf(walk, loop.fix.id, branchPath) === recorded ? 'findings' : 'approved');
          continue;
        }
      }
      if (cur.kind !== 'end' && cur.role === 'fix' && (loop ? round >= loopRounds(loop, resources.fixRounds) : resources.fixRoundsLeft-- <= 0)) {
        trace.push({ stepId: cur.id, kind: cur.kind, outcome: 'escalated' });
        return { terminalStepId: cur.id, terminalOutcome: 'escalated', stepsExecuted, trace, outputs };
      }
      stepsExecuted.push(cur.id);
      if (cur.kind === 'end') {
        trace.push({ stepId: cur.id, kind: 'end', outcome: cur.outcome });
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
        const branches = await runParallelBranches(cur, branchPath, walk);
        if (branches === null) return null;
        outcome = branches.some((b) => b.status === 'fail') ? 'fail' : branches.some((b) => b.status === 'findings') ? 'findings' : 'ok';
        outputs.set(cur.id, branches);
        trace.push({ stepId: cur.id, kind: 'parallel', outcome, branches });
        await reacquireIfNeeded();
      } else if (cur.kind === 'fanOut') {
        releaseIfHeld();
        const fanOutResults = await runFanOutTargets(cur, branchId, branchPath, walk);
        if (fanOutResults === null) return null;
        fanOutByStep.set(cur.id, { step: cur, results: fanOutResults });
        const anySucceeded = fanOutResults.some((r) => r.status === 'ok');
        outcome = anySucceeded ? 'ok' : 'fail';
        outputs.set(cur.id, fanOutResults);
        trace.push({ stepId: cur.id, kind: 'fanOut', outcome, fanOutResults });
        await reacquireIfNeeded();
      } else if (cur.kind === 'merge') {
        const runMerge = opts.runMerge;
        if (!runMerge) {
          throw new FlowValidationError(`step ${cur.id}: runMerge handler is required to execute merge steps`);
        }
        const entry = fanOutByStep.get(cur.from);
        if (!entry) {
          throw new FlowValidationError(`step ${cur.id}: missing fanOut results for ${cur.from}`);
        }
        if (cur.role !== undefined && MERGE_CHECKPOINT_ROLES.has(cur.role) && !entry.results.some((r) => r.status === 'ok')) {
          throw new FlowValidationError(`step ${cur.id}: checkpoint merge requires at least one successful target from ${cur.from}`);
        }
        const step = cur;
        const at: WaitingStep = { step: step.id, branchPath: [...branchPath] };
        const { occurrence, replayed } = reach(walk, at);
        const res = await answer(walk, at, replayed, async () => {
          const releaseMerge = holdSlot ? null : await limiter.acquire();
          try {
            return await runMerge({ step, branchPath, occurrence, fromStep: entry.step, strategy: step.strategy, results: entry.results, writeAccess: step.writeAccess });
          } finally {
            if (releaseMerge) releaseMerge();
          }
        }, (raw) => checkMerge(step, entry.results, raw));
        if (res === null) return null;
        outcome = res.outcome;
        outputs.set(cur.id, res.output);
        trace.push({
          stepId: cur.id,
          kind: 'merge',
          outcome,
          output: res.output,
          ...(res.selectedIndex !== undefined ? { selectedIndex: res.selectedIndex } : {}),
        });
      } else {
        const step = cur;
        const at: WaitingStep = { step: step.id, branchPath: [...branchPath] };
        const { occurrence, replayed } = reach(walk, at);
        const res = await answer(walk, at, replayed, async () => {
          const releaseLeaf = holdSlot || !isAgentStep(step) ? null : await limiter.acquire();
          try {
            return await opts.runStep({ step, branchId, branchPath, occurrence, writeAccess: step.writeAccess });
          } finally {
            if (releaseLeaf) releaseLeaf();
          }
        }, (raw) => assertStepOutcome(step.id, raw));
        if (res === null) return null;
        outcome = res.outcome;
        outputs.set(cur.id, res.output);
        trace.push({ stepId: cur.id, kind: cur.kind, outcome, output: res.output });
      }

      from = cur.id;
      cur = nextStep({ steps: [...graph.steps] }, cur.id, outcome);
    }
  } finally {
    releaseIfHeld();
  }
}

// The results of a parallel step's branches; null when one waits, after every branch ran as far as it can.
async function runParallelBranches(step: ParallelFlowStep, branchPath: readonly string[], walk: Walk): Promise<BranchRunResult[] | null> {
  const settled = await Promise.allSettled(
    step.branches.map(async (branch: FlowBranch): Promise<BranchRunResult | null> => {
      const out = await runGraph(branch, branch.id, [...branchPath, `${step.id}:${branch.id}`], true, walk);
      if (out === null) return null;
      return {
        branchId: branch.id,
        status: BRANCH_SUCCESS_OUTCOMES.has(out.terminalOutcome) ? 'ok' : out.terminalOutcome === 'findings' ? 'findings' : 'fail',
        terminalStepId: out.terminalStepId,
        terminalOutcome: out.terminalOutcome,
        stepsExecuted: out.stepsExecuted,
      };
    }),
  );

  // Contract/validation/access/record errors always fail closed rather than collapsing into soft branch failures.
  for (const entry of settled) {
    if (entry.status === 'rejected' && fatal(entry.reason)) {
      throw entry.reason;
    }
  }
  if (settled.some((entry) => entry.status === 'fulfilled' && entry.value === null)) return null;

  return settled.map((entry, idx) => {
    const branch = step.branches[idx]!;
    if (entry.status === 'fulfilled') return entry.value!;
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

// The results of a fanOut step's targets; null when one waits, after every target ran.
async function runFanOutTargets(step: FanOutFlowStep, branchId: string | null, branchPath: readonly string[], walk: Walk): Promise<FanOutTargetResult[] | null> {
  const { opts, limiter, resources } = walk;
  if (!opts.runFanOutTarget) {
    throw new FlowValidationError(`step ${step.id}: runFanOutTarget handler is required to execute fanOut steps`);
  }
  // A temporary workspace ends with the call, while a target that waits needs its workspace on the next.
  if (walk.resumable && !opts.createWorkspace) {
    throw new FlowValidationError(`step ${step.id}: advanceFlow needs createWorkspace to execute fanOut steps`);
  }
  const runTarget = opts.runFanOutTarget;

  // Each target's occurrence, and its answer from an earlier call.
  const reached = step.targets.map((_, index) => {
    const at: WaitingStep = { step: step.id, branchPath: [...branchPath], target: index };
    return { at, ...reach(walk, at) };
  });

  // Allocate and verify a distinct, non-overlapping canonical workspace per target across the entire run.
  const workspaces: string[] = [];
  for (let i = 0; i < step.targets.length; i++) {
    const target = step.targets[i]!;
    let ws: string;
    const isCustom = opts.createWorkspace !== undefined;
    if (opts.createWorkspace) {
      ws = await opts.createWorkspace(step, target, i, branchId, reached[i]!.occurrence);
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
    step.targets.map(async (target, index): Promise<FanOutTargetResult | null> => {
      const workspace = workspaces[index]!;
      const { at, occurrence, replayed } = reached[index]!;
      const res = await answer(walk, at, replayed, async () => {
        const release = await limiter.acquire();
        try {
          return await runTarget({ step, branchId, branchPath, occurrence, target, index, workspace, writeAccess: step.writeAccess });
        } finally {
          release();
        }
      }, (raw) => assertStepOutcome(step.id, raw));
      if (res === null) return null;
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
    }),
  );

  for (const entry of settled) {
    if (entry.status === 'rejected' && fatal(entry.reason)) {
      throw entry.reason;
    }
  }
  if (settled.some((entry) => entry.status === 'fulfilled' && entry.value === null)) return null;

  return settled.map((entry, index) => {
    const target = step.targets[index]!;
    const workspace = workspaces[index]!;
    if (entry.status === 'fulfilled') return entry.value!;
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

function limiterOf(opts: { limiter?: WorkerLimiter | undefined; maxWorkers?: number | undefined }): WorkerLimiter {
  if (opts.limiter !== undefined && opts.maxWorkers !== undefined) {
    throw new FlowValidationError('specify either limiter or maxWorkers, not both');
  }
  return opts.limiter ?? new WorkerLimiter(opts.maxWorkers ?? 16);
}

const freshResources = (fixRounds: number): RunResources => ({ fixRounds, fixRoundsLeft: fixRounds, usedWorkspaces: new Set<string>(), createdWorkspaces: [], customWorkspaces: [] });

async function cleanup(resources: RunResources, cleanupWorkspace: ExecuteFlowOptions['cleanupWorkspace']): Promise<void> {
  for (const ws of resources.createdWorkspaces) {
    try {
      rmSync(ws, { recursive: true, force: true });
    } catch {
      /* best-effort cleanup of temp fanOut workspace */
    }
  }
  if (cleanupWorkspace) {
    await Promise.allSettled(resources.customWorkspaces.map(async (ws) => cleanupWorkspace(ws)));
  }
}

// Executes a validated flow template from entry to an end step, supporting parallel groups, fanOut workspaces,
// merge steps, and bounded worker concurrency.
export async function executeFlow(rawTemplate: unknown, opts: ExecuteFlowOptions): Promise<FlowExecutionResult> {
  const limiter = limiterOf(opts);
  // A run follows the steps of its risk class: an approved outcome skips a recheck or a review only where stepAt allows it.
  const template = templateAt(validateFlowTemplate(rawTemplate, opts.validate), opts.validate?.risk, opts.validate?.baseFloor);
  const resources = freshResources(effectiveGateFor(template, opts.validate?.risk ?? 'critical', opts.validate?.baseFloor ?? FLOW).fixRounds);
  const walk: Walk = { opts, limiter, resources, resumable: false, replay: new Map(), reached: new Map(), waiting: [] };
  try {
    // Not resumable: a handler that waits throws, so the walk ends.
    const out = (await runGraph(template, null, [], false, walk))!;
    return { templateId: template.id, terminalStepId: out.terminalStepId, terminalOutcome: runOutcome(out), stepsExecuted: out.stepsExecuted, trace: out.trace, outputs: out.outputs, limiter };
  } finally {
    await cleanup(resources, opts.cleanupWorkspace);
  }
}

// Advances a run of a compiled plan (packages/flow/src/flow-plan.mts compileFlow) as far as it can, from entry, or the plan's entry, replaying the
// completed steps of earlier calls. A step that waits stops its branch, the other branches and targets run as far as they can, and the
// call returns the steps that wait; the next call runs their handlers again. A completed step that does not fit the walk, as of
// another plan, throws. After a rise of the run's class, one the new plan leaves out is passed over, and one behind a step the
// new plan adds is replayed once that step ended. The fix rounds count every fix step reached, replayed or run, as in one call.
export async function advanceFlow(plan: FlowPlan, opts: AdvanceFlowOptions): Promise<AdvanceResult> {
  const limiter = limiterOf(opts);
  const replay = new Map<string, CompletedStep[]>();
  for (const step of opts.completed ?? []) {
    const key = placeKey(step);
    replay.set(key, [...(replay.get(key) ?? []), step]);
  }
  const resources = freshResources(plan.gate.fixRounds);
  const walk: Walk = { opts, limiter, resources, resumable: true, replay, reached: new Map(), waiting: [], onComplete: opts.onComplete };
  const out = await runGraph({ entry: opts.entry ?? plan.entry, steps: plan.steps }, null, [], false, walk);
  // An ended step the walk did not reach fits where a step that a rise of the class added comes before it, which waits, or ended the run
  // short of its success.
  const byId = new Map(plan.steps.map((s) => [s.id, s])), outer = (at: WaitingStep) => at.branchPath[0]?.split(':')[0] ?? at.step;
  // A place as placedSteps names it: its branch path, each `<parallel>:<branch>`, then its step.
  const fits = (step: CompletedStep) => plan.leftOut.includes([...(step.branchPath ?? []), step.step].join('/').replaceAll(':', '/')) || (out === null
    ? walk.waiting.some((w) => canReachInclusive(byId, outer(w), (s) => s.id === outer(step)))
    : byId.has(outer(step)) && !BRANCH_SUCCESS_OUTCOMES.has(out.terminalOutcome));
  for (const [key, steps] of replay) {
    if (steps.length > (walk.reached.get(key) ?? 0) && !fits(steps[0]!)) throw new FlowValidationError(`advanceFlow: a completed step the run of ${plan.template} does not reach: ${key}`);
  }
  if (out === null) return { status: 'waiting', waitingSteps: walk.waiting };
  await cleanup(resources, opts.cleanupWorkspace);
  return { status: 'done', templateId: plan.template, terminalStepId: out.terminalStepId, terminalOutcome: runOutcome(out), stepsExecuted: out.stepsExecuted, trace: out.trace, outputs: out.outputs, limiter };
}
