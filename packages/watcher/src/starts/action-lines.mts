// Takes the action log's lines of a sandboxed worker out of its job folder.
import { join } from 'node:path';
import { takeActions, workerNames } from '@cedarloom/guard/action-log';
import type { Level } from '@cedarloom/shared/log';
import { DIR, type Job, log, message, readJobs } from '../common.mts';

// A sandboxed worker's guard logs in the private home of its job folder (HOME in packages/providers/src/sandbox/srt.mts and container.mts),
// so the watcher takes its lines into the action log by its own record of the job: at the job's end (ended) and before a call that removes the folder.
export function takeLines(name: string, job: Pick<Job, 'job'> | Job, say: (line: string, level: Level) => void = log) {
  try { takeActions(join(DIR, '..', 'session', name, job.job), 'repo' in job ? workerNames(job) : job); } catch (e) { say(`worker ${job.job}: its action log not taken over: ${message(e)}`, 'warn'); }
}
export function beforeRemoval(name: string, [command, id = '', option]: string[]) {
  if (command === 'continue' || (command === 'cleanup' && option !== '--dry-run')) takeLines(name, readJobs().all.find((j) => j.job === id) ?? { job: id });
}
