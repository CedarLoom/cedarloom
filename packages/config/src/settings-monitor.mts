// Monitor: the monitor's switches (monitor), kaizen, and what the judge and the bench run (scoring, bench).
import { HOURS, HOURS_RULE } from './grade.mts';
import { ABSOLUTE, bool, type Effect, fields, inCode, isStrings, lastOf, type Layer, type Layers, named, once, ownerOnly, pattern, REPOSITORY, ruled, type Schema, strings, whole } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The percent of finished jobs the judge grades, by default.
const SAMPLE = 20;
// What a bench run takes by default: its suites (the first one bench run runs without a suite) and its runs per task and configuration. A suite name: a file name of the suite folders without .json (bench.mts).
const BENCH_DEFAULTS = { suites: ['default'], k: 3, retainTrials: 100, regression: 20 };
export const SUITE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// The monitor's switches in the user config, with their defaults: scripts runs the usage scan, the task tokens, the session's
// repository line and the watcher's daily mishap detectors; mishaps adds the mishap line to each session; context adds to the usage scan what fills each
// session's context (the startup prompt, cache rewrites by cause, the largest tool results); issues files an issue in the repository the
// trigger analyze is on in for each health check that names a fix; otel makes workers send their OpenTelemetry events to the collector on this machine
// (packages/monitor/src/otel.mts).
const MONITOR = { scripts: true, mishaps: true, context: true, issues: false, otel: false };
/** Where otel's workers send and the collector listens: loopback only, on a port of CedarLoom's own, as 4318 may be another collector's. */
export const OTEL_RECEIVER = '127.0.0.1:14318';
/** What Kaizen may do by itself (kaizen.auto): score the finished tasks no one scored, and find the causes of a project's failures. */
const AUTO_ACTIONS = ['score', 'causes'] as const;
/** Kaizen's own work and its rules: the tokens it may spend in 7 days, what it does, in which repositories (null: all) and between which hours (null: any). */
type KaizenAuto = { tokensPerWeek: number; actions: (typeof AUTO_ACTIONS)[number][]; repos: string[] | null; hours: string | null };
// The days a flow point step runs without a hold before kaizen.mts --propose proposes its removal (kaizen.unusedFenceDays).
const UNUSED_FENCE_DAYS = 30;
const RANGE = { unusedFenceDays: [1, 365], sample: [0, 100], benchK: [1, 99], retainTrials: [0, 1000], tokens: [1, Number.MAX_SAFE_INTEGER], regression: [1, 1000] } as const;
export type Monitor = Record<keyof typeof MONITOR, boolean>;
export type MonitorSettings = {
  monitor: Monitor;
  // kaizen.mts's settings, from the user config alone.
  // auto: what Kaizen does by itself; null, the default, for nothing.
  kaizen: { unusedFenceDays: number; auto: KaizenAuto | null };
  // The judge's sample of finished jobs in percent, the scorers it runs by name, null for all of them, and those switched off.
  scoring: { sample: number; scorers: string[] | null; off: string[] };
  // What a bench run takes: its suites, its runs per task and configuration and the tokens one bench run may spend (null: no budget).
  bench: { suites: string[]; k: number; maxTokens: number | null; retainTrials: number; regression: number };
};
export const BENCH_SOURCES = ['bench.suites', 'bench.k', 'bench.maxTokens', 'bench.retainTrials', 'bench.regression'];
export const MONITOR_SOURCES = Object.keys(MONITOR).map((k) => `monitor.${k}`);
export const MONITOR_EFFECTS: Record<string, Effect[]> = { monitor: ['security'] };
export const monitorDefaults = (): Monitor => ({ ...MONITOR });

const TOKENS_RULE = 'must be a whole number of tokens above 0';
const SCORERS = 'must be a non-empty list of scorer names, each once';
const OFF = 'must be a list of scorer names, each once';
// What the forms of scoring, bench and kaizen cannot state: the layer that sets each key, a scorer twice, ignoring case, and a window of no length.
export function benchErrors(section: Record<string, unknown>, prefix: string, layer: Layer): string[] {
  const { scoring, bench, kaizen } = section;
  const found: string[] = [];
  const userOnly = (value: unknown, key: string, why: string) => { if (value !== undefined && layer !== 'user') found.push(`${prefix}${key}: only the user config sets it: ${why}`); };
  if (isObject(scoring)) {
    found.push(...ownerOnly(scoring['sample'], `${prefix}scoring.sample`, layer === 'project'));
    if (isStrings(scoring['scorers']) && !once(scoring['scorers'] as string[])) found.push(`${prefix}scoring.scorers: ${SCORERS}`);
    found.push(...ownerOnly(scoring['off'], `${prefix}scoring.off`, layer === 'project'));
    if (isStrings(scoring['off']) && !once(scoring['off'] as string[])) found.push(`${prefix}scoring.off: ${OFF}`);
  }
  const hours = isObject(kaizen) && isObject(kaizen['auto']) ? kaizen['auto']['hours'] : undefined;
  if (typeof hours === 'string' && HOURS.test(hours) && hours.slice(0, 5) === hours.slice(6)) found.push(`${prefix}kaizen.auto.hours: ${HOURS_RULE}`);
  if (isObject(bench) && layer !== 'project') {
    userOnly(bench['retainTrials'], 'bench.retainTrials', 'the bench stores worker transcripts there');
  }
  return found;
}

