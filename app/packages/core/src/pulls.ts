import { z } from 'zod';
import { AttributedTasks, FindingCounts, TaskRecords } from './measures.ts';
import { Finding } from './finding.ts';
import { IssueRef, RepoName, RepoReads, WatcherOverview } from './watcher-control.ts';

// A job's use of a metric against its cap: used null where unread, cap null where lifted.
const Use = z.object({ used: z.int().nullable(), cap: z.int().nullable() });

// A worker on a task now, as `cedarloom task` and `cedarloom pr` print it; active and waits in minutes, tokens null with that metric off.
const Worker = z.object({
  job: z.string(),
  kind: z.string(),
  agent: z.string().nullable(),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  sessionProvider: z.string(),
  status: z.string(),
  started: z.string(),
  branch: z.string(),
  active: z.number(),
  waits: z.record(z.string(), z.number()),
  tokens: Use.nullable(),
  metrics: z.record(z.string(), Use),
  lastProgress: z.string().nullable(),
});

// A review bot's thread, and whether a later commit addressed it.
const BotThread = z.object({ bot: z.string(), addressed: z.boolean() });

const TaskJob = AttributedTasks.element.shape.jobs.element.extend({
  job: z.string(),
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  waits: z.record(z.string(), z.number()).nullable(),
});

/** `cedarloom task <ref> --json`: a task record with its cost, its score's parts and the workers on it now. */
export const TaskView = AttributedTasks.element.extend({
  tracker: z.string().nullable(),
  bots: z.array(BotThread),
  jobs: z.array(TaskJob),
  scoreParts: z
    .array(
      z.object({
        name: z.string(),
        points: z.number().nullable(),
        maxPoints: z.number(),
        reason: z.string().nullable(),
        values: z.record(z.string(), z.unknown()),
      }),
    )
    .nullable(),
  workers: z.array(Worker),
});

const Checks = z.enum(['none', 'success', 'failure', 'pending']);

// What `cedarloom pr` prints of a pull request, in the list and on its own: the overview's row, the metric of the cap that stopped its
// last job and the workers on it.
const Pull = WatcherOverview.shape.pullRequests.element
  .omit({ botChecks: true })
  .extend({ checks: Checks, cap: z.string().nullable(), workers: z.array(Worker) });

/** `cedarloom pr --json`: the owner's open pull requests in the watched repositories, those that need the owner first. */
export const PullList = z.object({
  pullRequests: z.array(
    Pull.extend({
      createdAt: z.string().nullable(),
      // The review bots' checks not green, which the watcher does not wait on and checks leaves out.
      botChecks: z.array(z.string()),
    }),
  ),
  // Those labeled needs-human, whoever opened them.
  needsHuman: z.array(
    z.object({ repo: RepoName, number: z.int(), title: z.string(), url: z.url({ protocol: /^https$/ }) }),
  ),
  reads: RepoReads,
});
export type PullList = z.infer<typeof PullList>;
/** The list, and a warning when the command could not read a part. */
export const PullListResult = PullList.extend({ findings: z.array(Finding) });
/** The open pull requests labeled needs-human, whoever opened them, as the list gives them. */
export const NeedsOwner = PullListResult.pick({ reads: true, findings: true }).extend({
  pullRequests: PullList.shape.needsHuman,
});

const CheckRun = z.object({
  name: z.string(),
  workflow: z.string().nullable(),
  state: z.string(),
  conclusion: z.string().nullable(),
  url: z.string(),
  startedAt: z.string(),
  completedAt: z.string(),
});

const Round = TaskRecords.element.shape.phases.shape.ci.element;

/**
 * `cedarloom pr <ref> --json`: a pull request with its head's checks, the review bots' apart, its task, the workers on it and before,
 * and one timeline. ci, reviews, botThreads and the timeline's push come from the task record, which holds them once it is merged or closed.
 */
export const PullView = Pull.extend({
  author: z.string().nullable(),
  createdAt: z.string(),
  status: z.enum(['open', 'draft', 'merged', 'closed']),
  // What the base branch still asks for.
  unmet: z.string().nullable(),
  head: z.string(),
  runs: z.array(CheckRun),
  botRuns: z.array(CheckRun),
  // null without a task record.
  task: z
    .object({
      issue: z.int().positive().nullable(),
      tracker: z.string().nullable(),
      title: z.string().nullable(),
      outcome: z.string().nullable(),
      score: z.number().nullable(),
      cost_usd: z.number().nonnegative().nullable(),
    })
    .nullable(),
  ci: z.array(Round),
  reviews: z.array(Round.omit({ result: true }).extend({ findings: FindingCounts })),
  botThreads: z.array(BotThread),
  jobs: z.array(TaskJob),
  timeline: z.array(
    z.object({
      at: z.string(),
      end: z.string().nullable(),
      event: z.enum(['opened', 'push', 'ci', 'review', 'follow-up', 'conflict', 'owner wait', 'merged', 'closed']),
      detail: z.string().nullable(),
    }),
  ),
});
export type PullView = z.infer<typeof PullView>;
/** The pull request, and a warning when the command could not read a part. */
export const PullViewResult = PullView.extend({ findings: z.array(Finding) });

/** The pull request of a read, as ?ref=owner/repo#n. */
export const PullQuery = z.strictObject({ ref: IssueRef });
