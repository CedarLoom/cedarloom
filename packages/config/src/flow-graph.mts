// The step graph of a template: its edges, what a step reaches, which steps write, and the workers it needs at once.
import type { TransitionOutcome } from './flow-outcomes.mts';
import { BRANCH_SUCCESS_OUTCOMES, type FlowStep, type FlowTemplate, FlowValidationError, isAgentStep, resolveStaticScript, type StepLoop } from './flow-steps.mts';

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
  ((outcome === 'findings' && next?.role === 'recheck') || (outcome === 'retry' && next !== undefined && startsReview(next)));
// The steps of a template or plan by their places, those of a parallel step's branches after it: a step's id, under a parallel step
// <parallel>/<branch>/<id>.
export const placedSteps = (steps: readonly FlowStep[], prefix = ''): { at: string; step: FlowStep }[] =>
  steps.flatMap((step) => [{ at: `${prefix}${step.id}`, step }, ...(step.kind === 'parallel' ? step.branches.flatMap((b) => placedSteps(b.steps, `${prefix}${step.id}/${b.id}/`)) : [])]);
export const everyStep = (steps: readonly FlowStep[]): FlowStep[] => placedSteps(steps).map((s) => s.step);
// Whether step is a review step, or a read-only parallel step with a branch that starts with one.
export const startsReview = (step: FlowStep): boolean =>
  step.role === 'review' || (step.kind === 'parallel' && !isWorkspaceWriter(step) && step.branches.some((b) => b.steps.some((s) => s.id === b.entry && startsReview(s))));

// The review loop of a template's steps: its first review step (first, the one with loop), the one fix step its findings lead to, whose ok
// leads back to it, and the ids of every step on the way from first to fix, both included. Null without a loop.
type LoopStep = FlowStep & { kind: 'skill'; loop: StepLoop };
export type FlowLoop = { first: LoopStep; fix: FlowStep; ids: ReadonlySet<string> };
export function loopOf(steps: readonly FlowStep[]): FlowLoop | null {
  const first = steps.find((s): s is LoopStep => s.kind === 'skill' && s.loop !== undefined);
  const fix = first && steps.find((s) => s.role === 'fix' && s.kind !== 'end' && s.transitions.ok === first.id);
  if (!first || !fix) return null;
  const byId = new Map(steps.map((s) => [s.id, s]));
  // A gate that sends the run back to its review starts the loop anew, so no way through one belongs to it.
  const isGate = (s: FlowStep) => s.kind === 'gate';
  const ahead = (s: FlowStep) => canReach(byId, first.id, (n) => n.id === s.id, (n) => n.id === fix.id || isGate(n));
  const ids = new Set([first.id, fix.id, ...steps.filter((s) => !isGate(s) && ahead(s) && canReach(byId, s.id, (n) => n.id === fix.id, (n) => n.id === first.id || isGate(n))).map((s) => s.id)]);
  return { first, fix, ids };
}
// The most rounds a run of loop takes: the template's, at least the rounds a class's fix rounds need, each fix followed by a review.
export const loopRounds = (loop: FlowLoop, fixRounds: number): number => Math.max(loop.first.loop.rounds, fixRounds + 1);

// Refuses a review loop the runner could not follow: its first review step sits in no parallel branch and is the template's only one with
// loop; exactly one fix step, which writes, leads back to it by ok; the ways between them hold only worker and script steps, no two
// security reviews on one way; each of its review steps ends the run escalated by its escalated transition; and no recheck step stands
// beside it, as each round reviews the whole change.
export function verifyLoop(steps: readonly FlowStep[], prefix: string): void {
  const all = everyStep(steps);
  const looped = all.filter((s) => s.kind === 'skill' && s.loop !== undefined);
  if (looped.length === 0) return;
  const refuse = (id: string, why: string) => { throw new FlowValidationError(`${prefix}step ${id}: ${why}`); };
  if (looped.length > 1) refuse(looped[1]!.id, `loop: a template has one review loop, and step ${looped[0]!.id} starts it`);
  const id = looped[0]!.id;
  if (!steps.includes(looped[0]!)) refuse(id, 'loop: a parallel branch holds no review loop');
  const extra = all.find((s) => s.role === 'recheck');
  if (extra) refuse(extra.id, `a template with a review loop has no recheck step: each round of step ${id} reviews the whole change`);
  const loop = loopOf(steps), fixes = all.filter((s) => s.role === 'fix');
  if (!loop || fixes.length !== 1 || !isWorkspaceWriter(loop.fix) || !isAgentStep(loop.fix)) return refuse(id, 'loop: it needs exactly one fix step, one that writes and whose ok transition leads back to this step');
  const byId = new Map(steps.map((s) => [s.id, s]));
  if (!canReach(byId, id, (s) => s.id === loop.fix.id, (s) => !loop.ids.has(s.id))) refuse(id, `loop: its findings do not reach fix step ${loop.fix.id}`);
  for (const s of steps) {
    if (!loop.ids.has(s.id)) {
      if (stepOutgoing(s).includes(loop.fix.id)) refuse(s.id, `only the review loop of step ${id} leads to its fix step ${loop.fix.id}`);
      continue;
    }
    if (!isAgentStep(s) && s.kind !== 'script') refuse(s.id, `a ${s.kind} step cannot stand in the review loop of step ${id}`);
    if (s.role === 'review' && s.id !== id) refuse(s.id, `the review loop of step ${id} holds one review step`);
    if (s.role !== 'review' && s.role !== 'securityReview') continue;
    const left = s.kind === 'end' ? undefined : byId.get(s.transitions.escalated ?? '');
    if (left?.kind !== 'end' || left.outcome !== 'escalated') refuse(s.id, 'a review step of a review loop needs an escalated transition to an end step with outcome escalated');
    if (s.role === 'securityReview' && canReach(byId, s.id, (n) => n.role === 'securityReview', (n) => n.id === id || !loop.ids.has(n.id) || n.id === loop.fix.id)) refuse(s.id, `a way through the review loop of step ${id} holds one security review`);
  }
}

export function assertAcyclic(byId: ReadonlyMap<string, FlowStep>, entry: string, prefix: string): void {
  // 0 = unvisited, 1 = visiting (on stack), 2 = done.
  // Allow only the bounded fix-recheck retry edge (read-only recheck --findings--> workspace fix), bounded by flow.gates.<risk>.fixRounds,
  // which executeFlow counts, the way back of a review loop (its fix --ok--> its first review), bounded by its rounds, and the re-review edges of a checks or merged gate (isReReviewEdge), which a run takes once per head it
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
        if (step.role === 'fix' && outcome === 'ok' && next?.kind === 'skill' && next.loop !== undefined) continue;
        const c = color.get(nextId) ?? 0;
        if (c === 1) throw new FlowValidationError(`${prefix}step ${id}: cycle detected via ${nextId}`);
        if (c === 0) dfs(nextId);
      }
    }
    color.set(id, 2);
  };
  for (const id of [entry, ...byId.keys()]) if (!color.has(id)) dfs(id);
}
