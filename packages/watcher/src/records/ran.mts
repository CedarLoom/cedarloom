// When the jobs of a task ran: a label added meanwhile could be a worker's own, as workers act as the owner's login.
import { sameRepo } from '@cedarloom/shared/repository';
import { keysOf } from '../caps.mts';
import { type Item, type Job, key, TASKS } from '../common.mts';
import { read as readTasks } from '../tasks.mts';

// Whether a job of the task of issue or pull request n of home ran at a time: its ended jobs in tasks.jsonl, and those of jobs not handled.
export function ranAt(home: string, n: number, on: Item, jobs: Job[]): (at: string) => boolean {
  const task = key(home, n);
  const ends = readTasks(TASKS).flatMap((e) => (e.event === 'ended' ? [e] : []));
  const own = (e: (typeof ends)[number]) => (on === 'issue' ? sameRepo(e.tracker ?? e.repo, home) && e.issue === n : sameRepo(e.repo, home) && e.pr === n);
  const prs = new Set([...ends.filter((e) => own(e) && e.pr !== null), ...jobs.filter((j) => j.pr !== undefined && keysOf(j, jobs).includes(task))].map((e) => `${e.repo.toLowerCase()}#${e.pr}`));
  const ran = [
    ...ends.filter((e) => own(e) || (e.pr !== null && prs.has(`${e.repo.toLowerCase()}#${e.pr}`))).map((e) => [Date.parse(e.start), Date.parse(e.at)]),
    ...jobs.filter((j) => !j.handled && keysOf(j, jobs).includes(task)).map((j) => [Date.parse(j.started), Infinity]),
  ];
  return (at) => ran.some(([from = 0, to = 0]) => Date.parse(at) >= from && Date.parse(at) <= to);
}
