import { NEEDS_HUMAN, RISKS } from '@cedarloom/shared/ranks';
import { z } from 'zod';

/** The risk class of a default CedarLoom took in place of asking the owner, the least first. */
export const ChoiceRisk = z.enum(RISKS);
export type ChoiceRisk = z.infer<typeof ChoiceRisk>;

/** The needsHuman levels, the strictest first. */
const NeedsHuman = z.enum(NEEDS_HUMAN);

/** The needsHuman level that took a default: elevated, critical or never. */
export const ChoiceLevel = NeedsHuman.exclude(['always']);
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
  asks: NeedsHuman.exclude(['never']),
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

/** Whether the user config sets needsHuman to never, under which the watcher asks the owner nothing. */
export const NeedsHumanNever = z.strictObject({ never: z.boolean() });
export type NeedsHumanNever = z.infer<typeof NeedsHumanNever>;

/** `cedarloom config show --json`: its needsHuman, never or none. */
export const ConfigNever = z
  .object({ needsHuman: z.string().nullish() })
  .transform(({ needsHuman }): NeedsHumanNever => ({ never: needsHuman === 'never' }));
