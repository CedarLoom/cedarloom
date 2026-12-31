import { z } from 'zod';
import { Owner, RepoName } from './watcher-control.ts';

// In US dollars at public list prices, null without a price for the model.
const Cost = z.number().nonnegative().nullable();

// A phase's span: its end null when it never closed, so it lasts to the task's end, or to now while the task runs.
// Times as toISOString writes them, so they order as text.
const Span = z.object({ start: z.iso.datetime(), end: z.iso.datetime().nullable() });
const Ended = z.object({ start: z.iso.datetime(), end: z.iso.datetime() });
// A task's waits by cause in hours, as cedarloom tasks --json prints them.
const WAIT_FIELDS = {
  queue: z.number().nonnegative(),
  owner: z.number().nonnegative(),
  ci: z.number().nonnegative(),
  limit: z.number().nonnegative(),
};
const TaskWaits = z.object(WAIT_FIELDS);

// Review findings by severity.
export const FindingCounts = z.object({ blocking: z.int(), important: z.int(), minor: z.int() });

/**
 * `cedarloom tasks --json`: the watcher's task records, from queue or claim to merge, each with its title, author and class, its phases, its follow-up
 * and conflict rounds, its workers' agents and tokens per model and hashed account, its score (null while it runs and when it ended in the queue), each phase's share of its time
 * and tokens, and its waits by cause.
 */

export const TaskRecords = z.array(
  z.object({
    repo: RepoName,
    // The outside tracker (`providers.issueMap`) that holds its issue; null for the repository's own.
    tracker: z.string().nullable(),
    issue: z.int().positive().nullable(),
    pr: z.int().positive().nullable(),
    // What the issue tracker says of it, null while the watcher has not read it; an author of a group without a name is a deleted account.
    title: z.string().nullable(),
    author: z.string().nullable(),
    authorGroup: z.enum(['team', 'outside', 'bot']).nullable(),
    priority: z.string().nullable(),
    flow: z.string().nullable(),
    risk: z.string().nullable(),
    outcome: z.string().nullable(),
    start: z.iso.datetime(),
    end: z.iso.datetime().nullable(),
    reverted: z.iso.datetime().nullable(),
    phases: z.object({
      queued: Span.nullable(),
      claimed: Span.nullable(),
      build: Span.nullable(),
      push: Span.nullable(),
      ci: z.array(Ended.extend({ result: z.enum(['red', 'green']) })),
      review: z.array(Ended),
      fix: z.array(Ended),
      owner: z.array(Span),
      merge: Span.nullable(),
    }),
    counts: z.object({
      ciRed: z.int(),
      ciGreen: z.int(),
      findings: FindingCounts,
      followUps: z.int(),
      conflicts: z.int(),
      questions: z.int(),
    }),
    jobs: z.array(
      z.object({
        kind: z.string(),
        step: z.string(),
        start: z.iso.datetime(),
        agent: z.string().nullable(),
        outcome: z.string().nullable(),
        tokens: z
          .array(
            z.object({
              model: z.string(),
              account: z.string().nullable(),
              input_tokens: z.int(),
              output_tokens: z.int(),
              cache_creation_input_tokens: z.int(),
            }),
          )
          .nullable(),
        // Null with features.scores off.
        calls: z.object({ failed: z.int(), repeated: z.int() }).nullable(),
        // Why it ended failed, timed out, stalled, stopped or capped: its class and the text the watcher logs.
        reason: z.object({ class: z.string(), text: z.string() }).nullable(),
        ownerWaits: z.array(z.object({ from: z.iso.datetime(), to: z.iso.datetime() })),
      }),
    ),
    score: z.number().nullable(),
    shares: z.object({
      time: z.record(z.string(), z.number()),
      tokens: z.record(z.string(), z.number()).nullable(),
    }),
    waits: TaskWaits,
  }),
);
export type TaskRecords = z.infer<typeof TaskRecords>;

const TaskRecord = TaskRecords.element;
const { phases: Phases, counts: Counts, jobs: Jobs } = TaskRecord.shape;
const Tokens = Jobs.element.shape.tokens.unwrap().element;

