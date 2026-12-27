import type { TaskTokenList } from '@cedarloom/core';
import type { components } from './openapi.d.ts';

export type Run = components['schemas']['RunList']['runs'][number];

/** The most runs the Runs tab names. */
const RECENT = 20;

/** The input, output and cache write tokens of the run's jobs, those of its task that started while it ran; null without any. */
export const runTokens = (run: Run, tasks: TaskTokenList['tasks']): number | null => {
  const from = Date.parse(run.startedAt ?? '');
  const to = run.endedAt == null ? Number.POSITIVE_INFINITY : Date.parse(run.endedAt);
  const tokens = tasks
    .filter((task) => task.repo === run.repo && task.issue === run.issue && (run.issue !== null || task.pr === run.pr))
    .flatMap((task) => task.jobs)
    .filter((job) => Date.parse(job.start) >= from && Date.parse(job.start) <= to)
    .flatMap(({ tokens: spent }) => (spent === null ? [] : [spent]));
  return tokens.length === 0 ? null : tokens.reduce((sum, spent) => sum + spent, 0);
};

/** The newest runs first. */
export const recentRuns = (runs: readonly Run[]): Run[] =>
  runs.toSorted((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? '')).slice(0, RECENT);
