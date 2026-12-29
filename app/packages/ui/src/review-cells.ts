import { ChoiceRisk, type JsonValue, sameSaved, type SettingField } from '@cedarloom/core';
import { type Loosening, loosening } from './setting-rank.ts';
import { type Back, isObject } from './setting-rows.ts';

const RISKS = ChoiceRisk.options;

/** The steps a review of a change has, each over the gates of the risks it is for. */
const REVIEW_STEPS = ['spec', 'securityReview', 'recheck', 'fixRounds', 'criticalFixRounds', 'review'] as const;
export type ReviewStep = (typeof REVIEW_STEPS)[number];

/** From which risk up a step runs. */
export type From = ChoiceRisk | 'never';
export const STARTS: readonly From[] = [...RISKS, 'never'];

/** A gate of one risk, `flow.gates.<risk>.<gate>`, as a place holds it. */
export interface Gate {
  risk: ChoiceRisk;
  /** The setting as the place holds it; null where it cannot hold it. */
  field: SettingField | null;
  path: readonly string[];
  /** What applies without the place's own value, and the value in force. */
  inherited: JsonValue;
  inForce: JsonValue;
  /** The layer the value in force comes from. */
  origin: Back['origin'];
}

/** The values a place sets itself of the gates of a step, by risk. */
export type Cells = Partial<Record<ChoiceRisk, JsonValue>>;

const GATE = /^flow\.gates\.([^.]+)\.([^.]+)$/;

/** The step and the risk of the dotted key of a gate, null for any other key. */
export const gateOf = (key: string): { step: ReviewStep; risk: ChoiceRisk } | null => {
  const [, level, gate] = GATE.exec(key) ?? [];
  const risk = RISKS.find((one) => one === level);
  const step = REVIEW_STEPS.find(
    (one) => one === (gate === 'fixRounds' && risk === 'critical' ? 'criticalFixRounds' : gate),
  );
  return risk === undefined || step === undefined ? null : { step, risk };
};

/** The key a step is known by, of one gate or, by `*`, of the gate of several risks. */
export const stepPath = (step: ReviewStep): string[] =>
  step === 'criticalFixRounds' ? ['flow', 'gates', 'critical', 'fixRounds'] : ['flow', 'gates', '*', step];

/** Whether a step is a number of rounds, not a risk it starts from. */
export const isRounds = (step: ReviewStep): boolean => step === 'fixRounds' || step === 'criticalFixRounds';

/** The cells that the value of a step holds. */
export const cellsOf = (value: JsonValue | undefined): Cells =>
  isObject(value)
    ? Object.fromEntries(RISKS.flatMap((risk) => (value[risk] === undefined ? [] : [[risk, value[risk]]])))
    : {};

/** The value that holds `cells`, undefined for none. */
export const heldOf = (cells: Cells): JsonValue | undefined => {
  const held = Object.entries(cells);
  return held.length === 0 ? undefined : Object.fromEntries(held);
};

/** The cells a place holds of `gates`. */
export const ownCells = (gates: readonly Gate[]): Cells =>
  Object.fromEntries(gates.flatMap(({ risk, field }) => (field?.value === undefined ? [] : [[risk, field.value]])));

/** The value of each gate once its place holds `cells`. */
export const valuesWith = (gates: readonly Gate[], cells: Cells): Cells =>
  Object.fromEntries(gates.map(({ risk, inherited }) => [risk, cells[risk] ?? inherited]));

/** Whether a gate lets its step run always. */
const isOn = (value: JsonValue | undefined): boolean => value === true || value === 'always' || Number(value) > 0;

/** What a step does as its gates are set: from which risk up it runs, null where they fit no risk to start from, and when it runs below that. */
export interface Start {
  from: From | null;
  below: 'blocking' | 'never';
}