/** The records of `cedarloom tasks --json` with what a list, a filter or a count of tasks shows: no time per phase, wait or account. */
export const TaskRows = z.array(
  TaskRecord.omit({ shares: true, waits: true }).extend({
    phases: Phases.pick({ queued: true, claimed: true, build: true, push: true, owner: true }).extend({
      ci: z.array(Phases.shape.ci.element.pick({ result: true })),
    }),
    counts: Counts.pick({ followUps: true, conflicts: true }),
    jobs: z.array(
      Jobs.element
        .pick({ kind: true, start: true, agent: true, reason: true, ownerWaits: true })
        .extend({ tokens: z.array(Tokens.omit({ account: true })).nullable() }),
    ),
  }),
);
export type TaskRows = z.infer<typeof TaskRows>;
/** The task rows as the app answers them. */
export const TaskList = z.object({ tasks: TaskRows });
export type TaskList = z.infer<typeof TaskList>;

/** How far back a read of tasks goes, passed to cedarloom as `--since`: a task that ended since then or has not ended. */
export const TaskWindow = z.strictObject({
  since: z
    .string()
    .regex(/^[1-9]\d{0,6}[hd]$/)
    .optional(),
});
export type TaskWindow = z.infer<typeof TaskWindow>;

const TaskName = TaskRecord.pick({ repo: true, issue: true, pr: true });
// What endedInQueue reads.
const InQueue = TaskRecord.pick({ outcome: true }).extend({
  phases: Phases.pick({ push: true }),
  jobs: z.array(Jobs.element.pick({ kind: true })),
});
/** The records of `cedarloom tasks --json` that name a task and tell when and how it ended. */
export const TaskEnds = z.array(
  TaskName.extend(TaskRecord.pick({ start: true, end: true }).shape).extend(InQueue.shape),
);
/** The records of `cedarloom tasks --json` with the hours each task took and waited. */
export const TaskHours = z.array(TaskEnds.element.extend(TaskRecord.pick({ waits: true }).shape));
export type TaskHours = z.infer<typeof TaskHours>;
/** The records of `cedarloom tasks --json` with each phase's share of the task's time. */
export const TaskTimes = z.array(
  TaskEnds.element.extend({ tracker: TaskRecord.shape.tracker, shares: TaskRecord.shape.shares.pick({ time: true }) }),
);
export type TaskTimes = z.infer<typeof TaskTimes>;

/** The names of the tasks, the last ended first and those that run before them; inQueue: it ended before a worker took it. */
export const TaskNames = z.object({
  tasks: z.array(
    TaskName.extend(TaskRecord.pick({ start: true, outcome: true }).shape).extend({ inQueue: z.boolean() }),
  ),
});
export type TaskNames = z.infer<typeof TaskNames>;

/** The records of `cedarloom tasks --json` with the tokens of each worker. */
export const TaskTokens = z.array(
  TaskName.extend({
    jobs: z.array(
      Jobs.element
        .pick({ start: true })
        .extend({ tokens: z.array(Tokens.omit({ account: true, model: true })).nullable() }),
    ),
  }),
);
/** The input, output and cache write tokens of each worker of the tasks, null where they are not known. */
export const TaskTokenList = z.object({
  tasks: z.array(TaskName.extend({ jobs: z.array(z.object({ start: z.iso.datetime(), tokens: z.int().nullable() })) })),
});
export type TaskTokenList = z.infer<typeof TaskTokenList>;

/** The task a page opens: that of the issue and pull request that started then, else the newest one of the pull request or the issue. */
export const TaskQuery = z.strictObject({
  repo: RepoName,
  issue: z.coerce.number().int().positive().optional(),
  pr: z.coerce.number().int().positive().optional(),
  start: z.iso.datetime().optional(),
});
export type TaskQuery = z.infer<typeof TaskQuery>;
/** The records of `cedarloom tasks --json` with the cost of each token row and the step it was spent in. */
export const CostedTasks = z.array(
  TaskRecord.extend({
    jobs: z.array(
      Jobs.element.extend({
        tokens: z.array(Tokens.extend({ step: z.string(), cost_usd: Cost })).nullable(),
      }),
    ),
  }),
);
export type CostedTasks = z.infer<typeof CostedTasks>;

