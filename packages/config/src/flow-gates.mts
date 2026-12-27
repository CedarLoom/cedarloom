// The gates of each risk class and the flow's defaults (docs/decisions/0010-flow-as-code.md).
import { fold } from '@cedarloom/shared/fold';
import { OLD_RISKS, rankOf, RECHECKS, type Risk, RISKS, storedRisk } from '@cedarloom/shared/ranks';
import type { Points } from './flow-points.mts';
import type { LayeredRule } from './flow-select.mts';
import type { TriggerSpec } from './triggers.mts';

export type Gate = { review: number; fixRounds: number; recheck: (typeof RECHECKS)[number]; spec: boolean; securityReview: boolean };
// The class risk labels (<prefix>:<class>, names folded, prefixes as labels.risk gives them) give an issue or pull request: the highest
// one's, null without one. A label by an old class name gives the class a stored record of that name has (storedRisk).
export function labelRisk(labels: readonly string[], prefixes: readonly string[]): Risk | null {
  const named = (name: string) => labels.some((label) => prefixes.some((prefix) => fold(label) === fold(`${prefix}:${name}`)));
  const given = [...RISKS, ...Object.keys(OLD_RISKS)].filter(named).map(storedRisk);
  return RISKS.findLast((r) => given.includes(r)) ?? null;
}
// default: the flow template a run follows when no selection rule picks another (packages/flow/src/flow-plan.mts compiles it); select: those
// rules, the later layer's first (packages/config/src/flow-select.mts). recheckShare: the most of a pull request's changed lines, lockfiles left out, a
// new head may move and still get a recheck of the moved files in place of a review (packages/config/src/verdict.mts freshness).
// reviewCommand: whether a step on CedarLoom's review skills uses its agent's own review command (packages/hosts/src/host.mts reviewCommands).
// growth: how much one fix round may add to the change, in percent and in lines, before it asks (skills/workflow/scripts/growth.mts).
// batch: the watcher's grouping of related ready issues into one flow run and one pull request (packages/watcher/src/batch.mts). enabled: whether it
// groups; flow: the template or chain id each batch's run follows, per class of the batch (its highest, never critical: a critical issue
// keeps its own run); issues: the most issues in a batch; softFiles: where a batch stops taking issues, by the files its issues name; hardFiles:
// the most files a batch's diff may change before its run stops with no pull request. A label cl:batch:<name> (BATCH_LABEL) names a batch.
export const BATCH_LABEL = 'cl:batch';
export const BATCH_RISKS = ['low', 'medium', 'high'] as const;
export type Batch = { enabled: boolean; flow: Record<(typeof BATCH_RISKS)[number], string>; issues: number; softFiles: number; hardFiles: number };
export type Flow = { followUps: number; recheckShare: number; reviewCommand: boolean; growth: { percent: number; lines: number }; gates: Record<Risk, Gate>; points: Points; default: string; select: LayeredRule[]; triggers: Record<string, TriggerSpec>; batch: Batch };
// The template flow.default names, and a batch's flow until a layer names one.
const DEFAULT_TEMPLATE = 'builtin/implement';
export const FLOW: Flow & { conflictFollowUps: number } = {
  followUps: 2,
  recheckShare: 0.25,
  reviewCommand: false,
  growth: { percent: 50, lines: 100 },
  conflictFollowUps: 3,
  gates: {
    low: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    medium: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    high: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    critical: { review: 1, fixRounds: 2, recheck: 'always', spec: true, securityReview: true },
  },
  points: { ready: { before: [] }, gate: { before: [] }, followUp: { conflict: null, redCi: [], redCiFix: [], conflictFix: [] }, merge: { before: [] }, review: { before: [], findings: [] }, pr: { before: [] } },
  default: DEFAULT_TEMPLATE,
  select: [],
  triggers: {},
  batch: { enabled: false, flow: { low: DEFAULT_TEMPLATE, medium: DEFAULT_TEMPLATE, high: DEFAULT_TEMPLATE }, issues: 5, softFiles: 80, hardFiles: 100 },
};
export const GATE_FIELDS = Object.keys(FLOW.gates.medium) as (keyof Gate)[];

export const FLOW_RANGES = {
  review: [0, 1] as const,
  fixRounds: [0, 5] as const,
  followUps: [0, 10] as const,
  growthPercent: [0, 1000] as const,
  growthLines: [0, 10_000] as const,
  batchIssues: [2, 20] as const,
  batchFiles: [1, 1000] as const,
  loopRounds: [1, 10] as const,
};
// The rounds of a review loop whose template names none.
export const LOOP_ROUNDS = 3;

// Why who's value of a gate field of risk is refused against before, the value found where from says, as the text after the value, or
// null where it is equal or tighter. Only more critical fix rounds are a tighter gate: for another class they are the user's to set.
export function looser<K extends keyof Gate>(risk: Risk, field: K, value: Gate[K], before: Gate[K], who = 'a project config', from = 'from the layers before it'): string | null {
  if (value === before) return null;
  const than = `is looser than ${String(before)} ${from}`;
  if (field === 'fixRounds') return risk !== 'critical' ? `differs from ${String(before)} ${from}: the fix rounds of low, medium and high work are the user's to set, in the user or local config` : value < before ? `${than}; ${who} may only raise it` : null;
  // A recheck ranks by its list; a review count and a switch by their number, off below on.
  const strictness = (v: Gate[K]): number => (typeof v === 'string' ? rankOf(v, RECHECKS) : Number(v));
  return strictness(value) < strictness(before) ? `${than}; ${who} may only tighten it` : null;
}
