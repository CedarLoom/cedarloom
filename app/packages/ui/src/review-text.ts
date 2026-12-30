import type { ChoiceRisk, SettingField } from '@cedarloom/core';
import { otherText, text } from './message.ts';
import {
  type Cells,
  type From,
  isRounds,
  type ReviewStep,
  roundsOf,
  STARTS,
  startOf,
  stepOf,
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

/** The stops from a risk up, and never, each with whether it cannot be picked, by `refused`. */
export const fromStops = (refused: (from: From) => boolean = () => false): Stop[] =>
  STARTS.map((from) => ({ value: from, label: fromText(from), refused: refused(from) }));

// The tickets a step from the risk `from` up is for.
const whomText = (from: From): string => text('ui.settings.steps.whom', { from });

/** The value of a step in short, as a question or the line after a change names it. */
export const valueOfStep = (step: ReviewStep, values: Cells, floor: ChoiceRisk = 'low'): string => {
  if (isRounds(step)) return String(roundsOf(step, values));
  const { from, below } = startOf(step, values, floor);
  // Where every one is checked again, none is below.
  const rest = step === 'recheck' && from !== floor ? below : 'none';
  return `${fromText(from)}${text('ui.settings.steps.rest', { below: rest })}`;
};

const about = (step: ReviewStep, whom: string): string => text('ui.settings.steps.about', { step, whom });

/** What a step does from the risk `from` up, and every text a pick could show there. */
export const aboutStep = (step: ReviewStep, from: From): { shown: string; all: string[] } =>
  isRounds(step)
    ? { shown: about(step, ''), all: [] }
    : { shown: about(step, whomText(from)), all: STARTS.map((one) => about(step, whomText(one))) };

/** A setting of a step under the name its row has, so the search finds it by that in either language; any other as it is. */
export const namedStep = <T extends Pick<SettingField, 'path' | 'node'>>(field: T): T & { alias?: string } => {
  const step = stepOf(field.path.join('.'));
  if (step === null) return field;
  const node = { ...field.node, title: stepName(step) };
  return { ...field, node, alias: otherText('ui.settings.steps.name', { step }) };
};
