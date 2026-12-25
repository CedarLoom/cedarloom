import { z } from 'zod';
import { GuardRule, readers as listReaders } from './contract/guard-list.ts';
import { readers as testReaders } from './contract/guard-test.ts';

export { GuardRule };
export type GuardRule = z.infer<typeof GuardRule>;

/** `cedarloom guard list --json`, as the contract reads it. */
export const GuardList = z.union(listReaders);
export type GuardList = z.infer<typeof GuardList>;

/** `cedarloom guard test --json`, as the contract reads it. */
export const GuardAnswer = z.union(testReaders);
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
