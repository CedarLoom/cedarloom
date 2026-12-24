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

// A rule of the guard, as guard list and guard test print it.
export const GuardRule = z.object({
  id: z.string(),
  provider: z.string(),
  description: z.string(),
  kind: z.enum(['pattern', 'check', 'both']),
  match: z.array(Match),
  action: z.enum(['refuse', 'ask', 'allow']),
  // The row of the actions setting that decides the action; null where none does.
  row: z.string().nullable(),
  reason: z.string(),
  // What a call the rule reads and passes leaves in the watcher log.
  logs: z.string().nullable(),
  lifts: z.array(z.string()),
  layer: z.string(),
  state: z.enum(['on', 'off', 'changed', 'locked']),
});

// An administrator's lock on the guard for one agent. outdated: it holds, with other guard code than the installed plugin; open: its settings let the user config switch the guard off.
const GuardLock = z.object({
  agent: z.string(),
  state: z.enum(['locked', 'outdated', 'open', 'faulty', 'none']),
  problems: z.array(z.string()),
});

// cedarloom guard list --json. locked: whether an administrator locked the guard for some agent on this machine.
const GuardList = z.object({
  on: z.boolean(),
  locked: z.boolean(),
  lock: z.array(GuardLock),
  repo: z.string().nullable(),
  rules: z.array(GuardRule),
});

export const readers = [GuardList];
