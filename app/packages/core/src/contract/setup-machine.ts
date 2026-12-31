import { z } from 'zod';
import { KnownAgent } from '../agents.ts';

/** What `cedarloom setup --machine --json` prints about the computer's agents. */
export const MachineSetup = z.object({
  agents: z.array(
    z.object({
      agent: KnownAgent,
      // The plugin's version; null without it, and for an agent whose plugin is not checked.
      plugin: z.string().nullable(),
      // null where the agent has no command that tells.
      signedIn: z.boolean().nullable(),
      signIn: z.string(),
    }),
  ),
  // The agents an install would put the plugin in.
  hosts: z.array(KnownAgent),
  codexHooks: z.string().nullable(),
});
export type MachineSetup = z.infer<typeof MachineSetup>;

export const readers = [MachineSetup];
