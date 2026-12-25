import { z } from 'zod';
import { JsonObject } from './canonical-json.ts';
import { Effort } from './agents.ts';
import { ChoiceRisk } from './choices.ts';
import { Finding } from './finding.ts';
import { FlowId } from './flows.ts';
import { RepoName, IssueRef } from './watcher-control.ts';

/** A configuration a bench runs its tasks in: an agent, its model and effort, and what of the harness differs. */
export const BenchConfiguration = z.object({
  agent: z.string(),
  model: z.string(),
  // None for an agent without effort levels.
  effort: z.string().optional(),
  variant: z.string(),
  // The reviewer of the run; none for the one the config picks.
  review: z.object({ agent: z.string(), model: z.string(), effort: z.string().optional() }).optional(),
  // The flow a flow run ran; none for a replay.
  flow: z.string().optional(),
  // The token cap in place of the suite's, and the settings that differ from the user config.
  tokenCap: z.int().positive().optional(),
  settings: JsonObject.optional(),
  // The CedarLoom version the run's workers ran; none for the installed plugin.
  version: z.string().optional(),
});
export type BenchConfiguration = z.infer<typeof BenchConfiguration>;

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

const CandidateLine = z
  .string()
  // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
  .regex(/^[a-z]+:[^:\s\u0000-\u001f\u007f-\u009f]+(:[\w.-]+)?$/)
  .max(200);

/**
 * What a bench run started from the app picks, as `cedarloom bench run` takes it in the clone of repo: the suite, the tasks
 * (none: the suite's dev split), the configurations as agent:model[:effort] (none: the suite's, or the grade's), the efforts, k,
 * the mode and the reviewer.
 */
export const BenchRunPicks = z.strictObject({
  repo: RepoName,
  suite: BenchSuiteName,
  tasks: z.array(Pick).max(100),
  configs: z.array(CandidateLine).max(20),
  grade: BenchGrade.nullable(),
  // Each configuration runs in each effort its agent takes (none: its own).
  efforts: z.array(Effort).max(5),
  k: z.int().min(1).max(99).nullable(),
  // replay runs each configuration as one worker session, flow as a flow run of flow (builtin/implement-review without one); null keeps the
  // suite's. The command refuses a flow no bench can run.
  mode: z.enum(['replay', 'flow']).nullable(),
  flow: FlowId.nullable(),
  // The reviewer of every configuration as agent:model[:effort]; null keeps each one's own.
  review: CandidateLine.nullable(),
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
  'models.build.low',
  'models.build.medium',
  'models.build.high',
  'models.build.critical',
  'models.review.low',
  'models.review.medium',
  'models.review.high',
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
      risk: z.enum([...ChoiceRisk.options, 'unknown']),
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
