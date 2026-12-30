import type { BenchConfiguration, BenchRunSummary, BenchShow } from '@cedarloom/core';
import { language, text } from './message.ts';
import { costText, durationText, percentText, timeText, tokensText } from './task-format.ts';

/** A measure of a bench run over its setups, as `cedarloom bench show --json` gives it. */
export type Measure = BenchShow['parts'][number]['measures'][number];

const precise = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
const score = new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A score from 0 to 1, or "not scored". */
export const scoreText = (value: number | null): string =>
  value === null ? text('ui.bench.not-scored') : score.format(value);

/** A value of a measure in its unit. */
export const valueText = (value: number | null, unit: Measure['unit']): string => {
  if (unit === 'score') return scoreText(value);
  if (unit === 'share') return percentText(value);
  if (unit === 'ms') return durationText(value);
  if (unit === 'tokens') return tokensText(value);
  if (unit === 'usd') return costText(value);
  return value === null ? text('ui.tasks.none') : precise.format(value);
};

/** The likely range of a value, empty for a value without one. */
export const rangeText = ({ low, high }: { low: number | null; high: number | null }, unit: Measure['unit']): string =>
  low === null || high === null
    ? ''
    : text('ui.bench.range', { low: valueText(low, unit), high: valueText(high, unit) });

export const measureText = (key: string): string => text('ui.bench.measure', { key });

/** A part of a whole, as solved tries of those run. */
export const ofText = (part: number, whole: number | null): string =>
  whole === null ? String(part) : text('ui.bench.of', { part, whole });

// The settings of an object by their dotted paths; an array is one value.
const settingsOf = (settings: object, at = ''): string[] =>
  Object.entries(settings).flatMap(([key, value]: [string, unknown]) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? settingsOf(value, `${at}${key}.`)
      : [`${at}${key}=${JSON.stringify(value)}`],
  );

/** A model as a reader names it, with its effort. */
export const modelText = ({ agent, model, effort }: Pick<BenchConfiguration, 'agent' | 'model' | 'effort'>): string => {
  const named = model.startsWith(agent) ? model : `${agent} ${model}`;
  return effort === undefined ? named : `${named} (${effort})`;
};

const extra = (part: string, value = ''): string => text('ui.bench.extra', { part, value });

const extrasOf = ({ variant, review, flow, tokenCap, settings, version }: BenchConfiguration): string[] => [
  ...(variant === 'full' ? [] : [extra(variant.replaceAll('-', '_'), variant)]),
  ...(flow === undefined ? [] : [extra('flow', flow)]),
  ...(review === undefined ? [] : [extra('review', modelText(review))]),
  ...(tokenCap === undefined ? [] : [extra('cap', tokensText(tokenCap))]),
  ...settingsOf(settings ?? {}),
  ...(version === undefined ? [] : [extra('version', version)]),
];

/** What of a setup differs from a plain run of its model on the installed CedarLoom. */
export const extrasText = (configuration: BenchConfiguration): string => extrasOf(configuration).join(', ');

/** A setup as a reader names it: its model and effort, then what else differs from a plain run of the installed CedarLoom. */
export const setupText = (configuration: BenchConfiguration): string =>
  [modelText(configuration), ...extrasOf(configuration)].join(', ');

/** The names of a run's setups by their key; two of one name, as before and after an alias moved, also name the models they ran. */
export const setupNames = (
  setups: readonly { setup: string; configuration: BenchConfiguration }[],
): ((setup: string) => string) => {
  const names = setups.map(({ configuration }) => setupText(configuration));
  const known = new Map(
    setups.map(({ setup }, index) => {
      const name = names[index] ?? setup;
      const models = /\s(\[.*)$/.exec(setup)?.[1];
      return [
        setup,
        names.filter((one) => one === name).length > 1 && models !== undefined ? `${name} ${models}` : name,
      ];
    }),
  );
  return (setup) => known.get(setup) ?? setup;
};

/** A run by its suite and start. */
export const nameOfRun = ({ suite, started }: Pick<BenchRunSummary, 'suite' | 'started'>): string =>
  text('ui.bench.run-name', { bench: suite, started: timeText(started) });

/** How often the Bench pages read their runs again, so a running one fills in, in milliseconds. */
export const EVERY_MS = 15_000;

/** A measure of a run over all its tasks. */
export const measureOf = ({ parts }: BenchShow, key: string): Measure | undefined =>
  parts[0]?.measures.find((one) => one.key === key);

/** The tries each setup has on each task. */
export const perSetup = ({ tasks }: BenchShow): number =>
  Math.max(1, ...tasks.flatMap(({ cells }) => cells.map(({ planned }) => planned)));

/** How many tries on each task would likely settle the scores, at most the 9 a run takes; null where more would not. */
export const settleTries = (show: BenchShow): number | null => {
  const more = measureOf(show, 'score')?.more;
  const each = perSetup(show);
  if (more === undefined || more === null || each >= 9) return null;
  return Math.min(9, each + Math.ceil(more.tries / Math.max(1, show.setups.length * show.tasks.length)));
};
