// The records of a pull request: its task event while it is open and once it merged or closed, its issue, its reverts and the fixes after it.
import { join } from 'node:path';
import { checkStates } from '@cedarloom/config/merge';
import { BRANCH } from '@cedarloom/config/policy';
import type { CiRun, ComparedFile } from '@cedarloom/contracts/tracker';
import type { RunState } from '@cedarloom/flow/journal';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { hookFreeGit } from '@cedarloom/shared/git';
import { sameRepo } from '@cedarloom/shared/repository';
import type { BotThread, Event } from '@cedarloom/shared/task-record';
import { cleaned, type Cleaned, DIR, edited, HOUR, isTaken, type Job, key, labelsOf, log, message, missingJob, note, type Poll, readJson, record, repositoryOf, task, TASKS, writeJobs, writeJson } from '../common.mts';
import { isCode } from '../footprint.mts';
import { hostPause } from '../host-pause.mts';
import { closeOutside, labelEvents, texts } from '../ends.mts';
import { comparedSince } from '../merge/review-gate.mts';
import { isFlowRun, issuesElsewhere, stackParent } from '../runs/facts.mts';
import { ended, endWaits, provider } from '../starts.mts';
import { refusal } from '../starts/lost-runner.mts';
import { botThreads, closing, FIX_DAYS, fixesAfter, fixTitle, read as readTasks, REVERT_DAYS, reverts, stillOpen, titleOf } from '../tasks.mts';
import { flowRunsOf, runsOf } from './flow-runs.mts';
import type { Pr } from './pull-request.mts';
import { closedTakes, releaseClosed } from './takes.mts';

