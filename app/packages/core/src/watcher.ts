import { z } from 'zod';
import { ChoiceRisk } from './choices.ts';
import { Finding } from './finding.ts';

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
      until: z.string().meta({ format: 'date-time' }).optional(),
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
