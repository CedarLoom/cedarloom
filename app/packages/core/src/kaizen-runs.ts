import { z } from 'zod';
import { Refusal } from './finding.ts';
import { MeasureWindow } from './measures.ts';
import { IssueRef, RepoName } from './watcher-control.ts';

/** The two paid runs the app follows, at most one of each at once: grading tasks, and finding a project's causes. */
export const KaizenRunPath = z.strictObject({ kind: z.enum(['score', 'causes']) });
export type KaizenRunKind = z.infer<typeof KaizenRunPath>['kind'];

/** Finds the causes of a project's failures of a window with `cedarloom kaizen improve find`. */
export const CausesFind = z.strictObject({ repo: RepoName, since: MeasureWindow });
export type CausesFind = z.infer<typeof CausesFind>;

/**
 * A line of a run: a task as `cedarloom score --jsonl` ends it, with each check's grade and why any got none, or why the task was
 * refused; or a step of `cedarloom kaizen improve find` as it starts, the last with what it found and left out.
 */
export const KaizenRunLine = z.union([
  z.object({
    task: IssueRef,
    rows: z.array(z.object({ scorer: z.string(), passed: z.boolean() })),
    problems: z.array(z.string()),
  }),
  z.object({ task: IssueRef, error: z.string() }),
  z.object({ step: z.literal('read') }),
  z.object({ step: z.literal('group'), failures: z.int().nonnegative() }),
  z.object({
    step: z.literal('done'),
    causes: z.int().nonnegative(),
    proposals: z.int().nonnegative(),
    notes: z.array(z.string()),
  }),
]);

/** A kind's latest run as the page follows it: what it is of (its tasks, or its project), its lines so far and why it failed. */
export const KaizenRunState = z.strictObject({
  running: z.boolean(),
  of: z.array(z.string()),
  lines: z.array(KaizenRunLine),
  refusal: Refusal.optional(),
});
export type KaizenRunState = z.infer<typeof KaizenRunState>;

/**
 * `cedarloom kaizen improve find --dry-run`: each project with failures in the window, how many of them came since its last find,
 * and the estimated input tokens of a find, or why it cannot run.
 */
export const CausesPlan = z.object({
  projects: z.array(
    z.object({
      repo: RepoName,
      failures: z.int().nonnegative(),
      waiting: z.int().nonnegative(),
      tokens: z.int().nonnegative().optional(),
      error: z.string().optional(),
    }),
  ),
});
export type CausesPlan = z.infer<typeof CausesPlan>;

/**
 * `cedarloom kaizen auto`: the rules by which Kaizen works by itself, null while it is off, the tokens it spent so in the last 7 days,
 * whether it stopped at their limit, and, only while it is off, how many tasks wait for a score and failures for their causes.
 */
export const KaizenAutoState = z.object({
  auto: z
    .object({
      tokensPerWeek: z.int().positive(),
      actions: z.array(z.enum(['score', 'causes'])),
      repos: z.array(z.string()).nullable(),
      hours: z.string().nullable(),
    })
    .nullable(),
  spent: z.int().nonnegative(),
  limited: z.boolean(),
  waits: z.object({ score: z.int().nonnegative(), causes: z.int().nonnegative() }).nullable(),
});
export type KaizenAutoState = z.infer<typeof KaizenAutoState>;
