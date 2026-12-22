// The held issues that left the start order without a worker of the watcher (pollDequeued): their dequeued events, which end their task
// records (tasks.mts fold).
import type { ClosingPullRequest } from '@cedarloom/contracts/tracker';
import { sameRepo } from '@cedarloom/shared/repository';
import type { Event, Task } from '@cedarloom/shared/task-record';
import { HOUR, homeOf, key, labelsOf, message, note, type Poll, QUEUE, readJson, record, repositoryOf, sameLabel, TASKS, trackerOf } from './common.mts';
import { entryOf } from './queue.mts';
import { takenIn } from './select/issue-reads.mts';
import { fold, read as readTasks } from './tasks.mts';

// The most issues one read of a repository's ready issues reads for their end, so many old records take several reads.
const READS = 20;
// The hours until an open issue that left the queue is read again: a session may build and close it later.
const REREAD_HOURS = 24;
// When this process last read each issue, so a failed read goes behind the others.
const lastRead = new Map<string, number>();

type Waiting = Task & { issue: number };
const waits = (t: Task): t is Waiting => t.issue !== null && t.phases.queued !== null && t.phases.claimed === null && t.phases.push === null && t.jobs.length === 0 && (t.outcome === null || t.outcome === 'stopped');

// The pull request of repo that closed the issue, null where the tracker names none. A tracker's reference holds no repository, so one of
// another repository, which a commit's head tells apart, counts as none.
function closer(repo: string, closedBy: ClosingPullRequest[]): number | null {
  const merged = closedBy.findLast((pr) => pr.state === 'MERGED');
  if (!merged) return null;
  return !merged.headRefOid || repositoryOf(repo).pullRequest(repo, merged.number).headRefOid === merged.headRefOid ? merged.number : null;
}

// The dequeued event of a waiting task by its issue now; null while it is open and ready or in the owner's queue (inQueue), or stopped before and
// still open. It ends when the tracker says the issue closed or lost its ready label, else now, never before its last hold (held).
function endOf(repo: string, t: Waiting, held: string, inQueue: boolean): Event | null {
  const { ready } = labelsOf(repo);
  const issue = trackerOf(repo).closing(repo, t.issue);
  const closed = issue?.state === 'CLOSED';
  if (!closed && (t.outcome === 'stopped' || (issue && (inQueue || issue.labels.some((l) => sameLabel(l, ready)))))) return null;
  const last = issue && trackerOf(repo).events(repo, t.issue, false).findLast((e) => (closed ? e.event === 'closed' : e.event === 'unlabeled' && e.label !== null && sameLabel(e.label, ready)));
  const at = last ? new Date(last.at).toISOString() : new Date().toISOString();
  return { event: 'dequeued', at: at > held ? at : held, repo: t.repo, issue: t.issue, pr: closed ? closer(repo, issue.closedBy) : null, state: closed ? 'closed' : 'stopped' };
}

// Ends the records of repo's held issues that are closed or no longer ready, at most READS issues per call, the longest unread first. An
// issue in the ready listing, or that a job or an open flow run holds, is not read; one whose read fails keeps its record.
export function pollDequeued(repo: string, poll: Poll) {
  const events = readTasks(TASKS).filter((e) => sameRepo(e.repo, repo));
  const tasks = fold(events).filter(waits);
  if (!tasks.length) return;
  const queue = readJson<string[]>(QUEUE, []).flatMap((e) => { const q = entryOf(e); return q && sameRepo(q.tracker, repo) ? [q.n] : []; });
  const ready = tasks.some((t) => t.outcome === null) ? trackerOf(repo).list(repo, { state: 'open', label: labelsOf(repo).ready, limit: 100 }).map((i) => i.number) : [];
  const skip = new Set([...ready, ...takenIn(repo), ...poll.jobs.flatMap((j) => (j.issue !== undefined && sameRepo(homeOf(j), repo) ? [j.issue] : []))]);
  const readAt = (t: Waiting) => lastRead.get(key(repo, t.issue)) ?? 0;
  const due = tasks.filter((t) => !skip.has(t.issue) && (t.outcome === null || Date.now() - readAt(t) >= REREAD_HOURS * HOUR));
  for (const t of due.sort((a, b) => readAt(a) - readAt(b) || Number(a.outcome !== null) - Number(b.outcome !== null)).slice(0, READS)) {
    const at = `${repo}#${t.issue}`;
    lastRead.set(key(repo, t.issue), Date.now());
    try {
      const held = events.filter((e) => e.issue === t.issue && (e.event === 'queued' || e.event === 'dequeued')).map((e) => e.at).sort().at(-1)!;
      const end = endOf(repo, t, held, queue.includes(t.issue));
      if (!end) continue;
      record(end, at);
      // Its next hold is a first one again (starts.mts startAll).
      poll.seen.delete(at);
    } catch (e) { note(poll, `${at} queued task`, `not read, it stays as it is: ${message(e)}`, 'warn'); }
  }
}
