import { endedInQueue } from '@cedarloom/shared/task-record';
import type { TaskTimes } from './measures.ts';

type TimedTask = TaskTimes[number];

/** The phases of a task's time shares in cedarloom's order, then the time in none of them. */
export const PHASES = ['queued', 'claimed', 'build', 'push', 'ci', 'review', 'fix', 'owner', 'merge', 'wait'] as const;
export type Phase = (typeof PHASES)[number];

/** The middle of the values, the mean of the middle two of an even count; null without one. */
export const median = (values: readonly number[]): number | null => {
  const ordered = values.toSorted((a, b) => a - b);
  const [low, high] = [ordered[(ordered.length - 1) >> 1], ordered[ordered.length >> 1]];
  return low === undefined || high === undefined ? null : (low + high) / 2;
};

// A task's time from its start to its end, or to `now` while it runs, in milliseconds.
const durationOf = (task: Pick<TimedTask, 'start' | 'end'>, now: number): number =>
  (task.end === null ? now : Date.parse(task.end)) - Date.parse(task.start);

/** The time a task spent in a phase, from the phase's share of its time, in milliseconds. */
export const phaseTime = (task: Pick<TimedTask, 'start' | 'end' | 'shares'>, phase: Phase, now: number): number =>
  (task.shares.time[phase] ?? 0) * durationOf(task, now);

/** Each phase's median time over the repository's finished tasks that spent time in it, in milliseconds. */
export const typicalTimes = (tasks: readonly TimedTask[], repo: string): Partial<Record<Phase, number>> => {
  // A finished task's time ends at its end, so no `now` counts.
  const finished = tasks.filter((task) => task.repo === repo && task.end !== null && !endedInQueue(task));
  const typical: Partial<Record<Phase, number>> = {};
  for (const phase of PHASES) {
    const time = median(finished.map((task) => phaseTime(task, phase, 0)).filter((ms) => ms > 0));
    if (time !== null) typical[phase] = time;
  }
  return typical;
};
