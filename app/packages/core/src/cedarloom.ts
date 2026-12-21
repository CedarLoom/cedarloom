import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { ChoiceRisk } from './choices.ts';
import { Finding, type Refusal } from './finding.ts';

// The JSON of the cedarloom command as its README documents it; z.object drops keys a newer command adds.

/** The config layers, each over the ones before it: CedarLoom's defaults, then the scopes. */
export const ConfigLayer = z.enum(['default', 'user', 'owner', 'local', 'project']);
export type ConfigLayer = z.infer<typeof ConfigLayer>;

/** The scopes `cedarloom config set --scope` writes: the user config, its entries of the owner and of the repository here, the repository's cedarloom.json. */
export const ConfigScope = ConfigLayer.exclude(['default']);
export type ConfigScope = z.infer<typeof ConfigScope>;

/** Structured `cedarloom config set` target emitted by `cedarloom config compare` on differing CedarLoom-owned rows. */
const ConfigCompareSet = z.object({
  scope: ConfigScope,
  key: z.string().min(1),
  value: JsonValue,
});

/** `cedarloom config compare`: each agent's config against CedarLoom's suggestions, with the fix of each row that differs. */
export const ConfigCompare = z.object({
  rows: z.array(
    z.object({
      agent: z.string(),
      key: z.string(),
      suggested: JsonValue.optional(),
      actual: JsonValue.optional(),
      state: z.enum(['match', 'differs', 'missing']),
      fix: z.string().optional(),
      set: ConfigCompareSet.optional(),
    }),
  ),
});
export type ConfigCompare = z.infer<typeof ConfigCompare>;

/**
 * When Home marks the watcher's last poll and a task that gave up red: past these minutes, within these hours; and an
 * account's use amber: within these points of its usage line.
 */
export const AttentionThresholds = z.strictObject({
  stalePollMinutes: z.int().positive(),
  failedTaskHours: z.int().positive(),
  usageNearPoints: z.number().nonnegative(),
});
export type AttentionThresholds = z.infer<typeof AttentionThresholds>;

/** The thresholds `cedarloom config show --json` prints under `app`, each its user setting or its default. */
export const ConfigThresholds = z.object({ app: z.object(AttentionThresholds.shape) }).transform(({ app }) => app);

/** An option letter of a CedarLoom question. */
export const QuestionLetter = z.enum(['A', 'B', 'C', 'D']);
export type QuestionLetter = z.infer<typeof QuestionLetter>;
/** The id `cedarloom answer --question` checks a question by: a comment or issue id or a timestamp in printable ASCII, never a flag. */
const QuestionId = z.string().regex(/^[A-Za-z0-9_][\x21-\x7E]{0,199}$/);

/**
 * The open CedarLoom question of a step's issue or pull request: its id and options, the recommended one marked. A letter is
 * read as any text, as the contract types it, so one the app cannot answer leaves the other steps readable.
 */
const StepQuestion = z.object({
  id: z.string(),
  options: z.array(z.object({ letter: z.string(), label: z.string(), recommended: z.boolean().optional() })),
});
const Step = z.object({ kind: z.string(), target: z.string(), reason: z.string(), question: StepQuestion.optional() });

/**
 * `cedarloom todo --json`: the steps only the owner can take, each with its command (an argv) or its page, and the open
 * question of its issue or pull request where it has one.
 */
export const OwnerSteps = z.object({
  steps: z.array(
    z.union([
      Step.extend({ command: z.array(z.string()).min(1) }),
      Step.extend({ page: z.url({ protocol: /^https?$/ }) }),
    ]),
  ),
});
export type OwnerSteps = z.infer<typeof OwnerSteps>;
/** The steps, and a warning when todo could not read every repository or check. */
export const OwnerStepsResult = OwnerSteps.extend({ findings: z.array(Finding) });

/** A GitHub user or organization; never starting with "-", so no command takes it for a flag. */
const OWNER = String.raw`[A-Za-z0-9][A-Za-z0-9-]{0,38}`;
export const Owner = z.string().regex(new RegExp(`^${OWNER}$`));
/**
 * A repository as cedarloom names it: GitHub's owner/repo, or Azure DevOps' organization/project/repository or project/repository, as
 * the plugin's Azure DevOps provider takes them. No part starts with "-", so no command takes it for a flag, and none is "." or "..".
 */
const PART = String.raw`(?!\.\.?(?:\/|#|$))[A-Za-z0-9._][A-Za-z0-9._-]{0,99}`;
const REPO = String.raw`${PART}(?:\/${PART}){1,2}`;
export const RepoName = z.string().regex(new RegExp(`^${REPO}$`));
/** A repository GitHub can name: owner/repo, its owner an Owner. */
export const GitHubRepo = z.string().regex(new RegExp(`^${OWNER}\\/${PART}$`));

/** The open pull requests labeled needs-owner. */
export const NeedsOwner = z.strictObject({
  pullRequests: z.array(
    z.strictObject({
      repo: RepoName,
      number: z.number().int(),
      title: z.string(),
      url: z.url({ protocol: /^https$/ }),
    }),
  ),
});
export type NeedsOwner = z.infer<typeof NeedsOwner>;

/**
 * The repositories the watcher polls, which `cedarloom pause` and `resume` act on, whether each is paused and the real
 * path of its clone, the top folder of a Git working tree where Changes and Settings act, null without one; a warning
 * when an owner's repositories could not be listed.
 */
export const WatchedRepos = z.strictObject({
  repos: z.array(z.strictObject({ repo: RepoName, paused: z.boolean(), clone: z.string().nullable() })),
  findings: z.array(Finding),
});
export type WatchedRepos = z.infer<typeof WatchedRepos>;

/** The state GitHub rolls up of the checks of a commit. */
export const CheckState = z.enum(['SUCCESS', 'FAILURE', 'ERROR', 'PENDING', 'EXPECTED']);

/**
 * What GitHub tells of each watched repository that the watcher does not record: its open issues, its latest release and
 * the checks of its default branch's last commit, null where it has none; a warning when GitHub, or the watch list, answered
 * only in part.
 */
export const ProjectStates = z.strictObject({
  projects: z.array(
    z.strictObject({
      repo: RepoName,
      openIssues: z.int().nonnegative(),
      release: z
        .strictObject({
          tag: z.string(),
          published: z.iso.datetime().nullable(),
          url: z.url({ protocol: /^https$/ }),
        })
        .nullable(),
      checks: CheckState.nullable(),
    }),
  ),
  findings: z.array(Finding),
});
export type ProjectStates = z.infer<typeof ProjectStates>;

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

