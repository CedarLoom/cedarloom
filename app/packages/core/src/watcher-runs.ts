import type { RunHistory } from './watcher-control.ts';

const HOUR = 60 * 60 * 1000;
const WEEK = 7 * 24 * HOUR;

/** A stretch of the watcher's last 7 days, running, planned stop or down, in milliseconds. */
type Stretch =
  | { state: 'running' | 'down'; from: number; to: number }
  | { state: 'planned'; from: number; to: number; reason: string | null };

/**
 * The watcher's last 7 days: its stretches running, planned and down, the starts of its runs after an unplanned end,
 * and its unplanned time down.
 */
export interface Uptime {
  since: number;
  stretches: Stretch[];
  restarts: number[];
  down: number;
}

// Only a run with a logged end marked planned is excluded from downtime and restarts.
const isPlanned = (run: RunHistory['runs'][number]): boolean => run.end !== null && run.planned === true;

/**
 * The watcher's last 7 days before `now` from its runs: each run from its start to its end; after an end until the next
 * start (or now while it does not run), planned when the end was planned, else down. A run whose log holds no end runs
 * until the next one starts, as no line says when it stopped; the last one, while the watcher does not run, ends at its
 * start. Only unplanned ends count in `down` and `restarts`.
 */
export const uptimeOf = ({ running, runs }: RunHistory, now: number): Uptime => {
  const since = now - WEEK;
  const at = (time: string): number => Math.min(Math.max(Date.parse(time), since), now);
  const stretches: Stretch[] = runs.flatMap((run, index) => {
    const { start, end, cause } = run;
    const next = runs[index + 1]?.start;
    const until = end ?? next ?? (running ? new Date(now).toISOString() : start);
    const gapUntil = next ?? (running ? until : new Date(now).toISOString());
    const gap: Stretch = isPlanned(run)
      ? { state: 'planned', from: at(until), to: at(gapUntil), reason: cause }
      : { state: 'down', from: at(until), to: at(gapUntil) };
    return [{ state: 'running' as const, from: at(start), to: at(until) }, gap].filter(({ from, to }) => to > from);
  });
  return {
    since,
    stretches,
    restarts: runs
      .slice(1)
      .flatMap((run, index) => {
        const before = runs[index];
        return before !== undefined && !isPlanned(before) ? [Date.parse(run.start)] : [];
      })
      .filter((start) => start >= since)
      .map((start) => Math.min(start, now)),
    down: stretches.filter(({ state }) => state === 'down').reduce((sum, { from, to }) => sum + to - from, 0),
  };
};

/** Whether the watcher never ran: no poll ever ended and no run is on record. */
export const neverRan = (polled: string | null, runs: RunHistory['runs']): boolean =>
  polled === null && runs.length === 0;

/** When the watcher last started after an unplanned end, null when it never did. */
export const restartedAt = ({ runs }: RunHistory): string | null =>
  runs.findLast((_run, index) => {
    const before = runs[index - 1];
    return before !== undefined && !isPlanned(before);
  })?.start ?? null;

/** The unplanned restarts of the 24 hours before `now`, and the cause of the end before the last of them; null without one. */
export const lastRestart = ({ runs }: RunHistory, now: number): { count: number; cause: string | null } | null => {
  const restarted = runs.flatMap((run, index) => {
    const before = runs[index - 1];
    return before !== undefined && !isPlanned(before) && Date.parse(run.start) >= now - 24 * HOUR ? [before] : [];
  });
  const before = restarted.at(-1);
  return before === undefined ? null : { count: restarted.length, cause: before.cause };
};
