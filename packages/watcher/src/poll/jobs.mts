// A poll's read of the watcher's jobs: the status of each, its waits, caps and time limit, and its end.
import type { Status } from '@cedarloom/contracts/session';
import type { Outcome } from '@cedarloom/shared/task-record';
import { HOUR, type Job } from '../common.mts';
import { wait } from '../ends.mts';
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