/** The whole record of a task, null for none, and each phase's median time over the finished tasks of its repository, in milliseconds. */
export const TaskOpened = z.object({ task: CostedTasks.element.nullable(), typical: z.record(z.string(), z.number()) });
export type TaskOpened = z.infer<typeof TaskOpened>;

/** A window of the measures, passed to cedarloom as `--since`. */
export const MeasureWindow = z.enum(['7d', '30d', '90d']);
export type MeasureWindow = z.infer<typeof MeasureWindow>;

// The median hours of the merged changes: claim to pull request, pull request to the owner's first phase, that phase to merge, claim to merge.
const MedianHours = z.object({
  claimToPr: z.number(),
  prToOwner: z.number(),
  ownerToMerge: z.number(),
  claimToMerge: z.number(),
});

/**
 * `cedarloom measures --json`: the tune measures of one window, or with `--by day` of each UTC day it touches; firstTryRate
 * is 0 where no task ended, heldByReason counts the held starts by the class of their reason.
 */
export const Measures = z.object({
  merges: z.int(),
  firstTryRate: z.number(),
  ownerStops: z.int(),
  heldStarts: z.int(),
  heldByReason: z.record(z.string(), z.int()),
  medianHours: MedianHours,
  ownerTouchesPerMerge: z.number(),
  // The merged changes a commit reverted.
  reverts: z.int(),
  // The share of the merged changes that were the main cause of a later fix within 3 days of the merge.
  fixedAfterRate: z.number(),
  // Per review bot login, its threads on the merged changes and how many a later commit of the pull request addressed.
  addressedRate: z.record(z.string(), z.object({ threads: z.int(), addressed: z.int(), rate: z.number() })),
  // The review bot threads of the second or later follow-ups that ended in the window, and the share the round gate would skip.
  roundGate: z.object({ threads: z.int(), wouldSkip: z.int(), wouldSkipShare: z.number() }),
  // The merged changes with an owner phase, what prToOwner and ownerToMerge rest on.
  runs: z.object({ withOwner: z.int() }),
  // The changed lines above which a merged change of the last 90 days was fixed again twice as often (a diff over it raises a run's risk one class); null without one.
  footprintThreshold: z.number().nullable(),
  window: z.object({ since: z.iso.datetime(), until: z.iso.datetime() }),
});
export type Measures = z.infer<typeof Measures>;

/** `cedarloom measures --json --rows`: a row per job that ended in the window, by its repository and its end. */
export const MeasureRows = z.array(z.object({ repo: RepoName, kind: z.string(), end: z.iso.datetime() }));

/** The most repositories, and the most owners, a scope of the measures names, so the command line stays short. */
export const SCOPE_MAX = 50;
// One value or several, as ?repo=a or ?repo=a&repo=b.
const OneOrMore = <T extends z.ZodType>(item: T) => z.union([item, z.array(item).min(1).max(SCOPE_MAX)]).optional();
/** The repositories and owners the measures narrow to: an item of any of them counts; with none, every item counts. */
export const MeasureScope = z.strictObject({ repo: OneOrMore(RepoName), owner: OneOrMore(Owner) });
export type MeasureScope = z.infer<typeof MeasureScope>;

// The jobs of a day by kind: the kinds tasks.jsonl records.
const JobCounts = z.strictObject({ build: z.int(), fix: z.int(), 'follow-up': z.int(), conflict: z.int() });
/** The job kinds the Flow view counts per day. */
export const JOB_KINDS = JobCounts.keyof().options;
export type JobKind = (typeof JOB_KINDS)[number];

// Wait hours by cause, in the order Flow lists them.
const WaitHours = z.strictObject(WAIT_FIELDS);
/** The wait causes a task's waits carry, in display order. */
export const WAIT_CAUSES = WaitHours.keyof().options;

