import type { ChoiceLevel, ChoiceRisk } from '@cedarloom/core';
import type { components } from './openapi.d.ts';

export type ChoiceMade = components['schemas']['ChoicesMade']['choices'][number];

/** The choices of the risk and level picked, every one where none is, whose task the repository filter keeps. */
export const keptChoices = (
  choices: readonly ChoiceMade[],
  { risk, level }: { risk: ChoiceRisk | undefined; level: ChoiceLevel | undefined },
  keep: (task: string) => boolean,
): ChoiceMade[] =>
  choices.filter(
    (made) =>
      keep(made.task) && (risk === undefined || made.risk === risk) && (level === undefined || made.ask === level),
  );
