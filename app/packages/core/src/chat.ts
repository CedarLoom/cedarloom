import { z } from 'zod';
import { Refusal } from './finding.ts';

export const ChatServiceName = z.enum(['telegram', 'discord', 'slack']);
export type ChatServiceName = z.infer<typeof ChatServiceName>;
export const ChatServiceBody = z.strictObject({ service: ChatServiceName });

/** An absolute path, which no bot's token is, so a token pasted by mistake never reaches a command line. */
export const ChatConnect = z.strictObject({
  service: ChatServiceName,
  tokenFile: z
    .string()
    .max(4096)
    .regex(/^(?:\/|[A-Za-z]:[\\/])/),
});
export type ChatConnect = z.infer<typeof ChatConnect>;

/** `cedarloom chat connect slack --json`: the description to make the Slack app from. */
export const ChatApp = z.object({ app: z.string() });
export type ChatApp = z.infer<typeof ChatApp>;

const ChatCode = z.object({ code: z.string(), bot: z.string(), reach: z.string().nullable() });

/** A line of `cedarloom chat connect <service> --token-file <path> --json`. */
export const ChatLine = z.union([ChatCode, z.object({ connected: ChatServiceName })]);

/** The app's latest connect of a chat service: the code to send its bot while it runs, then whether it connected. */
export const ChatPairing = z.strictObject({
  running: z.boolean(),
  service: ChatServiceName.optional(),
  said: ChatCode.optional(),
  connected: z.boolean(),
  refusal: Refusal.optional(),
});
export type ChatPairing = z.infer<typeof ChatPairing>;
