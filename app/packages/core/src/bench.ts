import { z } from 'zod';
import { JsonObject } from './canonical-json.ts';
import { ChoiceRisk } from './choices.ts';
import { Finding } from './finding.ts';
import { RepoName, IssueRef } from './watcher-control.ts';

const Model = { agent: z.string(), model: z.string(), effort: z.string().optional() };
const Setup = {
  // The effort is none for an agent without effort levels.
  ...Model,
  variant: z.string(),
  // The reviewer of the run; none for the one the config picks.
  review: z.object(Model).optional(),
  // The flow a flow run ran; none for a replay.
  flow: z.string().optional(),
  // The token cap in place of the suite's, and the settings that differ from the user config.
  tokenCap: z.int().positive().optional(),
  settings: JsonObject.optional(),
  // The CedarLoom version the run's workers ran; none for the installed plugin.
  version: z.string().optional(),
};

/** A configuration a bench runs its tasks in: an agent, its model and effort, and what of the harness differs. */
export const BenchConfiguration = z.object(Setup);
export type BenchConfiguration = z.infer<typeof BenchConfiguration>;

/** A bench suite's name, as `cedarloom bench add --suite` takes it; it starts with no dash, so no command takes it for a flag. */
export const BenchSuiteName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);

/** The suite folder of a bench suite: the user's, or the project's in `.cedarloom/bench` of the repository here. */
export const BenchScope = z.enum(['user', 'project']);
export type BenchScope = z.infer<typeof BenchScope>;

// A task title passed to the command as one argument: one line with no control character that starts with no dash or space,
// so no command takes it for a flag. The controls are a range, which JSON Schema tools read.
const Pick = z
  .string()
  // oxlint-disable-next-line no-control-regex -- the range refuses those characters on purpose
  .regex(/^[^-\s\u0000-\u001f\u007f-\u009f][^\u0000-\u001f\u007f-\u009f]*$/)
  .max(200);

/**
 * What a bench run started from the app picks, as `cedarloom bench run` takes it in the clone of repo: the suite, its tasks by title, the
 * configurations and the tries per task (k). The command checks each configuration as it does one of a suite file.
 */
export const BenchRunPicks = z.strictObject({
  repo: RepoName,
  suite: BenchSuiteName,
  tasks: z.array(Pick).min(1).max(100),
  configs: z
    .array(z.strictObject({ ...Setup, review: z.strictObject(Model).optional() }))
    .min(1)
    .max(20),
  k: z.int().min(1).max(99),
  // One try of each first, then only this many of the best again until they have k.
  best: z.int().min(1).max(20).optional(),
});
export type BenchRunPicks = z.infer<typeof BenchRunPicks>;

/**
 * The runs `cedarloom bench run --dry-run --json` plans: the suite, its tasks and configurations, k and the run count, and the tokens,
 * cost and time they would take by the earlier runs of each configuration, naming those with none.
 */
export const BenchPlan = z.object({
  suite: z.string(),
  tasks: z.array(z.string()),
  configurations: z.array(z.string()),
  k: z.int().positive(),
  runs: z.int().nonnegative(),
  estimate: z.object({
    tokens: z.int().nonnegative(),
    // Null where a run has no price.
    usd: z.number().nonnegative().nullable(),
    // The runs one after another.
    ms: z.number().nonnegative(),
    unestimated: z.array(z.string()),
  }),
});
export type BenchPlan = z.infer<typeof BenchPlan>;

/** `cedarloom bench today [<suite>] --json`: the configuration most tasks of a suite run in now, the models a run can take, the efforts each of their agents takes (none: the model's name holds it), the tries per task (k) the config sets, and what a try took before: per model, effort and task size (null: a task without one) the medians over the earlier runs in the repository, empty without one. */
export const BenchToday = z.object({
  suite: z.string(),
  today: BenchConfiguration.nullable(),
  // The setup the config gives a task of each risk class; null where the build role names no candidate.
  levels: z.object({
    low: BenchConfiguration.nullable(),
    medium: BenchConfiguration.nullable(),
    high: BenchConfiguration.nullable(),
    critical: BenchConfiguration.nullable(),
  }),
  models: z.array(z.object(Model)),
  efforts: z.record(z.string(), z.array(z.string())),
  k: z.int().positive(),
  prices: z.array(
    z.object({
      ...Model,
      size: z.string().nullable(),
      tries: z.int().positive(),
      // Null where a run has no price.
      usd: z.number().nonnegative().nullable(),
      ms: z.number().nonnegative(),
      tokens: z.int().nonnegative(),
    }),
  ),
});
export type BenchToday = z.infer<typeof BenchToday>;

