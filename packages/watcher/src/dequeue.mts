// The held issues that left the start order without a worker of the watcher (pollDequeued), and those of a repository the watcher no longer
// polls (endUnpolled): their dequeued events, which end their task records (tasks.mts fold).
import type { ClosingPullRequest } from '@cedarloom/contracts/tracker';
import { sameRepo } from '@cedarloom/shared/repository';
import type { Event, Task } from '@cedarloom/shared/task-record';
import { HOUR, homeOf, key, labelsOf, message, note, type Poll, QUEUE, readJson, record, repositoryOf, sameLabel, TASKS, trackerOf } from './common.mts';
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
  const own = repositoryOf(repo).pullRequests(repo, { state: 'merged', head: merged.headRefName, limit: 100 });
  return own.some((pr) => pr.number === merged.number && (!merged.headRefOid || pr.headRefOid === merged.headRefOid)) ? merged.number : null;
}

// The dequeued event of a waiting task by its issue now; null while it is open and ready, or stopped before and still open. It ends when
// the tracker says the issue closed or lost its ready label since its last hold (held), else now. queue: the owner's queue (queue.json),
// which holds its entries and their open blockers without the label.
// shortcut: which issues block an entry is not read, so an issue taken out of the queue without ever having the label waits until the
// queue is empty; read the blockers once that misleads.
function endOf(repo: string, t: Waiting, held: string, queue: string[]): Event | null {
  const { ready } = labelsOf(repo);
  const issue = trackerOf(repo).closing(repo, t.issue);
  const closed = issue?.state === 'CLOSED';
  if (!closed && (t.outcome === 'stopped' || issue?.labels.some((l) => sameLabel(l, ready)) || queue.some((e) => e.toLowerCase() === key(repo, t.issue)))) return null;
  const last = issue && trackerOf(repo).events(repo, t.issue, false).findLast((e) => e.at !== '' && new Date(e.at).toISOString() >= held && (closed ? e.event === 'closed' : e.event === 'unlabeled' && e.label !== null && sameLabel(e.label, ready)));
  if (issue && !closed && !last && queue.length) return null;
  return { event: 'dequeued', at: new Date(last?.at ?? Date.now()).toISOString(), repo: t.repo, issue: t.issue, pr: null, state: closed ? 'closed' : 'stopped', closedBy: closed ? closer(repo, issue.closedBy) : null };
}

// The issues of repo a job or an open flow run holds.
const taken = (repo: string, poll: Poll) => [...takenIn(repo), ...poll.jobs.flatMap((j) => (j.issue !== undefined && sameRepo(homeOf(j), repo) ? [j.issue] : []))];

// Ends the records of repo's held issues that are closed or no longer ready, at most READS issues per call, the longest unread first. An
// issue in the ready listing, or that a job or an open flow run holds, is not read; one whose read fails keeps its record.
export function pollDequeued(repo: string, poll: Poll) {
  const events = readTasks(TASKS).filter((e) => sameRepo(e.repo, repo));
  const tasks = fold(events).filter(waits);
  if (!tasks.length) return;
  const queue = readJson<string[]>(QUEUE, []);
  const ready = tasks.some((t) => t.outcome === null) ? trackerOf(repo).list(repo, { state: 'open', label: labelsOf(repo).ready, limit: 100 }).map((i) => i.number) : [];
  const skip = new Set([...ready, ...taken(repo, poll)]);
  const readAt = (t: Waiting) => lastRead.get(key(repo, t.issue)) ?? 0;
  const due = tasks.filter((t) => !skip.has(t.issue) && (t.outcome === null || Date.now() - readAt(t) >= REREAD_HOURS * HOUR));
  for (const t of due.sort((a, b) => readAt(a) - readAt(b) || Number(a.outcome !== null) - Number(b.outcome !== null)).slice(0, READS)) {
    const at = `${repo}#${t.issue}`;
    lastRead.set(key(repo, t.issue), Date.now());
    try {
      const held = events.filter((e) => e.issue === t.issue && (e.event === 'queued' || e.event === 'dequeued')).map((e) => e.at).sort().at(-1)!;
      const end = endOf(repo, t, held, queue);
      if (!end) continue;
      record(end, at);
      // Its next hold is a first one again (starts.mts startAll).
      poll.seen.delete(at);
    } catch (e) { note(poll, `${at} queued task`, `not read, it stays as it is: ${message(e)}`, 'warn'); }
  }
}

// Whether the host answers the watcher's login that it has no repository repo; any other failed read throws. Without a login every private
// repository looks missing, so the login is read first.
export function missing(repo: string): boolean {
  const host = repositoryOf(repo);
  if (!host.login()) throw new Error('the host names no login');
  try { host.viewerPermission(repo); return false; } catch (e) {
    if (/HTTP 404|Could not resolve to a Repository/i.test(String((e as { stderr?: unknown }).stderr ?? ''))) return true;
    throw e;
  }
}

// Ends, as stopped, the records of the held issues of each repository that is not in repos, those this poll watched, or whose poll failed
// (unread) and that its host no longer finds. An issue a job or an open flow run holds keeps its record, and so do those of an owner whose
// repositories were not listed since the watcher started.
export function endUnpolled(repos: string[], unread: string[], poll: Poll) {
  const watched = new Set(repos.map((repo) => repo.toLowerCase()));
  const unlisted = new Set(Object.entries(poll.cfg.watch.owners).flatMap(([owner, o]) => (o?.workMode !== 'off' && !poll.discovered.has(owner.toLowerCase()) ? [owner.toLowerCase()] : [])));
  const held = fold(readTasks(TASKS)).filter(waits).filter((t) => t.outcome === null);
  for (const [repo, tasks] of Map.groupBy(held, (t) => t.repo.toLowerCase())) {
    if (watched.has(repo) ? !unread.includes(repo) : unlisted.has(repo.split('/')[0] ?? '')) continue;
    try {
      if (watched.has(repo) && !missing(repo)) continue;
      const skip = new Set(taken(repo, poll));
      for (const t of tasks.filter((t) => !skip.has(t.issue))) {
        const at = `${t.repo}#${t.issue}`;
        record({ event: 'dequeued', at: new Date().toISOString(), repo: t.repo, issue: t.issue, pr: null, state: 'stopped', closedBy: null }, at);
        poll.seen.delete(at);
      }
    } catch (e) { note(poll, `${repo} queued tasks`, `not read, they stay as they are: ${message(e)}`, 'warn'); }
  }
}
