import { z } from 'zod';
import { RepoName } from './watcher-control.ts';

/** A check's name as one argument of `cedarloom scorer`: never a flag, without control characters. */
// oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
const CheckName = z.string().regex(/^(?!-)[^\u0000-\u001f\u007f-\u009f]+$/);

const Check = z.object({
  name: z.string(),
  kind: z.enum(['script', 'command', 'rubric']),
  from: z.enum(['built-in', 'yours', 'repository']),
  /** The watched project a repository's check is of, else null. */
  project: RepoName.nullable(),
  on: z.boolean(),
  /** A repository's check that its project's config or `scoring.scorers` leaves out: a switch cannot turn it on. */
  locked: z.boolean(),
  /** Your check of a built-in one's name. */
  replaces: z.boolean(),
  description: z.string(),
  rubric: z.string(),
  /** Estimated judge input tokens, 0 without a model; null where no finished task can be estimated. */
  tokensPerTask: z.int().nonnegative().nullable(),
  tokensPerWeek: z.int().nonnegative().nullable(),
});

/**
 * `cedarloom scorer list --json`: the built-in checks, yours and each watched project's, the `scoring.off` and
 * `scoring.scorers` settings their switches write, and why a project's checks cannot be read.
 */
export const Checks = z.object({
  scorers: z.array(Check),
  off: z.array(z.string()),
  only: z.array(z.string()).nullable(),
  problems: z.array(z.string()),
});
export type Checks = z.infer<typeof Checks>;

/** The check to try, `repo` for a project's: `cedarloom scorer try <name> [--repo <repo>]`. */
export const CheckTry = z.strictObject({ name: CheckName, repo: RepoName.optional() });
export type CheckTry = z.infer<typeof CheckTry>;

/** `cedarloom scorer try <name> --dry-run --json`: what a trial would grade and its estimated input tokens. */
export const CheckTrialEstimate = z.object({
  tokens: z.int().nonnegative(),
  jobs: z.array(z.object({ job: z.string().nullable() })),
  problems: z.array(z.string()),
});
export type CheckTrialEstimate = z.infer<typeof CheckTrialEstimate>;

/** `cedarloom scorer try <name> --json`: each grade of the trial with its reason, nothing saved. */
export const CheckTrial = z.object({
  rows: z.array(
    z.object({
      job: z.string().nullable(),
      label: z.string(),
      passed: z.boolean(),
      reason: z.string(),
      repo: RepoName.nullable(),
      issue: z.int().positive().nullable(),
      pr: z.int().positive().nullable(),
    }),
  ),
  problems: z.array(z.string()),
});
export type CheckTrial = z.infer<typeof CheckTrial>;

/** A check of one sentence, as `cedarloom scorer new <name> --rubric=<sentence> [--partly]` writes it. */
export const CheckNew = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  sentence: z
    .string()
    .trim()
    .min(1)
    .max(500)
    // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
    .regex(/^[^\u0000]*$/),
  partly: z.boolean(),
});
export type CheckNew = z.infer<typeof CheckNew>;

/** A new rubric of your check, as `cedarloom scorer edit <name> --rubric=<text>` writes it. */
export const CheckEdit = z.strictObject({
  name: CheckName,
  rubric: z
    .string()
    .trim()
    .min(1)
    .max(8000)
    // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
    .regex(/^[^\u0000]*$/),
});
export type CheckEdit = z.infer<typeof CheckEdit>;

/** A check to copy (`cedarloom scorer copy`) or to take back to the original (`cedarloom scorer reset`). */
export const CheckPick = z.strictObject({ name: CheckName });
export type CheckPick = z.infer<typeof CheckPick>;