// Hours of task time by cause: active work, then each wait cause.
const TimeByCause = z.strictObject({ active: z.number().nonnegative(), ...WaitHours.shape });
/** The causes the Flow view splits task hours into, in display order. */
export const TIME_CAUSES = TimeByCause.keyof().options;
export type TimeCause = (typeof TIME_CAUSES)[number];

// Where task time went in the window: total hours by cause, hours per UTC day by cause, and the five tasks with the longest waits.
const FlowWaits = z.strictObject({
  totals: TimeByCause,
  days: z.array(z.strictObject({ day: z.iso.date(), hours: TimeByCause })),
  longest: z.array(
    z.strictObject({
      repo: RepoName,
      issue: z.int().positive().nullable(),
      pr: z.int().positive().nullable(),
      wait: z.number().nonnegative(),
      waits: WaitHours,
    }),
  ),
});

/**
 * The flow of a window: the median hours and owner touches per merged change, each null without a change it rests on,
 * the share of them a later change fixed, the held starts by the class of their reason, per UTC day the pull requests opened and merged, the merged changes a
 * commit reverted and the jobs that ended, by kind, and, where `cedarloom tasks --json` carries `waits`, hours by cause
 * and the five longest waits.
 */
export const Flow = z.strictObject({
  medianHours: z.strictObject({
    claimToPr: z.number().nullable(),
    prToOwner: z.number().nullable(),
    ownerToMerge: z.number().nullable(),
    claimToMerge: z.number().nullable(),
  }),
  ownerTouchesPerMerge: z.number().nullable(),
  // The share of the merged changes that were the main cause of a later fix within 3 days, null without a merged change.
  fixedAfterRate: z.number().nullable(),
  heldByReason: z.record(z.string(), z.int()),
  // Each review bot with threads on the merged changes: how many, and the share a later commit addressed.
  bots: z.array(z.strictObject({ bot: z.string(), threads: z.int(), rate: z.number() })),
  // The review bot threads of the second or later follow-ups that ended in the window, and the share the round gate would skip.
  roundGate: z.strictObject({ threads: z.int(), wouldSkipShare: z.number() }),
  days: z.array(
    z.strictObject({ day: z.iso.date(), opened: z.int(), merged: z.int(), reverted: z.int(), jobs: JobCounts }),
  ),
  waits: FlowWaits.optional(),
  // The repositories of the jobs that ended in the window, in the scope or not, each once: the filter offers them.
  repos: z.array(RepoName),
});
export type Flow = z.infer<typeof Flow>;

// What a week's merged pull requests cost in one unit: the count, the median and its split, what the cheapest of the most
// expensive tenth cost, the sum of the work that never merged, and the tasks left out as their cost is not known.
const CostFigures = z.object({
  merges: z.int().nonnegative(),
  median: z.number().nonnegative().nullable(),
  parts: z.object({
    build: z.number().nonnegative(),
    review: z.number().nonnegative(),
    fix: z.number().nonnegative(),
    other: z.number().nonnegative(),
  }),
  tenth: z.number().nonnegative().nullable(),
  unmerged: z.number().nonnegative(),
  unknown: z.int().nonnegative(),
});
export type CostFigures = z.infer<typeof CostFigures>;
/** The parts of a merged pull request's cost, in the order its bar stacks them. */
export const COST_PARTS = CostFigures.shape.parts.keyof().options;
const CostUnits = z.object({ usd: CostFigures, tokens: CostFigures });
/** What the first tab of Cost counts in: dollars at list prices, or tokens. */
export const COST_UNITS = CostUnits.keyof().options;
export type CostUnit = (typeof COST_UNITS)[number];
const CostSizes = z.object({ all: CostUnits, small: CostUnits, large: CostUnits });
/** The sizes it splits by: every task, S and M, or L. */
export const COST_SIZES = CostSizes.keyof().options;
export type CostSize = (typeof COST_SIZES)[number];

/**
 * `cedarloom measures --cost --json`: what a merged pull request cost per week of the last eight from Monday, oldest first,
 * with the setting changes and first uses of a CedarLoom version in it, and the repositories with an ended task.
 */
