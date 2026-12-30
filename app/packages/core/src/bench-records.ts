import { z } from 'zod';
import { BenchConfiguration } from './bench.ts';
import { JsonObject, JsonValue, MEMBER_LIMITS } from './canonical-json.ts';
import { ChoiceRisk } from './choices.ts';
import { RepoName } from './watcher-control.ts';

const Count = z.int().nonnegative();
const Amount = z.number().nonnegative();

/** The id of a bench run, the digits of its start, and the number of a try in it, as `cedarloom bench show` takes them. */
export const BenchRunId = z.string().regex(/^\d{17}$/);
export const BenchTryNumber = z.string().regex(/^[1-9]\d{0,5}$/);

// A bench run: its id, the digits of its start, its state (stopped says why, where that is known), and its totals. usd is null
// where one of its tries has no price.
const BenchRunSummary = z.object({
  run: BenchRunId,
  suite: z.string(),
  repo: RepoName.nullable(),
  started: z.iso.datetime(),
  // Null while it runs.
  ended: z.iso.datetime().nullable(),
  state: z.enum(['running', 'done', 'stopped']),
  stopped: z.string().nullable(),
  // Each configuration by the name the report gives it, also a planned one without a try.
  setups: z.array(z.object({ setup: z.string(), configuration: BenchConfiguration })),
  tasks: Count,
  planned: Count.nullable(),
  tries: Count,
  solved: Count,
  // Null for a run that ended unseen before its first try.
  ms: Amount.nullable(),
  tokens: Count.nullable(),
  usd: Amount.nullable(),
});
export type BenchRunSummary = z.infer<typeof BenchRunSummary>;

// A configuration's newest run measured worse than its previous one on the tasks that did not change. before and after are the
// runs' ids, at when the newer one started.
const BenchRegression = z.object({
  before: BenchRunId,
  after: BenchRunId,
  at: z.iso.datetime(),
  repo: RepoName.nullable(),
  suite: z.string(),
  setup: z.string(),
  risk: z.enum(['low', 'medium', 'high', 'critical', 'unknown']),
  measure: z.enum(['solved', 'tokensPerSolved', 'usdPerSolved']),
  was: z.number(),
  now: z.number(),
});

const BenchDiffSide = z.object({ run: BenchRunId, suite: z.string(), started: z.iso.datetime() });

/**
 * `cedarloom bench diff <a> <b> --json`: the configurations of one run alone, and per configuration of both what changed of
 * it and each measure on the tasks both ran, after less before with its paired 95% interval.
 */
export const BenchDiff = z.object({
  before: BenchDiffSide,
  after: BenchDiffSide,
  added: z.array(z.string()),
  removed: z.array(z.string()),
  setups: z.array(
    z.object({
      setup: z.string(),
      // before and after are null where a run had none.
      changes: z.array(
        z.object({
          kind: z.enum(['inventory', 'settings', 'model', 'rules', 'plugin', 'cli']),
          name: z.string(),
          before: z.string().nullable(),
          after: z.string().nullable(),
        }),
      ),
      // False where a run did not record its settings, so changes holds none of them.
      settingsRead: z.boolean(),
      measures: z.array(
        z.object({
          key: z.enum(['solved', 'tokensPerSolved', 'timePerSolved', 'usdPerSolved']),
          unit: z.enum(['share', 'tokens', 'ms', 'usd']),
          tasks: Count,
          before: z.number(),
          after: z.number(),
          difference: z.number(),
          low: z.number(),
          high: z.number(),
          separable: z.boolean(),
        }),
      ),
    }),
  ),
});
export type BenchDiff = z.infer<typeof BenchDiff>;

/**
 * `cedarloom bench runs --json`: every recorded bench run, the newest first, and what of the config changed since the latest one:
 * the parts, and the models named since then; null for nothing, or where that is not known. Then each regression of a newest run.
 */
export const BenchRunList = z.object({
  runs: z.array(BenchRunSummary),
  changed: z.object({ parts: z.array(z.enum(['models', 'flow', 'rules'])), models: z.array(z.string()) }).nullable(),
  regressions: z.array(BenchRegression),
});
export type BenchRunList = z.infer<typeof BenchRunList>;

// What a task is, null where no try of it recorded that.
const About = {
  heading: z.string().nullable(),
  risk: ChoiceRisk.nullable(),
  size: z.string().nullable(),
  language: z.string().nullable(),
};

