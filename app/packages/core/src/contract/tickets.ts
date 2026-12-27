import { TICKET_STATES } from '@cedarloom/shared/ticket-states';
import { z } from 'zod';

/** `cedarloom tickets --json`: the open tickets by priority, each with its state and why. Its repository can be an outside tracker. */
export const Tickets = z.object({
  tickets: z.array(
    z.object({
      repo: z.string(),
      number: z.int().positive(),
      title: z.string(),
      url: z.url({ protocol: /^https?$/ }),
      priority: z.string().nullable(),
      risk: z.enum(['low', 'medium', 'high', 'critical']).nullable(),
      held: z.boolean(),
      state: z.enum(TICKET_STATES),
      reasons: z.array(z.string()),
    }),
  ),
});

export type Tickets = z.infer<typeof Tickets>;

export const readers = [Tickets];
