// Monitor: the monitor's switches (monitor), kaizen, and what the judge and the bench run (scoring, bench).
import { ABSOLUTE, bool, type Effect, fields, isObject, isStrings, isWhole, lastOf, type Layer, type Layers, once, ownerOnly, pattern, type Schema, strings, unknownKeys, whole, wholeRule } from './values.mts';

// The percent of finished jobs the judge grades, by default.
const SAMPLE = 20;
// What a bench run takes by default: its suites (the first one bench run runs without a suite, all of them the watcher's leftover
// runs in turn) and its runs per task and configuration. A suite name: a file name of the suite folders without .json (bench.mts).
const BENCH_DEFAULTS = { suites: ['default'], k: 3, retainTrials: 100 };
export const SUITE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// The monitor's switches in the user config, with their defaults: scripts runs the usage scan, the task tokens, the session's
// repository line and the watcher's daily mishap detectors; mishaps adds the mishap line to each session; analyze runs the watcher's
// weekly analysis, which spends this machine's usage and files issues from its logs; context adds to the usage scan what fills each
// session's context (the startup prompt, cache rewrites by cause, the largest tool results); issues files an issue in the analysis
// repository for each health check that names a fix.
const MONITOR = { scripts: true, mishaps: false, analyze: false, context: true, issues: false };
// The days a flow point step runs without a hold before kaizen.mts --propose proposes its removal (kaizen.unusedFenceDays).
const UNUSED_FENCE_DAYS = 30;
const RANGE = { unusedFenceDays: [1, 365], sample: [0, 100], benchK: [1, 99], retainTrials: [0, 1000], maxTokens: [1, Number.MAX_SAFE_INTEGER] } as const;
export type Monitor = Record<keyof typeof MONITOR, boolean>;
export type MonitorSettings = {
  monitor: Monitor;
  // kaizen.mts's settings, from the user config alone.
  kaizen: { unusedFenceDays: number };
  // The judge's sample of finished jobs in percent, the scorers it runs by name, null for all of them, and whether the watcher
  // starts leftover scoring batches (with features.judge on).
  scoring: { sample: number; scorers: string[] | null; auto: boolean };
  // What a bench run takes: its suites, its runs per task and configuration, the tokens one bench run may spend (null: no budget),
  // and whether the watcher starts leftover and new-model bench runs (with features.bench on).
  bench: { suites: string[]; k: number; maxTokens: number | null; auto: boolean; retainTrials: number };
};
export const BENCH_SOURCES = ['bench.suites', 'bench.k', 'bench.maxTokens', 'bench.auto', 'bench.retainTrials', 'scoring.auto'];
export const MONITOR_SOURCES = Object.keys(MONITOR).map((k) => `monitor.${k}`);
export const MONITOR_EFFECTS: Record<string, Effect[]> = { monitor: ['security'] };
export const monitorDefaults = (): Monitor => ({ ...MONITOR });

// The errors of monitor and kaizen.
export function monitorErrors(doc: Record<string, unknown>): string[] {
  const found: string[] = [];
  const monitor = doc['monitor'];
  if (monitor !== undefined) {
    const bad = unknownKeys(monitor, 'monitor', ['folder', ...Object.keys(MONITOR)]);
    if (bad.length || !isObject(monitor)) found.push(...bad);
    else for (const key of Object.keys(MONITOR)) if (monitor[key] !== undefined && typeof monitor[key] !== 'boolean') found.push(`monitor.${key}: must be true or false`);
  }
  const kaizen = doc['kaizen'];
  if (kaizen !== undefined) {
    const bad = unknownKeys(kaizen, 'kaizen', ['unusedFenceDays']);
    if (bad.length || !isObject(kaizen)) found.push(...bad);
    else if (kaizen['unusedFenceDays'] !== undefined && !isWhole(kaizen['unusedFenceDays'], RANGE.unusedFenceDays)) found.push(`kaizen.unusedFenceDays: ${wholeRule(RANGE.unusedFenceDays)}`);
  }
  return found;
}
// The errors of scoring and bench.
export function benchErrors(section: Record<string, unknown>, prefix: string, layer: Layer, ignored?: string[]): string[] {
  const found: string[] = [];
  const inProject = layer === 'project';
  const scoring = section['scoring'];
  if (scoring !== undefined) {
    const bad = unknownKeys(scoring, `${prefix}scoring`, ['sample', 'scorers', 'auto'], ignored);
    if (bad.length || !isObject(scoring)) found.push(...bad);
    else {
      found.push(...ownerOnly(scoring['sample'], `${prefix}scoring.sample`, inProject));
      if (scoring['auto'] !== undefined && layer !== 'user') found.push(`${prefix}scoring.auto: only the user config sets it: the watcher reads it there`);
      else if (scoring['auto'] !== undefined && typeof scoring['auto'] !== 'boolean') found.push(`${prefix}scoring.auto: must be true or false`);
      if (scoring['sample'] !== undefined && !isWhole(scoring['sample'], RANGE.sample)) found.push(`${prefix}scoring.sample: ${wholeRule(RANGE.sample)}`);
      const scorers = scoring['scorers'];
      if (scorers !== undefined && !(isStrings(scorers) && (scorers as string[]).length > 0 && once(scorers as string[]))) found.push(`${prefix}scoring.scorers: must be a non-empty list of scorer names, each once`);
    }
  }
  const bench = section['bench'];
  if (bench !== undefined && !inProject) {
    const bad = unknownKeys(bench, `${prefix}bench`, ['suites', 'k', 'maxTokens', 'auto', 'retainTrials']);
    if (bad.length || !isObject(bench)) found.push(...bad);
    else {
      const suites = bench['suites'];
      if (suites !== undefined && !(Array.isArray(suites) && suites.length > 0 && suites.every((n) => typeof n === 'string' && SUITE_NAME.test(n)) && new Set(suites).size === suites.length)) found.push(`${prefix}bench.suites: must be a non-empty list of suite names, each once, of letters, digits, - and _`);
      if (bench['k'] !== undefined && !isWhole(bench['k'], RANGE.benchK)) found.push(`${prefix}bench.k: ${wholeRule(RANGE.benchK)}`);
      if (bench['maxTokens'] !== undefined && !isWhole(bench['maxTokens'], RANGE.maxTokens)) found.push(`${prefix}bench.maxTokens: must be a whole number of tokens above 0`);
      if (bench['auto'] !== undefined && layer !== 'user') found.push(`${prefix}bench.auto: only the user config sets it: the watcher reads it there`);
      else if (bench['auto'] !== undefined && typeof bench['auto'] !== 'boolean') found.push(`${prefix}bench.auto: must be true or false`);
      if (bench['retainTrials'] !== undefined && layer !== 'user') found.push(`${prefix}bench.retainTrials: only the user config sets it: the bench stores worker transcripts there`);
      else if (bench['retainTrials'] !== undefined && !isWhole(bench['retainTrials'], RANGE.retainTrials)) found.push(`${prefix}bench.retainTrials: ${wholeRule(RANGE.retainTrials)}`);
    }
  }
  return found;
}

