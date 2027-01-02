import { MODES, PRIORITY, WHOSE_WORK } from '@cedarloom/shared/order';
import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { ChoiceRisk } from './choices.ts';
import { ConfigLayer } from './config.ts';
import { Finding } from './finding.ts';

/** What the watcher does in a repository: nothing, only show it, only care for what exists, or build new issues too. */
export const WorkMode = z.enum(MODES);
export type WorkMode = z.infer<typeof WorkMode>;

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
const Step = z.object({
  kind: z.string(),
  target: z.string(),
  reason: z.string(),
  at: z.iso.datetime().optional(),
  question: StepQuestion.optional(),
  // Of a `plan` step, the ticket that waits for the owner's yes: its text and the hash an answer names.
  title: z.string().optional(),
  text: z.string().optional(),
  textHash: z.string().optional(),
  risk: z.string().optional(),
});

/**
 * A repository as cedarloom names it: GitHub's owner/repo, Azure DevOps' organization/project/repository or project/repository, or a
 * GitLab project below up to 20 groups. No part starts with "-", so no command takes it for a flag, and none is "." or "..".
 */
const PART = String.raw`(?!\.\.?(?:\/|#|$))[A-Za-z0-9._][A-Za-z0-9._-]{0,99}`;
const REPO = String.raw`${PART}(?:\/${PART}){1,20}`;
export const RepoName = z.string().regex(new RegExp(`^${REPO}$`));

