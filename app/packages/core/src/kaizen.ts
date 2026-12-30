import { z } from 'zod';
import { RepoName, IssueRef } from './watcher-control.ts';

const Window = z.object({ since: z.iso.datetime(), until: z.iso.datetime() });

// The tokens of the judge or kaizen runs of a window, and how many runs had no readable tokens.
const TokenTotals = z.object({
  input: z.int().nonnegative(),
  output: z.int().nonnegative(),
  cacheWrite: z.int().nonnegative(),
  unread: z.int().nonnegative(),
});

/** Where a graded run worked: its repository, issue and pull request, each null where it has none. */
export const runPlace = {
  repo: RepoName.nullable(),
  issue: z.int().positive().nullable(),
  pr: z.int().positive().nullable(),
};

/** The owner's verdict of a finished task. */
export const OwnerVerdict = z.enum(['good', 'usable', 'bad']);
export type OwnerVerdict = z.infer<typeof OwnerVerdict>;

/** Why the owner scored a task so. */
export const OwnerReason = z.enum(['right-result', 'too-much-code', 'hard-to-read', 'asked-too-much', 'wrong-scope']);
export type OwnerReason = z.infer<typeof OwnerReason>;

/** Free text passed as one argument of a command, which holds no null character. */
export const argumentText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    // oxlint-disable-next-line no-control-regex -- the range refuses that character on purpose
    .regex(/^[^\u0000]*$/);

/** The owner's own score of a finished task, as `cedarloom score <owner/repo#n> --mine` takes it. */
export const OwnerScore = z.strictObject({
  task: IssueRef,
  verdict: OwnerVerdict,
  reasons: z.array(OwnerReason),
  note: argumentText(500),
});
export type OwnerScore = z.infer<typeof OwnerScore>;

/** A judge's row the owner calls wrong, as `cedarloom score --wrong <scorer> --job <job>` takes it: each without control characters. */
export const JudgeWrong = z.strictObject({
  // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
  job: z.string().regex(/^(?!--)[^\s\u0000-\u001f\u007f-\u009f]+$/),
  // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
  scorer: z.string().regex(/^(?!--)(?=.*\S)[^\u0000-\u001f\u007f-\u009f]+$/),
});
export type JudgeWrong = z.infer<typeof JudgeWrong>;

/**
 * `cedarloom scores --json`: each rubric scorer's graded, passed and partly passed runs per UTC day with a run, what it
 * looks at, whether a script grades it, the tasks it graded and the share passed in full in the window before; the judge and kaizen
 * run tokens of the window, and the failed runs, newest first, each with the judge's reason
 * and its repository, issue, pull request and job (null for a local session), whether a judge graded it and whether the
 * owner called that wrong. Of all time: the owner's score of each task, and each judge's share of verdicts the owner agrees
 * with (null with too few tasks both scored).
 */
export const RubricScores = z.object({
  window: Window,
  tokens: z.object({ judge: TokenTotals, kaizen: TokenTotals }),
  scorers: z.array(
    z.object({
      scorer: z.string(),
      description: z.string().nullable(),
      script: z.boolean(),
      tasks: z.int().positive(),
      before: z.number().min(0).max(1).nullable(),
      days: z.array(
        z.object({
          day: z.iso.date(),
          graded: z.int().positive(),
          passed: z.int().nonnegative(),
          partly: z.int().nonnegative(),
        }),
      ),
    }),
  ),
  failed: z.array(
    z.object({
      at: z.iso.datetime(),
      scorer: z.string(),
      label: z.string(),
      score: z.number(),
      reason: z.string(),
      ...runPlace,
      job: z.string().nullable(),
      judged: z.boolean(),
      wrong: z.boolean(),
    }),
  ),
  mine: z.array(
    z.object({ task: IssueRef, verdict: OwnerVerdict, reasons: z.array(OwnerReason), note: z.string().nullable() }),
  ),
  judges: z.array(
    z.object({ judge: z.string(), tasks: z.int().nonnegative(), agreement: z.number().min(0).max(1).nullable() }),
  ),
});
export type RubricScores = z.infer<typeof RubricScores>;

/** Estimates one task's tokens with `cedarloom score <owner/repo#n> --dry-run`. */
export const ScoreTask = z.strictObject({ task: IssueRef });
export type ScoreTask = z.infer<typeof ScoreTask>;

/** Grades the due jobs of one to 50 tasks with `cedarloom score <owner/repo#n>...`. */
export const ScoreTasks = z.strictObject({ tasks: z.array(IssueRef).min(1).max(50) });
export type ScoreTasks = z.infer<typeof ScoreTasks>;

// A job due for grading, with its due scorers and estimated input tokens.
const ScoreJob = z.object({ job: z.string().nullable(), scorers: z.array(z.string()), tokens: z.int().nonnegative() });
// The jobs that cannot be graded, as their transcript cannot be read.
const Unreadable = z.array(z.string());

/**
 * `cedarloom score <owner/repo#n> --dry-run --json`: the jobs of the task due for grading, each with its due scorers
 * and estimated input tokens, the jobs whose transcript cannot be read, and the total estimated tokens; makes no judge call.
 */
export const ScoreEstimate = z.object({
  task: IssueRef,
  jobs: z.array(ScoreJob),
  unreadable: Unreadable,
  tokens: z.int().nonnegative(),
});
export type ScoreEstimate = z.infer<typeof ScoreEstimate>;

/**
 * `cedarloom score --unscored --dry-run --json`: each finished task no job of which the judge scored, with its due jobs
 * and estimated input tokens (or the refusal that keeps it from being graded), and their total; makes no judge call.
 */
export const ScoreUnscored = z.object({
  tasks: z.array(
    z.object({
      task: IssueRef,
      jobs: z.array(ScoreJob).optional(),
      unreadable: Unreadable.optional(),
      tokens: z.int().nonnegative().optional(),
      error: z.string().optional(),
    }),
  ),
  tokens: z.int().nonnegative(),
});
export type ScoreUnscored = z.infer<typeof ScoreUnscored>;

/**
 * `cedarloom improvements --json`: the kaizen skill's causes, ranked by score (runs times severity), each with whether it
 * yields a proposal and why, the project whose failures it explains (null for the plugin's own) and its issue (null before it is filed); and the issues counted by state.
 */
export const Improvements = z.object({
  window: Window,
  causes: z.array(
    z.object({
      repo: RepoName.nullable(),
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