/** A start of the watcher's start order: held with its reason, or null when it started; issue, a ready start's issue as the queue writes it. */
const Start = z.object({
  class: z.string(),
  source: z.string(),
  repo: z.string(),
  number: z.int().nullable(),
  issue: z.string().nullable(),
  title: z.string(),
  priority: z.string(),
  held: z.string().nullable(),
});

// An open or merged pull request of the owner's; its page is an https address, so the UI may link it.
const PullRequest = { repo: z.string(), number: z.int(), title: z.string(), url: z.url({ protocol: /^https$/ }) };

// A running job's use of a metric, null where unread, against its cap, null where lifted.
const CappedUse = z.object({ used: z.int().nullable(), cap: z.int().nullable() });

/** An open issue that blocks a ready one: `#12` in the ready issue's repository, else `owner/repo#12`; the UI links it. */
const Blocker = z.string().regex(new RegExp(`^(${REPO})?#[1-9][0-9]{0,9}$`));

/**
 * `cedarloom overview --json`: the watcher's health, each scope's workers, its work in progress, the owner's pull
 * requests, the ready issues with their rank, size and blockers, held and next starts.
 */
export const WatcherOverview = z.object({
  since: z.string(),
  health: z.object({
    running: z.boolean(),
    pid: z.int().nullable(),
    polled: z.string().nullable(),
    ended: z.string().nullable(),
    sessionProvider: z.string(),
    maxWorkers: z.union([z.int(), z.string()]),
  }),
  // The workers of each scope after the last poll: the host's, named host, then each owner's and repository's with a worker or an open pull request.
  limits: z.array(
    z.object({
      name: z.string(),
      workers: z.int(),
      // None for the host, whose capacity check counts its workers.
      maxWorkers: z.int().optional(),
      maxOpenPullRequests: z.int(),
      open: z.int(),
      // Its workers without a pull request yet, which count as open.
      starting: z.int(),
    }),
  ),
  // The guard's action log, per day newest first: the calls of each action key or unclassified; null where it was not read.
  actions: z.object({ days: z.array(z.object({ day: z.string(), counts: z.record(z.string(), z.int()) })) }).nullable(),
  inProgress: z.array(
    z.object({
      kind: z.string(),
      repo: z.string(),
      numbers: z.array(z.int()),
      titles: z.array(z.string()),
      // Only a scheduled run's job.
      schedule: z.string().optional(),
      sessionProvider: z.string(),
      started: z.string(),
      status: z.string(),
      job: z.string(),
      metrics: z.object({ tokens: CappedUse.optional() }),
    }),
  ),
  pullRequests: z.array(
    z.object({
      ...PullRequest,
      checks: z.string(),
      // The review bots' checks not green, which the watcher does not wait on and checks leaves out.
      botChecks: z.array(z.string()),
      mergeState: z.string(),
      // approved, changes_requested or review_required; null where no review is required.
      review: z.string().nullable(),
      watcher: z.string().nullable(),
      // null when the pull request has more comments than the command reads.
      followUps: z.int().nullable(),
      needsOwner: z.string().nullable(),
      // Whether a usage cap stopped its last job.
      capped: z.boolean(),
    }),
  ),
  merged: z.array(z.object({ ...PullRequest, mergedAt: z.string() })),
  held: z.array(z.object({ at: z.string(), time: z.string(), reason: z.string() })),
  // Per repository, its last ready read: each issue's cl:p label, Size line, labels, risk class, Goal line and Done when items (each
  // null where that read did not record it), open blockers (null where not read), and the open issues it blocks, as a count and as
  // blockers are written (null while GitHub was not read).
  ready: z.array(
    z.object({
      repo: RepoName,
      issues: z.array(
        z.object({
          number: z.int().positive(),
          title: z.string(),
          priority: z.string().nullable(),
          size: z.string().nullable(),
          labels: z.array(z.string()).nullable(),
          // The logins it is assigned to; null where the read did not record them.
          assignees: z.array(z.string()).nullable(),
          // Whether it has its repository's deferred label, which holds its start; null where its labels or that name were not read.
          hold: z.boolean().nullable(),
          risk: ChoiceRisk.nullable(),
          goal: z.string().nullable(),
          done: z.array(z.string()).nullable(),
          blockers: z.array(Blocker).nullable(),
          blocks: z.int().nullable(),
          blocking: z.array(Blocker).nullable(),
        }),
      ),
    }),
  ),
  next: z.array(Start),
});
export type WatcherOverview = z.infer<typeof WatcherOverview>;
/** The overview with the set-aside jobs, and a warning when it could not read GitHub or list the jobs. */
export const WatcherOverviewResult = WatcherOverview.extend({ findings: z.array(Finding) });

/** `cedarloom queue --json`: the last poll's start order, then the local queue's entries it did not reach. */
export const StartQueue = z.object({ starts: z.array(Start), unreached: z.array(z.string()) });
export type StartQueue = z.infer<typeof StartQueue>;
/** The start queue, and a warning when the command stopped after one. */
export const StartQueueResult = StartQueue.extend({ findings: z.array(Finding) });

/** `cedarloom doctor --json`: each check of the machine's CedarLoom setup. */
export const SetupChecks = z.object({
  checks: z.array(z.object({ id: z.string(), status: z.string(), text: z.string() })),
});
export type SetupChecks = z.infer<typeof SetupChecks>;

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

/**
 * `cedarloom status --json`: whether the watcher runs, when its run started, and its runs of the last 7 days, oldest
 * first; a run's end and cause are null while it runs and where its log holds no end. `planned` says whether the end was
 * planned, null while running.
 */
export const WatcherRuns = z.object({
  running: z.boolean(),
  started: z.iso.datetime().nullable(),
  runs: z.array(
    z.object({
      start: z.iso.datetime(),
      end: z.iso.datetime().nullable(),
      cause: z.string().nullable(),
      planned: z.boolean().nullable(),
    }),
  ),
});
export type WatcherRuns = z.infer<typeof WatcherRuns>;
export const WatcherRunsResult = WatcherRuns.extend({ findings: z.array(Finding) });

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
 * gate's start-hold thresholds (null when host.json cannot be read), CedarLoom's total, and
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
  }),
  holds: z.object({ compressedBytes: z.number().nonnegative(), freeBytes: z.number().nonnegative() }).nullable(),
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
        // A reading of resources.jsonl written before the compressor and free figures has neither.
        compressedBytes: z.number().nonnegative().nullable().optional(),
        freeBytes: z.number().nonnegative().optional(),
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