// One try with each of its measures, null for one that was not read. score is the owner's where they gave one, 0 by its checks
// for one that solved nothing, else the judge's; null reads "not scored", and a usd of null "no price".
const BenchTry = z.object({
  // Its place among the run's tries, from 1, as `cedarloom bench show <run> <try>` takes it.
  try: z.int().positive(),
  trial: z.string().nullable(),
  at: z.iso.datetime(),
  task: z.string(),
  ...About,
  setup: z.string(),
  repetition: z.int().positive(),
  state: z.enum(['solved', 'unsolved', 'capped', 'timed out', 'crashed', 'limit', 'failed']),
  // Why it counts for no setup: its usage limit, a failure of the bench, or an answer its worker may have read.
  uncounted: z.enum(['limit', 'failed', 'contaminated']).nullable(),
  error: z.string().nullable(),
  score: z
    .object({
      value: z.number().min(0).max(1),
      by: z.enum(['owner', 'judge', 'checks']),
      reason: z.string().nullable(),
    })
    .nullable(),
  checks: z.object({ passed: Count, total: Count }).nullable(),
  olderBroken: Count.nullable(),
  findings: z.object({ blocking: Count, important: Count, minor: Count }).nullable(),
  ms: Amount,
  workingMs: Amount.nullable(),
  waitingMs: Amount.nullable(),
  tokens: Count.nullable(),
  usd: Amount.nullable(),
  questions: Count.nullable(),
  fixRounds: Count.nullable(),
  repeats: Count.nullable(),
  refused: Count.nullable(),
  files: Count.nullable(),
  added: Count.nullable(),
  removed: Count.nullable(),
});

// A measure over the tries of each setup: its value with the likely range (null with fewer than 2 tasks), the best setup, whether it
// is clearly the best, and what a clear answer would take at least.
const Group = z.enum(['quality', 'reliability', 'stability', 'time', 'cost', 'independence', 'scope']);
const BenchMeasure = z.object({
  key: z.string(),
  group: Group,
  unit: z.enum(['share', 'score', 'count', 'ms', 'tokens', 'usd']),
  better: z.enum(['high', 'low']),
  best: z.string().nullable(),
  verdict: z.enum(['clear', 'close']).nullable(),
  more: z.object({ tries: z.int().positive(), usd: Amount.nullable(), ms: Amount }).nullable(),
  setups: z.array(
    z.object({
      setup: z.string(),
      value: Amount.nullable(),
      low: Amount.nullable(),
      high: Amount.nullable(),
    }),
  ),
});

// What the numbers of a run advise: take setup, keep it as the one used today, too close to call (then setup is the one used today,
// where it ran), or nothing to compare. reason, measure, value and other say why, for the first two.
const BenchAdvice = z.object({
  kind: z.enum(['use', 'keep', 'close', 'alone', 'unsolved']),
  setup: z.string().nullable(),
  reason: z.enum(['quality', 'cost']).nullable(),
  measure: z.string().nullable(),
  value: Amount.nullable(),
  other: z.object({ setup: z.string(), value: Amount }).nullable(),
});

// The measures over the tries of each setup, of all tasks or of one class of them.
const BenchPart = z.object({
  by: z.enum(['all', 'risk', 'size', 'language']),
  name: z.string(),
  setups: z.array(z.object({ setup: z.string(), tasks: Count, tries: Count, solved: Count, uncounted: Count })),
  // The measure that stands for each group.
  groups: z.array(z.object({ group: Group, key: z.string() })),
  measures: z.array(BenchMeasure),
});
export type BenchPart = z.infer<typeof BenchPart>;

/**
 * `cedarloom bench show <run> --json`: a bench run with its advice, its setups with their marks and where each stands, up to which effort more effort paid off, its tasks with a cell per setup, their measures over all its tasks and per risk class, size and
 * language, how often the judge's scores are the owner's, and its tries.
 */