/** From which risk up a step runs by the `values` of its gates; one with a `floor` runs for no risk below it, whatever its gate there says. */
export const startOf = (values: Cells, floor: ChoiceRisk = 'low'): Start => {
  const counted = RISKS.slice(RISKS.indexOf(floor));
  const at = counted.findIndex((risk) => isOn(values[risk]));
  const [under, over] = at === -1 ? [counted, []] : [counted.slice(0, at), counted.slice(at)];
  const fits = over.every((risk) => isOn(values[risk])) && new Set(under.map((risk) => values[risk])).size <= 1;
  return {
    from: fits ? (over[0] ?? 'never') : null,
    below: under.some((risk) => values[risk] === 'never') ? 'never' : 'blocking',
  };
};

const ON = { spec: true, securityReview: true, recheck: 'always', review: 1 } as const;

// What a gate holds below the risk its step starts from.
const offOf = (step: ReviewStep, below: Start['below']): JsonValue => {
  if (step === 'recheck') return below;
  return step === 'review' ? 0 : false;
};

// The cells that give each gate `valueAt` its risk: none where that applies anyway.
const cellsFor = (gates: readonly Gate[], valueAt: (risk: ChoiceRisk) => JsonValue): Cells =>
  Object.fromEntries(
    gates.flatMap(({ risk, inherited }) => (sameSaved(valueAt(risk), inherited) ? [] : [[risk, valueAt(risk)]])),
  );

/** The cells that let `step` run from the risk `from` up. */
export const cellsFrom = (
  step: keyof typeof ON,
  gates: readonly Gate[],
  { from, below }: Start & { from: From },
): Cells => cellsFor(gates, (risk) => (STARTS.indexOf(risk) >= STARTS.indexOf(from) ? ON[step] : offOf(step, below)));

/** The cells that give each of `gates` the number `rounds`. */
export const cellsOfRounds = (gates: readonly Gate[], rounds: number): Cells => cellsFor(gates, () => rounds);

/** The one number of rounds all of `values` hold, null where they differ. */
export const roundsOf = (values: Cells): number | null => {
  const [rounds, ...others] = new Set(Object.values(values));
  return typeof rounds === 'number' && others.length === 0 ? rounds : null;
};

/** What a change of `gates` from `before` to `after` loosens, null for nothing. */
export const looserCells = (gates: readonly Gate[], before: Cells, after: Cells): Loosening | null => {
  const [from, to] = [valuesWith(gates, before), valuesWith(gates, after)];
  const found = gates.flatMap(
    ({ risk, path }) => loosening({ path: [...path], effects: [] }, from[risk] ?? null, to[risk] ?? null) ?? [],
  );
  return found[0] === undefined ? null : { ...found[0], critical: found.some(({ critical }) => critical) };
};

/** The writes that turn the cells `held` into `next`, null to take one out; what checks more comes first, so one that fails leaves no change checked less than both do. */
export const cellWrites = (gates: readonly Gate[], held: Cells, next: Cells): { path: string[]; value: JsonValue }[] =>
  gates
    .filter(({ risk }) => !sameSaved(held[risk], next[risk]))
    .map((gate) => ({ gate, isLooser: looserCells([gate], held, next) !== null }))
    .toSorted((a, b) => Number(a.isLooser) - Number(b.isLooser))
    .map(({ gate: { path, risk } }) => ({ path: [...path], value: next[risk] ?? null }));

/** Why a step has no effect on a ticket now: no flow with a review runs at its risks, or the gate `review` skips the review there; null where it has one. */
export type Idle = 'flow' | 'review' | null;

/** Why `step` changes no ticket, by the risks whose tickets run a flow with a review and those of them whose review the gate lets run. */
export const idleOf = (
  step: ReviewStep,
  gates: readonly Gate[],
  { byFlow, byGate }: { byFlow: readonly string[]; byGate: readonly string[] },
): Idle => {
  if (!gates.some(({ risk }) => byFlow.includes(risk))) return 'flow';
  const needsReview = step !== 'spec' && step !== 'review';
  return needsReview && !gates.some(({ risk }) => byGate.includes(risk)) ? 'review' : null;
};