/** `cedarloom bench suggest --pick <n> --json`: finished tasks to add, a mix of kinds, sizes and risk classes. */
export const BenchSuggested = z.array(
  z.object({
    task: IssueRef,
    title: z.string(),
    kind: z.string().nullable(),
    size: z.string().nullable(),
    risk: ChoiceRisk.nullable(),
    reason: z.string(),
    ran: BenchConfiguration.nullable(),
  }),
);
export type BenchSuggested = z.infer<typeof BenchSuggested>;

// One value of a setting: a model, for the issues of one size where it names one; a reviewer that is a command; a flow.
const Used = z.union([
  z.object({ ...Model, size: z.string().optional() }),
  z.object({ command: z.string() }),
  z.object({ flow: z.string() }),
]);
const UsedKey = z.enum(['build', 'review', 'flow']);
// The settings bench use names: a request to set another one is refused by its form.
const UseSetting = z.strictObject({
  key: z.enum([
    'models.build.low',
    'models.build.medium',
    'models.build.high',
    'models.build.critical',
    'models.review.low',
    'models.review.medium',
    'models.review.high',
    'models.review.critical',
    'flow.select',
  ]),
  // Candidates or rules, or reviewers, each a candidate list.
  value: z.array(z.union([JsonObject, z.array(JsonObject)])),
});

/**
 * `cedarloom bench use <run> --json`: per risk class the setup that won a bench run, what of the user config changes to build such tasks
 * in it, each value now and then, and undecided where the data is too thin to be sure (k: the tries per task that would likely
 * decide it). held says what cannot be set, and why. set holds the settings that make the changes; the command sets none.
 */
export const BenchUse = z.object({
  run: z.string(),
  classes: z.array(
    z.object({
      risk: ChoiceRisk,
      tasks: z.int().nonnegative(),
      pick: z.string().nullable(),
      configuration: BenchConfiguration.nullable(),
      undecided: z.enum(['alone', 'tasks', 'cheaper']).nullable(),
      k: z.int().positive().nullable(),
      changes: z.array(z.object({ key: UsedKey, current: z.array(Used), value: z.array(Used) })),
      held: z.array(
        z.object({ key: UsedKey, reason: z.enum(['variant', 'layer', 'flat', 'effort', 'pair', 'trigger']) }),
      ),
    }),
  ),
  set: z.array(UseSetting),
});
export type BenchUse = z.infer<typeof BenchUse>;

/** Sets what `cedarloom bench use` names for a run in the clone of repo, as the owner confirmed it. */
export const BenchUseApply = z.strictObject({ repo: RepoName, set: z.array(UseSetting).min(1).max(9) });
export type BenchUseApply = z.infer<typeof BenchUseApply>;

/** Adds the task of an issue to a bench suite of a scope with `cedarloom bench add`. */
export const BenchAdd = z.strictObject({ issue: IssueRef, suite: BenchSuiteName, scope: BenchScope });
export type BenchAdd = z.infer<typeof BenchAdd>;

/**
 * The suites of the user and project suite folders, from `cedarloom bench list --json`, each with its tasks and
 * configurations; a warning when it refused a suite file.
 */
export const BenchSuites = z.strictObject({
  suites: z.array(
    z.strictObject({
      name: BenchSuiteName,
      scope: BenchScope,
      // Each task's title, its issue's title, and its risk class and size, null for one the suite does not say.
      tasks: z.array(
        z.strictObject({
          title: z.string(),
          heading: z.string().nullable(),
          risk: ChoiceRisk.nullable(),
          size: z.string().nullable(),
          // The setup the task was built in, by its record.
          ran: BenchConfiguration.nullable(),
        }),
      ),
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
