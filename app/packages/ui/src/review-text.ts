import type { ChoiceRisk, JsonValue, SettingField } from '@cedarloom/core';
import { text } from './message.ts';
import {
  type Cells,
  type From,
  FROMS,
  gateOf,
  isRounds,
  type ReviewStep,
  roundsOf,
  type Start,
  startOf,
  stepPath,
} from './review-cells.ts';
import type { Stop } from './stop-slider.tsx';

const riskText = (risk: string): string => text('ui.agents.risk', { risk });

/** The name of a step as its row shows it. */
export const stepName = (step: ReviewStep): string => text('ui.settings.steps.name', { step });

/** The dotted key of a step as its row shows it. */
export const stepKey = (step: ReviewStep): string => stepPath(step).join('.');

/** A stop of a slider from a risk up, or that what is set fits none. */
export const fromText = (from: From | null): string => {
  if (from === null) return text('ui.settings.steps.custom');
  return from === 'never' ? text('ui.autonomy.stop', { stop: 'none' }) : riskText(from);
};

/** The stops from a risk up, and never, each with why it cannot be picked, by `refused`. */
export const fromStops = (refused: (from: From) => string | null = () => null): Stop[] =>
  FROMS.map((from) => ({ value: from, label: fromText(from), refused: refused(from) }));

/** The tickets a step from the risk `from` up is for, null for some set by hand. */
export const whomText = (from: From | null): string => text('ui.settings.steps.whom', { from: from ?? 'custom' });

// A value of a gate as its row lists it: rounds as their number, any other in words.
const cellText = (value: JsonValue): string =>
  typeof value === 'number'
    ? String(value)
    : text('ui.settings.steps.cell', { value: typeof value === 'string' ? value : String(value === true) });

// The value of each risk, for one no stop fits.
const eachText = (values: Cells): string =>
  Object.entries(values)
    .map(([risk, value]) => `${riskText(risk)}: ${cellText(value)}`)
    .join(', ');

/** The value of a step in short, as a question or the line after a change names it. */
export const valueOfStep = (step: ReviewStep, values: Cells, floor?: ChoiceRisk): string => {
  if (isRounds(step)) return String(roundsOf(values) ?? eachText(values));
  const { from, below } = startOf(values, floor);
  if (from === null) return eachText(values);
  // Where every one is checked again, none is below.
  const rest = step === 'recheck' && from !== 'low' && from !== floor ? below : 'none';
  return `${fromText(from)}${text('ui.settings.steps.rest', { below: rest })}`;
};

const about = (step: ReviewStep, whom: string): string => text('ui.settings.steps.about', { step, whom });

/** What a step does with `values`, and every text a pick could show there. */
export const aboutStep = (step: ReviewStep, values: Cells, start: Start): { shown: string; all: string[] } => {
  if (isRounds(step)) {
    const hand = roundsOf(values) === null ? ` ${text('ui.settings.steps.custom')}: ${eachText(values)}.` : '';
    return { shown: `${about(step, '')}${hand}`, all: [] };
  }
  const { from } = start;
  const shown = about(step, whomText(from));
  return {
    shown: from === null ? `${shown} ${eachText(values)}.` : shown,
    all: FROMS.map((one) => about(step, whomText(one))),
  };
};

/** A gate's setting under the name its row has, so the search finds it by that; any other as it is. */
export const namedStep = <T extends Pick<SettingField, 'path' | 'node'>>(field: T): T => {
  const gate = gateOf(field.path.join('.'));
  return gate === null ? field : { ...field, node: { ...field.node, title: stepName(gate.step) } };
};
