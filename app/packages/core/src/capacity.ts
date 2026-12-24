import { z } from 'zod';

// An account's use of a usage window in percent, and when the window resets: null while it holds no use.
const UsageWindow = z.object({ pct: z.number().min(0), resetsAt: z.iso.datetime().nullable() });

/**
 * `cedarloom usage --json`: each agent's accounts by number with their 5-hour and 7-day use and the usage
 * lines in force, in percent, from the watcher's last reading of the agent at readAt.
 */
export const UsageReport = z.object({
  agents: z.array(
    z.object({
      agent: z.string(),
      readAt: z.iso.datetime(),
      accounts: z.array(
        z.object({
          account: z.int(),
          fiveHour: UsageWindow,
          sevenDay: UsageWindow,
          lines: z.object({ fiveHour: z.number(), weekly: z.number() }),
        }),
      ),
    }),
  ),
});
export type UsageReport = z.infer<typeof UsageReport>;

// A window of an account as its reader gives it, null where it gives none.
const AccountWindow = UsageWindow.nullable();

/**
 * `cedarloom accounts --json`: each agent's accounts as its accounts provider reads them now, with the command it reads from and
 * the company they sign in with (none for OpenCode), by their opaque ids and provider names, with their state, windows, model
 * windows with the quota group each shares, and the usage lines in force; an unknown reading says why and lists no accounts.
 */
export const AccountsReport = z.object({
  agents: z.array(
    z.object({
      agent: z.string(),
      provider: z.string(),
      reader: z.string(),
      vendor: z.string().nullable(),
      state: z.enum(['read', 'unknown']),
      why: z.string().optional(),
      accounts: z.array(
        z.object({
          id: z.string(),
          name: z.string().nullable(),
          active: z.boolean(),
          disabled: z.boolean(),
          kind: z.enum(['subscription', 'api-key']),
          status: z.string(),
          readAt: z.iso.datetime().nullable(),
          fiveHour: AccountWindow,
          sevenDay: AccountWindow,
          models: z.record(
            z.string(),
            z.object({ fiveHour: AccountWindow, sevenDay: AccountWindow, group: z.string().nullable() }),
          ),
          lines: z.object({ fiveHour: z.number(), weekly: z.number(), from: z.enum(['account', 'user', 'default']) }),
        }),
      ),
    }),
  ),
});
export type AccountsReport = z.infer<typeof AccountsReport>;

/** A reading of an agent's usage the app took: the 5-hour use of each account at its time. */
export const UsageReading = z.strictObject({
  agent: z.string(),
  at: z.iso.datetime(),
  fiveHour: z.array(z.strictObject({ account: z.int(), pct: z.number().min(0) })),
});
export type UsageReading = z.infer<typeof UsageReading>;

/** The usage report, and the readings of the 24 hours before each agent's last one that the app took, oldest first. */
export const UsageResult = UsageReport.extend({ past: z.array(UsageReading) });
export type UsageResult = z.infer<typeof UsageResult>;

// The macOS memory pressure level, null where none is read.
const Pressure = z.enum(['normal', 'warn', 'critical']).nullable();
// What processes use: resident memory in bytes, CPU in percent of one core, and how many processes.
const ResourceUse = {
  rssBytes: z.number().nonnegative(),
  cpuPercent: z.number().nonnegative(),
  processes: z.int().nonnegative(),
};
/**
 * What CedarLoom uses on the machine, from `cedarloom resources --json`: the machine's memory and load, the memory
 * gate's start-hold thresholds (null when host.json cannot be read), how near each
 * resource is to the use from which the watcher holds new starts, the nearest first, CedarLoom's total, and
 * each component with its parts: per worker its job, per watcher its supervisor, run and their children.
 */
export const Resources = z.object({
  at: z.iso.datetime(),
  machine: z.object({
    totalBytes: z.number().positive(),
    usedBytes: z.number().nonnegative(),
    compressedBytes: z.number().nonnegative().nullable(),
    freeBytes: z.number().nonnegative(),
    pressure: Pressure,
    load: z.number().nonnegative(),
    cores: z.int().positive(),
    diskFreeBytes: z.number().nonnegative(),
    diskTotalBytes: z.number().positive(),
  }),
  holds: z.object({ compressedBytes: z.number().nonnegative(), freeBytes: z.number().nonnegative() }).nullable(),
  gates: z
    .array(
      z.object({
        id: z.enum(['cpu', 'memory', 'disk']),
        percent: z.number().nonnegative(),
        limit: z.number().nonnegative(),
        state: z.enum(['ok', 'hold', 'hard']),
      }),
    )
    .nullable(),
  total: z.object(ResourceUse),
  components: z.array(
    z.discriminatedUnion('id', [
      z.object({
        id: z.literal('workers'),
        ...ResourceUse,
        children: z.array(
          z.object({
            job: z.string(),
            repo: z.string(),
            number: z.int().positive().nullable(),
            agent: z.string().nullable(),
            model: z.string().nullable(),
            started: z.iso.datetime(),
            ...ResourceUse,
          }),
        ),
      }),
      z.object({
        id: z.literal('watcher'),
        ...ResourceUse,
        children: z.array(z.object({ id: z.enum(['supervisor', 'run', 'children']), ...ResourceUse })),
      }),
      z.object({ id: z.enum(['app', 'other']), ...ResourceUse }),
      z.object({
        id: z.literal('sandbox'),
        ...ResourceUse,
        vmBytes: z.number().nonnegative().nullable(),
        shared: z.boolean().nullable(),
      }),
    ]),
  ),
});
export type Resources = z.infer<typeof Resources>;

/**
 * What CedarLoom uses now, as `Resources`, and the watcher's readings of the last 24 hours, oldest first, from
 * `cedarloom resources --json --since 24h`: each reading's time, the machine's memory and pressure, and each
 * component's memory and CPU by its id.
 */
export const ResourcesPast = Resources.extend({
  past: z.array(
    z.object({
      at: z.iso.datetime(),
      machine: z.object({
        usedBytes: z.number().nonnegative(),
        compressedBytes: z.number().nonnegative().nullable(),
        freeBytes: z.number().nonnegative(),
        pressure: Pressure,
      }),
      components: z.record(
        z.string(),
        z.object({ rssBytes: z.number().nonnegative(), cpuPercent: z.number().nonnegative() }),
      ),
    }),
  ),
});
export type ResourcesPast = z.infer<typeof ResourcesPast>;
