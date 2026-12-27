import type { components } from './openapi.d.ts';

type Job = components['schemas']['WatcherOverview']['inProgress'][number];

/** A line of Home's running agents: a job as it is now, or as the list opened with it when it has ended since. */
export interface Line {
  job: Job;
  ended: boolean;
}

/** The jobs in the order the list opens with: the stuck ones first. */
export const openingOrder = (jobs: readonly Job[], stuck: (job: Job) => boolean): Job[] =>
  jobs.toSorted((a, b) => Number(stuck(b)) - Number(stuck(a)));

/** The opened list as it is now, each job in its place, and the jobs that started since, which the list holds back. */
export const linesOf = (opened: readonly Job[], jobs: readonly Job[]): { lines: Line[]; started: Job[] } => {
  const current = new Map(jobs.map((job) => [job.job, job]));
  const known = new Set(opened.map((job) => job.job));
  return {
    lines: opened.map((job) => ({ job: current.get(job.job) ?? job, ended: !current.has(job.job) })),
    started: jobs.filter((job) => !known.has(job.job)),
  };
};
