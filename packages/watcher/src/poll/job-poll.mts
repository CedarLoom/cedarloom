// The poll of the watcher's jobs: each job's status, its limits and what holds its slot, then its end.
import { isAbsolute } from 'node:path';
import { notice } from '@cedarloom/contracts/notify';
import type { Status } from '@cedarloom/contracts/session';
import { HOSTS } from '@cedarloom/hosts/registry';
import { workerTools } from '@cedarloom/providers/session/registry';
import { escaped } from '@cedarloom/shared/child';
import { freeLimit } from '@cedarloom/shared/free-loop';
import { hookFreeGit } from '@cedarloom/shared/git';
import { measure as usageOf, meterLine, type Metrics } from '@cedarloom/shared/metrics';
import { parseQuestion, QUESTION } from '@cedarloom/shared/question';
import { loginAt } from '../branch-rules.mts';
import { applied, capOf, overrides } from '../caps.mts';
import { isTaken, COMMIT, homeOf, type Job, labelsOf, live, log, message, missingJob, ownerLift, pending, syncCancelled, writeJobs } from '../common.mts';
import { labelTimes, limitEnd, setAside, stalled, texts, wait } from '../ends.mts';
import { linkOf } from '../records/takes.mts';
import { ciWaited, ended, endWaits, GONE, provider, providerBeside, spent, timesOf } from '../starts.mts';
import { counted, countJob } from '../starts/follow-up.mts';
import { madeIn } from '../starts/made-commits.mts';
import { stepClosed } from '../runs/taken-steps.mts';
import { lacksRights } from '../token-rights.mts';
import { labelComment } from '../watch.mts';
import { cappedStep, endStep, isCappedStep, isIssueStep, issueStep } from './flow-job-ends.mts';
import { endOutOfTime, endPull } from './job-ends.mts';
import { gone, hold, inFlow, type JobsPoll, onPull, outcomeOf, pastWaits, polledStatus, type PullJob, REGENERATE_MINUTES, regenerates, takeLanded } from './jobs.mts';
const { result: RESULT, meter: METER, writeMeter } = workerTools;

