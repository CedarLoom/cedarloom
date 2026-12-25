import { z } from 'zod';
import { GuardList, GuardRule } from './contract/guard-list.ts';
import { GuardAnswer } from './contract/guard-test.ts';

export { GuardAnswer, GuardList, GuardRule };
export type GuardRule = z.infer<typeof GuardRule>;
export type GuardList = z.infer<typeof GuardList>;
export type GuardAnswer = z.infer<typeof GuardAnswer>;

/** A shell command, or the path of a file a session would write, to ask the guard about; no argument of a program holds a NUL. */
export const GuardTest = z.strictObject({
  kind: z.enum(['command', 'path']),
  text: z
    .string()
    .min(1)
    .max(10_000)
    .regex(/^[^\0]*$/),
});
export type GuardTest = z.infer<typeof GuardTest>;
