import { z } from 'zod';
import { TriggerNameParam } from './triggers.ts';

/** `cedarloom notify test --json`: each place notifications go, `failed` null where the test notice was sent. */
export const NotifyTest = z.object({
  places: z.array(z.object({ to: z.string(), failed: z.string().nullable() })),
});
export type NotifyTest = z.infer<typeof NotifyTest>;

/** `cedarloom hooks list --json`: each sender of incoming webhooks and its address on this machine. */
export const HookList = z.object({
  senders: z.array(z.object({ name: z.string(), url: z.string(), repo: z.string() })),
});
export type HookList = z.infer<typeof HookList>;

/** `cedarloom hooks test <name> --json`: `failed` null where every step of the test passed. */
export const HookTest = z.object({ name: z.string(), url: z.string(), failed: z.string().nullable() });
export type HookTest = z.infer<typeof HookTest>;

/** The sender a test names; a sender's name has the form of a trigger's. */
export const HookNameParam = TriggerNameParam;
