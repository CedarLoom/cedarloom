// What the poll of the watcher's jobs shares over its steps (job-poll.mts): what it reads and fills, a job's waits and its outcome.
import type { Status } from '@cedarloom/contracts/session';
import type { Metric } from '@cedarloom/shared/metrics';
import type { Outcome } from '@cedarloom/shared/task-record';
import { keysOf } from '../caps.mts';
import { HOUR, type Job, live, log, type Memory, type Poll } from '../common.mts';
import { wait } from '../ends.mts';
import { jobAt } from '../records/takes.mts';
import { takeMoved } from '../run-journal.mts';
import { endWaits, runStart } from '../starts.mts';
import { within } from '../tasks.mts';

// The outcome of a worker that ended. One with a pull request, a follow-up, has none, the merge or close of that pull request decides,
// unless it ran out of time, `cedarloom stop` stopped it (the watcher stops a waiting worker when a reply starts the next) or it
// failed. One without a pull request whose result file holds a question ends as question.
export const outcomeOf = (job: Pick<Job, 'outOfTime' | 'stalled' | 'capped' | 'stopped' | 'pr' | 'refused'>, s: Pick<Status, 'status' | 'result'>): Exclude<Outcome, 'merged' | 'closed'> | null => (job.outOfTime ? (job.capped ? 'capped' : job.stalled ? 'stalled' : 'timed out') : job.stopped ? 'stopped' : job.pr === undefined && s.result?.question ? 'question' : s.status === 'failed' ? (job.refused ? 'refused' : 'failed') : job.pr !== undefined ? null : s.status === 'stopped' ? 'stopped' : 'failed');

// A status read that failed on a missing job folder or job.json: each provider prints the read's error on a line of its stderr.
export const gone = (e: unknown, id: string) => /^ENOENT: .*[\\/]([^\\/]+)[\\/]job\.json'$/m.exec(String((e as { stderr?: string }).stderr ?? ''))?.[1] === id;
// A regenerate job past this many active minutes is stopped; each of its steps stops after 30 (regenerate.mts).
export const REGENERATE_MINUTES = 60;

// Whether job is past the wait limit at now: a wait of a cause other than unwatched lasts, and its run's waits less the time no watcher
// ran reach hours (the user config's caps.waits).
export function pastWaits(job: Pick<Job, 'started' | 'begun' | 'waited' | 'released'>, now: number, hours: number): boolean {
  const waits = job.waited ?? [];
  if (!waits.some((w) => w.to === undefined && w.cause !== 'unwatched')) return false;
  // A release starts the count again: the take was the person's time.
  const start = Math.max(runStart(job), job.released === undefined ? -Infinity : Date.parse(job.released));
  return within(waits, start, now) - within(waits.filter((w) => w.cause === 'unwatched'), start, now) >= hours * HOUR;
}
// What the poll at now read of job: needs-you opens its owner wait, any other status ends it.
export function polledStatus(job: Job, status: Status['status'], now: number) {
  if (status === 'needs-you') wait(job, 'owner', now); else endWaits(job, now, 'owner');
}

// What the poll of the jobs reads and fills: the watcher's config, its jobs with their caps and takes, and the slots and pull
// requests (live) they hold for the rest of the poll.
export type JobsPoll = Pick<Poll, 'cfg' | 'jobs' | 'caps' | 'takes' | 'appBot' | 'running' | 'waiting' | 'aside' | 'merging'> & {
  memory: Memory;
  // The usage metrics the user config's caps switches on.
  on: Metric[];
  // The poll's time, and the last poll's: a job that one saw running ended since then.
  wall: number;
  before: number;
  // The jobs whose job folder is gone.
  dropped: Set<Job>;
  // The status each job ended with this poll, for noResultEnds.
  ends: Map<Job, Status>;
  // What each job's session provider said of its status beside the loop (readStatuses): its answer, or its error.
  statuses?: Map<string, { s: Status } | { unread: unknown }>;
};
export type FlowJob = Job & { flow: NonNullable<Job['flow']> };
export const inFlow = (job: Job): job is FlowJob => job.flow !== undefined;
export type PullJob = Job & { pr: number };
export const onPull = (job: Job): job is PullJob => job.pr !== undefined;
export const regenerates = (job: PullJob): job is PullJob & { regenerate: NonNullable<Job['regenerate']> } => job.regenerate !== undefined;
// A worker's own failure: failed without a result file, and not stopped, out of time, closed, gone or ended by a take of its run.
export const crashed = ({ dropped }: Pick<JobsPoll, 'dropped'>, job: Job, s: Status) => s.status === 'failed' && s.result === null && !job.stopped && !job.outOfTime && !job.closed && !dropped.has(job) && !(job.takenAt !== undefined && Date.parse(job.takenAt) >= Date.parse(job.begun ?? job.started));
// The job holds its slot, and a conflict follow-up the others that share a file with it.
export function hold({ running, merging }: Pick<JobsPoll, 'running' | 'merging'>, job: Job) {
  running.add(live(job));
  if (job.conflict) merging.add(live(job));
}
// A take that landed since the poll read the takes stops the worker itself: what its status says is not the job's to act on. What
// it holds stays held.
export function takeLanded(p: JobsPoll, job: Job): boolean {
  if (!takeMoved(p.takes, keysOf(job, p.jobs))) return false;
  hold(p, job);
  log(`${jobAt(job)}: skip: taken`);
  return true;
}
