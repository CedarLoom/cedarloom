// The answers of a repository whose actions are each at a level of its own; one not named asks.
import { type Answers, ASKS_ALL } from '@cedarloom/config/config';
import { ASKS_FROM, type NeedsHuman, RISKS } from '@cedarloom/shared/ranks';

const rowOf = (level: NeedsHuman) => {
  const from = ASKS_FROM[level];
  return Object.fromEntries(RISKS.map((r) => [r, from !== null && RISKS.indexOf(r) >= RISKS.indexOf(from) ? 'ask' : 'notify'])) as Answers['merge'];
};
export const answersAt = (levels: { [A in keyof Answers]?: NeedsHuman | undefined }): Answers =>
  ({ ...ASKS_ALL, ...Object.fromEntries(Object.entries(levels).map(([action, level]) => [action, rowOf(level ?? 'always')])) });
