import { z } from 'zod';
import { ConfigShow } from './agents.ts';

/** The rule texts of a session, as `cedarloom config show --json` lists them, and the bytes they share. */
export const RuleTextFiles = ConfigShow.pick({ instructions: true, instructionLimit: true });

/** The own rule texts: the organization's and a repository's local one, as `cedarloom config show --json` names them. */
export const OwnRuleText = z.strictObject({ name: z.enum(['organization', 'local']) });
export type OwnRuleText = z.infer<typeof OwnRuleText>;

/** The rule texts each session gets, in order: its text, or as `error` why the session does not get it; `limit` is the bytes they share. */
export const RuleTexts = z.strictObject({
  limit: z.number(),
  texts: z.array(
    z.strictObject({
      name: z.string(),
      file: z.string(),
      bytes: z.number().nullable(),
      error: z.string().nullable(),
      text: z.string().nullable(),
    }),
  ),
});
export type RuleTexts = z.infer<typeof RuleTexts>;
