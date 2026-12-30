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
 * One thing that happened: an action of a write command (by `cli`, `app` or an `agent`, whose name and session id it holds where known), an event or default of the watcher, a refusal of the guard or a decision of a run; `task` is its `owner/repo#n` where its log names one. A
 * config write holds its `config`; an action's outcome is ok or refused, a task event's the end of its task.
 */
const HistoryEntry = z.object({
  at: z.iso.datetime(),
  kind: z.enum(['action', 'task', 'choice', 'refusal', 'decision']),
  task: z.string().nullable(),
  actor: z.enum(['cli', 'app', 'telegram', 'discord', 'slack', 'agent', 'watcher', 'owner']),
  agent: z.string().nullable(),
  session: z.string().nullable(),
  repo: z.string().nullable(),
  command: z.string(),
  target: z.string(),
  outcome: z.string().nullable(),
  reason: z.string().nullable(),
  /** The user's note to a worker, of `cedarloom tell` and `cedarloom retry`, and a hand back's summary. */
  note: z.string().optional(),
  config: ConfigWrite.nullable(),
});
type HistoryEntry = z.infer<typeof HistoryEntry>;

// Whether a write of one key changes the value of the other: the same key, a parent of it or a child of it.
const overlaps = (a: string, b: string): boolean => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

// The list of the user config a scope writes in, and the section of `repo` there, in lower case, as the CLI finds a name in any case; null
// for a scope of another file.
const sectionOf = (scope: string, repo: string): { list: string; section: string } | null => {
  if (scope === 'local') return { list: 'repos', section: `repos.${repo}`.toLowerCase() };
  return scope === 'owner' ? { list: 'owners', section: `owners.${repo.split('/')[0] ?? ''}`.toLowerCase() } : null;
};

// Whether a write changed the value of `key` in the user config. A repository's name may hold dots, so its section is compared whole.
const changes = ({ repo, config }: HistoryEntry, key: string): boolean => {
  if (config === null) return false;
  if (config.scope === 'user') return overlaps(config.key, key);
  const written = repo === null ? null : sectionOf(config.scope, repo);
  if (written === null) return false;
  const at = key.toLowerCase();
  if (at === written.list || at === written.section) return true;
  return (
    at.startsWith(`${written.section}.`) && overlaps(at.slice(written.section.length + 1), config.key.toLowerCase())
  );
};

/**
 * Whether an entry reverts, given the entries that followed it: an ok config set of the user config whose old value was
 * set and not a secret, and which no later write of that file, in whatever scope, changed again, as the old value would replace that one.
 */
export const revertable = (entry: HistoryEntry, entries: readonly HistoryEntry[]): boolean => {
  const { at, command, outcome, config } = entry;
  return (
    command === 'config set' &&
    outcome === 'ok' &&
    config?.scope === 'user' &&
    !config.redacted &&
    config.before != null &&
    !entries.some((e) => e.at > at && e.outcome === 'ok' && changes(e, config.key))
  );
};

/** `cedarloom history --json`: the entries in the window asked for, newest first. */
export const HistoryDocument = z.array(HistoryEntry);

/** A read of the history: how far back it goes, as `cedarloom history --since` takes it. */
export const HistoryQuery = z.strictObject({ since: z.enum(['24h', '7d', '30d', '90d']) });
export type HistoryQuery = z.infer<typeof HistoryQuery>;

/** The entries in a window, newest first. */
export const History = z.strictObject({ entries: z.array(HistoryEntry) });
export type History = z.infer<typeof History>;

/** The config write to revert: its action's time and target, as the history lists them. */
export const HistoryRevert = z.strictObject({ at: z.iso.datetime(), target: z.string().min(1) });
export type HistoryRevert = z.infer<typeof HistoryRevert>;
