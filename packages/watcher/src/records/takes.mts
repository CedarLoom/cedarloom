// The tasks a person took: their claims, the stop of their workers, and the marks on their jobs.
import { join } from 'node:path';
import type { SessionLink, Status } from '@cedarloom/contracts/session';
import { activeClaims, appendEvent, effectiveClaimKeys, readJournal, reduceRun, releaseClaim, runsRoot, type RunState } from '@cedarloom/flow/journal';
import { withLock } from '@cedarloom/shared/lock';
import type { Level } from '@cedarloom/shared/log';
import { sameRepo } from '@cedarloom/shared/repository';
import { keysOf } from '../caps.mts';
import { DIR, isTaken, type Job, log, message, missingJob, type Poll, type TakesSnapshot } from '../common.mts';
import { claimRun, isTakeRun } from '../run-journal.mts';
import { endWaits, provider } from '../starts.mts';

// The claims of the takes' runs: a job's own run holds none, and the runs of ended jobs stay until the daily cleanup.
export const takeClaims = () => activeClaims({ only: isTakeRun });
// Active claims from open run journals. Always preserves readable active claims; when runs/ or any take's run journal (claimRun)
// cannot be read, marks partial: true so previously taken jobs and affected runs fail closed. A job's own run holds no take.
export function readActiveTakes(say: (line: string, level: Level) => void = log): TakesSnapshot {
  try {
    const { claims, all: runs, unreadable } = takeClaims();
    if (unreadable.length > 0) {
      const names = unreadable.map((u) => `${u.runId} (${u.error})`).join('; ');
      say(`runs: unreadable run journal(s), the jobs taken at the last poll stay taken: ${names}`, 'warn');
      return { claims, runs, partial: true, unreadable: unreadable.map((u) => u.runId), allUnreadable: false };
    }
    return { claims, runs, partial: false, unreadable: [], allUnreadable: false };
  } catch (e) {
    say(`runs: not read, the jobs taken at the last poll stay taken: ${message(e)}`, 'warn');
    return { claims: {}, runs: [], partial: true, unreadable: [], allUnreadable: true };
  }
}
// When a person took job's task, by any key of it (keysOf), or null. Honors every readable active claim, and when run journals are
// partially or wholly unreadable (takes.partial) holds previously taken jobs and affected unmarked jobs.
export const takenOf = (takes: TakesSnapshot, job: Job, jobs: Job[]): string | null => {
  const matched = keysOf(job, jobs)
    .flatMap((k) => (Object.hasOwn(takes.claims, k) ? [(takes.claims[k] as { at: string }).at] : []))
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
  if (matched !== undefined) return matched;
  if (takes.partial) {
    if (job.takenAt !== undefined && job.released === undefined) return job.takenAt;
    if (takes.allUnreadable || takes.unreadable.includes(claimRun(job.job))) return job.started;
  }
  return null;
};
// A status's session link: an object whose id and open are non-empty strings, else null.
export const linkOf = (session: unknown): SessionLink | null => {
  const l = session as Partial<SessionLink> | null | undefined;
  return l && typeof l === 'object' && typeof l.id === 'string' && l.id && typeof l.open === 'string' && l.open ? { id: l.id, open: l.open } : null;
};
export const jobAt = (job: Job) => `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
// Whether job's take is recorded taken, its worker's exit confirmed (stopForTake), by the take runs the poll read.
export const takenStopped = (takes: TakesSnapshot, job: Job, jobs: Job[]) => keysOf(job, jobs).some((k) => Object.hasOwn(takes.claims, k) && takes.runs.some((r) => r.runId === takes.claims[k]!.runId && r.claim.state === 'taken'));
// How long `take` and `stop` wait for another caller's stop of the same take: a plain stop takes up to 25 seconds.
export const TAKE_STOP_WAIT = 60_000;
// One handback at a time, from its check of the takes through its git and release, so neither another handback nor a cancel releases the
// take, and a take follows, while this one pushes or resets its worktree. Held through git, which the journal lock never is.
export const HANDBACK_LOCK = join(DIR, 'handback.lock');
// Stops the worker of job for its take of generation, and records the claim taken once its exit is confirmed: the stop returned with
// no container kept running or unread, and its status reads no worker that runs or waits, or its provider no longer knows the job.
// Under the take run's stop.lock, waited for up to wait ms, so `take`, a poll and `stop` never stop one take's worker at once; inside it
// a claim already taken is not stopped again, as its worktree may be the owner's by now, and one no longer active at generation throws.
// Throws while the worker may still run. Returns the status it read, if any.
export function stopForTake(job: Job, generation: number, wait = TAKE_STOP_WAIT): Status | undefined {
  const run = claimRun(job.job);
  return withLock(join(runsRoot(), run, 'stop.lock'), () => {
    const { claim } = reduceRun(run, readJournal(run).events);
    if (!claim.active || claim.generation !== generation) throw new Error(`runs/${run}: the take of generation ${generation} is no longer active`);
    if (claim.state === 'taken') return undefined;
    return stopTaking(job, run, generation);
  }, wait);
}
function stopTaking(job: Job, run: string, generation: number): Status | undefined {
  let s: Status | undefined;
  try {
    const out = provider(job.sessionProvider, 'stop', job.job) as { containers?: { kept?: unknown } };
    const kept = out.containers?.kept;
    if (Array.isArray(kept) && kept.length) throw new Error(`worker ${job.job} stopped, its containers not: ${kept.map(String).join('; ')}`);
    s = provider(job.sessionProvider, 'status', job.job) as Status;
    if (s.status === 'running' || s.status === 'needs-you') throw new Error(`worker ${job.job} still ${s.status} after its stop`);
  } catch (e) { if (!missingJob(e)) throw e; }
  appendEvent(run, { event: 'claim.taken', generation });
  return s;
}
// A take that ended between taking and taken, as one that crashed or whose stop failed: its worker stopped and its claim taken now, else
// tried again on the next poll, also while another caller stops it (stop.lock, not waited for).
export function finishTake(run: RunState, jobs: Job[]) {
  const job = jobs.find((j) => j.job === run.jobId);
  if (!job) {
    appendEvent(run.runId, { event: 'claim.taken', generation: run.claim.generation });
    log(`runs/${run.runId}: taken, its job ${run.jobId ?? '(none)'} has left jobs.json`);
    return;
  }
  try {
    stopForTake(job, run.claim.generation, 0);
    log(`${jobAt(job)}: worker ${job.job} stopped for its take, taken`);
  } catch (e) { log(`${jobAt(job)}: worker ${job.job} not stopped for its take, tried again next poll: ${message(e)}`, 'warn'); }
}
// The released claim of job's own take run (runs/<job>.take, which take and handback write) the poll read, else undefined.
export const releaseOf = (takes: TakesSnapshot, job: Job) => {
  const claim = takes.runs.find((r) => r.runId === claimRun(job.job))?.claim;
  return claim && !claim.active && claim.acquiredAt !== null && claim.releasedAt !== null ? (claim as typeof claim & { acquiredAt: string; releasedAt: string }) : undefined;
};
// Whether a take stopped job's worker and no poll went on from its handback since: there is no worker left to stop.
export const stoppedByTake = (takes: Pick<TakesSnapshot, 'runs'>, job: Job) => {
  const claim = takes.runs.find((r) => r.runId === claimRun(job.job))?.claim;
  return claim?.state === 'taken' && (claim.active || (claim.releasedAt !== null && !(Date.parse(claim.releasedAt) <= Date.parse(job.released ?? ''))));
};
// Whether the take that marked job stopped another job of its task, as a parallel branch's of its flow run: job's own worker ran on.
export const takenBeside = (takes: Pick<TakesSnapshot, 'runs'>, job: Job) => job.takenAt !== undefined && takes.runs.some((r) => r.jobId !== job.job && r.claim.acquiredAt === job.takenAt);
// Marks job for the take at (null: none): a new take sets takenAt and clears the last release and its stage, and a follow-up the
// machine's limits paused is paused no more once its take is recorded taken (stopped, or a release of a taken claim), as the take
// stopped its worker. The end of a
// take is marked once (released), with the stage its release names, which ends its owner wait; so is a take of the job's run that
// was taken and released between two polls, which no poll saw taken. beside: the take was another job's (takenBeside), so job's worker has
// nothing to continue from. True when job changed.
export function markTaken(job: Job, take: string | null, stopped: boolean, now: number, release: ReturnType<typeof releaseOf>, beside: boolean): boolean {
  let changed = false;
  if (take !== null && (job.takenAt !== take || job.released !== undefined)) { job.takenAt = take; delete job.released; delete job.stage; changed = true; }
  if (stopped && job.paused) { delete job.paused; endWaits(job, now, 'unwatched'); changed = true; }
  if (take === null && (isTaken(job) || (release !== undefined && !(Date.parse(release.releasedAt) <= Date.parse(job.released ?? ''))))) {
    if (release !== undefined) job.takenAt = release.acquiredAt;
    job.released = new Date(now).toISOString();
    // A flow run's step job continues its step's worker at any stage: its run goes on at that step.
    if (job.flow && beside) delete job.stage;
    else if (job.flow) job.stage = 'build';
    else if (release?.stage) job.stage = release.stage;
    else delete job.stage;
    if (release?.state === 'taken' && job.paused) { delete job.paused; endWaits(job, now, 'unwatched'); }
    endWaits(job, now, 'owner');
    changed = true;
  }
  return changed;
}
// Whether a person's take holds pull request n of repo, whose head is branch: a job of it taken now, or a key of it claimed in an open run journal
// (poll.takes), also once its job ended (a take during the poll that ended it).
const prJobs = (poll: Pick<Poll, 'jobs'>, repo: string, n: number, branch: string) => poll.jobs.filter((j) => sameRepo(j.repo, repo) && (j.pr === undefined ? j.branch === branch : j.pr === n));
// The task keys of pull request n of repo, whose head is branch: its own and those of its jobs.
export const prKeys = (poll: Pick<Poll, 'jobs'>, repo: string, n: number, branch: string) => [`${repo.toLowerCase()}#${n}`, ...prJobs(poll, repo, n, branch).flatMap((j) => keysOf(j, poll.jobs))];
export function prTaken(poll: Pick<Poll, 'jobs' | 'takes'>, repo: string, n: number, branch: string): boolean {
  const mine = prJobs(poll, repo, n, branch);
  const keys = prKeys(poll, repo, n, branch);
  if (mine.some((j) => !j.handled && isTaken(j))) return true;
  if (keys.some((k) => Object.hasOwn(poll.takes.claims, k))) return true;
  return takeUnread(poll, mine);
}
const takeUnread = ({ takes }: Pick<Poll, 'takes'>, mine: Job[]) => takes.partial && mine.length > 0 && (takes.allUnreadable || mine.some((j) => takes.unreadable.includes(claimRun(j.job))));
// The open takes of the jobs of pull request n of repo, which merged or closed; null while they cannot end: a run journal of them is
// unreadable, or a take has not confirmed its worker's stop (finishTake tries it again each poll).
export function closedTakes(poll: Pick<Poll, 'jobs' | 'takes'>, repo: string, n: number, branch: string): RunState[] | null {
  const mine = prJobs(poll, repo, n, branch);
  const runs = poll.takes.runs.filter((r) => r.status === 'open' && r.claim.active && mine.some((j) => j.job === r.jobId));
  return takeUnread(poll, mine) || runs.some((r) => r.claim.state === 'taking') ? null : runs;
}
// Releases the take run of a job whose pull request merged or closed, and forgets it for the rest of the poll. Throws where the take
// changed since the poll read it.
export function releaseClosed({ takes }: Pick<Poll, 'takes'>, run: RunState) {
  releaseClaim(run.runId, { holder: 'watcher', generation: run.claim.generation, reason: 'closed' });
  takes.runs = takes.runs.filter((r) => r !== run);
  for (const k of effectiveClaimKeys(run)) if (takes.claims[k]?.runId === run.runId) delete takes.claims[k];
}