export const BenchShow = z.object({
  run: BenchRunSummary,
  advice: BenchAdvice,
  // The best setup, and the cheapest and fastest of those as good as it; clear says whether it leads clearly by its measure.
  named: z.array(
    z.object({
      as: z.enum(['best', 'cheapest', 'fastest']),
      setup: z.string(),
      measure: z.string(),
      value: Amount,
      clear: z.boolean(),
    }),
  ),
  // Per setups that differ in their effort alone, the effort past which more did not pay off, and the setup that ran it.
  efforts: z.array(z.object({ agent: z.string(), model: z.string(), upTo: z.string(), setup: z.string() })),
  setups: z.array(
    z.object({
      setup: z.string(),
      configuration: BenchConfiguration,
      // Ended once its tries are recorded, the run is over or starts no further one of it.
      state: z.enum(['waiting', 'working', 'ended']),
      // Its recorded tries, and what those left would likely take, null without an earlier run to tell.
      tries: Count,
      msLeft: Amount.nullable(),
      // No other setup beats it in quality and cost per solved task; worse: beaten so and clearly worse than the best.
      unbeaten: z.boolean(),
      worse: z.boolean(),
      // Whether the owner's config starts such tasks on it now.
      today: z.boolean(),
      models: z.array(z.string()),
      reviewModels: z.array(z.string()),
      cedarloom: z.string().nullable(),
      agentVersions: z.array(z.string()),
    }),
  ),
  tasks: z.array(
    z.object({
      task: z.string(),
      ...About,
      cells: z.array(
        z.object({
          setup: z.string(),
          planned: Count,
          // The numbers of its recorded tries, of which counted count and solved are solved.
          tries: z.array(z.int().positive()),
          counted: Count,
          solved: Count,
          // The mean score of the tries that count, null while one has none.
          score: z.number().min(0).max(1).nullable(),
        }),
      ),
    }),
  ),
  parts: z.array(BenchPart),
  // share and reliable are null until enough tries hold both scores.
  judge: z.object({
    tries: Count,
    agreed: Count,
    share: z.number().min(0).max(1).nullable(),
    reliable: z.boolean().nullable(),
  }),
  tries: z.array(BenchTry),
});
export type BenchShow = z.infer<typeof BenchShow>;

/** `cedarloom bench show <run> <try> --json`: one try of a bench run in full, with its kept check output, diff and log. */
export const BenchShowTry = z.object({
  run: BenchRunSummary,
  try: BenchTry.extend({
    configuration: BenchConfiguration,
    // The settings its user config had in place of the owner's.
    settings: JsonObject.nullable(),
    models: z.array(z.string()),
    reviewModels: z.array(z.string()),
    cedarloom: z.string().nullable(),
    agentVersion: z.string().nullable(),
    defects: z.array(z.object({ severity: z.enum(['blocking', 'important', 'minor']), text: z.string() })).nullable(),
    judge: z.object({ score: z.number().min(0).max(1), reason: z.string(), by: z.string() }).nullable(),
    // Each check's exit status in order, null for one killed at its time limit.
    statuses: z.array(z.int().nullable()),
    spend: z
      .array(
        z.object({
          agent: z.string(),
          model: z.string(),
          tokens: z.object({
            input_tokens: Count,
            output_tokens: Count,
            cache_creation_input_tokens: Count,
            cache_read_input_tokens: Count,
          }),
          usd: Amount.nullable(),
        }),
      )
      .nullable(),
    // Whether its files are there; output, changes and log are null where they are not.
    kept: z.enum(['kept', 'deleted', 'never']),
    folder: z.string().nullable(),
    output: z.string().nullable(),
    changes: z.string().nullable(),
    log: z.string().nullable(),
    // Those too long to hold whole: output and log then hold their end, changes their start.
    cut: z.array(z.enum(['output', 'changes', 'log'])),
  }),
});
export type BenchShowTry = z.infer<typeof BenchShowTry>;

/**
 * The file `cedarloom bench export` writes, made to be shared. The command builds and checks it by its own schema; the app shows and
 * passes it on whole, so it names no field but the version.
 */
export const BenchExport = z.object({ schemaVersion: z.int().positive() }).catchall(JsonValue).meta(MEMBER_LIMITS);
export type BenchExport = z.infer<typeof BenchExport>;

/** Whether an export holds the tasks' titles. */
export const BenchExportQuery = z.strictObject({ titles: z.enum(['with', 'without']) });

/** What to compare: own runs by their id, then exported files. */
export const BenchCompare = z.strictObject({
  runs: z.array(BenchRunId).max(20),
  files: z.array(BenchExport).max(20),
});
export type BenchCompare = z.infer<typeof BenchCompare>;

/**
 * `cedarloom bench compare --json`: exports side by side, each setup by its key in parts with the number of its file, from 1. Only where
 * tasks is same can the numbers be compared, and parts holds one part over all files; else one per file, in order.
 */
export const BenchComparison = z.object({
  tasks: z.enum(['same', 'different', 'unknown']),
  // The models that judged a try.
  judges: z.array(z.string()),
  files: z.array(z.object({ name: z.string(), tasks: Count, setups: Count, tries: Count, planned: Count.nullable() })),
  setups: z.array(z.object({ setup: z.string(), file: z.int().positive(), name: z.string() })),
  parts: z.array(BenchPart),
});
export type BenchComparison = z.infer<typeof BenchComparison>;
