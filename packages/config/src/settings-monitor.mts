// Monitor: the monitor's switches (monitor), kaizen, and what the judge and the bench run (scoring, bench).
import { ABSOLUTE, bool, type Effect, fields, inCode, isObject, isStrings, lastOf, type Layer, type Layers, named, once, ownerOnly, pattern, ruled, type Schema, strings, whole } from './values.mts';

// The percent of finished jobs the judge grades, by default.
const SAMPLE = 20;
// What a bench run takes by default: its suites (the first one bench run runs without a suite) and its runs per task and configuration. A suite name: a file name of the suite folders without .json (bench.mts).
const BENCH_DEFAULTS = { suites: ['default'], k: 3, retainTrials: 100 };
export const SUITE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// The monitor's switches in the user config, with their defaults: scripts runs the usage scan, the task tokens, the session's
// repository line and the watcher's daily mishap detectors; mishaps adds the mishap line to each session; analyze runs the watcher's
// weekly analysis, which spends this machine's usage and files issues from its logs; context adds to the usage scan what fills each
// session's context (the startup prompt, cache rewrites by cause, the largest tool results); issues files an issue in the analysis
// repository for each health check that names a fix; otel makes workers send their OpenTelemetry events to the collector on this machine
// (packages/monitor/src/otel.mts).
const MONITOR = { scripts: true, mishaps: true, analyze: false, context: true, issues: false, otel: false };
/** Where otel's workers send and the collector listens: loopback only, on a port of CedarLoom's own, as 4318 may be another collector's. */
export const OTEL_RECEIVER = '127.0.0.1:14318';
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
  // What a bench run takes: its suites, its runs per task and configuration and the tokens one bench run may spend (null: no budget).
  bench: { suites: string[]; k: number; maxTokens: number | null; retainTrials: number };
};
export const BENCH_SOURCES = ['bench.suites', 'bench.k', 'bench.maxTokens', 'bench.retainTrials', 'scoring.auto'];
export const MONITOR_SOURCES = Object.keys(MONITOR).map((k) => `monitor.${k}`);
export const MONITOR_EFFECTS: Record<string, Effect[]> = { monitor: ['security'] };
export const monitorDefaults = (): Monitor => ({ ...MONITOR });

const SCORERS = 'must be a non-empty list of scorer names, each once';
// What the forms of scoring and bench cannot state: the layer that sets each key, and a scorer twice, ignoring case.
export function benchErrors(section: Record<string, unknown>, prefix: string, layer: Layer): string[] {
  const { scoring, bench } = section;
  const found: string[] = [];
  const userOnly = (value: unknown, key: string, why: string) => { if (value !== undefined && layer !== 'user') found.push(`${prefix}${key}: only the user config sets it: ${why}`); };
  if (isObject(scoring)) {
    found.push(...ownerOnly(scoring['sample'], `${prefix}scoring.sample`, layer === 'project'));
    userOnly(scoring['auto'], 'scoring.auto', 'the watcher reads it there');
    if (isStrings(scoring['scorers']) && !once(scoring['scorers'] as string[])) found.push(`${prefix}scoring.scorers: ${SCORERS}`);
  }
  if (isObject(bench) && layer !== 'project') {
    userOnly(bench['retainTrials'], 'bench.retainTrials', 'the bench stores worker transcripts there');
  }
  return found;
}

export function resolveMonitor({ found, user }: Layers): MonitorSettings {
  const scoring = { sample: lastOf(found, ['scoring', 'sample'], SAMPLE), scorers: lastOf<string[] | null>(found, ['scoring', 'scorers'], null), auto: lastOf(found, ['scoring', 'auto'], false) };
  const bench = { suites: lastOf(found, ['bench', 'suites'], BENCH_DEFAULTS.suites), k: lastOf(found, ['bench', 'k'], BENCH_DEFAULTS.k), maxTokens: lastOf<number | null>(found, ['bench', 'maxTokens'], null), retainTrials: lastOf(found, ['bench', 'retainTrials'], BENCH_DEFAULTS.retainTrials) };
  const monitorSet = user['monitor'] as Partial<Monitor> | undefined;
  const monitor = Object.fromEntries(Object.entries(MONITOR).map(([key, on]) => [key, monitorSet?.[key as keyof Monitor] ?? on])) as Monitor;
  const kaizen = { unusedFenceDays: (user['kaizen'] as { unusedFenceDays?: number } | undefined)?.unusedFenceDays ?? UNUSED_FENCE_DAYS };
  return { monitor, kaizen, scoring, bench };
}

const SWITCH_TITLES: Record<keyof Monitor, string> = {
  scripts: 'Usage tracking scripts', mishaps: 'Mishap line in sessions', analyze: 'Weekly log analysis', context: 'Context size measurement',
  issues: 'Issues for health checks', otel: 'Worker telemetry collection',
};
export const monitorForms = (d: MonitorSettings): Record<string, Schema> => ({
  monitor: named('Usage and mishap monitoring', fields({
    folder: named('Mishap log folder', inCode('mishap-folder.mts reads and checks it alone, and no other key fails for it', pattern(ABSOLUTE, 'The absolute path of the mishap log\'s folder.'))),
    ...Object.fromEntries(Object.keys(MONITOR).map((k) => [k, named(SWITCH_TITLES[k as keyof Monitor], bool(`The monitor's ${k} switch.`, d.monitor[k as keyof Monitor]))])),
  }, 'The monitor\'s switches and the mishap log\'s folder.')),
  kaizen: named('Kaizen proposals', fields({ unusedFenceDays: named('Days until removal proposed', whole(RANGE.unusedFenceDays, 'The days a flow point step runs without a hold before kaizen.mts --propose proposes its removal.', d.kaizen.unusedFenceDays)) }, 'kaizen.mts\'s settings.')),
  scoring: named('Job grading', fields({
    sample: named('Share of jobs graded', whole(RANGE.sample, 'The percent of finished jobs the judge grades.', d.scoring.sample)),
    scorers: named('Scorers to run', ruled(SCORERS, { type: 'array', items: strings, minItems: 1, uniqueItems: true, description: 'The rubric scorers the judge runs, by name; all of them when unset.' })),
    auto: named('Grade leftover jobs automatically', bool('true lets the watcher start leftover scoring batches by itself, with features.judge on; cedarloom score runs either way. Only the user config sets it.', d.scoring.auto)),
  }, 'The judge\'s grading.')),
  bench: named('Benchmark runs', fields({
    suites: named('Test suites to run', ruled('must be a non-empty list of suite names, each once, of letters, digits, - and _', { type: 'array', items: pattern(SUITE_NAME, 'A suite name.'), minItems: 1, uniqueItems: true, default: d.bench.suites, description: 'The suites a bench run takes.' })),
    k: named('Runs per task', whole(RANGE.benchK, 'The runs per task and configuration.', d.bench.k)),
    maxTokens: named('Token budget per run', ruled('must be a whole number of tokens above 0', whole(RANGE.maxTokens, 'The tokens one bench run may spend; no budget when unset.'))),
    retainTrials: named('Run transcripts to keep', whole(RANGE.retainTrials, 'The newest runs per suite whose diff, check output and secret-redacted transcript the bench keeps for diagnosis and cedarloom bench rescore; 0 keeps none. Only the user config sets it.', d.bench.retainTrials)),
  }, 'What a bench run takes.')),
});
