// The flow's defaults (docs/decisions/0010-flow-as-code.md); the flow key of cedarloom.json sets gates and followUps over them
// (config.mts). Per pull request (docs/watcher/follow-ups.md): followUps counted follow-ups, and conflictFollowUps conflict follow-up
// workers over every head of the default branch; past either the watcher hands the pull request to the owner.
// gates: the review depth per risk class (docs/review-loop.md): review, the reviews of the branch, 0 or 1; fixRounds, the fix rounds
// after it; recheck, when a fix round's diff is reviewed again (RECHECKS; 'blocking': only after it fixed a Blocking finding); spec,
// whether a spec with an acceptance table comes first; securityReview, whether a Claude reviewer adds the security review command.
export const RECHECKS = ['never', 'blocking', 'always'] as const;
export type Gate = { review: number; fixRounds: number; recheck: (typeof RECHECKS)[number]; spec: boolean; securityReview: boolean };
export const RISKS = ['routine', 'elevated', 'critical'] as const;
export type Risk = (typeof RISKS)[number];
export type Flow = { followUps: number; gates: Record<Risk, Gate> };
export const FLOW: Flow & { conflictFollowUps: number } = {
  followUps: 2,
  conflictFollowUps: 3,
  gates: {
    routine: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    elevated: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    critical: { review: 1, fixRounds: 2, recheck: 'always', spec: true, securityReview: true },
  },
};
export const GATE_FIELDS = Object.keys(FLOW.gates.routine) as (keyof Gate)[];

// Why a project config's value of a gate field of risk is refused against before, the value of the layers before it, as the text after
// the value, or null where it is equal or tighter. Only more critical fix rounds are a tighter gate: for another class they are the user's to set.
export function looser<K extends keyof Gate>(risk: Risk, field: K, value: Gate[K], before: Gate[K]): string | null {
  if (value === before) return null;
  const than = `is looser than ${String(before)} from the layers before it`;
  if (field === 'fixRounds') return risk !== 'critical' ? `differs from ${String(before)} from the layers before it: the fix rounds of routine and elevated work are the user's to set` : value < before ? `${than}; a project config may only raise it` : null;
  const order: readonly unknown[] = field === 'recheck' ? RECHECKS : field === 'review' ? [0, 1] : [false, true];
  return order.indexOf(value) < order.indexOf(before) ? `${than}; a project config may only tighten it` : null;
}