/** An issue as <repository>#number, its repository a RepoName; it starts with no dash, so no command takes it for a flag. */
export const IssueRef = z.string().regex(new RegExp(`^${REPO}#[1-9][0-9]{0,9}$`));
/** The first issue reference (IssueRef) in a text, as its first group. */
export const ISSUE_REF_IN_TEXT = new RegExp(`(${REPO}#[1-9][0-9]{0,9})`);

/** A task's new usage cap, as `cedarloom cap` takes it: a tokens cap, each cap doubled, or none. */
const CapValue = z.union([z.int().min(1).max(999_999_999_999), z.enum(['x2', 'unlimited'])]);
/** Sets the usage caps of a task's running job and its next jobs; the task is the job's first issue or pull request. */
export const CapChange = z.strictObject({ task: IssueRef, value: CapValue });
export type CapChange = z.infer<typeof CapChange>;

/** Holds an issue's start (`cedarloom hold`) or lifts the hold (`cedarloom release`). */
export const HoldChange = z.strictObject({ issue: IssueRef, hold: z.boolean() });
export type HoldChange = z.infer<typeof HoldChange>;

/** An outside tracker's issue as providers.issueMap keys it: `PROJ-12`; it starts with a letter or digit, so no command takes it for a flag. */
const KeyRef = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}-[1-9][0-9]{0,9}$/);

/** Moves an entry of the local queue, an `owner/repo#n` or an outside tracker's `PROJ-12`, to its top or its bottom. */
export const QueueMove = z.strictObject({ issue: z.union([IssueRef, KeyRef]), to: z.enum(['top', 'bottom']) });