export const MergeCosts = z.object({
  weeks: z.array(
    z.object({
      since: z.iso.datetime(),
      changes: z.array(z.object({ at: z.iso.datetime(), kind: z.enum(['setting', 'version']), name: z.string() })),
      // The ended tasks whose issue names no size: they count in all alone.
      unsized: z.int().nonnegative(),
      sizes: CostSizes,
    }),
  ),
  repos: z.array(RepoName),
});
export type MergeCosts = z.infer<typeof MergeCosts>;

// A repository as the usage report names it, null for a session or task without one.
const ReportRepo = RepoName.nullable();

// A finished task as cedarloom report names it, and as the Usage view shows it.
const REPORT_TASK = {
  day: z.iso.date(),
  outcome: z.string(),
  repo: ReportRepo,
  score: z.number(),
  issue: z.int().positive().nullable(),
  pr: z.int().positive().nullable(),
  hours: z.number().nullable(),
  rounds: z.int().nullable(),
  agent: z.string().nullable(),
  model: z.string().nullable(),
};

const REPORT_CALL = {
  repo: ReportRepo,
  kind: z.string(),
  name: z.string(),
  agent: z.string(),
  count: z.int(),
  errors: z.int(),
};

/**
 * `cedarloom report --json`: the usage report's data, the fields the Usage view reads. The scan's
 * tool, skill and subagent calls and its tokens per session, model and day, the mishap causes, the finished tasks of the
 * period (before: of the period before it) and the held starts by reason.
 */
export const ReportData = z.object({
  scan: z.object({
    // The window's start, null for all.
    since: z.iso.datetime().nullable(),
    usage: z.array(
      z.object({
        repo: ReportRepo,
        session: z.string(),
        day: z.iso.date(),
        kind: z.string(),
        name: z.string(),
        agent: z.string(),
        count: z.int(),
        errors: z.int(),
        // Only a tool row of a scan with the scores feature on.
        repeats: z.int().optional(),
      }),
    ),
    calls: z.array(
      z.object({
        ...REPORT_CALL,
        sessions: z.int(),
        last_used: z.iso.datetime(),
        input_tokens: z.int(),
        output_tokens: z.int(),
        cache_creation_input_tokens: z.int(),
        cache_read_input_tokens: z.int(),
      }),
    ),
    tokens: z.array(
      z.object({
        repo: ReportRepo,
        session: z.string(),
        day: z.iso.date(),
        model: z.string(),
        input_tokens: z.int(),
        output_tokens: z.int(),
        cache_creation_input_tokens: z.int(),
        cost_usd: Cost,
      }),
    ),
  }),
  mishaps: z.object({
    causes: z.array(z.object({ slug: z.string(), kind: z.string(), status: z.string(), seen: z.array(z.string()) })),
  }),
  tasks: z.array(z.object({ before: z.boolean(), ...REPORT_TASK })),
  held: z.array(z.object({ reason: z.string(), count: z.int() })),
});
export type ReportData = z.infer<typeof ReportData>;

/**
 * The Usage report view of a window: per repository its sessions, per repository, day and model the tokens (input, output and
 * cache writes), per repository and call its count, errors, repeats, sessions, daily totals and (when the report carries
 * them) attributed tokens and last use time, the finished tasks, and, for every repository, the held starts by reason and
 * the mishap causes with how often each was seen.
 */
export const Report = z.strictObject({
  sessions: z.array(z.strictObject({ repo: ReportRepo, sessions: z.int() })),
  // costUsd: null where no token of the row has a price.
  tokens: z.array(
    z.strictObject({ repo: ReportRepo, day: z.iso.date(), model: z.string(), tokens: z.int(), costUsd: Cost }),
  ),
  calls: z.array(
    z.strictObject({
      ...REPORT_CALL,
      sessions: z.int().optional(),
      repeats: z.int().optional(),
      days: z.array(z.strictObject({ day: z.iso.date(), count: z.int(), errors: z.int() })).optional(),
      tokens: z.int().nullable().optional(),
      lastUsed: z.iso.datetime().nullable().optional(),
    }),
  ),
  tasks: z.array(z.strictObject(REPORT_TASK)),
  held: z.array(z.strictObject({ reason: z.string(), count: z.int() })),
  mishaps: z.array(z.strictObject({ cause: z.string(), kind: z.string(), status: z.string(), seen: z.int() })),
});
export type Report = z.infer<typeof Report>;

