// The review gates: flow.gates as the config writes it, and what it gives each risk class. The app reads this module too, so it and what it
// imports hold no Node import.
import { rankOf, RECHECKS, type Risk, RISKS } from '@cedarloom/shared/ranks';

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
// Whether the gate at the dotted key below flow.gates counts for work of a class: the fix rounds name theirs, any other can start at each.
export const countsFor = (key: string, risk: Risk): boolean => (key === 'criticalFixRounds' ? risk === 'critical' : key !== 'fixRounds' || risk !== 'critical');
export const startsAt = (start: Start, risk: Risk) => rankOf(risk, STARTS) >= rankOf(start, STARTS);
const gateOf = ({ review, recheck, spec, securityReview, fixRounds, criticalFixRounds }: Gates, risk: Risk): Gate => ({
  review: startsAt(review, risk) ? 1 : 0, fixRounds: risk === 'critical' ? criticalFixRounds : fixRounds,
  recheck: startsAt(recheck.from, risk) ? 'always' : recheck.below, spec: startsAt(spec, risk), securityReview: startsAt(securityReview, risk),
});
export const gatesByRisk = (gates: Gates) => Object.fromEntries(RISKS.map((risk) => [risk, gateOf(gates, risk)])) as Record<Risk, Gate>;
// The defaults of flow.gates.
export const GATES: Gates = { review: 'low', recheck: { from: 'critical', below: 'blocking' }, spec: 'critical', securityReview: 'critical', fixRounds: 1, criticalFixRounds: 2 };