// An override text as `cedarloom model choices` offers it: a grade or a target, an effort or a vendor, of the task or of one step.
const ModelText = z
  .string()
  .regex(/^(?:model|effort|vendor):(?:(?:build|review|verify):)?[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/);

// Each active agent's models per grade, as the grade table of a repository lists them: what names a grade.
const GradeModels = z.record(z.string(), z.record(z.string(), z.array(z.string())));

/** `cedarloom model --json`: the owner's model overrides by task, each from the CLI or the app, when set and its texts, and the grades of each task's repository. */
export const ModelOverrides = z.object({
  grades: z.record(z.string(), GradeModels),
  // A catchall, not a record, keeps the schema the CLI documented: an override per task key.
  overrides: z.object({}).catchall(
    z.object({
      from: z.enum(['cli', 'app']),
      at: z.string().meta({ format: 'date-time' }),
      texts: z.array(z.string()),
    }),
  ),
});
export type ModelOverrides = z.infer<typeof ModelOverrides>;

/** `cedarloom model choices <issue> --json`: the issue's risk class, the steps its flow takes an override on and the override texts it allows, with where each effort is valid: alone, and with which agents. */
export const ModelChoices = z.object({
  risk: ChoiceRisk,
  steps: z.array(z.enum(['build', 'review', 'verify'])),
  grades: GradeModels,
  choices: z.array(z.string()),
  efforts: z.record(z.string(), z.object({ alone: z.boolean(), vendors: z.array(z.string()) })),
});
export type ModelChoices = z.infer<typeof ModelChoices>;

/** Sets an issue's model override to texts the choices offered (`cedarloom model set --app`), or clears it with none. */
// expect: when the override the edit is built from was set, or none: an override changed since is refused.
export const ModelChange = z.strictObject({
  issue: z.union([IssueRef, KeyRef]),
  texts: z.array(ModelText).max(16),
  expect: z.string().regex(/^(?:none|\d{4}-\d{2}-\d{2}T[\d:.]+Z)$/),
});
export type ModelChange = z.infer<typeof ModelChange>;

/** The issue whose model choices to read. */
export const ModelChoicesQuery = z.strictObject({ issue: z.union([IssueRef, KeyRef]) });
export type ModelChoicesQuery = z.infer<typeof ModelChoicesQuery>;
export type QueueMove = z.infer<typeof QueueMove>;

/** The owner's answer to the open question of an issue or pull request: an option letter, bound to the question's id. */
export const QuestionAnswer = z.strictObject({ target: IssueRef, letter: QuestionLetter, question: QuestionId });
export type QuestionAnswer = z.infer<typeof QuestionAnswer>;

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
const FindingCounts = z.object({ blocking: z.int(), important: z.int(), minor: z.int() });

/**
 * `cedarloom tasks --json`: the watcher's task records, from queue or claim to merge, each with its phases, its follow-up
 * and conflict rounds, its workers' agents and tokens per model and hashed account, its score (null while it runs), each phase's share of its time
 * and tokens, and its waits by cause.
 */

export const TaskRecords = z.array(
  z.object({
    repo: RepoName,
    issue: z.int().positive().nullable(),
    pr: z.int().positive().nullable(),
    outcome: z.string().nullable(),
    start: z.iso.datetime(),
    end: z.iso.datetime().nullable(),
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
        // An ended event of tasks.jsonl written before the agent field has none.
        agent: z.string().nullable().default(null),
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
        // An ended event of tasks.jsonl written before the watcher counted tool calls has none.
        calls: z.object({ failed: z.int(), repeated: z.int() }).nullable().default(null),
        // Why it ended failed, timed out, stalled, stopped or capped: its class and the text the watcher logs.
        reason: z.object({ class: z.string(), text: z.string() }).nullable(),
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
/** The task records as the app answers them. */
export const TaskList = z.object({ tasks: TaskRecords });
export type TaskList = z.infer<typeof TaskList>;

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
  // The share of the merged changes whose files a later commit changed within 14 days of the merge.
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
  // The share of the merged changes a later commit changed a file of within 14 days, null without a merged change.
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

/** The window of the Cost view: the days before now that `cedarloom measures --since` reads, and its periods. */
export const CostWindow = z.strictObject({ since: MeasureWindow, by: z.enum(['day', 'week']) });
export type CostWindow = z.infer<typeof CostWindow>;

/**
 * `cedarloom measures --json --by day|week`: the tune measures of each UTC day or week from Monday the window touches, each
 * cut to the window; tokens are input, output and cache writes, per merged change; firstTryRate is 0 where no task ended.
 */
export const PeriodMeasures = z.array(
  z.object({
    tokensPerMerge: z.int(),
    tokensPerMergeByAgent: z.record(z.string(), z.int()),
    merges: z.int(),
    firstTryRate: z.number(),
    // The tasks that ended in the period, which firstTryRate rests on.
    runs: z.object({ tasks: z.int() }),
    window: z.object({ since: z.iso.datetime(), until: z.iso.datetime() }),
  }),
);

/**
 * `cedarloom measures --json --rows`: one row per job that ended in the window, by its end, with its tokens (null where
 * unread), its failed and repeated tool calls (null where not counted) and its task's outcome and score.
 */
export const JobRows = z.array(
  z.object({
    repo: RepoName,
    issue: z.int().positive().nullable(),
    pr: z.int().positive().nullable(),
    job: z.string(),
    kind: z.string(),
    // An ended event of tasks.jsonl written before the agent field has none.
    agent: z.string().nullable().default(null),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    outcome: z.string().nullable(),
    tokens: z.int().nullable(),
    // A job recorded before cedarloom counted tool calls prints no calls key.
    calls: z.object({ failed: z.int(), repeated: z.int() }).nullable().default(null),
    taskOutcome: z.string().nullable(),
    taskScore: z.number().nullable(),
  }),
);

/**
 * The measures of the window per period and per job, the task records that ended in it with an outcome, which the
 * per-model and top-change numbers rest on, and the repositories of the jobs that ended in it, in the scope or not, each
 * once: the filter offers them.
 */
export const CostReport = z.object({
  periods: PeriodMeasures,
  rows: JobRows,
  tasks: TaskRecords,
  repos: z.array(RepoName),
});
export type CostReport = z.infer<typeof CostReport>;

const BenchConfiguration = z.object({
  agent: z.string(),
  model: z.string(),
  // None for an agent without effort levels.
  effort: z.string().optional(),
  variant: z.string(),
  // The built-in flow a flow run ran; none for a replay.
  flow: z.string().optional(),
  // The CedarLoom version the run's workers ran; none for the installed plugin.
  version: z.string().optional(),
});

/**
 * A line of `bench.jsonl` in CedarLoom's state folder, which `cedarloom bench run` appends per run: its repository, suite,
 * task and configuration, whether its checks solved it, whether its token cap or time limit stopped it, the worker's error
 * (such a run counts in no cell), its tokens and its wall time.
 */
export const BenchRun = z.object({
  at: z.iso.datetime(),
  // The origin of the folder the run ran in, null without a GitHub one; a line written before the repo field has none.
  repo: RepoName.nullable().default(null),
  suite: z.string(),
  // The start of the suite run that recorded it, the runs that suite run planned, its k and its planned cells; a line written before
  // them has none.
  started: z.iso.datetime().optional(),
  planned: z.int().positive().optional(),
  k: z.int().positive().optional(),
  cells: z.array(z.object({ task: z.string(), configuration: BenchConfiguration })).optional(),
  task: z.string(),
  // The title of the task's issue; a line written before it, and a task without one, has none.
  heading: z.string().optional(),
  configuration: BenchConfiguration,
  run: z.int().positive(),
  solved: z.boolean(),
  capped: z.boolean(),
  timedOut: z.boolean(),
  error: z.string().nullable(),
  // Each success check's exit status in order, null for a check killed at its time limit; none for a run that ran no check.
  checks: z.array(z.int().nullable()).default([]),
  tokens: z.object({
    input_tokens: z.int(),
    output_tokens: z.int(),
    cache_creation_input_tokens: z.int(),
    cache_read_input_tokens: z.int(),
  }),
  wallMs: z.int(),
});
export type BenchRun = z.infer<typeof BenchRun>;
/**
 * The latest suite run from `bench-run.json` in CedarLoom's state folder: its suite and start, whether it still runs, and why it
 * stopped early (null while it runs or when it ran each planned run).
 */
export const BenchState = z.strictObject({
  suite: z.string(),
  started: z.iso.datetime(),
  running: z.boolean(),
  stopped: z.string().nullable(),
});
export type BenchState = z.infer<typeof BenchState>;

/** The bench's recorded runs, oldest first, as the app answers them, and the latest suite run's state; a warning for each cut-off run. */
export const BenchRuns = z.object({
  runs: z.array(BenchRun),
  state: BenchState.nullable(),
  findings: z.array(Finding),
});
export type BenchRuns = z.infer<typeof BenchRuns>;

/** A bench suite's name, as `cedarloom bench add --suite` takes it; it starts with no dash, so no command takes it for a flag. */
export const BenchSuiteName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);

/** The suite folder of a bench suite: the user's, or the project's in `.cedarloom/bench` of the repository here. */
export const BenchScope = z.enum(['user', 'project']);
export type BenchScope = z.infer<typeof BenchScope>;

/** A model grade of `grades`, as `cedarloom bench run --grade` takes it. */
export const BenchGrade = z.enum(['fast', 'standard', 'frontier']);

// A task title passed to the command as one argument: one line with no control character that starts with no dash or space,
// so no command takes it for a flag. The controls are a range, which JSON Schema tools read.
const Pick = z
  .string()
  // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
  .regex(/^[^-\s\u0000-\u001f\u007f-\u009f][^\u0000-\u001f\u007f-\u009f]*$/)
  .max(200);

/**
 * What a bench run started from the app picks, as `cedarloom bench run` takes it in the clone of repo: the suite, the tasks
 * (none: the suite's dev split), the configurations as agent:model[:effort] (none: the suite's, or the grade's), the efforts, k
 * and the mode.
 */
export const BenchRunPicks = z.strictObject({
  repo: RepoName,
  suite: BenchSuiteName,
  tasks: z.array(Pick).max(100),
  configs: z
    .array(
      z
        .string()
        // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
        .regex(/^[a-z]+:[^:\s\u0000-\u001f\u007f-\u009f]+(:[\w.-]+)?$/)
        .max(200),
    )
    .max(20),
  grade: BenchGrade.nullable(),
  // EFFORT_LEVELS of agents.ts, which imports this file. Each configuration runs in each effort its agent takes (none: its own).
  efforts: z.array(z.enum(['low', 'medium', 'high', 'xhigh', 'max'])).max(5),
  k: z.int().min(1).max(99).nullable(),
  // replay runs each configuration as one worker session, flow as a flow run of flow (builtin/build without one); null keeps the
  // suite's. The flows are FLOWS of bench.mts, which the app does not import.
  mode: z.enum(['replay', 'flow']).nullable(),
  flow: z.enum(['builtin/build']).nullable(),
});
export type BenchRunPicks = z.infer<typeof BenchRunPicks>;

/**
 * The runs `cedarloom bench run --dry-run --json` plans: the suite, its tasks and configurations, k and the run count, and the tokens
 * they would spend by the earlier runs of each configuration, naming those with none.
 */
export const BenchPlan = z.object({
  suite: z.string(),
  tasks: z.array(z.string()),
  configurations: z.array(z.string()),
  k: z.int().positive(),
  runs: z.int().nonnegative(),
  estimate: z.object({ tokens: z.int().nonnegative(), unestimated: z.array(z.string()) }),
});
export type BenchPlan = z.infer<typeof BenchPlan>;

// A model candidate as `cedarloom bench promote` names it: agent, model and effort, none for an agent without levels.
const PromoteFields = { agent: z.string(), model: z.string(), effort: z.string().optional() };
const PromoteCandidate = z.object(PromoteFields);
// The keys bench promote suggests changes of, and their values: models.build takes candidates, models.review reviewers, each a
// candidate list.
const PromoteKey = z.enum([
  'models.build.routine',
  'models.build.elevated',
  'models.build.critical',
  'models.review.routine',
  'models.review.elevated',
  'models.review.critical',
]);
const PromoteValue = z.union([z.array(PromoteCandidate), z.array(z.array(PromoteCandidate))]);
// A confirmed change takes no other key: the request's schema then names every key it accepts.
const ConfirmedCandidate = z.strictObject(PromoteFields);
const ConfirmedValue = z.union([z.array(ConfirmedCandidate), z.array(z.array(ConfirmedCandidate))]);

/**
 * `cedarloom bench promote --json`: per risk class of the suite's held-out runs, each configuration's solve rate with its 95% interval,
 * tokens and minutes per solved task and how it compares with the best; the pick, the cheapest configuration as good as the best,
 * decided or not (k: the runs per task that would likely decide it, null where only more tasks would), and the models.build and
 * models.review changes of that class it suggests against the current candidates, which it never applies.
 */
export const BenchPromote = z.object({
  suite: z.string(),
  margin: z.number(),
  classes: z.array(
    z.object({
      risk: z.enum(['routine', 'elevated', 'critical', 'unknown']),
      configurations: z.array(
        z.object({
          configuration: z.string(),
          tasks: z.int().nonnegative(),
          runs: z.int().nonnegative(),
          solved: z.int().nonnegative(),
          rate: z.number().nullable(),
          low: z.number().nullable(),
          high: z.number().nullable(),
          tokensPerSolved: z.number().nullable(),
          minutesPerSolved: z.number().nullable(),
          // The mean fix rounds of its flow runs; null where it ran none.
          roundsPerRun: z.number().nullable(),
          verdict: z.enum(['best', 'as good', 'worse', 'undecided']),
          k: z.int().positive().nullable(),
        }),
      ),
      pick: z.string().nullable(),
      decided: z.boolean(),
      k: z.int().positive().nullable(),
      undecided: z.enum(['alone', 'tasks', 'cheaper']).nullable(),
      changes: z.array(
        z.object({
          scope: z.literal('user'),
          key: PromoteKey,
          current: z.array(PromoteCandidate),
          value: PromoteValue,
        }),
      ),
      held: z.array(
        z.object({ key: PromoteKey, reason: z.enum(['variant', 'flow', 'layer', 'flat', 'effort', 'sized', 'pair']) }),
      ),
    }),
  ),
});
export type BenchPromote = z.infer<typeof BenchPromote>;

/** The suite of a repository's clone that `cedarloom bench promote` compares. */
export const BenchPromotePicks = z.strictObject({ repo: RepoName, suite: BenchSuiteName });
export type BenchPromotePicks = z.infer<typeof BenchPromotePicks>;

/** Applies the models changes `cedarloom bench promote` suggests for one risk class of the suite, as the owner confirmed them. */
export const BenchPromoteApply = z.strictObject({
  repo: RepoName,
  suite: BenchSuiteName,
  risk: ChoiceRisk,
  changes: z
    .array(z.strictObject({ key: PromoteKey, value: ConfirmedValue }))
    .min(1)
    .max(2),
});
export type BenchPromoteApply = z.infer<typeof BenchPromoteApply>;

/** Adds the task of an issue to a bench suite of a scope with `cedarloom bench add`. */
export const BenchAdd = z.strictObject({ issue: IssueRef, suite: BenchSuiteName, scope: BenchScope });
export type BenchAdd = z.infer<typeof BenchAdd>;

/**
 * The suites of the user and project suite folders, from `cedarloom bench list --json`, each with its task titles and
 * configurations; a warning when it refused a suite file.
 */
export const BenchSuites = z.strictObject({
  suites: z.array(
    z.strictObject({
      name: BenchSuiteName,
      scope: BenchScope,
      tasks: z.array(z.string()),
      configurations: z.array(BenchConfiguration),
    }),
  ),
  findings: z.array(Finding),
});
export type BenchSuites = z.infer<typeof BenchSuites>;

/**
 * What `cedarloom bench add --dry-run --json` says of a task: the suite file it would write, the task's kind and size (null
 * without one), its checks, and why `cedarloom bench suggest` ranks it, as the command words it (null for a task the
 * watcher's task log holds no merge of).
 */
export const BenchCandidate = z.strictObject({
  file: z.string(),
  kind: z.string().nullable(),
  size: z.string().nullable(),
  checks: z.array(z.string()),
  reason: z.string().nullable(),
});
export type BenchCandidate = z.infer<typeof BenchCandidate>;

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
  tokens: z.array(z.strictObject({ repo: ReportRepo, day: z.iso.date(), model: z.string(), tokens: z.int() })),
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

/** A feature switch's name, the key segment after `features.` that `cedarloom config set` writes. */
const FeatureName = z.string().regex(/^[a-z][A-Za-z]{0,31}$/);

/** What a change of a setting affects beyond itself, as cedarloom's config schema marks it. */
export const SettingEffect = z.enum(['security', 'merging']);
export type SettingEffect = z.infer<typeof SettingEffect>;

/** A feature's part: the config key of a sub switch, such as `bench.auto`, of what the watcher starts by itself. */
const PartKey = z.string().regex(/^[a-z][A-Za-z]{0,31}\.[a-z][A-Za-z]{0,31}$/);

// A feature's part: whether it is on, its default and the config layer that set it.
const FeaturePart = z.strictObject({ key: PartKey, on: z.boolean(), default: z.boolean(), layer: ConfigLayer });

// A feature: whether it is on, its default, the config layer that set it, whether it calls a model, spending usage, what
// a change of it affects, and its parts.
const FeatureStateSchema = z.strictObject({
  on: z.boolean(),
  default: z.boolean(),
  layer: ConfigLayer,
  model: z.boolean(),
  effects: z.array(SettingEffect),
  parts: z.array(FeaturePart),
});

/**
 * Each feature switch cedarloom knows, with its state, the path of the user config and the watched repository whose clone
 * the read ran in, whose local and project configs `--scope local` and `--scope project` write (null without one).
 */
export const FeatureStates = z.strictObject({
  user: z.string(),
  repo: z.string().nullable(),
  features: z.record(FeatureName, FeatureStateSchema),
});
export type FeatureStates = z.infer<typeof FeatureStates>;
type FeatureState = z.infer<typeof FeatureStateSchema>;

/** A feature a view shows a notice for while it is off. */
export const ShownFeature = z.enum(['bench']);
export type ShownFeature = z.infer<typeof ShownFeature>;

// The features cedarloom's loader takes from the user config alone: kaizen files issues from this machine's usage.
const USER_ONLY_FEATURES: ReadonlySet<string> = new Set(['kaizen']);

/**
 * The features of `cedarloom config show --json`, whose featureDetails gives each feature's
 * value, default, the layer that set it, whether it calls a model and its parts, and the repository of the local layer.
 */
export const ConfigFeatures = z
  .object({
    files: z.object({ user: z.string() }),
    featureDetails: z.record(
      FeatureName,
      z.object({
        value: z.boolean(),
        default: z.boolean(),
        layer: ConfigLayer,
        model: z.boolean(),
        parts: z.array(z.object({ key: PartKey, value: z.boolean(), default: z.boolean(), layer: ConfigLayer })),
      }),
    ),
    repo: z.string().nullable(),
  })
  .transform(({ files, featureDetails, repo }) => ({
    user: files.user,
    repo,
    features: Object.fromEntries(
      Object.entries(featureDetails).map(([name, { value, parts, ...state }]) => [
        name,
        { on: value, ...state, parts: parts.map(({ value: on, ...part }) => ({ on, ...part })) },
      ]),
    ),
  }));

/** Turns a feature, or one of its parts, on or off in a config scope. */
export const FeatureSwitch = z.strictObject({
  feature: FeatureName,
  part: PartKey.optional(),
  scope: ConfigScope,
  on: z.boolean(),
});
export type FeatureSwitch = z.infer<typeof FeatureSwitch>;

// The reason the loader refuses a feature, its state `state`, changed to `on` in a scope, else null.
const loaderReason = (feature: string, { model }: FeatureState, scope: ConfigScope, on: boolean): string | null => {
  if (scope !== 'user' && USER_ONLY_FEATURES.has(feature)) return 'user_only';
  if (scope === 'project' && model) return 'spends';
  if (scope === 'project' && !on) return 'on_only';
  return null;
};

/**
 * Why a feature may not change to `on` in a scope, or null, as cedarloom's loader rules: a project config, which a merged pull
 * request can change, only turns a feature on and never sets one that calls a model; kaizen only in the user config; a layer
 * over the scope sets it; a local or project config needs a repository.
 */
export const scopeRefusal = (
  { repo, features }: FeatureStates,
  feature: string,
  scope: ConfigScope,
  on: boolean,
): Refusal | null => {
  // An own key only: a name such as constructor is no feature.
  const state = Object.hasOwn(features, feature) ? features[feature] : undefined;
  if (state === undefined) return { code: 'config.feature', params: { key: `features.${feature}` } };
  const { layer } = state;
  const reason =
    loaderReason(feature, state, scope, on) ??
    (ConfigLayer.options.indexOf(layer) > ConfigLayer.options.indexOf(scope) ? 'overridden' : null) ??
    (scope !== 'user' && repo === null ? 'no_repo' : null);
  return reason === null
    ? null
    : { code: 'config.scope', params: { key: `features.${feature}`, scope, reason, layer } };
};

/** Why a feature's part may not change in a scope, or null: the watcher reads a part from the user config alone. */
export const partRefusal = (
  states: FeatureStates,
  feature: string,
  part: string,
  scope: ConfigScope,
): Refusal | null => {
  const state = Object.hasOwn(states.features, feature) ? states.features[feature] : undefined;
  if (state === undefined) return { code: 'config.feature', params: { key: `features.${feature}` } };
  if (!state.parts.some(({ key }) => key === part)) return { code: 'config.feature', params: { key: part } };
  return scope === 'user'
    ? null
    : { code: 'config.scope', params: { key: part, scope, reason: 'user_only', layer: null } };
};

/** The features after a change switched one, with a warning when the watcher was not woken to read it. */
export const FeatureSwitched = FeatureStates.extend({ findings: z.array(Finding) });
export type FeatureSwitched = z.infer<typeof FeatureSwitched>;

const Window = z.object({ since: z.iso.datetime(), until: z.iso.datetime() });

// The tokens of the judge or kaizen runs of a window, and how many runs had no readable tokens.
const TokenTotals = z.object({
  input: z.int().nonnegative(),
  output: z.int().nonnegative(),
  cacheWrite: z.int().nonnegative(),
  unread: z.int().nonnegative(),
});

/**
 * `cedarloom scores --json`: each rubric scorer's graded and passed runs per UTC day with a run, the judge and kaizen
 * run tokens of the window, and the failed runs, newest first, each with the judge's reason
 * and its repository, issue and pull request (null for a local session).
 */
export const RubricScores = z.object({
  window: Window,
  tokens: z.object({ judge: TokenTotals, kaizen: TokenTotals }),
  scorers: z.array(
    z.object({
      scorer: z.string(),
      days: z.array(z.object({ day: z.iso.date(), graded: z.int().positive(), passed: z.int().nonnegative() })),
    }),
  ),
  failed: z.array(
    z.object({
      at: z.iso.datetime(),
      scorer: z.string(),
      label: z.string(),
      score: z.number(),
      reason: z.string(),
      repo: RepoName.nullable(),
      issue: z.int().positive().nullable(),
      pr: z.int().positive().nullable(),
    }),
  ),
});
export type RubricScores = z.infer<typeof RubricScores>;

/** Grades one task's due jobs with `cedarloom score <owner/repo#n>`, or estimates its tokens with `--dry-run`. */
export const ScoreTask = z.strictObject({ task: IssueRef });
export type ScoreTask = z.infer<typeof ScoreTask>;

/**
 * `cedarloom score <owner/repo#n> --dry-run --json`: the jobs of the task due for grading, each with its due scorers
 * and estimated input tokens, and their total estimated tokens; makes no judge call.
 */
export const ScoreEstimate = z.object({
  task: IssueRef,
  jobs: z.array(
    z.object({
      job: z.string().nullable(),
      scorers: z.array(z.string()),
      tokens: z.int().nonnegative(),
    }),
  ),
  tokens: z.int().nonnegative(),
});
export type ScoreEstimate = z.infer<typeof ScoreEstimate>;

/**
 * `cedarloom improvements --json`: the kaizen skill's causes, ranked by score (runs times severity), each with whether it
 * yields a proposal and why, and its issue (null before it is filed); and the issues counted by state.
 */
export const Improvements = z.object({
  window: Window,
  causes: z.array(
    z.object({
      cause: z.string(),
      surface: z.string(),
      runs: z.int().nonnegative(),
      severity: z.int().nonnegative(),
      score: z.number(),
      proposal: z.boolean(),
      reason: z.string(),
      issue: z
        .object({ number: z.int().positive(), url: z.url({ protocol: /^https$/ }), state: z.enum(['open', 'closed']) })
        .nullable(),
    }),
  ),
  counts: z.object({ open: z.int().nonnegative(), closed: z.int().nonnegative() }),
});
export type Improvements = z.infer<typeof Improvements>;

/** A local proposal's id, as `cedarloom proposals` names it: 12 lowercase hex characters, so never a flag. */
export const ProposalId = z.string().regex(/^[a-f0-9]{12}$/);
export type ProposalId = z.infer<typeof ProposalId>;

/**
 * `cedarloom proposals list --json`: the watcher's local proposals, open ones by default, each a change it suggests
 * for a repository with why, its impact and evidence, the issue body File posts, whether it drops scope, its state and
 * when it last changed.
 */
export const ProposalList = z.object({
  proposals: z.array(
    z.object({
      id: ProposalId,
      origin: z.string(),
      repo: RepoName,
      title: z.string(),
      why: z.string(),
      impact: z.string(),
      evidence: z.string(),
      removal: z.boolean(),
      body: z.string(),
      createdAt: z.iso.datetime(),
      status: z.enum(['open', 'filed', 'dismissed']),
      updatedAt: z.iso.datetime(),
      /** The proposal of the same fingerprint dismissed as fixed or wrong, which this one recurs after. */
      recurrenceOf: ProposalId.optional(),
    }),
  ),
});
export type ProposalList = z.infer<typeof ProposalList>;

// A run as the run journal names its folder: never a flag, a path or a space, as it goes to `cedarloom run show`.
const RunId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);

const CommitSha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

// A step of a run: its status, when it started and, once it ended, when.
const RunStep = z.object({
  step: z.string(),
  status: z.string(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  // The agent, model and effort its worker ran on; none for a step that runs no agent.
  agent: z.string().optional(),
  model: z.string().optional(),
  effort: z.string().optional(),
});

/**
 * A gate of a run: an owner gate holds the merge of its pull request at one head until the owner approves or rejects it;
 * one on an older head stays open and no longer matches.
 */
const RunGate = z.object({
  kind: z.string(),
  status: z.enum(['open', 'resolved']),
  headSha: CommitSha,
  openedAt: z.iso.datetime(),
});

/**
 * `cedarloom run list --json`: the task and risk of each open run of the watcher's run journal, the step its agent runs,
 * null while none does (an owner gate's run never runs one), its gates by id, and each run it cannot read.
 */
export const RunList = z.object({
  runs: z.array(
    z.object({
      runId: RunId,
      repo: RepoName.nullable(),
      /** The outside tracker (`providers.issueMap`) whose issue the run is of; null for an issue of `repo` itself or none. */
      tracker: z.string().nullable(),
      issue: z.int().positive().nullable(),
      pr: z.int().positive().nullable(),
      template: z.string().nullable().optional(),
      risk: ChoiceRisk.nullable(),
      step: z.string().nullable(),
      status: z.string().optional(),
      /** How an ended run ended, null while it is open. */
      outcome: z.string().nullable().optional(),
      startedAt: z.iso.datetime().optional(),
      endedAt: z.iso.datetime().nullable().optional(),
      /** The flow trigger that started the run, null for one it did not start. */
      trigger: z.string().nullable().optional(),
      /** The run this one follows in a chain, null for none. */
      parentRunId: RunId.nullable().optional(),
      /** The flow chain the run is a link of, and the flows it still runs after this one. */
      chainOf: z.string().nullable().optional(),
      next: z.array(z.string()).optional(),
      /** The agent that works the run. */
      agent: z.string().nullable().optional(),
      /** The head commit of the run's pull request as the watcher last saw it. */
      headSha: CommitSha.nullable().optional(),
      /**
       * What an open run waits for: an open gate, its worker's unanswered question or the watcher's hold of its step's start,
       * with why; null for an ended run and while nothing holds it.
       */
      waiting: z
        .object({ kind: z.enum(['gate', 'question', 'hold']), reason: z.string() })
        .nullable()
        .optional(),
      steps: z.array(RunStep).optional(),
      gates: z.record(z.string(), RunGate),
    }),
  ),
  unreadable: z.array(z.object({ runId: z.string() })),
});
export type RunList = z.infer<typeof RunList>;

/** The open runs, and a warning that names how many runs the journal could not read. */
export const RunListResult = RunList.omit({ unreadable: true }).extend({ findings: z.array(Finding) });
export type RunListResult = z.infer<typeof RunListResult>;

/** The owner's decision on the open owner gate of a pull request at the head the app showed: a full commit hash. */
export const GateDecision = z.strictObject({
  repo: RepoName,
  pr: z.int().positive(),
  head: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  decision: z.enum(['approve', 'reject']),
});
export type GateDecision = z.infer<typeof GateDecision>;

/** `cedarloom gate approve|reject <owner/repo#n> --json`: the gate it resolved, by pull request and head. */
export const GateDecided = z.object({
  task: z.string(),
  pr: z.int().positive(),
  head: z.string(),
  decision: z.enum(['approved', 'rejected']),
});
export type GateDecided = z.infer<typeof GateDecided>;

/**
 * `cedarloom run show <runId> --json`: when the run started, its steps in the order they started, its verdicts, each
 * current at its pull request's head, stale, or null where that head cannot be read, and the files it recorded.
 */
// Where a step's model override came from: a tracker label, or `cedarloom model set` from the CLI or the app.
const OverrideFrom = z.enum(['label', 'cli', 'app', 'trigger']);
// One step's models as a run's override set them: its candidates, their source, the login that added a label, and what asked.
const StepModels = z.object({
  candidates: z.array(z.object({ agent: z.string(), model: z.string(), effort: z.string().optional() })),
  from: OverrideFrom,
  by: z.string().optional(),
  asked: z.array(z.string()),
});
/** A run's model override per step role, and each override text it ignored with why; null where it ran on its class's models. */
const RunModels = z.object({
  build: StepModels.optional(),
  review: StepModels.optional(),
  verify: StepModels.optional(),
  ignored: z.array(z.object({ what: z.string(), why: z.string() })).optional(),
});

export const RunShow = z.object({
  state: z.object({
    runId: RunId,
    repo: RepoName.nullable(),
    outcome: z.string().nullable(),
    startedAt: z.iso.datetime().nullable(),
    endedAt: z.iso.datetime().nullable(),
    trigger: z.string().nullable(),
    agent: z.string().nullable(),
    headSha: CommitSha.nullable(),
    models: RunModels.nullable(),
    steps: z.array(RunStep),
    verdicts: z.array(
      z.object({
        step: z.string(),
        reviewer: z.string(),
        verdict: z.string(),
        treeSha: z.string().regex(/^[0-9a-f]{40,64}$/),
        current: z.boolean().nullable(),
        // What the session took and, where its verdict line says, what the reviewers raised; neither on a void verdict nor on
        // the verdict of a flow point step, which counts none.
        findings: FindingCounts.optional(),
        raised: FindingCounts.optional(),
      }),
    ),
    artifacts: z.array(
      z.object({
        id: RunId,
        name: z.string(),
        kind: z.string(),
        bytes: z.int().nonnegative(),
        step: z.string().optional(),
      }),
    ),
  }),
});
export type RunShow = z.infer<typeof RunShow>;

/** An artifact of a run, as `cedarloom run artifact <run> <id>` reads it: its id has a run id's form. */
export const ArtifactQuery = z.strictObject({ run: RunId, id: RunId });
export type ArtifactQuery = z.infer<typeof ArtifactQuery>;

// An issue or pull request number as a query string carries it.
const NumberText = z.string().regex(/^[1-9][0-9]{0,9}$/);

/** A task as the runs of its issue or pull request in its repository between its start and its end name it. */
export const TaskRunsQuery = z.strictObject({
  repo: RepoName,
  issue: NumberText.optional(),
  pr: NumberText.optional(),
  start: z.iso.datetime(),
  end: z.iso.datetime().optional(),
});
export type TaskRunsQuery = z.infer<typeof TaskRunsQuery>;

/** The runs of a task, in the order they started, and a warning that counts the runs the journal could not read. */
export const TaskRuns = z.object({ runs: z.array(RunShow.shape.state), findings: z.array(Finding) });
export type TaskRuns = z.infer<typeof TaskRuns>;

/** `cedarloom proposals file <id> --json`: the issue it opened, its number null where the tracker's URL names none. */
export const ProposalFiled = z.object({
  id: ProposalId,
  repo: RepoName,
  issue: z.int().positive().nullable(),
  url: z.url({ protocol: /^https$/ }),
});
export type ProposalFiled = z.infer<typeof ProposalFiled>;

/**
 * Why a proposal is dismissed: wontfix keeps it from being proposed again; fixed (the problem was fixed) and wrong (its
 * analysis was wrong) let a later proposal of the same problem open again.
 */
export const DismissType = z.enum(['wontfix', 'fixed', 'wrong']);
export type DismissType = z.infer<typeof DismissType>;

/** `cedarloom proposals dismiss <id> --type <type> --json`: the proposal it dismissed, and why. */
export const ProposalDismissed = z.object({ id: ProposalId, status: z.literal('dismissed'), type: DismissType });
export type ProposalDismissed = z.infer<typeof ProposalDismissed>;

/** `cedarloom proposals restore <id> --json`: the dismissed proposal it opened again. */
export const ProposalRestored = z.object({ id: ProposalId, status: z.literal('open') });
export type ProposalRestored = z.infer<typeof ProposalRestored>;

/** An attention entry's id, as `cedarloom attention` takes it: its kind, then its subject where it has one; never a flag or a space. */
export const EntryId = z.string().regex(/^[a-z][a-z-]*(?::[\x21-\x7E]{1,200})?$/);
export type EntryId = z.infer<typeof EntryId>;

/** What `cedarloom attention` does to entries: seen leaves Home, the bell and the badges; resolve leaves the list too; restore makes them new. */
export const MarkAction = z.enum(['seen', 'resolve', 'restore']);
export type MarkAction = z.infer<typeof MarkAction>;

/** A request to mark entries: the action and up to 500 entry ids, each one argument of `cedarloom attention`. */
export const AttentionMark = z.strictObject({ action: MarkAction, ids: z.array(EntryId).min(1).max(500) });
export type AttentionMark = z.infer<typeof AttentionMark>;

/**
 * `cedarloom attention list --json`, and `seen`, `resolve` and `restore` with `--json`, which print the marks after their
 * edit: each marked entry, its state and when it was set.
 */
export const AttentionMarks = z.object({
  marks: z.array(z.object({ id: EntryId, state: z.enum(['seen', 'resolved']), at: z.iso.datetime() })),
});
export type AttentionMarks = z.infer<typeof AttentionMarks>;

/** A config key `cedarloom config set` accepts from a suggested fix; never starts with "-". */
const FixConfigKey = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,63}$/);
/** A scalar value `cedarloom config set` accepts from a suggested fix; single-line and never starts with "-". */
const FixConfigValue = z.string().regex(/^[A-Za-z0-9._/:@]{1,128}$/);

/** A validated `cedarloom` CLI fix action that the app can run on behalf of the owner; an update runs as POST /api/cli/update. */
export const CliFix = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('watcher-start') }),
  z.strictObject({ kind: z.literal('watcher-stop') }),
  z.strictObject({ kind: z.literal('watcher-poll') }),
  z.strictObject({ kind: z.literal('config-set'), key: FixConfigKey, value: FixConfigValue }),
  z.strictObject({ kind: z.literal('repo-resume'), repo: RepoName }),
  z.strictObject({ kind: z.literal('cap-double'), task: IssueRef }),
]);
export type CliFix = z.infer<typeof CliFix>;

/**
 * `cedarloom mishaps --json`: the mishap log by cause, most Seen lines first, each with its kind, its status and the date
 * the owner set it, and the date and repository of each Seen line (null where it names none).
 */
export const MishapLog = z.object({
  schema_version: z.literal(1),
  causes: z.array(
    z.object({
      slug: z.string(),
      kind: z.string(),
      status: z.string(),
      status_date: z.iso.date().nullable(),
      places: z.array(z.object({ date: z.iso.date(), repo: RepoName.nullable() })),
    }),
  ),
});
export type MishapLog = z.infer<typeof MishapLog>;

/**
 * `cedarloom health --json`: each check of how CedarLoom performs, with no model call: its id, area, status, value and
 * threshold, and the command to look further.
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
    }),
  ),
});
export type HealthReport = z.infer<typeof HealthReport>;
