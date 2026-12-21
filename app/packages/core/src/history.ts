import { z } from 'zod';

/** A config write: the scope and key as the config set command takes them and the values before and after, null where redacted or unset. */
const ConfigWrite = z.object({
  scope: z.string(),
  key: z.string(),
  before: z.unknown(),
  after: z.unknown(),
  redacted: z.boolean(),
});
type ConfigWrite = z.infer<typeof ConfigWrite>;

/**
 * One thing that happened: an action of a write command (by `cli` or `app`), or an event or default of the watcher. A
 * config write holds its `config`; an action's outcome is ok or refused, a task event's the end of its task.
 */
const HistoryEntry = z.object({
  at: z.iso.datetime(),
  kind: z.enum(['action', 'task', 'choice']),
  actor: z.enum(['cli', 'app', 'watcher']),
  repo: z.string().nullable(),
  command: z.string(),
  target: z.string(),
  outcome: z.string().nullable(),
  reason: z.string().nullable(),
  config: ConfigWrite.nullable(),
});
type HistoryEntry = z.infer<typeof HistoryEntry>;

/** `cedarloom history --json`: the entries in the window asked for, newest first. */
export const HistoryDocument = z.array(HistoryEntry);

/** A read of the history: how far back it goes, as `cedarloom history --since` takes it. */
export const HistoryQuery = z.strictObject({ since: z.enum(['24h', '7d', '30d']) });
export type HistoryQuery = z.infer<typeof HistoryQuery>;

/** The entries in a window, newest first. */
export const History = z.strictObject({ entries: z.array(HistoryEntry) });
export type History = z.infer<typeof History>;

/** The config write to revert: its action's time and target, as the history lists them. */
export const HistoryRevert = z.strictObject({ at: z.iso.datetime(), target: z.string().min(1) });
export type HistoryRevert = z.infer<typeof HistoryRevert>;