export function resolveMonitor({ found, user }: Layers): MonitorSettings {
  const scoring = { sample: lastOf(found, ['scoring', 'sample'], SAMPLE), scorers: lastOf<string[] | null>(found, ['scoring', 'scorers'], null), off: lastOf<string[]>(found, ['scoring', 'off'], []) };
  const bench = { suites: lastOf(found, ['bench', 'suites'], BENCH_DEFAULTS.suites), k: lastOf(found, ['bench', 'k'], BENCH_DEFAULTS.k), maxTokens: lastOf<number | null>(found, ['bench', 'maxTokens'], null), retainTrials: lastOf(found, ['bench', 'retainTrials'], BENCH_DEFAULTS.retainTrials), regression: lastOf(found, ['bench', 'regression'], BENCH_DEFAULTS.regression) };
  const monitorSet = user['monitor'] as Partial<Monitor> | undefined;
  const monitor = Object.fromEntries(Object.entries(MONITOR).map(([key, on]) => [key, monitorSet?.[key as keyof Monitor] ?? on])) as Monitor;
  const own = user['kaizen'] as { unusedFenceDays?: number; auto?: Partial<KaizenAuto> & { tokensPerWeek: number } } | undefined;
  const auto = own?.auto ? { tokensPerWeek: own.auto.tokensPerWeek, actions: own.auto.actions ?? [...AUTO_ACTIONS], repos: own.auto.repos ?? null, hours: own.auto.hours ?? null } : null;
  const kaizen = { unusedFenceDays: own?.unusedFenceDays ?? UNUSED_FENCE_DAYS, auto };
  return { monitor, kaizen, scoring, bench };
}

const SWITCH_TITLES: Record<keyof Monitor, string> = {
  scripts: 'Usage tracking scripts', mishaps: 'Mishap line in sessions', context: 'Context size measurement',
  issues: 'Issues for health checks', otel: 'Worker telemetry collection',
};
export const monitorForms = (d: MonitorSettings): Record<string, Schema> => ({
  monitor: named('Usage and mishap monitoring', fields({
    folder: named('Mishap log folder', inCode('mishap-folder.mts reads and checks it alone, and no other key fails for it', pattern(ABSOLUTE, 'The absolute path of the mishap log\'s folder.'))),
    ...Object.fromEntries(Object.keys(MONITOR).map((k) => [k, named(SWITCH_TITLES[k as keyof Monitor], bool(`The monitor's ${k} switch.`, d.monitor[k as keyof Monitor]))])),
  }, 'The monitor\'s switches and the mishap log\'s folder.')),
  kaizen: named('Kaizen', fields({
    unusedFenceDays: named('Days until removal proposed', whole(RANGE.unusedFenceDays, 'The days a flow point step runs without a hold before kaizen.mts --propose proposes its removal.', d.kaizen.unusedFenceDays)),
    auto: named('Kaizen by itself', { ...fields({
      tokensPerWeek: named('Weekly token limit', ruled(TOKENS_RULE, whole(RANGE.tokens, 'The tokens Kaizen may spend by itself in any 7 days; it stops there.'))),
      actions: named('Work it does', ruled('must be a non-empty list of score and causes, each once', { type: 'array', items: { type: 'string', enum: [...AUTO_ACTIONS] }, minItems: 1, maxItems: AUTO_ACTIONS.length, uniqueItems: true, default: [...AUTO_ACTIONS], description: 'What it does: score grades finished tasks (with features.judge on), causes finds the causes of a project\'s failures (with features.kaizen on).' })),
      repos: named('Repositories it works on', ruled('must be a non-empty list of owner/repo names, each once', { type: 'array', items: pattern(REPOSITORY, 'A repository as owner/repo.'), minItems: 1, uniqueItems: true, description: 'The repositories it works on; all when unset.' })),
      hours: named('Hours it runs in', ruled(HOURS_RULE, pattern(HOURS, 'The hours it runs in, as HH:MM-HH:MM of this machine\'s time; any time when unset.'))),
    }, 'Lets the watcher do Kaizen\'s paid work by itself, within these rules; nothing runs without a click while it is unset. It never files an issue.'), required: ['tokensPerWeek'] }),
  }, 'Kaizen\'s settings.')),
  scoring: named('Job grading', fields({
    sample: named('Share of jobs graded', whole(RANGE.sample, 'The percent of finished jobs the judge grades.', d.scoring.sample)),
    scorers: named('Scorers to run', ruled(SCORERS, { type: 'array', items: strings, minItems: 1, uniqueItems: true, description: 'The rubric scorers the judge runs, by name; all of them when unset.' })),
    off: named('Scorers switched off', ruled(OFF, { type: 'array', items: strings, uniqueItems: true, description: 'The scorers that grade no job, by name. Only the user config sets it.' })),
  }, 'The judge\'s grading.')),
  bench: named('Benchmark runs', fields({
    suites: named('Test suites to run', ruled('must be a non-empty list of suite names, each once, of letters, digits, - and _', { type: 'array', items: pattern(SUITE_NAME, 'A suite name.'), minItems: 1, uniqueItems: true, default: d.bench.suites, description: 'The suites a bench run takes.' })),
    k: named('Runs per task', whole(RANGE.benchK, 'The runs per task and configuration.', d.bench.k)),
    maxTokens: named('Token budget per run', ruled(TOKENS_RULE, whole(RANGE.tokens, 'The tokens one bench run may spend; no budget when unset.'))),
    retainTrials: named('Run transcripts to keep', whole(RANGE.retainTrials, 'The newest runs per suite whose diff, check output and secret-redacted transcript the bench keeps for diagnosis and cedarloom bench rescore; 0 keeps none. Only the user config sets it.', d.bench.retainTrials)),
    regression: named('Regression threshold', whole(RANGE.regression, 'The percent a bench run may raise the tokens or cost per solved task over the previous run before it is a regression.', d.bench.regression)),
  }, 'What a bench run takes.')),
});
