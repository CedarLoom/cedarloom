import type { WatcherRuns } from './cedarloom.ts';

const HOUR = 60 * 60 * 1000;
const WEEK = 7 * 24 * HOUR;

/** A stretch of the watcher's last 7 days, running or down, in milliseconds. */
interface Stretch {
  state: 'running' | 'down';
  from: number;
  to: number;
}

/** The watcher's last 7 days: its stretches running and down, the starts of its runs after an earlier one, and its time down. */
export interface Uptime {
  since: number;
  stretches: Stretch[];
  restarts: number[];
  down: number;
}

/**
 * The watcher's last 7 days before `now` from its runs: each run from its start to its end; down from an end to the next
 * start, and from the last end to now while it does not run. A run whose log holds no end runs until the next one starts,
 * as no line says when it stopped; the last one, while the watcher does not run, ends at its start.
 */
export const uptimeOf = ({ running, runs }: WatcherRuns, now: number): Uptime => {
  const since = now - WEEK;
  const at = (time: string): number => Math.min(Math.max(Date.parse(time), since), now);
  const stretches: Stretch[] = runs.flatMap(({ start, end }, index) => {
    const next = runs[index + 1]?.start;
    const until = end ?? next ?? (running ? new Date(now).toISOString() : start);
    const downUntil = next ?? (running ? until : new Date(now).toISOString());
    return [
      { state: 'running' as const, from: at(start), to: at(until) },
      { state: 'down' as const, from: at(until), to: at(downUntil) },
    ].filter(({ from, to }) => to > from);
  });
  return {
    since,
    stretches,
    restarts: runs
      .slice(1)
      .map(({ start }) => Date.parse(start))
      .filter((start) => start >= since)
      .map((start) => Math.min(start, now)),
    down: stretches.filter(({ state }) => state === 'down').reduce((sum, { from, to }) => sum + to - from, 0),
  };
};

/** The restarts of the 24 hours before `now`, and the cause of the end before the last of them; null without a restart. */
export const lastRestart = ({ runs }: WatcherRuns, now: number): { count: number; cause: string | null } | null => {
  const restarted = runs.flatMap((run, index) =>
    index > 0 && Date.parse(run.start) >= now - 24 * HOUR ? [runs[index - 1]] : [],
  );
  const before = restarted.at(-1);
  return before === undefined ? null : { count: restarted.length, cause: before.cause };
};
