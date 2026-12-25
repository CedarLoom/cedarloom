import { z } from 'zod';
import { GuardRule } from './guard-list.ts';

// cedarloom guard test --json. depends: refused, or as otherwise says where what asks names answers so. rule: the one that decides;
// rules: each that matches.
export const GuardAnswer = z.object({
  on: z.boolean(),
  locked: z.boolean(),
  outcome: z.enum(['passes', 'logged', 'refused', 'depends']),
  otherwise: z.enum(['passes', 'logged']).nullable(),
  rule: z.string().nullable(),
  reason: z.string().nullable(),
  asks: z.array(z.string()),
  rules: z.array(GuardRule),
});

export const readers = [GuardAnswer];
