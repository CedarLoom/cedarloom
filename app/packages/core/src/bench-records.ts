import { z } from 'zod';
import { BenchRun } from './bench.ts';
import { JsonObject } from './canonical-json.ts';
import { ChoiceRisk } from './choices.ts';
import { RepoName } from './watcher-control.ts';

const Count = z.int().nonnegative();
const Amount = z.number().nonnegative();

// A bench run: its id, the digits of its start, its state (stopped says why, where that is known), and its totals. usd is null
// where one of its tries has no price.
const BenchRunSummary = z.object({
  run: z.string().regex(/^\d{17}$/),
  suite: z.string(),
  repo: RepoName.nullable(),
  started: z.iso.datetime(),
  // Null while it runs.
  ended: z.iso.datetime().nullable(),
  state: z.enum(['running', 'done', 'stopped']),
  stopped: z.string().nullable(),
  setups: z.array(z.string()),
  tasks: Count,
  planned: Count.nullable(),
  tries: Count,
  solved: Count,
  // Null for a run that ended unseen before its first try.
  ms: Amount.nullable(),
  tokens: Count.nullable(),
  usd: Amount.nullable(),
});

/** `cedarloom bench runs --json`: every recorded bench run, the newest first. */
export const BenchRunList = z.object({ runs: z.array(BenchRunSummary) });
export type BenchRunList = z.infer<typeof BenchRunList>;

// One try with each of its measures, null for one that was not read. score is the owner's where they gave one, 0 by its checks
// for one that solved nothing, else the judge's; null reads "not scored", and a usd of null "no price".
const BenchTry = z.object({
  // Its place among the run's tries, from 1, as `cedarloom bench show <run> <try>` takes it.
  try: z.int().positive(),
  trial: z.string().nullable(),
  at: z.iso.datetime(),
  task: z.string(),
  heading: z.string().nullable(),
  risk: ChoiceRisk.nullable(),
  size: z.string().nullable(),
  language: z.string().nullable(),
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
const BenchMeasure = z.object({
  key: z.string(),
  group: z.enum(['quality', 'reliability', 'stability', 'time', 'cost', 'independence', 'scope']),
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

/**
 * `cedarloom bench show <run> --json`: a bench run with its setups, their measures over all its tasks and per risk class, size and
 * language, how often the judge's scores are the owner's, and its tries.
 */
export const BenchShow = z.object({
  run: BenchRunSummary,
  setups: z.array(
    z.object({
      setup: z.string(),
      configuration: BenchRun.shape.configuration,
      models: z.array(z.string()),
      reviewModels: z.array(z.string()),
      cedarloom: z.string().nullable(),
      agentVersions: z.array(z.string()),
    }),
  ),
  parts: z.array(
    z.object({
      by: z.enum(['all', 'risk', 'size', 'language']),
      name: z.string(),
      setups: z.array(z.object({ setup: z.string(), tasks: Count, tries: Count, solved: Count, uncounted: Count })),
      measures: z.array(BenchMeasure),
    }),
  ),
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
    configuration: BenchRun.shape.configuration,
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
          tokens: BenchRun.shape.tokens,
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
  }),
});
export type BenchShowTry = z.infer<typeof BenchShowTry>;