// Whether the job is not read this poll: a person has it, or it waits for its usage limit or set aside.
function unreadJob(p: JobsPoll, job: Job): boolean {
  const { cfg, jobs, wall, aside } = p;
  // A task a person took (`take`) holds its slot, but for a step job whose work closed (stepClosed), and its pull request or branch, its time an owner wait, and the watcher leaves it
  // alone, status unread, until its handback or its pull request's close: no stop, nudge, continue, question, label or end.
  if (isTaken(job)) {
    wait(job, 'owner', Date.now());
    if (stepClosed(p, job) === null) { delete job.slotless; hold(p, job); }
    else job.slotless = true;
    return true;
  }
  // A job handed back at build ends its stopped run with outcome taken and waits to continue its worker (continueLimited), as one
  // stopped at its usage limit does (limitEnd), its wait limit included. A flow run's step worker that waited for its owner (its
  // question, its usage cap) takes the handback as the answer: needs-human goes from its issue.
  if (job.stage === 'build' && !job.limited && !job.stopped && !job.closed) {
    if (job.flow && (job.asked || job.capped !== undefined) && job.issue !== undefined) ownerLift(homeOf(job), job.issue, 'issue');
    ended(job, 'taken', null);
    job.limited = true;
    wait(job, 'limit', Date.now());
    writeJobs(jobs);
  }
  // A job that waits to continue after its usage limit keeps its slots (and a conflict follow-up holds those that share a file with it), so no
  // follow-up or second worker starts on its pull request or branch; it has no time limit while it waits. Past the wait limit it is
  // set aside (setAside): it holds its pull request or branch (aside) but no slot. One that `stop` ended, whose pull request merged
  // or closed, or whose continue failed (stuck) ends below by its status.
  if (job.limited && !job.stopped && !job.closed && !job.stuck) {
    if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, wall, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
    if (job.waitedOut || lacksRights(job.repo, job.tracker)) aside.set(live(job), job);
    else hold(p, job);
    return true;
  }
  // A job set aside holds its pull request or branch but no slot, and is not read until it continues or `stop` ends it. A flow run's
  // step worker that waits for its owner (its question, its usage cap) is read on: its cap and its run's end still reach it below.
  if (job.waitedOut && !job.stopped && !job.closed && !job.stuck && !(job.flow && (job.asked || job.capped !== undefined))) {
    aside.set(live(job), job);
    return true;
  }
  return false;
}
// Whether the job made no progress for so long that it stalled.
function quietJob({ cfg }: JobsPoll, job: Job, now: number): boolean {
  // A read of its progress that fails stalls no worker on this poll; a paused follow-up cannot make progress.
  let quiet = false;
  if (cfg.caps.progress && !job.paused) {
    try { quiet = stalled(job, now); } catch (e) { log(`${job.repo}: worker ${job.job}: progress not read: ${message(e)}`, 'warn'); }
  }
  return quiet;
}
// Whether a session provider's call failed as a process the ended worker left may still run and write its worktree (exit 4,
// docs/providers/session.md#command): the job's end waits for a later poll.
const mayRun = (e: unknown) => (e as { status?: unknown } | undefined)?.status === 4;
// The time a job's status gets while the loop is free: a session provider that hangs, as an extension's may, holds up no other job. Its job counts as not read.
const STATUS_WAIT = 15_000;
// The status calls that run, by job: one that hangs is not asked again beside itself.
const asking = new Map<string, Promise<{ s: Status } | { unread: unknown }>>();
// Reads the status of each job the poll reads (unreadJob), all beside each other.
export async function readStatuses(jobs: Job[]): Promise<NonNullable<JobsPoll['statuses']>> {
  const read = new Map<string, { s: Status } | { unread: unknown }>();
  await Promise.all(jobs.filter((j) => !j.handled && !j.unlisted && !j.limited && !j.waitedOut && !isTaken(j) && (inFlow(j) || onPull(j))).map(async ({ job, sessionProvider }) => {
    const answer = asking.get(job) ?? providerBeside(sessionProvider, 'status', job).then((s) => ({ s: s as Status }), (unread: unknown) => ({ unread })).finally(() => asking.delete(job));
    asking.set(job, answer);
    let off = () => {};
    const limit = new Promise<{ unread: unknown }>((done) => { off = freeLimit(STATUS_WAIT, () => done({ unread: new Error(`its session provider gave no status in ${STATUS_WAIT / 1000} s`) })); });
    read.set(job, await Promise.race([answer, limit]));
    off();
  }));
  return read;
}
// Its status, or why it could not be read.
function readStatus({ dropped, statuses }: JobsPoll, job: Job): { s: Status | undefined; unread: unknown } {
  // Its status; one that cannot be read is decided once its active time is known, below.
  let s: Status | undefined;
  let unread: unknown;
  const read = statuses?.get(job.job);
  try {
    if (read && 'unread' in read) throw read.unread;
    s = read ? read.s : provider(job.sessionProvider, 'status', job.job) as Status;
  } catch (e) {
    // A clean-up removed its job folder: it ends as failed by its usual end below, holds no slot and leaves jobs.json once handled.
    if (gone(e, job.job)) {
      dropped.add(job);
      s = { status: 'failed', result: null, reason: GONE };
    } else unread = e;
  }
  // A limit-stopped interactive worker whose session limitEnd closed reports stopped; when continue later failed (stuck), it ends as failed.
  if (job.stuck && s?.status === 'stopped') s = { ...s, status: 'failed' };
  if (s?.result && typeof s.result === 'object' && s.result.question !== undefined && s.result.question !== null) {
    try { s = { ...s, result: { ...s.result, question: parseQuestion(s.result.question) } }; } catch (e) {
      s = { status: 'failed', ...(s.worktree === undefined ? {} : { worktree: s.worktree }), ...(s.temp === undefined ? {} : { temp: s.temp }), ...(s.session === undefined ? {} : { session: s.session }), result: null, reason: `${RESULT}: ${message(e)}` };
    }
  }
  return { s, unread };
}
// Records the worktree, temporary folder, session and last output its status names. An output from before its run's launch, or its
// start for a job that records none, is an earlier run's in the same worktree.
function noteStatus(job: Job, s: Status | undefined) {
  if (s?.worktree) job.worktree = s.worktree;
  if (typeof s?.temp === 'string' && isAbsolute(s.temp)) job.temp = s.temp;
  const at = Date.parse(s?.lastOutput ?? '');
  if (at >= Date.parse(job.launched ?? job.begun ?? job.started)) job.lastOutput = new Date(at).toISOString();
  const link = linkOf(s?.session);
  if (link) {
    job.session = link;
  } else if (s?.session === null) {
    delete job.session;
  }
}
// Whether the job is a paused follow-up that stays so.
function staysPaused(p: JobsPoll, job: Job, s: Status | undefined, unread: unknown, now: number): boolean {
  const { running, waiting, merging } = p;
  // A follow-up paused past a hard memory threshold stays in its slot without spending active time or stalling until readings recover.
  if (job.paused && !job.stopped) {
    if (s === undefined) throw unread;
    if (s.status === 'running' || s.status === 'needs-you') {
      delete job.ended;
      running.add(live(job));
      if (s.status === 'needs-you') waiting.set(live(job), job);
      if (job.conflict) merging.add(live(job));
      return true;
    }
    delete job.paused;
    endWaits(job, now, 'unwatched');
  }
  return false;
}
// A regenerate job holds its pull request and, where it merges a base in, the conflict follow-ups that share a file with it while it runs, and is stopped past REGENERATE_MINUTES of
// active time. Its end is logged, and its push counted as the follow-up it took the place of; a failed one leaves the cause
// to the next poll's worker, whose brief says why it failed (ranBefore). No task event, label or usage read: it runs no agent.
function regenerateJob({ jobs, running, merging }: JobsPoll, job: PullJob & { regenerate: NonNullable<Job['regenerate']> }, read: Status, now: number) {
  let s = read;
  if (s.status === 'running' && !job.outOfTime && timesOf(job, now).active > REGENERATE_MINUTES) {
    provider(job.sessionProvider, 'stop', job.job);
    job.outOfTime = true;
    writeJobs(jobs);
    s = { status: 'stopped', result: null };
  }
  if (s.status === 'running') {
    running.add(live(job));
    if (job.regenerate.base !== undefined) merging.add(live(job));
    return;
  }
  // Before the count, which can throw: a flow run takes the pushed head as its own (runs/checks-gate.mts followUpOf).
  noteHead(job, s);
  if (s.status === 'done' && !job.closed) counted(job.repo, job.pr, job.regenerate.count, true);
  if (s.status !== 'done') job.regenerate.why = job.outOfTime ? `stopped after ${REGENERATE_MINUTES} active minutes` : s.result?.reason ?? s.reason ?? s.status;
  job.handled = true;
  writeJobs(jobs);
  const merges = job.regenerate.base !== undefined;
  log(`${job.repo}#${job.pr}: ${merges ? 'conflict ' : ''}follow-up: ${s.status === 'done' ? `${s.result?.summary ?? 'regenerated'}, no worker` : `${merges ? 'regenerate' : 'red CI'} job ${job.job} failed: ${job.regenerate.why}`}`);
}
// How long each git call for the meter may take: a slow worktree must not hold up the jobs after it.
const METER_MS = 2000;
// Writes the use of a running worker against caps where its session shows it: an agent with the worker settings, whose hook does
// (worker.mts METER_HOOK), and a worktree that keeps the file out of git, as each start of a built-in session provider does.
function showMeter(job: Job, caps: Metrics) {
  const line = meterLine(job.used ?? {}, caps);
  if (line === null || job.worktree === undefined || !job.agent || !HOSTS[job.agent].workerSettings) return;
  try {
    hookFreeGit(job.worktree, undefined, METER_MS)('check-ignore', '-q', METER);
    writeMeter(job.worktree, line);
  } catch { /* a worker without its meter still has its caps in its brief */ }
}
// Stops the job past its time limit, its usage cap or its progress, and nudges one at its prompt: its status after it, or null when a
// take landed meanwhile.
// A worker that stalled or passed a cap is stopped and ends below as out of time, also when its status or
// its stop fails (both logged), so a hung one never holds slots, ready issues, a pull request or the next time of a run, but for one
// whose processes may still run (mayRun): it is recorded as out of time and unended, and only a stop that succeeds ends it, or the
// removal of its job folder (dropped), which a clean-up does once they are gone. A worker
// that waits for an answer is not stopped, and its wait does not count as active time (activeOf). Once out of time it stays
// ended, so an end that fails part-way is retried as one, whatever its status says.
function withinLimits(p: JobsPoll, job: Job, read: { s: Status | undefined; unread: unknown }, quiet: boolean, now: number): Status | null {
  const { on, caps, jobs, memory, dropped } = p;
  const { unread } = read;
  let { s } = read;
  const owner = capOf(caps, job, jobs);
  const cap = applied(owner, job.caps ?? {}, on);
  // The usage of a job that may still run, read before its active time decides a stop: the CI watch the scan reads becomes ci waits,
  // which active time leaves out. Logged only where a token cap is in force: a read on each poll of an uncapped job would fill the log.
  const usage = !job.stopped && !job.outOfTime && (s === undefined || s.status === 'running' || s.status === 'needs-you') ? spent(job, Object.keys(cap).some((m) => m !== 'minutes') ? log : () => {}) : null;
  if (usage && usage.ci !== null) ciWaited(job, usage.ci);
  // Past its minutes cap (its active time), a worker is stopped as one out of time, also when its status cannot be read.
  const timed = !job.stopped && !job.outOfTime && !job.ended && cap.minutes !== undefined && timesOf(job, now).active > cap.minutes;
  const overdue = quiet || timed || (job.outOfTime && !job.stopped);
  if (s === undefined) {
    if (!overdue) throw unread;
    if (mayRun(unread)) job.unended = true;
    log(`${job.repo}: worker ${job.job}: status not read: ${message(unread)}`, 'warn');
    s = { status: 'running', result: null };
  }
  // An agent that refused the worker's work, as its permission mode for its account, gets no start until the watcher restarts.
  if (s.refused) {
    job.refused = true;
    if (job.agent) {
      if (memory.refused.get(job.agent)?.at !== null) pending.push(notice('agent held', `CedarLoom starts no worker on ${job.agent} until the watcher restarts: ${job.agent} refused a worker's work. Check its permission mode and its account, then run cedarloom stop and cedarloom start.`));
      memory.refused.set(job.agent, { why: escaped(s.reason ?? 'refused its work'), at: null });
    }
  }
  if (usage && Array.isArray(usage.tokens) && Array.isArray(usage.sessions)) job.spent = { tokens: usageOf(usage.tokens).tokens, sessions: usage.sessions };
  // A running worker's usage of each metric switched on, for list; it is capped once one passes its cap in force. Unreadable tokens
  // never do, and keep the last usage read; minutes is its active time. The owner's cap marks only a job it applies to while it runs.
  if (s.status === 'running' && overrides(owner, on)) job.overridden = true;
  if (!overdue && s.status === 'running' && !job.stopped && on.length) {
    const all = usage && Array.isArray(usage.tokens) ? usageOf(usage.tokens) : null;
    job.used = Object.fromEntries(on.flatMap((m) => {
      const n = m === 'minutes' ? timesOf(job, now).active : all ? all[m] : job.used?.[m];
      return n === undefined ? [] : [[m, n]];
    }));
  }
  const passed = timed ? 'minutes' : !overdue && s.status === 'running' && !job.stopped ? on.find((m) => cap[m] !== undefined && job.used?.[m] !== undefined && job.used[m] > cap[m]) : undefined;
  const capped = passed !== undefined;
  // Only once the caps let the worker go on: a stop waits for no meter.
  if (!overdue && !capped && s.status === 'running' && !job.stopped) showMeter(job, cap);
  if (dropped.has(job)) delete job.unended;
  if (job.unended || ((overdue || capped) && (job.outOfTime || s.status === 'running' || (job.flow !== undefined && s.status === 'needs-you')))) {
    if (!job.outOfTime || job.unended) {
      // Its usage read can take a while: a take meanwhile stops the worker itself, and its job does not end out of time.
      if (takeLanded(p, job)) return null;
      let left: unknown;
      delete job.halted;
      try {
        const out = provider(job.sessionProvider, 'stop', job.job) as { containers?: { kept?: unknown[] } };
        delete job.unended;
        // A container the stop kept may still run the worker.
        if (!out.containers?.kept?.length) job.halted = new Date().toISOString();
      } catch (e) {
        if (mayRun(e)) job.unended = true;
        if (job.unended) left = e;
        else log(`${job.repo}: worker ${job.job} not stopped: ${message(e)}`, 'warn');
      }
      // A retried stop keeps what the first one recorded.
      if (!job.outOfTime) {
        job.outOfTime = true;
        if (quiet) job.stalled = true;
        if (passed !== undefined) job.capped = { metric: passed, cap: cap[passed]! };
      }
      writeJobs(jobs);
      if (left) throw left;
    }
    s = { status: 'stopped', result: null };
  }
  // A worker at its prompt without a result file gets its one nudge (docs/providers/session.md#command), here only: no other status
  // read acts. Nudged, it runs again, and its time counts as active.
  if (s.status === 'needs-you' && s.nudge && !job.asked && !job.stopped) {
    // A take meanwhile stopped the worker, which a nudge would run again.
    if (takeLanded(p, job)) return null;
    try {
      if ((provider(job.sessionProvider, 'nudge', job.job) as { nudged?: unknown }).nudged === true) s = { ...s, status: 'running' };
    } catch (e) { log(`${job.repo}: worker ${job.job} not nudged: ${message(e)}`, 'warn'); }
  }
  return s;
}
// Whether the job goes on after its status: it runs, waits for an answer or stopped at its usage limit.
function goesOn(p: JobsPoll, job: Job, s: Status, now: number): boolean {
  const { cfg, jobs, memory, running, waiting, aside } = p;
  // Before the gh calls below, which may fail; jobs.json is written after the loop.
  if (s.status === 'running' || s.status === 'needs-you') delete job.ended;
  // A flow run's step worker the watcher stopped to wait for the owner (its question, its usage cap) keeps that wait until it continues.
  if (!(job.flow && (job.asked || job.capped !== undefined))) polledStatus(job, s.status, now);
  // A worker that waits for its answer past the wait limit is set aside; the follow-up a reply starts continues it (cappedRun).
  if (s.status === 'needs-you' && job.asked && !job.waitedOut && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) {
    setAside(job, jobs, cfg.caps.waits);
    if (job.waitedOut) {
      aside.set(live(job), job);
      return true;
    }
  }
  // Someone answered a waiting worker where it runs: the needs-human its question set goes, as a reply would lift it.
  if (job.asked && job.pr !== undefined && (s.status === 'running' || s.status === 'done')) {
    if (cfg.resumeOnReply) {
      const last = labelTimes(job.repo, job.pr);
      if (labelComment(texts(job.repo, job.pr), loginAt(job.repo, memory), { labelled: last('labeled', labelsOf(job.repo).needsHuman), unlabelled: last('unlabeled', labelsOf(job.repo).needsHuman) }, QUESTION)) {
        ownerLift(job.repo, job.pr, 'pull request');
        log(`${job.repo}#${job.pr}: worker ${job.job} was answered where it runs and is ${s.status}, ${labelsOf(job.repo).needsHuman} removed`);
      }
    }
    delete job.asked;
    writeJobs(jobs);
  }
  if (s.status === 'running') {
    if (job.cancelled) {
      try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: cancelled worker ${job.job} not stopped: ${message(e)}`, 'warn'); }
    }
    hold(p, job);
    return true;
  }
  // A worker that waits for an answer still lives: no second worker beside it, and a merge, a close or a reply stops it. A flow run's
  // asked step worker goes to its own branch below, which also holds a set-aside one, whose stop failed, out of the slots.
  const flowAsked = job.flow !== undefined && job.asked;
  if (s.status === 'needs-you' && !flowAsked) { running.add(live(job)); waiting.set(live(job), job); }
  if (s.status === 'needs-you' && job.asked && !flowAsked) return true;
  // Reconcile any concurrent `cedarloom cancel` written on disk before handling a non-running status (avoids crash/retry comments or duplicate tasks.jsonl rows).
  syncCancelled(job);
  // `stop` found it already ended at its usage limit: it ends as stopped, as one that waited to continue would.
  if (s.limit && job.ended) { job.stopped = true; delete job.ended; }
  if (s.limit && !job.stopped && !job.outOfTime && !job.limited && !job.closed) {
    limitEnd(job, s.limit, jobs, cfg.accounts);
    hold(p, job);
    return true;
  }
  return false;
}
// A follow-up on a pull request other than a review that ended done, with no question, reason or rerun in its result, left its
// worktree's head on its branch, which becomes its flow run's (runs/checks-gate.mts adoptHead). One that ended any other way may have pushed
// a commit it made (madeIn) before.
function noteHead(job: Job, s: Status) {
  const clean = s.result !== null && !s.result.question && !s.result.reason && !s.result.rerun;
  if ((job.followUp || job.regenerate) && job.pr !== undefined && !job.review && job.left === undefined && s.status === 'done' && clean && !job.stopped && !job.outOfTime && !job.cancelled && job.worktree) {
    try {
      const head = hookFreeGit(job.worktree)('rev-parse', 'HEAD').trim();
      if (COMMIT.test(head)) job.left = [head];
    } catch (e) { log(`${job.repo}: worker ${job.job} head not read: ${message(e)}`, 'warn'); }
  } else if ((job.followUp || job.regenerate) && !job.review && job.left === undefined && s.status !== 'needs-you') {
    if (job.followUp) job.cut ??= new Date().toISOString();
    job.left = madeIn(job);
  }
}
// Ends a job whose worker ended, by what it worked on.
function endJob(p: JobsPoll, job: Job, read: Status, now: number) {
  p.ends.set(job, read);
  noteHead(job, read);
  let s = read;
  if (inFlow(job)) {
    if (isCappedStep(job) && cappedStep(p, job, s, now)) return;
    if (isIssueStep(job)) {
      const after = issueStep(p, job, s, now);
      if (after === null) return;
      s = after;
    }
    return endStep(p, job, s);
  }
  if (onPull(job) && job.closed) {
    // Its pull request merged or closed (retireClosed): nothing is posted or labelled there.
    if (s.status === 'needs-you') provider(job.sessionProvider, 'stop', job.job);
    ended(job, outcomeOf(job, s), s);
    job.handled = true;
    log(`${job.repo}#${job.pr}: worker ${job.job} ${s.status}, its pull request merged or closed`);
    return;
  }
  if (onPull(job)) return job.outOfTime ? endOutOfTime(job, s) : endPull(p, job, s);
}
// Ends a job that no flow run or pull request holds: the watcher starts none, so jobs.json lists one only where another version
// wrote it. Its worker is stopped, never continued. A stop that fails is tried again on the next poll.
const HELD_BY_NONE = 'no flow run or pull request holds it';
function endLoose({ jobs }: JobsPoll, job: Job) {
  try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { if (!missingJob(e)) throw e; }
  endWaits(job, Date.now());
  // Its failed end replaces a usage-limit end.
  delete job.outcome;
  job.handled = true;
  ended(job, 'failed', { status: 'failed', result: null, reason: HELD_BY_NONE });
  writeJobs(jobs);
  log(`${job.repo} ${job.branch}: worker ${job.job} stopped, ends as failed: ${HELD_BY_NONE}`, 'warn');
}
// Polls one job: its status, its limits, and its end.
function pollJob(p: JobsPoll, job: Job) {
  const { jobs } = p;
  countJob(job, jobs);
  // Handled jobs have already ended; polling their provider again is wasted work and leaks slots if their state folder is gone.
  if (job.handled) return;
  // Only a time this poll reads (noteStatus) counts: beside a status not read, an old one would show an agent at work as silent.
  delete job.lastOutput;
  // Its stop failed (endUnlisted): it holds its slot, and nothing goes to its repository.
  if (job.unlisted) return hold(p, job);
  if (!inFlow(job) && !onPull(job) && !isTaken(job)) return endLoose(p, job);
  if (unreadJob(p, job)) return;
  const now = Date.now();
  const quiet = quietJob(p, job, now);
  const read = readStatus(p, job);
  if (takeLanded(p, job)) return;
  noteStatus(job, read.s);
  // Its worker ended, and its end cannot be told its host before a new token: it holds its pull request or branch until then, but no slot.
  if (read.s && read.s.status !== 'running' && read.s.status !== 'needs-you' && lacksRights(job.repo, job.tracker)) {
    p.aside.set(live(job), job);
    return;
  }
  if (staysPaused(p, job, read.s, read.unread, now)) return;
  if (onPull(job) && regenerates(job)) {
    if (read.s === undefined) throw read.unread;
    return regenerateJob(p, job, read.s, now);
  }
  const s = withinLimits(p, job, read, quiet, now);
  if (s === null || goesOn(p, job, s, now)) return;
  // Its end asks its repository's host, which has not answered: a later poll ends it.
  if (p.memory.late?.has(job.repo.toLowerCase())) return hold(p, job);
  endJob(p, job, s, now);
}
// Polls each of the watcher's jobs, in the order of jobs.json.
export function pollJobs(p: JobsPoll) {
  const { jobs, dropped, running, merging } = p;
  for (const job of jobs) {
    p.memory.beat?.();
    try {
      pollJob(p, job);
    } catch (e) {
      // A worker whose state cannot be read may still run: no second worker starts beside it. One whose job folder is gone runs nowhere.
      if (!dropped.has(job)) {
        running.add(live(job));
        if (job.conflict || job.regenerate?.base !== undefined) merging.add(live(job));
      }
      log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job}: ${message(e)}`, 'error');
    }
  }
}
