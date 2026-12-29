// The checks of a template beyond its shape: the gate each class gets under the config's floor, 0010's write dominance (a write passes its
// review and checks before it ships), and what a project template may only tighten.
import { rank } from '@cedarloom/hosts/claude';
import { HOSTS } from '@cedarloom/hosts/registry';
import { belowHigh, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { FLOW, looser } from './flow-gates.mts';
import { type Gate, GATE_FIELDS } from './gates.mts';
import {
  canReach,
  canReachInclusive,
  GATE_PASS_OUTCOMES,
  isBranchSuccessEnd,
  isGatePassEdge,
  isReReviewEdge,
  isWorkspaceWriter,
  reachableIds,
  stepEdges,
} from './flow-graph.mts';
import type { TransitionOutcome } from './flow-outcomes.mts';
import {
  type BranchOutcome,
  type FlowBranch,
  type FlowFloor,
  extensionOf,
  type FlowLayer,
  type FlowStep,
  type FlowTemplate,
  FlowValidationError,
  isAgentStep,
  type MergeFlowStep,
  type ModelFloor,
  type ModelRole,
  MONITOR_ROLES,
  type ParallelFlowStep,
  resolveStaticScript,
  type StepRole,
  whenOf,
} from './flow-steps.mts';

const SHIPPING_OUTCOMES: ReadonlySet<BranchOutcome> = new Set(['done', 'merged']);
export const FINDING_ROLES: readonly StepRole[] = ['review', 'securityReview', 'recheck'];
const CHECKPOINT_PASS_OUTCOMES: ReadonlySet<TransitionOutcome> = new Set(['ok', 'approved', 'findings']);

function isShippingEnd(step: FlowStep): boolean {
  return step.kind === 'end' && SHIPPING_OUTCOMES.has(step.outcome);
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
  // A step a label may skip guarantees no write.
  if (s.role === 'fix' || whenOf(s) !== undefined) return false;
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
        } else if (token !== 'none' && isParallelCheckpoint(step, outcome, roles)) {
          nextToken = 'ok';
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

// Whether a run of risk under gate may skip its review on the behavior-free script's verdict: a low or medium run that has a review and no
// security review, as skills/workflow/SKILL.md step 3 does.
export const skipsReview = (risk: Risk, gate: Gate): boolean => belowHigh(risk) && gate.review > 0 && !gate.securityReview;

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

// The gate of risk a run of template gets under floor, the config's flow.gates. A template may only tighten it: a looser value, or low,
// medium and high fix rounds other than the config's, is refused.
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

function isAgentCheckpoint(s: FlowStep, roles: readonly StepRole[]): boolean {
  return isAgentStep(s) && s.writeAccess === 'read-only' && s.role !== undefined && roles.includes(s.role);
}

function isMergeCheckpoint(s: FlowStep, byId: ReadonlyMap<string, FlowStep>, roles: readonly StepRole[]): s is MergeFlowStep {
  if (s.kind !== 'merge' || s.writeAccess !== 'read-only' || s.role === undefined || !roles.includes(s.role)) return false;
  const src = byId.get(s.from);
  return src !== undefined && src.kind === 'fanOut' && src.writeAccess === 'read-only' && src.role === s.role;
}

// Whether every run that leaves the read-only parallel step s by outcome passed a checkpoint of roles in a branch: all branches ended well
// by ok, and well or with findings by findings, so one branch in which no way to such an end avoids the checkpoint is enough.
function isParallelCheckpoint(s: FlowStep, outcome: TransitionOutcome, roles: readonly StepRole[]): boolean {
  if (s.kind !== 'parallel' || isWorkspaceWriter(s) || (outcome !== 'ok' && outcome !== 'findings')) return false;
  const isEnd = (n: FlowStep) => isBranchSuccessEnd(n) || (outcome === 'findings' && n.kind === 'end' && n.outcome === 'findings');
  return s.branches.some((b) => {
    const byId = new Map(b.steps.map((n) => [n.id, n]));
    const passes = (from: FlowStep, by: TransitionOutcome) => (CHECKPOINT_PASS_OUTCOMES.has(by) && isAgentCheckpoint(from, roles)) || isParallelCheckpoint(from, by, roles);
    return !canReachInclusive(byId, b.entry, isEnd, undefined, passes);
  });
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
      return outcomeOk && (isAgentCheckpoint(from, roles) || isParallelCheckpoint(from, outcome, roles) || isFreshMergeAfter(byId, startId, inclusiveStart, from, roles));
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
  // passing gate of its kind: a later checks gate does not overrule a rejecting owner. A branch's end with findings lets the run go on too.
  const goesOn = (n: FlowStep) => isEnd(n) || (branchPath !== null && n.kind === 'end' && n.outcome === 'findings');
  for (const s of steps) {
    if (!reachable.has(s.id) || s.kind !== 'gate') continue;
    const passesAgain = (from: FlowStep, outcome: TransitionOutcome) => from.kind === 'gate' && from.gateKind === s.gateKind && GATE_PASS_OUTCOMES.has(outcome);
    for (const [outcome, nextId] of stepEdges(s)) {
      if (GATE_PASS_OUTCOMES.has(outcome)) continue;
      if (canReachInclusive(byId, nextId, goesOn, undefined, passesAgain)) {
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
      if (s.kind !== 'parallel' && !isAgentCheckpoint(s, FINDING_ROLES) && !isMergeCheckpoint(s, byId, FINDING_ROLES)) continue;
      if (canReachInclusive(byId, s.transitions.findings, isEnd, fixes)) {
        throw new FlowValidationError(`${where}: ${s.role ?? s.kind} step ${s.id} (findings path) can reach a ${endLabel} end step without a fix step that writes`);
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
    const gate: Gate = template.noReviews ? { ...floor, review: 0, securityReview: false, recheck: 'never' } : floor;
    verifyGraphDominance(template.steps, template.entry, gate, risk, null);
  }
}

// A project template runs no owner's command: a cloned repository must not choose a command that runs on this machine, as at a point.
// What the steps of a repository's or an extension's template may name: no command, and of extensions' skills a project template none, an
// extension's template its own alone, as its approval covers no other. An extension's step gives its text in the template, which the approval shows.
function verifyShippedSteps(steps: readonly FlowStep[], prefix: string, extension: string | null): void {
  const kind = extension === null ? 'a project' : "an extension's";
  for (const step of steps) {
    const at = `${prefix}step ${step.id}: ${kind} template`;
    if (step.kind === 'script' && step.run !== undefined) throw new FlowValidationError(`${at} cannot run a command (run)`);
    if (step.kind === 'parallel') for (const b of step.branches) verifyShippedSteps(b.steps, `${prefix}${step.id}/${b.id}: `, extension);
    if (step.kind === 'instruction' && step.file !== undefined && extension !== null) throw new FlowValidationError(`${at} cannot name an instruction file (file); give its text in the step`);
    const skill = 'skill' in step ? step.skill : undefined;
    if (skill === undefined || extensionOf(skill) === extension) continue;
    throw new FlowValidationError(extension === null ? `${at} cannot name an extension's skill (${skill})` : `${at} names its own skills alone, as ${extension}/<skill>, not ${skill}`);
  }
}

// The prefix of a template's id names who ships it, so a user or project template has none.
export function verifyUnprefixed(template: FlowTemplate, layer: FlowLayer): void {
  if (template.id.includes('/')) throw new FlowValidationError(`layer ${layer}: template id ${template.id} must not use the prefix of a template CedarLoom or an extension ships`);
}

/** Checks what a template an extension ships may name, by the extension its id gives. */
export function verifyExtensionTemplate(template: FlowTemplate): void {
  const extension = extensionOf(template.id);
  if (extension === null) throw new FlowValidationError(`layer extension: template id ${template.id} must start with the extension's id and /`);
  verifyShippedSteps(template.steps, '', extension);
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
// modelRole's, ranks at least floor's model of the role its review role runs on; no step names a model where the owner's roles hold no Claude one, nor runs on a monitor role. Without a floor, a step
// names no model.
function verifyProjectModels(steps: readonly FlowStep[], prefix: string, floor: ModelFloor | undefined): void {
  for (const step of steps) {
    if (step.kind === 'parallel') for (const b of step.branches) verifyProjectModels(b.steps, `${prefix}${step.id}/${b.id}: `, floor);
    if (!isAgentStep(step) && step.kind !== 'fanOut' && step.kind !== 'merge') continue;
    const at = `${prefix}step ${step.id}: a project template`;
    const own = step.kind === 'fanOut' ? step.targets : step.agent === undefined ? [] : [{ agent: step.agent, model: step.model!, effort: step.effort }];
    const other = own.find((t) => HOSTS[t.agent].rank === null);
    if (other !== undefined) throw new FlowValidationError(`${at} names Claude models only, not ${other.agent}`);
    const modelRole = step.kind === 'fanOut' ? undefined : step.modelRole;
    if (own.length === 0 && modelRole === undefined) continue;
    if (floor === undefined) throw new FlowValidationError(`${at} names a model, and no model floor of the owner's was given to check it against`);
    if (own.length > 0 && Object.keys(floor).length === 0) throw new FlowValidationError(`${at} names a Claude model, and no model role of the owner's runs on Claude`);
    if (modelRole !== undefined && (MONITOR_ROLES as readonly string[]).includes(modelRole)) throw new FlowValidationError(`${at} cannot run a step on the ${modelRole} role`);
    const base = roleOf(step.role);
    const under = floor[base];
    const runs = own.length > 0 ? own : [floor[modelRole!]].filter((c) => c !== undefined);
    const low = under === undefined ? undefined : runs.find((c) => rank(c) < rank(under));
    if (low !== undefined) throw new FlowValidationError(`${at} runs a step on claude ${[low.model, low.effort].filter(Boolean).join(' ')}, below the owner's ${base} role`);
  }
}

// Tighten-only verification: project templates may never loosen gates/followUps against baseFloor, claim an id CedarLoom or an extension ships, or
// run non-watcherSafe commands/args at watcher points.
export function verifyTightenOnly(
  template: FlowTemplate,
  baseFloor: FlowFloor = FLOW,
  opts: { layer?: FlowLayer | undefined; watcherContext?: boolean | undefined; modelFloor?: ModelFloor | undefined } = {},
): void {
  const layer = opts.layer ?? 'project';
  if (layer === 'project' && template.noReviews) throw new FlowValidationError('noReviews: a project template cannot run no reviews');
  if (layer !== 'builtin') verifyUnprefixed(template, layer);
  if (template.followUps !== undefined && template.followUps > baseFloor.followUps) {
    throw new FlowValidationError(`followUps ${template.followUps} exceeds floor ${baseFloor.followUps}; a project template may only tighten it`);
  }
  for (const risk of RISKS) effectiveGateFor(template, risk, baseFloor);
  if (layer === 'project') {
    verifyShippedSteps(template.steps, '', null);
    verifyProjectModels(template.steps, '', opts.modelFloor);
  }
  if (layer === 'project' && opts.watcherContext === true) {
    verifyWatcherScripts(template.steps, '');
  }
}
