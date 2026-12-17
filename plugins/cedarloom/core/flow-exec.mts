// Runtime execution engine for flow templates with parallel branches, multi-agent fan-out, merge steps, and worker-limit accounting.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  BRANCH_SUCCESS_OUTCOMES,
  FlowValidationError,
  nextStep,
  TRANSITION_OUTCOMES,
  validateFlowTemplate,
  type AgentFlowStep,
  type FanOutFlowStep,
  type FanOutTarget,
  type FlowBranch,
  type FlowStep,
  type GateFlowStep,
  type MergeFlowStep,
  type MergeStrategy,
  type ParallelFlowStep,
  type ScriptFlowStep,
  type TerminalOutcome,
  type TransitionOutcome,
  type ValidateFlowOptions,
  type WriteAccess,
} from './flow.mts';
import type { Agent } from '../providers/agent/contract.mts';

const TRANSITION_SET = new Set<string>(TRANSITION_OUTCOMES);

// Bounded concurrency pool counting every parallel branch and fan-out target against worker limits.
export class WorkerLimiter {
  readonly limit: number;
  private active = 0;
  private peak = 0;
  private totalAcquired = 0;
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

  get totalAcquisitions(): number {
    return this.totalAcquired;
  }

  async acquire(): Promise<() => void> {
    if (this.active < this.limit && this.waiters.length === 0) {
      this.active++;
    } else {
      await new Promise<void>((resolveWait) => {
        this.waiters.push(resolveWait);
      });
    }
    this.totalAcquired++;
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
  createWorkspace?: ((step: FanOutFlowStep, target: FanOutTarget, index: number) => string | Promise<string>) | undefined;
  cleanupWorkspace?: ((workspace: string) => void | Promise<void>) | undefined;
  runStep: (ctx: StepRunContext) => StepOutcome | Promise<StepOutcome>;
  runFanOutTarget?: ((ctx: FanOutTargetContext) => StepOutcome | Promise<StepOutcome>) | undefined;
  runMerge?: ((ctx: MergeRunContext) => MergeOutcome | Promise<MergeOutcome>) | undefined;
};

function assertValidOutcome(stepId: string, outcome: unknown): TransitionOutcome {
  if (typeof outcome !== 'string' || !TRANSITION_SET.has(outcome)) {
    throw new FlowValidationError(`step ${stepId}: invalid transition outcome ${String(outcome)}`);
  }
  return outcome as TransitionOutcome;
}

function defaultCreateWorkspace(step: FanOutFlowStep, index: number, root?: string): string {
  const base = root ?? tmpdir();
  const dir = mkdtempSync(join(base, `cedarloom-fanout-${step.id}-${index}-`));
  return realpathSync(dir);
}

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
  createdWorkspaces: string[],
  customWorkspaces: string[],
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
        const branches = await runParallelBranches(cur, limiter, opts, createdWorkspaces, customWorkspaces);
        const allOk = branches.every((b) => b.status === 'ok');
        outcome = allOk ? 'ok' : 'fail';
        outputs.set(cur.id, branches);
        trace.push({ stepId: cur.id, kind: 'parallel', outcome, branches });
        await reacquireIfNeeded();
      } else if (cur.kind === 'fanOut') {
        releaseIfHeld();
        const fanOutResults = await runFanOutTargets(cur, limiter, opts, createdWorkspaces, customWorkspaces);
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
        const releaseMerge = holdSlot ? null : await limiter.acquire();
        let res: MergeOutcome;
        try {
          res = await opts.runMerge({
            step: cur,
            fromStep: entry.step,
            strategy: cur.strategy,
            results: entry.results,
            writeAccess: cur.writeAccess,
          });
        } finally {
          if (releaseMerge) releaseMerge();
        }
        outcome = assertValidOutcome(cur.id, res.outcome);
        if (cur.strategy === 'pick' && res.selectedIndex !== undefined) {
          if (!Number.isSafeInteger(res.selectedIndex) || res.selectedIndex < 0 || res.selectedIndex >= entry.results.length) {
            throw new FlowValidationError(`step ${cur.id}: selectedIndex ${String(res.selectedIndex)} out of range 0..${entry.results.length - 1}`);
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
        let res: StepOutcome;
        try {
          res = await opts.runStep({ step: cur, branchId, writeAccess: cur.writeAccess });
        } finally {
          if (releaseLeaf) releaseLeaf();
        }
        outcome = assertValidOutcome(cur.id, res.outcome);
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
  createdWorkspaces: string[],
  customWorkspaces: string[],
): Promise<BranchRunResult[]> {
  const settled = await Promise.allSettled(
    step.branches.map(async (branch: FlowBranch): Promise<BranchRunResult> => {
      const out = await runGraph(branch, branch.id, limiter, true, opts, createdWorkspaces, customWorkspaces);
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
  limiter: WorkerLimiter,
  opts: ExecuteFlowOptions,
  createdWorkspaces: string[],
  customWorkspaces: string[],
): Promise<FanOutTargetResult[]> {
  if (!opts.runFanOutTarget) {
    throw new FlowValidationError(`step ${step.id}: runFanOutTarget handler is required to execute fanOut steps`);
  }
  const runTarget = opts.runFanOutTarget;

  // Allocate and verify a distinct isolated workspace per target before launching targets concurrently.
  const workspaces: string[] = [];
  const seenWorkspaces = new Set<string>();
  for (let i = 0; i < step.targets.length; i++) {
    const target = step.targets[i]!;
    let ws: string;
    if (opts.createWorkspace) {
      ws = await opts.createWorkspace(step, target, i);
      customWorkspaces.push(ws);
    } else {
      ws = defaultCreateWorkspace(step, i, opts.workspaceRoot);
      createdWorkspaces.push(ws);
    }
    const normalized = resolve(ws);
    if (seenWorkspaces.has(normalized)) {
      throw new FlowValidationError(`step ${step.id}: fanOut target ${i} must run in its own isolated workspace`);
    }
    seenWorkspaces.add(normalized);
    workspaces.push(ws);
  }

  const settled = await Promise.allSettled(
    step.targets.map(async (target, index): Promise<FanOutTargetResult> => {
      const workspace = workspaces[index]!;
      const release = await limiter.acquire();
      try {
        const res = await runTarget({
          step,
          target,
          index,
          workspace,
          writeAccess: step.writeAccess,
        });
        const outcome = assertValidOutcome(step.id, res.outcome);
        return {
          index,
          agent: target.agent,
          model: target.model,
          ...(target.effort !== undefined ? { effort: target.effort } : {}),
          workspace,
          status: outcome === 'fail' ? 'fail' : 'ok',
          outcome,
          output: res.output,
        };
      } finally {
        release();
      }
    }),
  );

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

// Executes a validated flow template from entry to a terminal step, supporting parallel groups, fanOut workspaces,
// merge steps, and bounded worker concurrency.
export async function executeFlow(rawTemplate: unknown, opts: ExecuteFlowOptions): Promise<FlowExecutionResult> {
  const template = validateFlowTemplate(rawTemplate, opts.validate);
  const limiter = opts.limiter ?? new WorkerLimiter(opts.maxWorkers ?? 16);
  const createdWorkspaces: string[] = [];
  const customWorkspaces: string[] = [];

  try {
    const out = await runGraph(template, null, limiter, false, opts, createdWorkspaces, customWorkspaces);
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
    for (const ws of createdWorkspaces) {
      try {
        rmSync(ws, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup of temp fanOut workspace */
      }
    }
    if (opts.cleanupWorkspace) {
      const cleanup = opts.cleanupWorkspace;
      await Promise.allSettled(customWorkspaces.map(async (ws) => cleanup(ws)));
    }
  }
}
