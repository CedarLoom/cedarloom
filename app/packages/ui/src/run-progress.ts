import type { components } from './openapi.d.ts';

type Run = components['schemas']['TaskRuns']['runs'][number];
type Step = Run['steps'][number];

// A step's time, from its start to its end or to `now`.
const spent = ({ startedAt, endedAt }: Step, now: number): number =>
  (endedAt === null ? now : Date.parse(endedAt)) - Date.parse(startedAt);

/**
 * How far a running step is, from 0 to 1, against the mean time of the steps of its name that ended in `runs`; null where
 * none ended, so its progress is not known.
 */
export const progressOf = (running: Step, runs: readonly Run[], now: number): number | null => {
  const ended = runs
    .flatMap(({ steps }) => steps)
    .filter(({ step, endedAt }) => step === running.step && endedAt !== null);
  if (ended.length === 0) return null;
  const mean = ended.reduce((sum, step) => sum + spent(step, now), 0) / ended.length;
  return mean > 0 ? Math.min(1, spent(running, now) / mean) : null;
};

/** The time as `m:ss`, or `h:mm:ss` from an hour. */
export const elapsedText = (ms: number): string => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const pad = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${String(h)}:${pad(m)}:${pad(s)}` : `${String(m)}:${pad(s)}`;
};