// How many of the lines commit changed or removed in file, against its first parent, each commit wrote: blame names them, along first parents,
// so a merge commit stands for its branch. Lines written before since count for the last commit before it. Lines commit only added
// replace none. Kept for the process, as each read of the branch asks again while a merge waits for its fix.
const replacedBy = new Map<string, ReadonlyMap<string, number>>();
function replaced(git: (...args: string[]) => string, commit: string, file: string, since: string): ReadonlyMap<string, number> {
  const known = replacedBy.get(`${commit} ${file}`);
  if (known) return known;
  const diff = git('--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--unified=0', `${commit}^1`, commit, '--', file);
  const ranges = [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+/gm)].flatMap(([, line, count = '1']) => (count === '0' ? [] : ['-L', `${line},+${count}`]));
  const blamed = ranges.length ? git('blame', '--no-textconv', '--ignore-revs-file=', '--porcelain', '--first-parent', `--since=${since}`, ...ranges, `${commit}^1`, '--', file) : '';
  const found = new Map<string, number>();
  for (const [, by] of blamed.matchAll(/^([0-9a-f]{40,64}) \d+ \d+/gm)) found.set(by!, (found.get(by!) ?? 0) + 1);
  replacedBy.set(`${commit} ${file}`, found);
  return found;
}
// The reverted events (tasks.mts reverts) of repo's tasks merged in the last REVERT_DAYS days that tasks.jsonl does not mark reverted yet,
// and the fixed-after events (tasks.mts fixesAfter) of those it does not mark fixed yet, appended: a fix within FIX_DAYS of its merge is
// still found where the watcher was off for the days after it. A mark without a share, which one changed line was enough for, is counted
// again, however old its merge, and goes. The default branch base is fetched into the clone and its commits since the oldest such merge
// read, only while one waits.
export function pollAfterMerge(repo: string, clone: () => string, base: string) {
  if (!BRANCH.test(base)) return;
  const events = readTasks(TASKS).filter((e) => sameRepo(e.repo, repo));
  const unshared = (e: Event): e is Extract<Event, { event: 'fixed-after' }> => e.event === 'fixed-after' && typeof e.share !== 'number';
  const again = new Set(events.flatMap((e) => (unshared(e) ? [e.merge] : [])));
  const since = new Date(Date.now() - REVERT_DAYS * 24 * HOUR).toISOString();
  const waiting = (event: 'reverted' | 'fixed-after') => {
    const marked = new Set(events.flatMap((e) => (e.event === event && !unshared(e) ? [e.merge] : [])));
    return events.filter((e): e is Extract<Event, { event: 'closed' }> & { mergeCommit: string } => e.event === 'closed' && e.state === 'merged' && typeof e.mergeCommit === 'string' && (e.at >= since || (event === 'fixed-after' && again.has(e.mergeCommit))) && !marked.has(e.mergeCommit));
  };
  const merged = waiting('reverted');
  const unfixed = waiting('fixed-after');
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
  // Each first-parent commit with the code files it changed against its first parent and the lines it replaced in each, newest first; a day
  // before the oldest merge, as a squash merge's commit time may come a little before GitHub's merge time. Without -z git quotes a file
  // name holding a control character, so no name can hold the record mark, a tab or a line break; the quotes go, so a test's name still
  // ends its path, and such a file matches no change. A rename lists both names.
  const from = new Date(Date.parse(oldest) - 24 * HOUR).toISOString();
  const changed = git('-c', 'core.quotePath=false', 'log', '--first-parent', '--diff-merges=first-parent', '--no-ext-diff', '--no-textconv', '--no-renames', '--numstat', '--format=%x1e%H%x1f%cI%x1f%s%x1f%b%x1f', `--since=${from}`, `refs/remotes/origin/${base}`).split('\x1e').filter(Boolean).map((c) => {
    const [oid = '', at = '', subject = '', body = '', files = ''] = c.split('\x1f');
    return { oid, at, title: titleOf(subject, body), files: new Map(files.split('\n').filter(Boolean).flatMap((row) => {
      const [, removed, name = ''] = row.split('\t');
      const file = name.startsWith('"') ? name.slice(1, -1) : name;
      return isCode(file) ? [[file, Number(removed) || 0] as const] : [];
    })) };
  });
  const recent = git('log', '-z', '--first-parent', '-100', '--format=%s%x1f%b', `refs/remotes/origin/${base}`).split('\0').filter(Boolean).map((c) => {
    const [subject = '', body = ''] = c.split('\x1f');
    return titleOf(subject, body);
  });
  for (const e of fixesAfter(unfixed, changed, (oid, file) => replaced(git, oid, file, from), fixTitle(recent))) {
    record(e, `${repo}#${e.pr}`);
    log(`${repo}#${e.pr}: fixed within ${FIX_DAYS} days of its merge by ${e.commit.slice(0, 7)}`);
  }
  if (again.size) edited(TASKS, () => writeFileAtomic(TASKS, readTasks(TASKS).filter((e) => !(sameRepo(e.repo, repo) && unshared(e))).map((e) => `${JSON.stringify(e)}\n`).join('')));
}
// What an event of pull request n of repo takes from GitHub (tasks.mts closing, stillOpen): the Actions runs of its commits on its branch,
// its texts and its label events. unread: told why the runs could not be read; it throws, or the event has no CI rounds.
function readsOf(repo: string, n: number, pr: { headRefName: string; createdAt: string }, unread: (e: unknown) => void) {
  const oids = new Set(repositoryOf(repo).pullRequestCommits(repo, n));
  let runs: CiRun[] = [];
  if (BRANCH.test(pr.headRefName)) {
    try { runs = repositoryOf(repo).branchRuns(repo, pr.headRefName).filter((r) => oids.has(r.headSha)); } catch (e) { unread(e); }
  }
  return { opened: pr.createdAt, runs, texts: texts(repo, n), labels: labelEvents(repo, n), needsHuman: labelsOf(repo).needsHuman };
}
// The closed event of pull request n of repo (tasks.mts closing).
function closeTask(repo: string, n: number, issue: number | null): Event {
  const pr = repositoryOf(repo).pullRequest(repo, n);
  // Runs that cannot be read (a token without Actions access, Actions off) leave the task without CI rounds, logged.
  const reads = readsOf(repo, n, pr, (e) => log(`${repo}#${n}: runs not read, its task has no CI rounds: ${message(e)}`, 'warn'));
  // A merged one's review bot threads, each commit compared once (comparedSince). Unread (logged), the event has none.
  let bots: BotThread[] | undefined;
  if (pr.mergedAt) {
    try {
      const compared = new Map<string, ComparedFile[] | null>();
      const files = (commit: string) => (compared.has(commit) ? compared.get(commit)! : compared.set(commit, comparedSince(repo, commit, pr.headRefOid)).get(commit)!);
      bots = botThreads(repositoryOf(repo).reviewComments(repo, n, true), pr.headRefOid, files);
    } catch (e) { log(`${repo}#${n}: review bot threads not read: ${message(e)}`, 'warn'); }
  }
  return closing({ repo, issue, pr: n, state: pr.mergedAt ? 'merged' : 'closed', mergeCommit: pr.mergedAt ? pr.mergeCommit : null, at: pr.mergedAt ?? pr.closedAt ?? '', ...reads, ...(bots ? { bots } : {}) });
}
// The repository's own issue of pull request n, as its flow runs name it. An outside tracker's issue is no issue of the repository: its task
// is the pull request's alone.
const issueOf = (repo: string, n: number, headRefName: string, poll: Poll) => flowRunsOf(poll, repo, { number: n, headRefName }).findLast((r) => r.issue !== null && r.tracker === null)?.issue ?? null;
// Merged or closed: each job of a pull request of repo that prs (its open ones) no longer lists is stopped if it runs or waits and
// goes through the provider's cleanup (worktree, job folder, containers), and its review request is forgotten.
// The provider refuses a worktree with work only this machine holds: the job stays, logged, for the next poll and the daily cleanup,
// which salvages that work daysKept days after the close. A job it kept (cleanupKept) is left to that cleanup and `cedarloom clean`,
// with no read of its pull request. A job it drops leaves jobs.json at once, so a worker without a sandbox among
// them is recorded (common.mts UNSANDBOXED) before this poll reads any owner gate approval.
// A person's take of it ends too: its claim is released and its job handled, with no stop, as the take stopped its worker.
export function retireClosed(repo: string, prs: Pick<Pr, 'number'>[], poll: Poll) {
  const ofRepo = (j: Job) => sameRepo(j.repo, repo);
  const drop = (job: Job) => { poll.jobs.splice(poll.jobs.indexOf(job), 1); writeJobs(poll.jobs); };
  const open = new Set(prs.map((pr) => pr.number));
  for (const at of poll.reviewsAsked.keys()) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) poll.reviewsAsked.delete(at);
  for (const kept of [poll.enqueued, poll.stale, poll.conflicts, poll.left, poll.stopped, poll.fronted]) for (const at of kept?.keys() ?? []) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) kept?.delete(at);
  for (const job of poll.jobs.filter((j): j is Job & { pr: number } => j.pr !== undefined && ofRepo(j) && !open.has(j.pr) && !j.cleanupKept)) {
    try {
      const { state } = repositoryOf(repo).pullRequest(repo, job.pr);
      if (state === 'OPEN') continue;
      const takes = closedTakes(poll, repo, job.pr, job.branch);
      if (takes === null) continue;
      const take = takes.find((r) => r.jobId === job.job);
      // The task's events first, so its jobs leave jobs.json only once they are written; a failed read or write keeps them for the next poll.
      const same = poll.jobs.filter((j) => ofRepo(j) && j.pr === job.pr);
      if (!same.some((j) => j.closed)) {
        const closed = closeTask(repo, job.pr, issueOf(repo, job.pr, job.branch, poll));
        // jobs.json holds closed only after the cleanup below: a watcher that ended before that has written this event already.
        if (!readTasks(TASKS).some((e) => e.event === 'closed' && sameRepo(e.repo, repo) && e.pr === job.pr && e.at === closed.at)) task(closed);
        for (const j of same) j.closed = true;
      }
      // A stopped worker frees its slot for the starts later in this poll. A handled job holds none: a running follow-up on the same pull
      // request holds that key.
      const slot = key(repo, job.pr);
      if (!job.handled && poll.running.has(slot)) { if (!take) provider(job.sessionProvider, 'stop', job.job); delete job.paused; endWaits(job, Date.now()); poll.running.delete(slot); }
      ended(job, job.handled ? null : 'stopped', { status: 'stopped', result: null, reason: `its pull request ${state.toLowerCase()} while it ran` }, true);
      if (take) releaseClosed(poll, take);
      if (isTaken(job)) { job.released = new Date().toISOString(); job.handled = true; writeJobs(poll.jobs); }
      const out = provider(job.sessionProvider, 'cleanup', job.job) as Cleaned;
      if (out.removed) drop(job);
      else job.cleanupKept = true;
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
  // A stacked part's issue too: GitHub's closing keyword may not reach a pull request that was opened on another part's branch. So too the
  // issue of a repository whose issues live on another host.
  const outside = (r: RunState) => settled !== null && (r.tracker !== null || stackParent(r) !== null || issuesElsewhere(repo)) && r.issue !== null && !settled.has(r.runId);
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
        closeOutside(r.tracker ?? repo, r.issue!, repositoryOf(repo).webUrl(repo, { kind: 'pullRequest', number: n }));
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
// What each open pull request, `owner/repo#n` in lower case, showed as this process last read it for its open event.
const openSeen = new Map<string, string>();
// The open events (tasks.mts stillOpen) of prs, repo's open pull requests: one for each of a task of tasks.jsonl whose CI rounds, reviews,
// questions or labels changed since its last one. GitHub is asked only once the listed pull request changed or its checks all ended.
export function recordOpen(repo: string, prs: Pr[], poll: Poll) {
  const home = `${repo}#`.toLowerCase();
  const open = new Set(prs.map((pr) => `${home}${pr.number}`));
  for (const at of openSeen.keys()) if (at.startsWith(home) && !open.has(at)) openSeen.delete(at);
  const pending = (pr: Pr) => checkStates(pr.checks).some((c) => c.state === 'pending');
  const state = (pr: Pr) => JSON.stringify([pr.headRefOid, pr.updatedAt, pr.checks.length, pending(pr)]);
  const due = prs.filter((pr) => openSeen.get(`${home}${pr.number}`) !== state(pr));
  if (!due.length) return;
  const events = readTasks(TASKS).filter((e) => sameRepo(e.repo, repo));
  for (const pr of due) {
    if (hostPause(repo)) return;
    poll.beat?.();
    const n = pr.number;
    try {
      const issue = issueOf(repo, n, pr.headRefName, poll);
      // One that no task names yet is read once a claim or a worker's end does.
      if (!events.some((e) => e.pr === n || (issue !== null && e.issue === issue))) continue;
      // Runs the host refuses to show leave the task without CI rounds; after another failure the next poll reads them.
      const reads = readsOf(repo, n, pr, (e) => { if (!refusal(e)) throw e; });
      const event = stillOpen({ repo, issue, pr: n, at: new Date().toISOString(), ...reads });
      const last = events.findLast((e) => e.event === 'open' && e.pr === n);
      if (JSON.stringify({ ...last, at: '' }) !== JSON.stringify({ ...event, at: '' })) task(event);
      // A run can end a moment after its last check: its round is read by the next poll.
      if (pending(pr) || reads.runs.every((r) => r.headSha !== pr.headRefOid || r.status === 'completed')) openSeen.set(`${home}${n}`, state(pr));
    } catch (e) { note(poll, `${repo}#${n} CI and review times`, `not read, its task shows the earlier ones: ${message(e)}`, 'warn'); }
  }
}
