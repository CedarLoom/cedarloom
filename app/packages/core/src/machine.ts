import { z } from 'zod';
import { IssueRef, RepoName } from './watcher-control.ts';

/** What a watcher command printed. */
export const CommandOutput = z.strictObject({ output: z.string() });
export type CommandOutput = z.infer<typeof CommandOutput>;

// A level of the watcher's log, most severe first; `cedarloom logs --level` keeps that level and those above it.
const LogLevel = z.enum(['error', 'warn', 'info', 'debug']);

/** A read of the watcher's log: how far back it goes and its least level, each as `cedarloom logs` takes it. */
export const LogQuery = z.strictObject({ since: z.enum(['1h', '6h', '24h', '7d']), level: LogLevel });
export type LogQuery = z.infer<typeof LogQuery>;

// A log line: its time, level, task (`owner/repo#12`) or repository, null for the watcher's own, and its text.
const LogLine = z.object({ time: z.iso.datetime(), level: LogLevel, ref: z.string().nullable(), text: z.string() });

/** `cedarloom logs --json`: the lines of the window and levels asked for, oldest first. */
export const LogDocument = z.object({ lines: z.array(LogLine) });

/** The newest lines of a read of the log, oldest first, and whether older lines of its window were left out. */
export const LogRead = z.strictObject({ lines: z.array(LogLine), cut: z.boolean() });
export type LogRead = z.infer<typeof LogRead>;

/** `cedarloom doctor --json`: each check of the machine's CedarLoom setup. */
export const SetupChecks = z.object({
  checks: z.array(z.object({ id: z.string(), status: z.string(), text: z.string() })),
});
export type SetupChecks = z.infer<typeof SetupChecks>;

/**
 * `cedarloom clean --dry-run --json`: each job folder and unused state folder with its age in days, size in bytes (null when
 * not read), and what the cleanup would do with it, why.
 */
export const CleanPlan = z.object({
  rows: z.array(
    z.object({
      job: z.string(),
      repo: z.string().nullable(),
      pr: z.int().nullable(),
      age: z.int(),
      bytes: z.int().nullable(),
      verdict: z.enum(['remove', 'salvage', 'prune dependencies', 'keep']),
      reason: z.string(),
    }),
  ),
});
export type CleanPlan = z.infer<typeof CleanPlan>;

/** A config key `cedarloom config set` accepts from a suggested fix; never starts with "-". */
const FixConfigKey = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,63}$/);
/** A scalar value `cedarloom config set` accepts from a suggested fix; single-line and never starts with "-". */
const FixConfigValue = z.string().regex(/^[A-Za-z0-9._/:@]{1,128}$/);
/** A validated `cedarloom` CLI fix action that the app can run on behalf of the owner; an update runs as POST /api/cli/update. */
export const CliFix = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('watcher-start') }),
  z.strictObject({ kind: z.literal('watcher-stop') }),
  z.strictObject({ kind: z.literal('watcher-poll') }),
  z.strictObject({ kind: z.literal('watcher-restart') }),
  z.strictObject({ kind: z.literal('clean') }),
  z.strictObject({ kind: z.literal('config-set'), key: FixConfigKey, value: FixConfigValue }),
  z.strictObject({ kind: z.literal('cap-double'), task: IssueRef }),
]);
export type CliFix = z.infer<typeof CliFix>;

/**
 * `cedarloom mishaps --json`: the mishap log by cause, returned ones first, then most Seen lines first, each with its kind,
 * its status and the date the owner set it, whether it returned (seen again after its repair), and the date and repository of
 * each Seen line (null where it names none).
 */
export const MishapLog = z.object({
  schema_version: z.literal(1),
  causes: z.array(
    z.object({
      slug: z.string(),
      kind: z.string(),
      status: z.string(),
      status_date: z.iso.date().nullable(),
      returned: z.boolean(),
      places: z.array(z.object({ date: z.iso.date(), repo: RepoName.nullable() })),
    }),
  ),
});
export type MishapLog = z.infer<typeof MishapLog>;

/**
 * `cedarloom health --json`: each check of how CedarLoom performs, with no model call: its id, area, status, value and
 * threshold, the command to look further, when its status last changed and what to do about it where CedarLoom can name that.
 */
export const HealthReport = z.object({
  schema_version: z.literal(1),
  at: z.iso.datetime(),
  checks: z.array(
    z.object({
      id: z.string(),
      area: z.string(),
      status: z.enum(['ok', 'warn', 'fail', 'unknown']),
      value: z.union([z.string(), z.number()]).nullable(),
      threshold: z.union([z.string(), z.number()]).nullable(),
      command: z.string(),
      since: z.iso.datetime(),
      fix: z.string().nullable(),
    }),
  ),
});
export type HealthReport = z.infer<typeof HealthReport>;
