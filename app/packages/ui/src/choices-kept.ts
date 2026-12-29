import {
  actionRows,
  autonomyLevel,
  ChoiceLevel,
  type ChoiceRisk,
  type SettingValues,
  withAutonomy,
} from '@cedarloom/core';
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

// The levels, the strictest first; a level below another asks about more.
const LEVELS: readonly string[] = ['none', ...ChoiceLevel.options];

// Whether the merge row, the level's answers with those of the autonomy table over them, asks at `risk`.
const mergeAsks = (user: SettingValues, risk: ChoiceRisk): boolean =>
  actionRows(user).some(
    ({ action, upTo, risks }) => action === 'merge' && (upTo === null || risks.indexOf(risk) > risks.indexOf(upTo)),
  );

/**
 * What the user config does the next time a choice like `made` comes: it `asks`, a stricter `level` makes it ask, or the merge
 * `row` of the autonomy table answers at every level. A level of the user's own has no place in the order, so only its merge row tells.
 */
export const nextTime = (
  user: SettingValues,
  { choice, risk, asks }: Pick<ChoiceMade, 'choice' | 'risk' | 'asks'>,
): 'asks' | 'level' | 'row' => {
  // shortcut: a merge past sensitive paths or new dependencies reads 'merge' too and is judged by the merge row; judge it by its own once `cedarloom choices --json` names the action.
  if (choice === 'merge') {
    if (mergeAsks(user, risk)) return 'asks';
    return mergeAsks(withAutonomy(user, { level: asks }), risk) ? 'level' : 'row';
  }
  const at = LEVELS.indexOf(autonomyLevel(user));
  return at !== -1 && at <= LEVELS.indexOf(asks) ? 'asks' : 'level';
};
