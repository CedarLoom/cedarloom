// The records of a merged or closed pull request: its task event, its issue, its reverts and the fixes after it.
import { join } from 'node:path';
import { BRANCH } from '@cedarloom/config/policy';
import type { CiRun, ComparedFile } from '@cedarloom/contracts/tracker';
import type { RunState } from '@cedarloom/flow/journal';
import { hookFreeGit } from '@cedarloom/shared/git';
import { sameRepo } from '@cedarloom/shared/repository';
import type { BotThread, Event } from '@cedarloom/shared/task-record';
import { branchKey, cleaned, type Cleaned, DIR, HOUR, type Job, key, labelsOf, log, message, missingJob, note, type Poll, readJson, record, repositoryOf, task, TASKS, writeJobs, writeJson } from '../common.mts';
import { closeOutside, labelEvents, prOf, texts } from '../ends.mts';
import { comparedSince } from '../merge/review-gate.mts';
import { isFlowRun, stackParent } from '../runs/facts.mts';
import { ended, endWaits, provider } from '../starts.mts';
import { botThreads, closing, FIX_DAYS, fixesAfter, read as readTasks, REVERT_DAYS, reverts } from '../tasks.mts';
import { flowRunsOf, runsOf } from './flow-runs.mts';
import { isOwnAuthor, type Pr } from './pull-request.mts';
import { prTaken } from './takes.mts';