// A provider's address of a page; `{number}` and `{sha}` stand for the page's.
const Page = z
  .string()
  .regex(/^https?:\/\//)
  .nullable();
/**
 * The web pages of each repository and outside tracker (`providers.issueMap`), by name, as its provider names them; null
 * where no address is known.
 */
export const RepoPages = z.record(
  z.string(),
  z.strictObject({ repository: Page, issue: Page, pullRequest: Page, item: Page, commit: Page, rules: Page }),
);
export type RepoPages = z.infer<typeof RepoPages>;

/** When the data a read shows of each repository was read from its host, the oldest of it. */
export const RepoReads = z.array(z.object({ repo: RepoName, at: z.iso.datetime() }));

/**
 * `cedarloom todo --json`: the steps only the owner can take, each with its command (an argv) or its page, when it
 * last asked where its read gives a time, and the open question of its issue or pull request where it has one.
 */
export const OwnerSteps = z.object({
  steps: z.array(
    z.union([
      Step.extend({ command: z.array(z.string()).min(1) }),
      Step.extend({ page: z.url({ protocol: /^https?$/ }) }),
    ]),
  ),
  reads: RepoReads,
});
export type OwnerSteps = z.infer<typeof OwnerSteps>;
/** The steps, and a warning when todo could not read every repository or check. */
export const OwnerStepsResult = OwnerSteps.extend({ findings: z.array(Finding) });

/** A GitHub user or organization; never starting with "-", so no command takes it for a flag. */
const OWNER = String.raw`[A-Za-z0-9][A-Za-z0-9-]{0,38}`;
export const Owner = z.string().regex(new RegExp(`^${OWNER}$`));

/** A watched owner with its work mode. */
export const OwnerMode = z.strictObject({ owner: Owner, workMode: WorkMode });
/** Where a repository's work mode comes from: its own entry, its owner's, or neither sets one. */
export const ModeFrom = z.enum(['own', 'owner', 'default']);
/** The ready tickets that would start in the mode active, by the watcher's last read; null where it has read none. */
export const WouldStart = z.int().nonnegative().nullable();

/** Why a watched repository is of no use: the host does not find it, or nothing can change it. */
export const RepoProblem = z.enum(['missing', 'archived']);

/**
 * The repositories the watcher polls, each with its work mode and the real
 * path of its clone, the top folder of a Git working tree where Settings acts, null without one; a warning
 * when an owner's repositories could not be listed.
 */
export const WatchedRepos = z.strictObject({
  repos: z.array(
    z.strictObject({
      repo: RepoName,
      workMode: WorkMode,
      modeFrom: ModeFrom,
      wouldStart: WouldStart,
      clone: z.string().nullable(),
      problem: RepoProblem.optional(),
    }),
  ),
  owners: z.array(OwnerMode),
  pages: RepoPages,
  findings: z.array(Finding),
});
export type WatchedRepos = z.infer<typeof WatchedRepos>;

/**
 * Sets the work mode of a watched repository, `follow` taking its own out; or an owner's, with the repositories that then
 * `follow` it and those that get their `own` mode.
 */
export const ModeChange = z.union([
  z.strictObject({ repo: RepoName, workMode: z.enum([...MODES, 'follow']) }),
  z
    .strictObject({
      owner: Owner,
      workMode: WorkMode,
      follow: z.array(RepoName).max(500).optional(),
      own: z
        .array(z.strictObject({ repo: RepoName, workMode: WorkMode }))
        .max(500)
        .optional(),
    })
    // Together, as the way back may put every one of them in one list.
    .refine(({ follow, own }) => (follow?.length ?? 0) + (own?.length ?? 0) <= 500)
    // The own modes are written first, so another owner's repository is refused before any write.
    .refine(({ owner, follow, own }) =>
      [...(follow ?? []), ...(own ?? []).map(({ repo }) => repo)].every((repo) =>
        repo.toLowerCase().startsWith(`${owner.toLowerCase()}/`),
      ),
    ),
]);
export type ModeChange = z.infer<typeof ModeChange>;

/**
 * What a change of mode printed, and the change that brings back what was set before it; null where the repositories
 * could not be read.
 */
export const ModeChanged = z.strictObject({ output: z.string(), before: ModeChange.nullable() });
export type ModeChanged = z.infer<typeof ModeChanged>;

/** The settings the watcher reads of an entry of the user config, an owner's or a repository's, by dotted key; areas and try are a repository's alone. */
export const EntrySetting = z.enum([
  'workMode',
  'whoseWork',
  'priority',
  'autonomy.level',
  'autonomy.actions',
  'autonomy.approvePlans',
  'session',
  'maxWorkers',
  'maxOpenPullRequests',
  'maxTokensPerWeek',
  'areas',
  'try',
]);
export type EntrySetting = z.infer<typeof EntrySetting>;

/** Sets a setting of a watched repository's own `repos` entry, or removes it with null. */
export const EntryChange = z.strictObject({ repo: RepoName, setting: EntrySetting, value: JsonValue });
export type EntryChange = z.infer<typeof EntryChange>;

// A setting of a repository: its value, the config layer it comes from, and the user config's path that sets it for this repository alone.
const projectSetting = <T extends z.ZodType>(value: T) =>
  z.object({ value, layer: ConfigLayer, key: z.array(z.string()) });

// Who does a step of a ticket: an agent's model, a command (agent null) or nobody (model null); key: the setting behind it.
const actor = { agent: z.string().nullable(), model: z.string().nullable(), key: z.string() };
// Whether a step happens without the owner; key: the setting behind it.
const alone = z.object({ auto: z.boolean(), key: z.string() });

// What CedarLoom does alone with a ready ticket per risk class, and what holds one back.
const Acts = z.object({
  holds: z.array(
    z.object({ code: z.enum(['mode', 'off', 'hours', 'held']), value: z.string(), key: z.string().nullable() }),
  ),
  rows: z.array(
    z.object({
      risk: ChoiceRisk,
      start: alone,
      build: z.object(actor),
      // varies: a rule by paths or labels, or a flow of one's own, may decide otherwise for a ticket.
      review: z.object({ ...actor, varies: z.boolean() }),
      merge: alone,
    }),
  ),
});

/** `cedarloom project <owner/repo> --json`. */
export const ProjectSettings = z.object({
  repo: RepoName,
  acts: Acts,
  settings: z.object({
    workMode: projectSetting(WorkMode),
    whoseWork: projectSetting(z.enum(WHOSE_WORK)),
    priority: projectSetting(z.enum(PRIORITY)),
    'autonomy.level': projectSetting(z.string()),
    'autonomy.approvePlans': projectSetting(z.string()),
    session: projectSetting(z.string()),
    // auto: no limit of its own, the host's worker cap decides.
    maxWorkers: projectSetting(z.union([z.int().min(1), z.literal('auto')])),
    maxOpenPullRequests: projectSetting(z.int().min(1)),
    // false: no limit of its own.
    maxTokensPerWeek: projectSetting(z.union([z.int().min(1), z.literal(false)])),
    areas: projectSetting(z.record(z.string(), z.json())),
    // []: none set.
    try: projectSetting(z.array(z.array(z.string()))),
    'flow.default': projectSetting(z.string()),
    'flow.select': projectSetting(z.array(z.json())),
  }),
});
export type ProjectSettings = z.infer<typeof ProjectSettings>;

/** The state GitHub rolls up of the checks of a commit. */
const CheckState = z.enum(['SUCCESS', 'FAILURE', 'ERROR', 'PENDING', 'EXPECTED']);

/**
 * `cedarloom project --json`: what GitHub tells of each repository watched there: its open issues, its latest release,
 * the checks of its default branch's last commit, the default branch's name, the latest merged pull request and the
 * commits of the default branch since the latest release's tag, null where it has none.
 */
export const ProjectList = z.object({
  projects: z.array(
    z.object({
      repo: RepoName,
      release: z
        .object({ tag: z.string(), published: z.iso.datetime().nullable(), url: z.url({ protocol: /^https$/ }) })
        .nullable(),
      checks: CheckState.nullable(),
      defaultBranch: z.string().nullable(),
      unreleased: z.int().nonnegative().nullable(),
    }),
  ),
  reads: RepoReads,
});

/**
 * The project of each repository GitHub was read for, and from its clone the checked-out branch, null when detached, its
 * commits behind and ahead of its upstream, null without one, and whether it holds uncommitted changes, the whole null
 * without a clone or Git; a warning when the command, or the watch list, answered only in part.
 */
export const ProjectStates = ProjectList.extend({
  projects: z.array(
    ProjectList.shape.projects.element.extend({
      clone: z
        .strictObject({
          branch: z.string().nullable(),
          behind: z.int().nonnegative().nullable(),
          ahead: z.int().nonnegative().nullable(),
          dirty: z.boolean(),
        })
        .nullable(),
    }),
  ),
  findings: z.array(Finding),
});
export type ProjectStates = z.infer<typeof ProjectStates>;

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
  reads: RepoReads,
  health: z.object({
    running: z.boolean(),
    pid: z.int().nullable(),
    polled: z.string().nullable(),
    began: z.string().nullable(),
    // The running watcher's newest sign of life: a step of its round, or a poll's end.
    beat: z.string().nullable(),
    ended: z.string().nullable(),
    sessionProvider: z.string(),
    maxWorkers: z.union([z.int(), z.string()]),
  }),
  // The workers of each scope after the last poll: the host's, named host, then each owner's and repository's with a worker or an open pull request.
  limits: z.array(
    z.object({
      name: z.string(),
      workers: z.int(),
      // None for the host and for a scope without a limit of its own: the host's capacity check counts their workers.
      maxWorkers: z.int().optional(),
      maxOpenPullRequests: z.int(),
      open: z.int(),
      // Its workers without a pull request yet, which count as open.
      starting: z.int(),
      // Only the host's: what the last start check found, null without a recent one. other: the largest program outside the workers
      // while memory holds a start; its name stays on this machine.
      room: z
        .object({
          limit: z.int(),
          limitedBy: z.string(),
          reason: z.string(),
          other: z.object({ name: z.string(), bytes: z.number() }).nullable(),
        })
        .nullable()
        .optional(),
    }),
  ),
  // The guard's action log, per day newest first: the calls of each action key, unclassified or other (a refusal of none); null where it was not read.
  actions: z.object({ days: z.array(z.object({ day: z.string(), counts: z.record(z.string(), z.int()) })) }).nullable(),
  inProgress: z.array(
    z.object({
      kind: z.string(),
      repo: z.string(),
      // The flow run whose step it runs; absent for a job of none.
      run: z.string().optional(),
      numbers: z.array(z.int()),
      titles: z.array(z.string()),
      sessionProvider: z.string(),
      started: z.string(),
      status: z.string(),
      job: z.string(),
      metrics: z.object({ tokens: CappedUse.optional() }),
      // When its agent last put anything out, as of the watcher's last poll; null where the session provider named no time.
      lastOutput: z.string().nullable(),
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
  // null where that read did not record it), the blockers that hold it (null where not read), and the open issues it blocks, as a count and as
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

/** `cedarloom queue --json`: the last poll's start order, the local queue, the first to start first, and its entries that poll did not reach. */
export const StartQueue = z.object({
  starts: z.array(Start),
  queue: z.array(z.string()),
  unreached: z.array(z.string()),
});
export type StartQueue = z.infer<typeof StartQueue>;
/** The start queue, and a warning when the command stopped after one. */
export const StartQueueResult = StartQueue.extend({ findings: z.array(Finding) });

/**
 * `cedarloom status --json`: whether the watcher runs, when its run started, when its last poll ended and when the
 * round that runs now began, its newest sign of life, how many starts wait (null where not read), each scope's workers after that poll with the host's room as the last start
 * check found it, and its runs of the last 7 days and the last one whatever its age, oldest first; a run's end and cause are null while it runs and where its log holds no end. `planned` says whether the end was
 * planned, null while running.
 */
export const WatcherRuns = z.object({
  running: z.boolean(),
  started: z.iso.datetime().nullable(),
  polled: z.string().nullable(),
  began: z.string().nullable(),
  beat: z.string().nullable(),
  waiting: z.int().nullable(),
  scopes: z.array(
    z.object({
      name: z.string(),
      workers: z.int(),
      room: z.object({ limit: z.int(), limitedBy: z.string() }).nullable().optional(),
    }),
  ),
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
/** The runs alone, without what the last poll left. */
export type RunHistory = Pick<WatcherRuns, 'running' | 'started' | 'runs'>;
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

/** A worker's job id as its session provider names it: printable ASCII, never a flag. */
const JobId = z.string().regex(/^[\x21-\x2C\x2E-\x7E][\x20-\x7E]{0,499}$/);
/** Stops one job of a task (`cedarloom cancel --job`); the task is the job's first issue or pull request. */
export const JobStop = z.strictObject({ task: IssueRef, job: JobId });
export type JobStop = z.infer<typeof JobStop>;
/** The most characters of a note, as `cedarloom tell` and `cedarloom retry` take it. */
export const MAX_NOTE = 2000;
/** The most characters of an idea the app files as a ticket. */
export const MAX_IDEA = 10_000;
/** A text the user writes, never blank; of the control characters it takes newline and tab. */
const Written = z
  .string()
  // The controls as a range, which JSON Schema tools read, around one character at least that is no white space.
  .regex(
    // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
    /^[^\u0000-\u0008\u000b-\u001f\u007f-\u009f]*[^\s\u0000-\u001f\u007f-\u009f][^\u0000-\u0008\u000b-\u001f\u007f-\u009f]*$/,
  );
/** A user's note to a worker. */
const Note = Written.max(MAX_NOTE);
/** Stops one job of a task and continues it with the user's note (`cedarloom tell --job`). */
export const JobTell = JobStop.extend({ note: Note });
export type JobTell = z.infer<typeof JobTell>;
/** Starts a failed ticket again, `fresh` without its kept commits, or gives a stopped pull request one more follow-up (`cedarloom retry`). */
export const TaskRetry = z.strictObject({ task: IssueRef, fresh: z.boolean(), note: Note.optional() });
export type TaskRetry = z.infer<typeof TaskRetry>;

/** Takes a task's running job from the watcher (`cedarloom take`); the task is the job's issue or pull request. */
export const TaskTake = z.strictObject({ task: IssueRef });
export type TaskTake = z.infer<typeof TaskTake>;
/** Where the taken work lies, and the shell command that opens its agent's session; each null where none is named. */
export const TaskTaken = z.object({
  worktree: z.string().nullable(),
  session: z.object({ open: z.string() }).nullable(),
});
export type TaskTaken = z.infer<typeof TaskTaken>;
/**
 * Gives a taken task back (`cedarloom handback`): the user's changes stay as they are, are pushed or are discarded; without
 * a `stage` the watcher goes on from where the job stood.
 */
export const TaskHandback = TaskTake.extend({
  changes: z.enum(['keep', 'push', 'discard']),
  stage: z.enum(['build', 'review', 'merge']).optional(),
  summary: Note.optional(),
});
export type TaskHandback = z.infer<typeof TaskHandback>;

/** Holds an issue's start (`cedarloom hold`) or lifts the hold (`cedarloom release`). */
export const HoldChange = z.strictObject({ issue: IssueRef, hold: z.boolean() });
export type HoldChange = z.infer<typeof HoldChange>;
/** Whether the call changed the hold, false where the issue stood so already, and the line that says it. */
export const HoldDone = z.object({ changed: z.boolean(), output: z.string() });
export type HoldDone = z.infer<typeof HoldDone>;

/** Files a rough idea as a ticket (`cedarloom issue new --idea`), with `plan` for an agent to draft its spec. */
export const TicketIdea = z.strictObject({ repo: RepoName, text: Written.max(MAX_IDEA), plan: z.boolean() });
export type TicketIdea = z.infer<typeof TicketIdea>;

/** Adds the ready label to an issue (`cedarloom ready`), with `refine` the refine label too, so it is refined first. */
export const TicketReady = z.strictObject({ issue: IssueRef, refine: z.boolean() });
export type TicketReady = z.infer<typeof TicketReady>;
// A label's name, never a flag. The C0 and C1 controls as a range, which JSON Schema tools read, where \p{Cc} is not supported.
// oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
const LabelName = z.string().regex(/^[^-\u0000-\u001f\u007f-\u009f][^\u0000-\u001f\u007f-\u009f]{0,99}$/u);
/** The labels `cedarloom ready` added, which taking it back removes. */
export const TicketAdded = z.object({ added: z.array(LabelName) });
export type TicketAdded = z.infer<typeof TicketAdded>;
export const TicketUnready = z.strictObject({ issue: IssueRef, labels: z.array(LabelName).min(1).max(2) });
export type TicketUnready = z.infer<typeof TicketUnready>;
export const TicketQuery = z.strictObject({ issue: IssueRef });

/** An outside tracker's issue as providers.issueMap keys it: `PROJ-12`; it starts with a letter or digit, so no command takes it for a flag. */
const KeyRef = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}-[1-9][0-9]{0,9}$/);

/** An issue as the local queue writes it: an `owner/repo#n` or an outside tracker's `PROJ-12`. */
const QueueEntry = z.union([IssueRef, KeyRef]);
/** Puts an issue into the local queue or moves its entry there: to the top, the bottom or a position, 1 the first. */
export const QueueMove = z.strictObject({
  issue: QueueEntry,
  to: z.union([z.enum(['top', 'bottom']), z.int().min(1).max(999_999)]),
});
/** Takes an issue out of the local queue. */
export const QueueRemove = z.strictObject({ issue: QueueEntry });
export type QueueRemove = z.infer<typeof QueueRemove>;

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
export const QuestionAnswer = z.strictObject({
  target: z.union([IssueRef, KeyRef]),
  letter: QuestionLetter,
  question: QuestionId,
});
export type QuestionAnswer = z.infer<typeof QuestionAnswer>;

/**
 * The owner's answer to a ticket that waits for their yes, bound to `head`, the hash of the text they saw: build it,
 * change it as `words` say, or not now.
 */
export const PlanAnswer = z
  .strictObject({
    target: z.union([IssueRef, KeyRef]),
    head: z.string().regex(/^[0-9a-f]{64}$/),
    choice: z.enum(['build', 'change', 'hold']),
    words: z.string().trim().min(1).max(10_000).exactOptional(),
  })
  // Only a change has words, and it needs them.
  .refine(({ choice, words }) => (choice === 'change') === (words !== undefined));
export type PlanAnswer = z.infer<typeof PlanAnswer>;

/** An attention entry's id, as `cedarloom attention` takes it: its kind, then its subject where it has one; never a flag or a space. */
const EntryId = z.string().regex(/^[a-z][a-z-]*(?::[\x21-\x7E]{1,200})?$/);

/** What `cedarloom attention` does to entries: seen leaves the bell and the badges; resolve leaves the list too; restore makes them new. */
export const MarkAction = z.enum(['seen', 'resolve', 'restore']);
export type MarkAction = z.infer<typeof MarkAction>;

/**
 * An entry as `cedarloom attention seen` and `resolve` take it in one argument: its id, then `=` and the time of the event it marks,
 * as `Date.toISOString` writes it, where the entry has one.
 */
const MarkedEntry = z
  .string()
  .regex(/^[a-z][a-z-]*(?::[\x21-\x7E]{1,200})?(?:=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)?$/);
/** A request to mark entries: the action and up to 500 entries, each one argument of `cedarloom attention`. */
export const AttentionMark = z.strictObject({ action: MarkAction, ids: z.array(MarkedEntry).min(1).max(500) });
export type AttentionMark = z.infer<typeof AttentionMark>;

/**
 * `cedarloom attention list --json`, and `seen`, `resolve` and `restore` with `--json`, which print the marks after their
 * edit: each marked entry, its state, when it was set and the time of the event it marks, where the entry has one.
 */
export const AttentionMarks = z.object({
  marks: z.array(
    z.object({
      id: EntryId,
      state: z.enum(['seen', 'resolved']),
      at: z.iso.datetime(),
      event: z.iso.datetime().optional(),
    }),
  ),
});
export type AttentionMarks = z.infer<typeof AttentionMarks>;
