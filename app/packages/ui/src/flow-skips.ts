import { branchPlace } from './flow-branches.ts';
import { branchesOf, type FlowStep, stepField, transitionsOf } from './flow-step.ts';

export const RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** What a risk level's gates switch on, as the config and the flow set them. */
export interface Gate {
  review: number;
  fixRounds: number;
  recheck: string;
  spec: boolean;
  securityReview: boolean;
}

interface Graph {
  entry: string;
  steps: readonly FlowStep[];
}

interface Rules {
  gate: Gate;
  /** The fix step of the review loop, which runs wherever its reviews do. */
  loopFix: string | undefined;
  /** Whether a behavior-free change skips its review. */
  behaviorFree: boolean;
}

// The rules of packages/flow/src/flow-plan.mts, which plans a run; the two change together.
const BY_ROLE: Partial<Record<string, (rules: Rules, id: string) => boolean>> = {
  spec: ({ gate }) => gate.spec,
  review: ({ gate }) => gate.review > 0,
  securityReview: ({ gate }) => gate.securityReview,
  fix: ({ gate, loopFix }, id) => (id === loopFix ? gate.review > 0 : gate.fixRounds > 0),
  recheck: ({ gate }) => gate.recheck !== 'never' && gate.fixRounds > 0,
};

const runs = (step: FlowStep, rules: Rules): boolean => {
  if (step.kind === 'script' && step['script'] === 'behavior-free') return rules.behaviorFree;
  if (step.kind === 'parallel') return branchesOf(step).some((branch) => reached(branch, rules).size > 0);
  if (step.kind === 'gate' && step['gateKind'] === 'spec') return rules.gate.spec;
  return BY_ROLE[stepField(step, 'role') ?? '']?.(rules, step.id) ?? true;
};

// Where a step leads at these gates, by outcome: an approved outcome that may not skip leads where ok does.
const waysAt = (step: FlowStep, { gate, behaviorFree }: Rules): Partial<Record<string, string>> => {
  const ways: Partial<Record<string, string>> = Object.fromEntries(transitionsOf(step));
  const { approved, ok } = ways;
  const keeps =
    stepField(step, 'role') === 'fix'
      ? gate.recheck === 'blocking'
      : step['script'] !== 'behavior-free' || behaviorFree;
  if (approved !== undefined && ok !== undefined && !keeps) ways['approved'] = ok;
  return ways;
};

// The steps a run reaches, without its end steps: a step left out passes the run on to its approved, else its ok target.
const reached = ({ entry, steps }: Graph, rules: Rules): Set<string> => {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const found = new Set<string>();
  const seen = new Set<string>();
  const next = [entry];
  for (const id of next) {
    const step = byId.get(id);
    if (step === undefined || seen.has(id) || step.kind === 'end') continue;
    seen.add(id);
    const ways = waysAt(step, rules);
    const on = runs(step, rules);
    if (on) found.add(id);
    next.push(...(on ? Object.values(ways) : [ways['approved'] ?? ways['ok']]).filter((to) => to !== undefined));
  }
  return found;
};

const loopFixOf = (steps: readonly FlowStep[]): string | undefined => {
  const loop = steps.find((step) => step.kind === 'skill' && step['loop'] !== undefined);
  return (
    loop &&
    steps.find((step) => step['role'] === 'fix' && transitionsOf(step).some(([o, to]) => o === 'ok' && to === loop.id))
      ?.id
  );
};

/** The places of the steps a run of `risk` leaves out under `gate`, end steps aside. */
export const skippedAt = (flow: Graph, risk: RiskLevel, gate: Gate): ReadonlySet<string> => {
  const own = gate.review === 0 ? { ...gate, fixRounds: 0, recheck: 'never', securityReview: false } : gate;
  const rules: Rules = {
    gate: own,
    loopFix: loopFixOf(flow.steps),
    behaviorFree: (risk === 'low' || risk === 'medium') && own.review > 0 && !own.securityReview,
  };
  const skipped = new Set<string>();
  const walk = (graph: Graph, at: (id: string) => string, on: boolean): void => {
    const run = on ? reached(graph, rules) : new Set<string>();
    for (const step of graph.steps) {
      if (step.kind !== 'end' && !run.has(step.id)) skipped.add(at(step.id));
      for (const branch of branchesOf(step))
        walk(branch, (id) => branchPlace(at(step.id), branch.id, id), run.has(step.id));
    }
  };
  walk(flow, (id) => id, true);
  return skipped;
};
