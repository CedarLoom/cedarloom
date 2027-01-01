import { ChoiceRisk, countsFor, type JsonValue, sameSaved, type SettingField } from '@cedarloom/core';
import { type Loosening, loosening } from './setting-rank.ts';
import { type Back } from './setting-rows.ts';
import { isObject } from '@cedarloom/core';

const RISKS = ChoiceRisk.options;

/** The steps a review of a change has, each the setting `flow.gates.<step>`. */
export const REVIEW_STEPS = ['spec', 'securityReview', 'recheck', 'fixRounds', 'criticalFixRounds', 'review'] as const;
export type ReviewStep = (typeof REVIEW_STEPS)[number];

/** From which risk up a step runs. */
export type From = ChoiceRisk | 'never';
export const STARTS: readonly From[] = [...RISKS, 'never'];

/** A setting of a step, as a place holds it: the step's own, or one of the two of `recheck`. */
export interface Gate {
  /** Its key below `flow.gates`. */
  key: string;
  /** The setting as the place holds it; null where it cannot hold it. */
  field: SettingField | null;
  path: readonly string[];
  /** What applies without the place's own value, and the value in force. */
  inherited: JsonValue;
  inForce: JsonValue;
  /** The layer the value in force comes from. */
  origin: Back['origin'];
}

/** Values of the settings of a step, by their key below `flow.gates`. */
export type Cells = Partial<Record<string, JsonValue>>;

const GATE = /^flow\.gates\.(([^.]+).*)$/;

/** The step the setting `key` is of, null for any other setting. */
export const stepOf = (key: string): ReviewStep | null => {
  const name = GATE.exec(key)?.[2];
  return REVIEW_STEPS.find((one) => one === name) ?? null;
};

/** The key of a setting below `flow.gates`. */
export const gateKey = (key: string): string => GATE.exec(key)?.[1] ?? key;

/** The path of the setting a step is. */
export const stepPath = (step: ReviewStep): string[] => ['flow', 'gates', step];

/** Whether a step is a number of rounds, not a risk it starts from. */
export const isRounds = (step: ReviewStep): step is 'fixRounds' | 'criticalFixRounds' =>
  step === 'fixRounds' || step === 'criticalFixRounds';

/** The number of rounds a step of rounds has by `cells`. */
export const roundsOf = (step: ReviewStep, cells: Cells): number => Number(cells[step]);

/** The key of the setting that holds from which risk up a step runs. */
export const startKey = (step: ReviewStep): string => (step === 'recheck' ? 'recheck.from' : step);
export const BELOW_KEY = 'recheck.below';

/** The cells that the value of a step holds. */
export const cellsOf = (step: ReviewStep, value: JsonValue | undefined): Cells => {
  if (step !== 'recheck') return value === undefined || value === null ? {} : { [step]: value };
  if (!isObject<JsonValue>(value)) return {};
  return Object.fromEntries(
    ['from', 'below'].flatMap((part) => (value[part] === undefined ? [] : [[`recheck.${part}`, value[part]]])),
  );
};

/** The value of a step that holds `cells`, undefined for none. */
export const heldOf = (step: ReviewStep, cells: Cells): JsonValue | undefined => {
  if (step !== 'recheck') return cells[step];
  const held = Object.entries(cells).flatMap(([key, value]) =>
    value === undefined ? [] : [[key.replace('recheck.', ''), value] as const],
  );
  return held.length === 0 ? undefined : Object.fromEntries(held);
};

/** The cells a place holds of `gates`. */
export const ownCells = (gates: readonly Gate[]): Cells =>
  Object.fromEntries(gates.flatMap(({ key, field }) => (field?.value === undefined ? [] : [[key, field.value]])));

/** The value of each gate once its place holds `cells`. */
export const valuesWith = (gates: readonly Gate[], cells: Cells): Cells =>
  Object.fromEntries(gates.map(({ key, inherited }) => [key, cells[key] ?? inherited]));

/** The cells that give the gates `values`: none where that applies anyway. */
export const cellsFor = (gates: readonly Gate[], values: Cells): Cells =>
  Object.fromEntries(
    gates.flatMap(({ key, inherited }) => {
      const value = values[key];
      return value === undefined || sameSaved(value, inherited) ? [] : [[key, value]];
    }),
  );

/** What a step does as its gates are set: from which risk up it runs, and when a fix is checked again below that. */
export interface Start {
  from: From;
  below: 'blocking' | 'never';
}

/** From which risk up a step runs by the `values` of its gates; one with a `floor` runs for no risk below it, whatever its gate says. */
export const startOf = (step: ReviewStep, values: Cells, floor: ChoiceRisk = 'low'): Start => {
  const held = STARTS.find((one) => one === values[startKey(step)]) ?? 'never';
  return {
    from: STARTS.indexOf(held) < STARTS.indexOf(floor) ? floor : held,
    below: values[BELOW_KEY] === 'never' ? 'never' : 'blocking',
  };
};

/** What a change of `gates` from `before` to `after` loosens, null for nothing. */
export const looserCells = (gates: readonly Gate[], before: Cells, after: Cells): Loosening | null => {
  const [from, to] = [valuesWith(gates, before), valuesWith(gates, after)];
  const found = gates.flatMap(
    ({ key, path }) => loosening({ path: [...path], effects: [] }, from[key] ?? null, to[key] ?? null) ?? [],
  );
  return found[0] === undefined ? null : { ...found[0], critical: found.some(({ critical }) => critical) };
};

/** The writes that turn the cells `held` into `next`, null to take one out; what checks more comes first, so one that fails leaves no change checked less than both do. */
export const cellWrites = (gates: readonly Gate[], held: Cells, next: Cells): { path: string[]; value: JsonValue }[] =>
  gates
    .filter(({ key }) => !sameSaved(held[key], next[key]))
    .map((gate) => ({ gate, isLooser: looserCells([gate], held, next) !== null }))
    .toSorted((a, b) => Number(a.isLooser) - Number(b.isLooser))
    .map(({ gate: { path, key } }) => ({ path: [...path], value: next[key] ?? null }));

/** Why a step has no effect on a ticket now: no flow with a review runs at its risks, or the gate `review` skips the review there; null where it has one. */
export type Idle = 'flow' | 'review' | null;

/** Why `step` changes no ticket, by the risks whose tickets run a flow with a review and those of them whose review the gate lets run. */
export const idleOf = (
  step: ReviewStep,
  { byFlow, byGate }: { byFlow: readonly ChoiceRisk[]; byGate: readonly ChoiceRisk[] },
): Idle => {
  if (!byFlow.some((risk) => countsFor(step, risk))) return 'flow';
  const needsReview = step !== 'spec' && step !== 'review';
  return needsReview && !byGate.some((risk) => countsFor(step, risk)) ? 'review' : null;
};
