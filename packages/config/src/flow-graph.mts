// The step graph of a template: its edges, what a step reaches, which steps write, and the workers it needs at once.
import { BRANCH_SUCCESS_OUTCOMES, type FlowStep, type FlowTemplate, FlowValidationError, resolveStaticScript, type TransitionOutcome } from './flow-steps.mts';

export const GATE_PASS_OUTCOMES: ReadonlySet<TransitionOutcome> = new Set(['ok', 'approved']);

export function stepEdges(step: FlowStep): [TransitionOutcome, string][] {
  if (step.kind === 'end') return [];
  const edges: [TransitionOutcome, string][] = [];
  for (const [outcome, target] of Object.entries(step.transitions)) {
    if (typeof target === 'string') edges.push([outcome as TransitionOutcome, target]);
  }
  return edges;
}

export function stepOutgoing(step: FlowStep): string[] {
  return stepEdges(step).map(([, target]) => target);
}

export function isBranchSuccessEnd(step: FlowStep): boolean {
  return step.kind === 'end' && BRANCH_SUCCESS_OUTCOMES.has(step.outcome);
}

// The gate of 0010's floor is the changed-files check: an owner, review or spec gate passes no write on.
export function isGatePassEdge(from: FlowStep, outcome: TransitionOutcome): boolean {
  return from.kind === 'gate' && from.gateKind === 'checks' && from.writeAccess === 'read-only' && GATE_PASS_OUTCOMES.has(outcome);
}

// Reachability from startId in the step graph, skipping blocked edges and nodes matching blocked(step).
export function canReach(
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
export function canReachInclusive(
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

export function isWorkspaceWriter(s: FlowStep): boolean {
  if (s.writeAccess === 'workspace') return true;
  if (s.kind === 'script') return s.run === undefined && resolveStaticScript(s.script).requiredWriteAccess === 'workspace';
  if (s.kind === 'parallel') return s.branches.some((b) => b.steps.some((bs) => isWorkspaceWriter(bs)));
  return false;
}

export function reachableIds(byId: ReadonlyMap<string, FlowStep>, entry: string): Set<string> {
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

// Peak concurrent worker slots demanded by a step or step graph (every parallel branch and fanOut target counts).
export function stepWorkerDemand(step: FlowStep): number {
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

// The re-review edges of a checks or merged gate (--findings--> recheck, --retry--> review): a run takes one only once it recorded
// verdicts, for a head a follow-up moved past them, once per head (runs/checks-gate.mts restand).
export const isReReviewEdge = (step: FlowStep, outcome: string, next: FlowStep | undefined): boolean =>
  step.kind === 'gate' && (step.gateKind === 'checks' || step.gateKind === 'merged') &&
  ((outcome === 'findings' && next?.role === 'recheck') || (outcome === 'retry' && next?.role === 'review'));

export function assertAcyclic(byId: ReadonlyMap<string, FlowStep>, entry: string, prefix: string): void {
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