// What `cedarloom` records of a run beside what the app's views read: the inventory of what was active, the flow, step and
// cause of each job, and where the tokens went (docs/monitor.md). Names, versions, hashes and counts only.

const InventoryHash = z.string().regex(/^[0-9a-f]{12}$/);
const Version = z.string().nullable();
// The plugin that brings an item, null for one of its own.
const Plugin = z.string().nullable();

/** `cedarloom inventory --json`: the plugins, skills, agents, hooks and MCP servers that were active, by their hash. */
export const Inventory = z.object({
  hash: InventoryHash,
  schema_version: z.literal(1),
  host: z.object({
    agent: z.string(),
    version: Version,
    model: z.string().nullable(),
    effort: z.string().nullable(),
  }),
  plugins: z.array(
    z.object({
      name: z.string(),
      version: Version,
      marketplace: z.string().nullable(),
      scope: z.string(),
      enabled: z.boolean(),
    }),
  ),
  skills: z.array(z.object({ name: z.string(), source: z.string(), plugin: Plugin, version: Version })),
  agents: z.array(z.object({ name: z.string(), source: z.string(), plugin: Plugin })),
  hooks: z.array(z.object({ event: z.string(), source: z.string(), plugin: Plugin, count: z.int() })),
  mcp_servers: z.array(
    z.object({ name: z.string(), scope: z.string(), transport: z.string().nullable(), plugin: Plugin }),
  ),
  // The places of the config files that could not be read.
  unread: z.array(z.string()),
});

const InventoryItem = z.object({ kind: z.string(), name: z.string(), from: z.string() });
const InventoryValue = z.union([z.string(), z.int(), z.boolean()]).nullable();

/** `cedarloom inventory diff --json`: what inventory b adds to a, lacks of it and holds otherwise. */
export const InventoryDiff = z.object({
  schema_version: z.literal(1),
  a: InventoryHash,
  b: InventoryHash,
  added: z.array(InventoryItem),
  removed: z.array(InventoryItem),
  changed: z.array(InventoryItem.extend({ field: z.string(), before: InventoryValue, after: InventoryValue })),
});

// A usage row's time in ms, the plugin and MCP server it belongs to, and its cost.
const ROW_COST = {
  wall_ms: z.int().nonnegative(),
  plugin: Plugin,
  mcp_server: z.string().optional(),
  cost_usd: Cost,
  estimated: z.boolean(),
};

// A group of `cedarloom report --by`: name is null for the tokens of no group, wall_ms where the group has no time of its own;
// cost_usd, in US dollars at public list prices, leaves out the unpriced tokens; estimated: a share by tokens.
const ReportGroup = z.object({
  name: z.string().nullable(),
  input_tokens: z.int().nonnegative(),
  output_tokens: z.int().nonnegative(),
  cache_creation_input_tokens: z.int().nonnegative(),
  cache_read_input_tokens: z.int().nonnegative(),
  wall_ms: z.int().nonnegative().nullable(),
  cost_usd: Cost,
  unpriced_tokens: z.int().nonnegative(),
  estimated: z.boolean(),
});

/** What `cedarloom report --json --by <group>` adds, the part the Cost by group view reads. */
export const ReportGroups = z.object({ scan: z.object({ groups: z.array(ReportGroup) }) });

/** The window of the Cost by group view and what it groups by, passed to cedarloom as `--since` and `--by`. */
export const CostGroupsQuery = z.strictObject({
  since: MeasureWindow,
  by: z.enum(['plugin', 'skill', 'subagent', 'mcp', 'model', 'account']),
});
export type CostGroupsQuery = z.infer<typeof CostGroupsQuery>;

