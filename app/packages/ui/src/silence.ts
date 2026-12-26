import type { components } from './openapi.d.ts';

type Watched = components['schemas']['WatcherOverview'];

/** How long a running task's agent has put nothing out, in milliseconds, or unknown without a time; null where no agent runs. */
export type Silence = number | 'unknown' | null;

// While no watcher polls, a job's last output is an old reading, not a silent agent.
const silenceOf = (job: Watched['inProgress'][number], watched: boolean, now: number): Silence => {
  if (job.status !== 'running') return null;
  const at = watched && job.lastOutput !== null ? Date.parse(job.lastOutput) : Number.NaN;
  return Number.isNaN(at) ? 'unknown' : Math.max(0, now - at);
};

const rank = (silence: Silence): number => {
  if (silence === null) return -2;
  return silence === 'unknown' ? -1 : silence;
};

/** The silence of `jobs` at `now`: the longest one, so an agent at work hides no hanging one beside it. */
export const longestSilence = (
  { health }: Pick<Watched, 'health'>,
  jobs: Watched['inProgress'],
  now: number,
): Silence =>
  jobs
    .map((job) => silenceOf(job, health.running, now))
    .reduce<Silence>((longest, silence) => (rank(silence) > rank(longest) ? silence : longest), null);

/** Whether `silence` passes `app.stuckMinutes`; never while that setting is not read. */
export const isStuck = (silence: Silence, stuckMinutes: number | null): boolean =>
  typeof silence === 'number' && stuckMinutes !== null && silence >= stuckMinutes * 60_000;
