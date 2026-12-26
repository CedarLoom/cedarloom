import { z } from 'zod';

// One entry of what a rule matches: every field it names must match. A check in code names itself in words.
const Match = z.object({
  check: z.string().optional(),
  command: z.string().optional(),
  option: z.string().optional(),
  provider: z.string().optional(),
  method: z.string().optional(),
  route: z.string().optional(),
  mutation: z.string().optional(),
  path: z.string().optional(),
  setting: z.string().optional(),
});

// A shell command, a file tool's write of text to the file at path, whose text an own rule leaves empty, or an MCP tool with its input.
const Example = z.union([
  z.string(),
  z.object({ path: z.string(), text: z.string() }),
  z.object({ tool: z.string(), input: z.record(z.string(), z.unknown()) }),
]);

// A rule of the guard, as guard list and guard test print it.
export const GuardRule = z.object({
  // An own rule's starts with custom-; two config files may each give one of the same id, which origin tells apart.
  id: z.string(),
  // own for an own rule, whose description and reason are the repository's words where layer is project.
  provider: z.string(),
  description: z.string(),
  kind: z.enum(['pattern', 'check', 'both']),
  match: z.array(Match),
  action: z.enum(['refuse', 'ask', 'allow']),
  // What the guard does with a match while no setting says so.
  ships: z.enum(['refuse', 'ask', 'allow']),
  // The row of the actions setting that decides the action; null where none does.
  row: z.string().nullable(),
  reason: z.string(),
  // What a call the rule reads and passes leaves in the watcher log.
  logs: z.string().nullable(),
  lifts: z.array(z.string()),
  // The config layer that gives an own rule; null for a rule built in.
  origin: z.string().nullable(),
  // The config layer that decides the action.
  layer: z.string(),
  state: z.enum(['on', 'off', 'changed', 'locked']),
  // Calls the rule refuses and the nearest ordinary ones it lets pass, with the default config; when: what else must hold for them, or null.
  examples: z.object({ refused: z.array(Example), passes: z.array(Example), when: z.string().nullable() }),
});

// An administrator's lock on the guard for one agent. outdated: it holds, with other guard code than the installed plugin; open: its settings let the user config switch the guard off.
const GuardLock = z.object({
  agent: z.string(),
  state: z.enum(['locked', 'outdated', 'open', 'faulty', 'none']),
  problems: z.array(z.string()),
});

// What a rule refused in the last seven days: how often, and the newest three, each with the commands the action log holds of it or the files it would have written.
const Refusals = z.object({
  count: z.number(),
  examples: z.array(z.object({ at: z.string(), commands: z.array(z.string()) })),
});

// cedarloom guard list --json. locked: whether an administrator locked the guard for some agent on this machine.
export const GuardList = z.object({
  on: z.boolean(),
  locked: z.boolean(),
  lock: z.array(GuardLock),
  repo: z.string().nullable(),
  // The config files left out as refused, each with its first error.
  warnings: z.array(z.string()),
  // since: from when on each rule's refusals count. problem: why the action log gives no count, else null.
  refusals: z.object({ since: z.string(), problem: z.string().nullable() }),
  // refusals: null where the action log gives no count.
  rules: z.array(GuardRule.extend({ refusals: Refusals.nullable() })),
});

export const readers = [GuardList];