/** The groups of a window, the most tokens first; tokens are input, output and cache writes, as in the app's other views. */
export const CostGroups = z.strictObject({
  groups: z.array(
    z.strictObject({
      name: z.string().nullable(),
      tokens: z.int().nonnegative(),
      cacheReads: z.int().nonnegative(),
      wallMs: z.int().nonnegative().nullable(),
      costUsd: Cost,
      unpricedTokens: z.int().nonnegative(),
      estimated: z.boolean(),
    }),
  ),
});
export type CostGroups = z.infer<typeof CostGroups>;

/** `cedarloom report --json` with the inventory of each counted session that recorded one. */
export const ReportWithInventories = ReportData.extend({
  scan: ReportData.shape.scan.extend({
    // Costs in US dollars at public list prices, null without a price for the model; estimated: a share by tokens.
    usage: z.array(ReportData.shape.scan.shape.usage.element.extend(ROW_COST)),
    calls: z.array(ReportData.shape.scan.shape.calls.element.extend(ROW_COST)),
    tokens: z.array(ReportData.shape.scan.shape.tokens.element.extend({ estimated: z.boolean() })),
    inventories: z.array(z.object({ session: z.string(), inventory: InventoryHash })),
    groups: z.array(ReportGroup).optional(),
    // Per session whose workers sent telemetry (monitor.otel): its model requests and hook runs with their time in ms, and its cost.
    telemetry: z
      .array(
        z.object({
          agent: z.string(),
          project: z.string(),
          repo: z.string().nullable(),
          session: z.string(),
          requests: z.int().nonnegative(),
          request_ms: z.number().nonnegative(),
          cost_usd: Cost,
          hooks: z.int().nonnegative(),
          hook_ms: z.number().nonnegative(),
          plugins: z.array(z.string()),
        }),
      )
      .optional(),
  }),
});

const TaskJob = TaskRecords.element.shape.jobs.element;

/**
 * `cedarloom tasks --json` with the cost of each task and job, each job's inventory, flow, step, causes (what made it
 * start), the step that caused it and its review verdicts; each token row has the step and role that spent it.
 */
export const AttributedTasks = z.array(
  TaskRecords.element.extend({
    cost_usd: Cost,
    jobs: z.array(
      TaskJob.extend({
        tokens: z
          .array(TaskJob.shape.tokens.unwrap().element.extend({ step: z.string(), role: z.string() }))
          .nullable(),
        cost_usd: Cost,
        inventory: InventoryHash.nullable(),
        flow: z.string().nullable(),
        risk: z.string().nullable(),
        causes: z.array(z.object({ kind: z.string(), names: z.array(z.string()) })),
        causedBy: z.string().nullable(),
        reviews: z.array(z.object({ reviewer: z.string(), raised: z.int().nullable(), taken: z.int() })),
      }),
    ),
  }),
);

const Figure = z.object({ mean: z.number(), median: z.number(), share: z.number().nullable() });
// fresh: input, output and cache writes; all: with the cache reads.
const USE = { count: z.int(), fresh: Figure, all: Figure };

/** `cedarloom tasks --breakdown --json`: the tokens per flow, step and reviewer, the rework, and what followed the merges. */
export const TaskBreakdown = z.object({
  tasks: z.int(),
  unread: z.int(),
  flows: z.array(z.object({ flow: z.string().nullable(), ...USE })),
  steps: z.array(z.object({ flow: z.string().nullable(), step: z.string(), ...USE })),
  rework: z.array(
    z.object({ flow: z.string().nullable(), by: z.string().nullable(), jobs: z.int(), fresh: z.int(), all: z.int() }),
  ),
  reviewers: z.array(
    z.object({
      reviewer: z.string(),
      use: z.object(USE).nullable(),
      raised: z.int(),
      taken: z.int(),
      rejected: z.int(),
      takeRate: z.number().nullable(),
      takenPer100k: z.number().nullable(),
    }),
  ),
  merged: z.array(
    z.object({
      flow: z.string().nullable(),
      model: z.string().nullable(),
      risk: z.string().nullable(),
      tasks: z.int(),
      reverted: z.int(),
      fixedAfter: z.int(),
      hours: z.number(),
      retries: z.int(),
      questions: z.int(),
    }),
  ),
});
