// The review gates and the flow's defaults (docs/decisions/0010-flow-as-code.md).
import { fold } from '@cedarloom/shared/fold';
import { rankOf, RECHECKS, type Risk, RISKS } from '@cedarloom/shared/ranks';
import type { Points } from './flow-points.mts';
import type { LayeredRule } from './flow-select.mts';
import { DEFAULT_FLOW } from './review-choice.mts';
import type { TriggerSpec } from './triggers.mts';

// The gates of one class's work, as the checks read them and a run records them.
export type Gate = { review: number; fixRounds: number; recheck: (typeof RECHECKS)[number]; spec: boolean; securityReview: boolean };
export const GATE_FIELDS = ['review', 'fixRounds', 'recheck', 'spec', 'securityReview'] as const satisfies (keyof Gate)[];
// Where a gate starts: at a class, which every higher one has too, or never; the strictest first.
export const STARTS = [...RISKS, 'never'] as const;
export type Start = (typeof STARTS)[number];
// What a class below recheck.from takes: a recheck always is from's to give.
export const BELOW = RECHECKS.filter((r) => r !== 'always');
// flow.gates as the config writes it: the class each of review, spec and securityReview starts from; recheck: always from the class from,
// below for the ones under it; the fix rounds of low, medium and high work, and of critical work.
export type Gates = { review: Start; recheck: { from: Start; below: (typeof BELOW)[number] }; spec: Start; securityReview: Start; fixRounds: number; criticalFixRounds: number };
export const GATE_KEYS = ['review', 'recheck', 'spec', 'securityReview', 'fixRounds', 'criticalFixRounds'] as const satisfies (keyof Gates)[];
const startsAt = (start: Start, risk: Risk) => rankOf(risk, STARTS) >= rankOf(start, STARTS);
const gateOf = ({ review, recheck, spec, securityReview, fixRounds, criticalFixRounds }: Gates, risk: Risk): Gate => ({
  review: startsAt(review, risk) ? 1 : 0, fixRounds: risk === 'critical' ? criticalFixRounds : fixRounds,
  recheck: startsAt(recheck.from, risk) ? 'always' : recheck.below, spec: startsAt(spec, risk), securityReview: startsAt(securityReview, risk),
});
export const gatesByRisk = (gates: Gates) => Object.fromEntries(RISKS.map((risk) => [risk, gateOf(gates, risk)])) as Record<Risk, Gate>;
// The defaults of flow.gates.
export const GATES: Gates = { review: 'low', recheck: { from: 'critical', below: 'blocking' }, spec: 'critical', securityReview: 'critical', fixRounds: 1, criticalFixRounds: 2 };
// The class risk labels (<prefix>:<class>, names folded, prefixes as labels.risk gives them) give an issue or pull request: the highest
// one's, null without one.
export function labelRisk(labels: readonly string[], prefixes: readonly string[]): Risk | null {
  const named = (name: string) => labels.some((label) => prefixes.some((prefix) => fold(label) === fold(`${prefix}:${name}`)));
  return RISKS.findLast(named) ?? null;
}
// gates: what the config's gates give each class (gatesByRisk). default: the flow template a run follows when no selection rule picks another (packages/flow/src/flow-plan.mts compiles it); select: those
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
export const FLOW: Flow & { conflictFollowUps: number } = {
  followUps: 2,
  recheckShare: 0.25,
  reviewCommand: false,
  growth: { percent: 50, lines: 100 },
  conflictFollowUps: 3,
  gates: gatesByRisk(GATES),
  points: { ready: { before: [] }, gate: { before: [] }, followUp: { conflict: null, redCi: [], redCiFix: [], conflictFix: [] }, merge: { before: [] }, review: { before: [], findings: [] }, pr: { before: [] } },
  default: DEFAULT_FLOW,
  select: [],
  triggers: {},
  batch: { enabled: false, flow: { low: DEFAULT_FLOW, medium: DEFAULT_FLOW, high: DEFAULT_FLOW }, issues: 5, softFiles: 80, hardFiles: 100 },
};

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