// The reverted events (tasks.mts reverts) of repo's tasks merged in the last REVERT_DAYS days that tasks.jsonl does not mark reverted yet,
// and the fixed-after events (tasks.mts fixesAfter) of those merged in the last FIX_DAYS days it does not mark fixed yet, appended: the
// default branch base is fetched into the clone and its commits since the oldest such merge read, only while one waits.
export function pollAfterMerge(repo: string, clone: () => string, base: string) {
  if (!BRANCH.test(base)) return;
  const events = readTasks(TASKS).filter((e) => sameRepo(e.repo, repo));
  const waiting = (event: 'reverted' | 'fixed-after', days: number) => {
    const since = new Date(Date.now() - days * 24 * HOUR).toISOString();
    const marked = new Set(events.flatMap((e) => (e.event === event ? [e.merge] : [])));
    return events.filter((e): e is Extract<Event, { event: 'closed' }> & { mergeCommit: string } => e.event === 'closed' && e.state === 'merged' && typeof e.mergeCommit === 'string' && e.at >= since && !marked.has(e.mergeCommit));
  };
  const merged = waiting('reverted', REVERT_DAYS);
  const unfixed = waiting('fixed-after', FIX_DAYS);
  if (!merged.length && !unfixed.length) return;
  const git = hookFreeGit(clone());
  git('fetch', '--quiet', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`);
  const oldest = [...merged, ...unfixed].map((e) => e.at).sort()[0]!;
  const commits = git('log', '-z', '--format=%H%x1f%cI%x1f%s%x1f%b', `--since=${oldest}`, `refs/remotes/origin/${base}`).split('\0').filter(Boolean).map((c) => {
    const [oid = '', at = '', subject = '', body = ''] = c.split('\x1f');
    return { oid: oid.trim(), at, subject, body };
  });
  // A merge commit missing from the clone has no subject to match; its `This reverts commit` line still counts.
  const subject = (oid: string) => { try { return git('log', '-1', '--format=%s', oid).trim(); } catch { return ''; } };
  for (const e of reverts(merged.map((closed) => ({ closed, subject: subject(closed.mergeCommit) })), commits)) {
    record(e, `${repo}#${e.pr}`);
    log(`${repo}#${e.pr}: reverted by ${e.commit.slice(0, 7)}`);
  }
  if (!unfixed.length) return;
  // Each first-parent commit with the files it changed against its first parent, newest first; a day before the oldest merge, as a squash
  // merge's commit time may come a little before GitHub's merge time. Without -z git quotes a file name holding a control character, so
  // no name can hold the record mark or a line break; the quotes go, so a lockfile's name still ends its path. A rename lists both names.
  const from = new Date(Date.parse(oldest) - 24 * HOUR).toISOString();
  const changed = git('log', '--first-parent', '--diff-merges=first-parent', '--no-renames', '--name-only', '--format=%x1e%H%x1f%cI', `--since=${from}`, `refs/remotes/origin/${base}`).split('\x1e').filter(Boolean).map((c) => {
    const [head = '', ...files] = c.split('\n');
    const [oid = '', at = ''] = head.split('\x1f');
    return { oid, at, files: files.filter(Boolean).map((f) => (f.startsWith('"') ? f.slice(1, -1) : f)) };
  });
  for (const e of fixesAfter(unfixed, changed)) {
    record(e, `${repo}#${e.pr}`);
    log(`${repo}#${e.pr}: changed again within ${FIX_DAYS} days of its merge by ${e.commit.slice(0, 7)}`);
  }
}
// The closed event of pull request n of repo (tasks.mts closing): its times, the Actions runs of its commits on its branch, its texts and
// its label events.
function closeTask(repo: string, n: number, issue: number | null): Event {
  const pr = repositoryOf(repo).pullRequest(repo, n);
  const oids = new Set(repositoryOf(repo).pullRequestCommits(repo, n));
  // Runs that cannot be read (a token without Actions access, Actions off) leave the task without CI rounds, logged.
  let runs: CiRun[] = [];
  if (BRANCH.test(pr.headRefName)) {
    try { runs = repositoryOf(repo).branchRuns(repo, pr.headRefName).filter((r) => oids.has(r.headSha)); } catch (e) {
      log(`${repo}#${n}: runs not read, its task has no CI rounds: ${message(e)}`, 'warn');
    }
  }
  // A merged one's review bot threads, each commit compared once (comparedSince). Unread (logged), the event has none.
  let bots: BotThread[] | undefined;
  if (pr.mergedAt) {
    try {
      const compared = new Map<string, ComparedFile[] | null>();
      const files = (commit: string) => (compared.has(commit) ? compared.get(commit)! : compared.set(commit, comparedSince(repo, commit, pr.headRefOid)).get(commit)!);
      bots = botThreads(repositoryOf(repo).reviewComments(repo, n, true), pr.headRefOid, files);
    } catch (e) { log(`${repo}#${n}: review bot threads not read: ${message(e)}`, 'warn'); }
  }
  return closing({ repo, issue, pr: n, state: pr.mergedAt ? 'merged' : 'closed', mergeCommit: pr.mergedAt ? pr.mergeCommit : null, opened: pr.createdAt, at: pr.mergedAt ?? pr.closedAt ?? '', runs, texts: texts(repo, n), labels: labelEvents(repo, n), needsHuman: labelsOf(repo).needsHuman, ...(bots ? { bots } : {}) });
}
// Merged or closed: each job of a pull request of repo that prs (its open ones) no longer lists is stopped if it runs or waits and
// goes through the provider's cleanup (worktree, job folder, containers), and its review request is forgotten. A build worker and a
// job that waits after its usage limit get their pull request by their branch first (prOf).
// The provider refuses a worktree with work only this machine holds: the job stays, logged, for the next poll and the daily cleanup,
// which salvages that work daysKept days after the close. A job it drops leaves jobs.json at once, so a worker without a sandbox among
// them is recorded (common.mts UNSANDBOXED) before this poll reads any owner gate approval.
export function retireClosed(repo: string, prs: Pick<Pr, 'number' | 'headRefName' | 'isCrossRepository'>[], poll: Poll) {
  const ofRepo = (j: Job) => sameRepo(j.repo, repo);
  const drop = (job: Job) => { poll.jobs.splice(poll.jobs.indexOf(job), 1); writeJobs(poll.jobs); };
  const open = new Set(prs.map((pr) => pr.number));
  // A fork's pull request on the same branch name is not the worker's.
  const heads = new Set(prs.filter((pr) => !pr.isCrossRepository).map((pr) => pr.headRefName));
  for (const at of poll.reviewsAsked.keys()) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) poll.reviewsAsked.delete(at);
  for (const kept of [poll.enqueued, poll.stale, poll.left, poll.stopped]) for (const at of kept?.keys() ?? []) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) kept?.delete(at);
  // A worker that ended was linked at its end; one that runs or waits only here, while no open pull request has its branch.
  const linked = new Set<Job>();
  for (const job of poll.jobs.filter((j) => ofRepo(j) && !j.handled && j.limited && j.pr === undefined && !heads.has(j.branch))) {
    try { if (prOf(job)) linked.add(job); } catch (e) { note(poll, `${repo} ${job.branch} worker ${job.job}`, `pull request not read: ${message(e)}`, 'warn'); }
  }
  for (const job of poll.jobs.filter((j): j is Job & { pr: number } => j.pr !== undefined && ofRepo(j) && !open.has(j.pr))) {
    // A person took it: no stop, closed event or cleanup until its handback.
    if (prTaken(poll, repo, job.pr, job.branch)) continue;
    try {
      const { state } = repositoryOf(repo).pullRequest(repo, job.pr);
      if (state === 'OPEN') continue;
      // The task's events first, so its jobs leave jobs.json only once they are written; a failed read or write keeps them for the next poll.
      const same = poll.jobs.filter((j) => ofRepo(j) && j.pr === job.pr);
      if (!same.some((j) => j.closed)) {
        // An outside tracker's issue is no issue of the repository: its task is the pull request's alone.
        task(closeTask(repo, job.pr, same.find((j) => j.issue !== undefined && j.tracker === undefined)?.issue ?? flowRunsOf(poll, repo, { number: job.pr, headRefName: job.branch }).findLast((r) => r.issue !== null && r.tracker === null)?.issue ?? null));
        for (const j of same) j.closed = true;
      }
      // A worker linked above still holds its branch's slot; a stopped worker frees its slots for the starts later in this poll. A handled
      // job holds none: a running follow-up on the same pull request holds that key.
      const taken = job.handled ? [] : [key(repo, job.pr), ...(linked.has(job) ? [branchKey(repo, job.branch)] : [])].filter((k) => poll.running.has(k));
      if (taken.length) { provider(job.sessionProvider, 'stop', job.job); delete job.paused; endWaits(job, Date.now()); for (const k of taken) poll.running.delete(k); }
      // One merged closes an outside tracker's issue, which no closing reference of the repository reaches.
      if (state === 'MERGED' && job.tracker !== undefined) closeOutside(job, repositoryOf(repo).webUrl(repo, { kind: 'pullRequest', number: job.pr }));
      ended(job, job.handled ? null : 'stopped', { status: 'stopped', result: null, reason: `its pull request ${state.toLowerCase()} while it ran` }, true);
      const out = provider(job.sessionProvider, 'cleanup', job.job) as Cleaned;
      if (out.removed) drop(job);
      note(poll, `${repo}#${job.pr} worker ${job.job}`, `${state.toLowerCase()}, ${cleaned(out)}`);
    } catch (e) {
      if (job.handled && job.count === undefined && missingJob(e)) {
        drop(job);
        note(poll, `${repo}#${job.pr} worker ${job.job}`, 'state gone, removed from jobs.json');
      } else {
        note(poll, `${repo}#${job.pr} worker ${job.job}`, `cleanup failed: ${message(e)}`, 'warn');
      }
    }
  }
  // A flow run's pull request that merged or closed: one that no job holds gets its closed event, as a job's does above, tasks.jsonl,
  // read only while one is due that this process has not seen recorded (closedSeen), saying which got it, unless it closed before
  // watch.logDays: retention (cleanup.mts retain) dropped its task's events, and would drop a new one again. A merged one closes the
  // run's outside tracker's issue (closeOutside), once per run (OUTSIDE_CLOSED, so a restart closes no reopened issue again), also
  // where a follow-up job holds it; one closed unmerged is read again, as it may be reopened and merged.
  const held = new Set(poll.jobs.filter(ofRepo).flatMap((j) => (j.pr === undefined ? [] : [j.pr])));
  const seen = (n: number) => `${repo}#${n}`.toLowerCase();
  const event = (r: RunState) => !held.has(r.pr!) && !closedSeen.has(seen(r.pr!));
  // An unreadable list closes no outside issue, as one it lost could be closed again.
  let settled: Set<string> | null = null;
  try {
    const list = readJson<unknown>(OUTSIDE_CLOSED, []);
    if (!Array.isArray(list) || !list.every((x) => typeof x === 'string')) throw new Error('not a list of run IDs');
    settled = new Set(list);
  } catch (e) { note(poll, `${repo} flow run outside issues`, `none closed: ${OUTSIDE_CLOSED} not read: ${message(e)}`, 'warn'); }
  // A stacked part's issue too: GitHub's closing keyword may not reach a pull request that was opened on another part's branch.
  const outside = (r: RunState) => settled !== null && (r.tracker !== null || stackParent(r) !== null) && r.issue !== null && !settled.has(r.runId);
  const due = runsOf(poll).filter((r) => isFlowRun(r.runId) && sameRepo(r.repo, repo) && r.pr !== null && !open.has(r.pr) && (event(r) || outside(r)));
  if (!due.length) return;
  if (due.some(event)) {
    try {
      for (const e of readTasks(TASKS)) if (e.event === 'closed' && sameRepo(e.repo, repo) && e.pr !== null) closedSeen.add(seen(e.pr));
    } catch (e) { return note(poll, `${repo} flow run pull requests`, `closed events not read: ${message(e)}`, 'warn'); }
  }
  for (const r of due) {
    const n = r.pr!;
    if (!event(r) && !outside(r)) continue;
    try {
      const { state, closedAt, mergedAt } = repositoryOf(repo).pullRequest(repo, n);
      if (state === 'OPEN') continue;
      if (outside(r) && state === 'MERGED') {
        closeOutside({ tracker: r.tracker ?? repo, issue: r.issue! }, repositoryOf(repo).webUrl(repo, { kind: 'pullRequest', number: n }));
        settled!.add(r.runId);
        // Only the runs still kept stay listed.
        const kept = new Set(runsOf(poll).map((x) => x.runId));
        writeJson(OUTSIDE_CLOSED, [...settled!].filter((id) => kept.has(id)));
      }
      if (!event(r)) continue;
      const at = Date.parse(mergedAt ?? closedAt ?? '');
      if (at < Date.now() - poll.cfg.watch.logDays * 24 * HOUR) { closedSeen.add(seen(n)); continue; }
      task(closeTask(repo, n, r.tracker === null ? r.issue : null));
      closedSeen.add(seen(n));
      note(poll, `${repo}#${n} flow run ${r.runId}`, 'closed event recorded');
    } catch (e) { note(poll, `${repo}#${n} flow run ${r.runId}`, `closed event or outside close not recorded: ${message(e)}`, 'warn'); }
  }
}
// The pull requests, `owner/repo#n` in lower case, whose closed event this process read in tasks.jsonl or recorded.
const closedSeen = new Set<string>();
// The flow runs whose outside tracker's issue the watcher settled after their pull request merged or closed.
const OUTSIDE_CLOSED = join(DIR, 'outside-closed.json');
// The fallback for the brief's `Closes` line, so the merge closes issue: open pull request n of repo, by the watcher's login (self) or
// its configured GitHub App's bot (appBot), gets `Closes <repo>#<issue>` appended to its body when GitHub links no closing reference to
// that issue. Another author's text stays as it is. The log line, or null when nothing changed.
export function closeLine(repo: string, n: number, issue: number, self: string, appBot?: string | null): string | null {
  const pr = repositoryOf(repo).pullRequest(repo, n);
  if (pr.state !== 'OPEN' || !isOwnAuthor(pr.author?.login, self, appBot) || repositoryOf(repo).closingIssues(repo, n).some((i) => i.number === issue && sameRepo(i.repo, repo))) return null;
  repositoryOf(repo).editPullRequestBody(repo, n, `${pr.body.trimEnd()}\n\nCloses ${repo}#${issue}\n`);
  return `no closing reference to #${issue}, Closes ${repo}#${issue} added to the body`;
}
