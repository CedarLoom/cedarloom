import { z } from 'zod';

/** The risk class of a default CedarLoom took in place of asking the owner, the least first. */
export const ChoiceRisk = z.enum(['routine', 'elevated', 'critical']);
export type ChoiceRisk = z.infer<typeof ChoiceRisk>;

/** The humanAt level that took a default: elevated, critical or never. */
export const ChoiceLevel = z.enum(['elevated', 'critical', 'never']);
export type ChoiceLevel = z.infer<typeof ChoiceLevel>;

/**
 * A default CedarLoom took in place of asking the owner: when (UTC), its task (`owner/repo#12`), why, the level that took
 * it, the loosest level that still asks, the choice, the comment that says it (null where none was read) and its risk.
 */
const ChoiceMade = z.object({
  at: z.iso.datetime(),
  task: z.string(),
  reason: z.string(),
  ask: ChoiceLevel,
  asks: z.enum(['every', 'elevated', 'critical']),
  choice: z.string(),
  url: z.url({ protocol: /^https$/ }).nullable(),
  risk: ChoiceRisk,
});
export type ChoiceMade = z.infer<typeof ChoiceMade>;

/** `cedarloom choices --json`: the defaults taken in the window asked for, newest first. */
export const ChoicesDocument = z.array(ChoiceMade);

/** A read of the defaults taken: how far back it goes, as `cedarloom choices --since` takes it. */
export const ChoiceQuery = z.strictObject({ since: z.enum(['24h', '7d', '30d']) });
export type ChoiceQuery = z.infer<typeof ChoiceQuery>;

/** The defaults taken in a window, newest first. */
export const ChoicesMade = z.strictObject({ choices: z.array(ChoiceMade) });
export type ChoicesMade = z.infer<typeof ChoicesMade>;

/** Whether the user config sets humanAt to never, under which the watcher asks the owner nothing. */
export const HumanAtNever = z.strictObject({ never: z.boolean() });
export type HumanAtNever = z.infer<typeof HumanAtNever>;

/** `cedarloom config show --json`: its humanAt, never or none. */
export const ConfigNever = z
  .object({ humanAt: z.string().nullish() })
  .transform(({ humanAt }): HumanAtNever => ({ never: humanAt === 'never' }));