export function resolveMonitor({ found, user }: Layers): MonitorSettings {
  const scoring = { sample: lastOf(found, ['scoring', 'sample'], SAMPLE), scorers: lastOf<string[] | null>(found, ['scoring', 'scorers'], null), auto: lastOf(found, ['scoring', 'auto'], false) };
  const bench = { suites: lastOf(found, ['bench', 'suites'], BENCH_DEFAULTS.suites), k: lastOf(found, ['bench', 'k'], BENCH_DEFAULTS.k), maxTokens: lastOf<number | null>(found, ['bench', 'maxTokens'], null), auto: lastOf(found, ['bench', 'auto'], false), retainTrials: lastOf(found, ['bench', 'retainTrials'], BENCH_DEFAULTS.retainTrials) };
  const monitorSet = user['monitor'] as Partial<Monitor> | undefined;
  const monitor = Object.fromEntries(Object.entries(MONITOR).map(([key, on]) => [key, monitorSet?.[key as keyof Monitor] ?? on])) as Monitor;
  const kaizen = { unusedFenceDays: (user['kaizen'] as { unusedFenceDays?: number } | undefined)?.unusedFenceDays ?? UNUSED_FENCE_DAYS };
  return { monitor, kaizen, scoring, bench };
}

export const monitorForms = (d: MonitorSettings): Record<string, Schema> => ({
  monitor: fields({
    folder: pattern(ABSOLUTE, 'The absolute path of the mishap log\'s folder.'),
    ...Object.fromEntries(Object.keys(MONITOR).map((k) => [k, bool(`The monitor's ${k} switch.`, d.monitor[k as keyof Monitor])])),
  }, 'The monitor\'s switches and the mishap log\'s folder.'),
  kaizen: fields({ unusedFenceDays: whole(RANGE.unusedFenceDays, 'The days a flow point step runs without a hold before kaizen.mts --propose proposes its removal.', d.kaizen.unusedFenceDays) }, 'kaizen.mts\'s settings.'),
  scoring: fields({
    sample: whole(RANGE.sample, 'The percent of finished jobs the judge grades.', d.scoring.sample),
    scorers: { type: 'array', items: strings, minItems: 1, uniqueItems: true, description: 'The rubric scorers the judge runs, by name; all of them when unset.' },
    auto: bool('true lets the watcher start leftover scoring batches by itself, with features.judge on; cedarloom score runs either way. Only the user config sets it.', d.scoring.auto),
  }, 'The judge\'s grading.'),
  bench: fields({
    suites: { type: 'array', items: pattern(SUITE_NAME, 'A suite name.'), minItems: 1, uniqueItems: true, default: d.bench.suites, description: 'The suites a bench run takes.' },
    k: whole(RANGE.benchK, 'The runs per task and configuration.', d.bench.k),
    maxTokens: whole(RANGE.maxTokens, 'The tokens one bench run may spend; no budget when unset.'),
    auto: bool('true lets the watcher start leftover bench runs and a run for each new Claude model by itself, with features.bench on; cedarloom bench run runs either way. Only the user config sets it.', d.bench.auto),
    retainTrials: whole(RANGE.retainTrials, 'The newest runs per suite whose diff, check output and secret-redacted transcript the bench keeps for diagnosis and cedarloom bench rescore; 0 keeps none. Only the user config sets it.', d.bench.retainTrials),
  }, 'What a bench run takes.'),
});
