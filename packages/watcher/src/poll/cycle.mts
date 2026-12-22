// One poll: the watcher's jobs, then each watched repository, then the starts (loop.mts runs it).
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { levelAt } from '@cedarloom/config/config';
import type { Status } from '@cedarloom/contracts/session';
import { effectiveClaimKeys, listRuns, releaseClaim } from '@cedarloom/flow/journal';
import { calls } from '@cedarloom/providers/registry';
import { workerTools } from '@cedarloom/providers/session/registry';
import { escaped } from '@cedarloom/shared/child';
import { hookFreeGit } from '@cedarloom/shared/git';
import { measure as usageOf, onOf } from '@cedarloom/shared/metrics';
import { parseQuestion, QUESTION } from '@cedarloom/shared/question';
import { agentPost } from '@cedarloom/shared/thread';
import { DEFAULTS as HOST_DEFAULTS, endContainers, idleJobs, measureMachine } from '../capacity.mts';
import { applied, capOf, type Caps, keysOf, overrides, parse as parseCaps } from '../caps.mts';
import { askOf, CAPS, comment, COMMIT, configFileOf, DIR, dropLabel, edited, homeOf, HOUR, type Job, labelsOf, live, loader, log, type Memory, message, note, notes, noTried, ownerLabel, ownerLift, ownRepository, type Poll, readJobs, removals, repoConfig, repositoryOf, setUserConfig, syncCancelled, trackerOf, watched, writeJobs, writeJson } from '../common.mts';
import { closeDone, continueLimited, defaulted, isTaken, labelTimes, late, limitEnd, setAside, stalled, texts, uncapped, wait } from '../ends.mts';
import { queueFlowSteps } from '../flow-runner.mts';
import { holdRunSlots } from '../issues.mts';
import { defaultComment, NO_TRY, OUT_OF_TIME, questionComment, QUICK_MINUTES, TOOK } from '../merge/comments.mts';
import { noPools, reapIdle, serverIdOf, serversUp, stopServer, syncPools } from '../model-servers.mts';
import { noteOwnerSettings } from '../owner-settings.mts';
import { pollRepo } from '../poll.mts';
import { refOf } from '../queue.mts';
import { retireClosed } from '../records/closed.mts';
import { writePulls } from '../records/pulls.mts';
import { finishTake, jobAt, linkOf, markTaken, readActiveTakes, releaseOf, takenOf, takenStopped } from '../records/takes.mts';
import { isTakeRun, takeMoved } from '../run-journal.mts';
import { endAnalysis, pollLeftover } from '../runs.mts';
import { endFlowRun } from '../runs/end.mts';
import { flowHooks, settleFlowRuns } from '../runs/ended.mts';
import { openFlowRuns } from '../runs/facts.mts';
import { stepRuns } from '../runs/places.mts';
import { flowStepEnded, mayEndDone } from '../runs/step-ends.mts';
import { ALERT_POLL } from '../select/alert-runs.mts';
import { ciWaited, ended, endWaits, expireRefusals, GONE, limitOf, NO_RESULT_ENDS, provider, QUEUE_READ, readCaps, scopesNow, spent, startAll, timesOf } from '../starts.mts';
import { counted, countJob } from '../starts/follow-up.mts';
import { capDefault, labelComment, withoutBots, workerEnd } from '../watch.mts';
import { gone, outcomeOf, pastWaits, polledStatus, REGENERATE_MINUTES } from './jobs.mts';
import { throttleFollowUps } from './machine-checks.mts';
import { dropUnlisted, endUnlisted, readHeads, readQueue, resolveAppBot } from './repositories.mts';
const { result: RESULT } = workerTools;

// The polls in a row whose machine reading failed after which paused follow-ups resume (throttleFollowUps).
const UNREAD_POLLS = 3;
// An owner's cap lasts while a job of its task is in jobs.json and its pull request has not merged or closed. caps.json is read again
// here, so a cap that `cap` set during the poll stays; an unreadable one, which the poll's read logged, is left as it is. Only a poll
// that drops a cap takes the lock, and reads the file again under it.
function pruneCaps(jobs: Job[]) {
  const live = new Set(jobs.filter((j) => !j.closed).flatMap((j) => keysOf(j, jobs)));
  const pruned = () => {
    let caps: Caps;
    try { caps = parseCaps(readFileSync(CAPS, 'utf8')); } catch { return null; }
    const kept = Object.fromEntries(Object.entries(caps).filter(([k]) => live.has(k)));
    return Object.keys(kept).length < Object.keys(caps).length ? kept : null;
  };
  if (pruned()) edited(CAPS, () => { const kept = pruned(); if (kept) writeJson(CAPS, kept); });
}
// A claim lasts while a job of its task that has not closed is in jobs.json, as a cap does (pruneCaps). Non-task claims
// (runs with no task keys) are left alone; closed task claims are released through their run journal.
function pruneClosedClaims(jobs: Job[]) {
  const liveKeys = new Set(jobs.filter((j) => !j.closed).flatMap((j) => keysOf(j, jobs)));
  const { runs } = listRuns({ only: isTakeRun });
  for (const run of runs) {
    if (run.status !== 'open' || !run.claim.active) continue;
    const keys = effectiveClaimKeys(run);
    if (keys.length === 0) continue;
    if (keys.some((k) => liveKeys.has(k))) continue;
    releaseClaim(run.runId, { holder: 'watcher', generation: run.claim.generation, reason: 'closed' });
  }
}
// The poll at wall and mono (its monotonic clock) against the last one (memory.clock). The time before wall that the watcher did not
// watch, for over a minute: since the last poll, the wall clock running on past the monotonic one, as in a sleep; at the first poll,
// since the last poll of the watcher before this start (memory.polled). Workers were suspended too: each job of jobs not yet handled
// gets that time as an unwatched wait, so it counts as no active time, toward no stall either. True when one did.
export function unwatched(memory: Pick<Memory, 'clock' | 'polled'>, jobs: Job[], wall: number, mono: number): boolean {
  const { clock } = memory;
  const gap = clock ? wall - clock.wall - (mono - clock.mono) : memory.polled === undefined ? 0 : wall - memory.polled;
  memory.clock = { wall, mono };
  if (gap <= 60_000) return false;
  for (const job of jobs) if (!job.handled) (job.waited ??= []).push({ cause: 'unwatched', from: new Date(wall - gap).toISOString(), to: new Date(wall).toISOString() });
  return true;
}

// The repositories (lower case) that failed on each config file, until the file reads without errors; a file refused before any repository polls has none.
export const refusedBy = new Map<string, Set<string>>();

export function cycle(memory: Memory) {
  Object.assign(calls, { rest: 0, graphql: 0, unchanged: 0 });
  const cfg = loader([]);
  setUserConfig(cfg);
  try { noteOwnerSettings(); } catch (e) { log(`owner settings not read: ${message(e)}`, 'warn'); }
  const on = onOf(cfg.caps);
  const { all, jobs } = readJobs();
  for (const j of all.filter((j) => !jobs.includes(j))) log(`${j.repo}${j.pr === undefined ? '' : `#${j.pr}`} worker ${j.job}: dropped from jobs.json, it names no session provider to check, stop or clean it with`, 'warn');
  if (jobs.length < all.length) writeJobs(jobs);
  const caps = readCaps();
  uncapped(memory, jobs, caps);
  const takes = readActiveTakes();
  for (const run of takes.runs) if (run.status === 'open' && run.claim.active && run.claim.state === 'taking') finishTake(run, jobs);
  if (jobs.filter((j) => !j.handled).map((j) => markTaken(j, takenOf(takes, j, jobs), takenStopped(takes, j, jobs), Date.now(), releaseOf(takes, j))).includes(true)) writeJobs(jobs);
  const dropped = new Set<Job>();
  const running = new Set<string>();
  const waiting = new Map<string, Job>();
  const aside = new Map<string, Job>();
  const merging = new Set<string>();
  // The status each job ended with this poll, for noResult.
  const ends = new Map<Job, Status>();
  // A worker's own failure: failed without a result file, and not stopped, out of time, closed, gone or ended by a take of its run.
  const crashed = (job: Job, s: Status) => s.status === 'failed' && s.result === null && !job.stopped && !job.outOfTime && !job.closed && !dropped.has(job) && !(job.takenAt !== undefined && Date.parse(job.takenAt) >= Date.parse(job.begun ?? job.started));
  // A take that landed since the poll read the takes stops the worker itself: what its status says is not the job's to act on. Its
  // slots and its repository's merge stay held.
  const takeLanded = (job: Job) => {
    if (!takeMoved(takes, keysOf(job, jobs))) return false;
    running.add(live(job));
    if (job.conflict) merging.add(job.repo.toLowerCase());
    log(`${jobAt(job)}: skip: taken`);
    return true;
  };
  const wall = Date.now();
  // The last poll's time: a job it saw running ended since then.
  const before = Math.min(memory.clock?.wall ?? wall, wall);
  if (unwatched(memory, jobs, wall, performance.now())) writeJobs(jobs);
  for (const agent of expireRefusals(memory.refused, wall)) log(`${agent}: refused a worker an hour ago, gets starts again`);
  const appBot = resolveAppBot(memory);
  const unhandled = jobs.filter((j) => !j.handled);
  for (const job of jobs) {
    try {
      countJob(job, jobs);
      // Handled jobs have already ended; polling their provider again is wasted work and leaks slots if their state folder is gone.
      if (job.handled) continue;
      // A task a person took (`take`) holds its slot and its pull request or branch, its time an owner wait, and the watcher leaves it
      // alone, status unread, until its handback: no stop, nudge, continue, question, label or end.
      if (isTaken(job)) {
        wait(job, 'owner', Date.now());
        running.add(live(job));
        if (job.conflict) merging.add(job.repo.toLowerCase());
        continue;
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
      // A job that waits to continue after its usage limit keeps its slots (and a conflict follow-up its repository's merge), so no
      // follow-up or second worker starts on its pull request or branch; it has no time limit while it waits. Past the wait limit it is
      // set aside (setAside): it holds its pull request or branch (aside) but no slot. One that `stop` ended, whose pull request merged
      // or closed, or whose continue failed (stuck) ends below by its status.
      if (job.limited && !job.stopped && !job.closed && !job.stuck) {
        if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, wall, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
        if (job.waitedOut) aside.set(live(job), job);
        else {
          running.add(live(job));
          if (job.conflict) merging.add(job.repo.toLowerCase());
        }
        continue;
      }
      // A job set aside holds its pull request or branch but no slot, and is not read until it continues or `stop` ends it. A flow run's
      // step worker that waits for its owner (its question, its usage cap) is read on: its cap and its run's end still reach it below.
      if (job.waitedOut && !job.stopped && !job.closed && !job.stuck && !(job.flow && (job.asked || job.capped !== undefined))) {
        aside.set(live(job), job);
        continue;
      }
      // A job past its time limit (late), or a worker that stalled or passed its usage cap, is stopped and ends below as out of time, also when its status or
      // its stop fails (both logged), so a hung one never holds slots, ready issues, a pull request or the next time of a run. A worker
      // that waits for an answer is not stopped, and its wait does not count as active time (late). Once out of time it stays
      // ended, so an end that fails part-way is retried as one, whatever its status says.
      const what = job.schedule ? `${job.schedule} run` : 'worker';
      const now = Date.now();
      // A read of its progress that fails stalls no worker on this poll; a paused follow-up cannot make progress.
      let quiet = false;
      if (cfg.caps.progress && !job.paused) {
        try { quiet = stalled(job, now); } catch (e) { log(`${job.repo}: ${what} ${job.job}: progress not read: ${message(e)}`, 'warn'); }
      }
      // Its status; one that cannot be read is decided once its active time is known, below.
      let s: Status | undefined;
      let unread: unknown;
      try { s = provider(job.sessionProvider, 'status', job.job) as Status; } catch (e) {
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
      if (takeLanded(job)) continue;
      if (s?.worktree) job.worktree = s.worktree;
      if (typeof s?.temp === 'string' && isAbsolute(s.temp)) job.temp = s.temp;
      const link = linkOf(s?.session);
      if (link) {
        job.session = link;
      } else if (s?.session === null) {
        delete job.session;
      }
      // A follow-up paused past a hard machine threshold stays in its slot without spending active time or stalling until readings recover.
      if (job.paused && !job.stopped) {
        if (s === undefined) throw unread;
        if (s.status === 'running' || s.status === 'needs-you') {
          delete job.ended;
          running.add(live(job));
          if (s.status === 'needs-you') waiting.set(live(job), job);
          if (job.conflict) merging.add(job.repo.toLowerCase());
          continue;
        }
        delete job.paused;
        endWaits(job, now, 'unwatched');
      }
      // A regenerate job holds its pull request and its repository's merge while it runs, and is stopped past REGENERATE_MINUTES of
      // active time. Its end is logged, and its push counted as the conflict follow-up at this base; a failed one leaves the conflict
      // to the next poll's worker (startRegenerate). No task event, label or usage read: it runs no agent.
      if (job.regenerate && job.pr !== undefined) {
        if (s === undefined) throw unread;
        if (s.status === 'running' && !job.outOfTime && timesOf(job, now).active > REGENERATE_MINUTES) {
          provider(job.sessionProvider, 'stop', job.job);
          job.outOfTime = true;
          writeJobs(jobs);
          s = { status: 'stopped', result: null };
        }
        if (s.status === 'running') {
          running.add(live(job));
          merging.add(job.repo.toLowerCase());
          continue;
        }
        if (s.status === 'done') counted(job.repo, job.pr, job.regenerate.count, true);
        job.handled = true;
        writeJobs(jobs);
        log(`${job.repo}#${job.pr}: conflict follow-up: ${s.status === 'done' ? `${s.result?.summary ?? 'regenerated'}, no worker` : `regenerate job ${job.job} failed: ${job.outOfTime ? `stopped after ${REGENERATE_MINUTES} active minutes` : s.result?.reason ?? s.reason ?? s.status}`}`);
        continue;
      }
      const owner = capOf(caps, job, jobs);
      const cap = applied(owner, job.caps ?? {}, on);
      // The usage of a job that may still run, read before its active time decides a stop: the CI watch the scan reads becomes ci waits,
      // which active time leaves out. Logged only where a token cap is in force: a read on each poll of an uncapped job would fill the log.
      const usage = !job.stopped && !job.outOfTime && (s === undefined || s.status === 'running' || s.status === 'needs-you') ? spent(job, Object.keys(cap).some((m) => m !== 'minutes') ? log : () => {}) : null;
      if (usage && usage.ci !== null) ciWaited(job, usage.ci);
      // Past its minutes cap (its active time), a worker is stopped as one out of time, also when its status cannot be read.
      const timed = !job.stopped && !job.outOfTime && !job.ended && cap.minutes !== undefined && timesOf(job, now).active > cap.minutes;
      const overdue = quiet || timed || late(job, now, cfg.scheduleHours);
      if (s === undefined) {
        if (!overdue) throw unread;
        log(`${job.repo}: ${what} ${job.job}: status not read: ${message(unread)}`, 'warn');
        s = { status: 'running', result: null };
      }
      // An agent that refused the worker's work, as its permission mode for its account, gets no start until the watcher restarts.
      if (s.refused) {
        job.refused = true;
        if (job.agent && (job.pr === undefined || job.followUp)) memory.refused.set(job.agent, { why: escaped(s.reason ?? 'refused its work'), at: null });
      }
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
      if ((overdue || capped) && (job.outOfTime || s.status === 'running' || ((job.schedule !== undefined || job.flow !== undefined) && s.status === 'needs-you'))) {
        if (!job.outOfTime) {
          // Its usage read can take a while: a take meanwhile stops the worker itself, and its job does not end out of time.
          if (takeLanded(job)) continue;
          try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: ${what} ${job.job} not stopped: ${message(e)}`, 'warn'); }
          job.outOfTime = true;
          if (quiet) job.stalled = true;
          if (passed !== undefined) job.capped = { metric: passed, cap: cap[passed]! };
          else if (!quiet) job.hours = cfg.scheduleHours;
          writeJobs(jobs);
        }
        s = { status: 'stopped', result: null };
      }
      // A worker at its prompt without a result file gets its one nudge (docs/providers/session.md#command), here only: no other status
      // read acts. Nudged, it runs again, and its time counts as active.
      if (s.status === 'needs-you' && s.nudge && !job.asked && !job.stopped) {
        // A take meanwhile stopped the worker, which a nudge would run again.
        if (takeLanded(job)) continue;
        try {
          if ((provider(job.sessionProvider, 'nudge', job.job) as { nudged?: unknown }).nudged === true) s = { ...s, status: 'running' };
        } catch (e) { log(`${job.repo}: ${what} ${job.job} not nudged: ${message(e)}`, 'warn'); }
      }
      // For list, which asked alone misses: a scheduled run waits without a question posted. Before the gh calls below,
      // which may fail; jobs.json is written after the loop.
      if (s.status === 'running' || s.status === 'needs-you') delete job.ended;
      // A flow run's step worker the watcher stopped to wait for the owner (its question, its usage cap) keeps that wait until it continues.
      if (!(job.flow && (job.asked || job.capped !== undefined))) polledStatus(job, s.status, now);
      // A worker that waits for its answer past the wait limit is set aside; the follow-up a reply starts continues it (cappedRun).
      if (s.status === 'needs-you' && job.asked && !job.waitedOut && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) {
        setAside(job, jobs, cfg.caps.waits);
        if (job.waitedOut) {
          aside.set(live(job), job);
          continue;
        }
      }
      // Someone answered a waiting worker where it runs: the needs-human its question set goes, as a reply would lift it.
      if (job.asked && job.pr !== undefined && (s.status === 'running' || s.status === 'done')) {
        if (cfg.resumeOnReply) {
          memory.self ||= ownRepository().login();
          const last = labelTimes(job.repo, job.pr);
          if (labelComment(texts(job.repo, job.pr), memory.self, { labelled: last('labeled', labelsOf(job.repo).needsHuman), unlabelled: last('unlabeled', labelsOf(job.repo).needsHuman) }, QUESTION)) {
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
        running.add(live(job));
        if (job.conflict) merging.add(job.repo.toLowerCase());
        continue;
      }
      // A worker that waits for an answer still lives: no second worker beside it, and a merge, a close or a reply stops it. A flow run's
      // asked step worker goes to its own branch below, which also holds a set-aside one, whose stop failed, out of the slots.
      const flowAsked = job.flow !== undefined && job.asked;
      if (s.status === 'needs-you' && !flowAsked) { running.add(live(job)); waiting.set(live(job), job); }
      if (s.status === 'needs-you' && job.asked && !flowAsked) continue;
      // Reconcile any concurrent `cedarloom cancel` written on disk before handling a non-running status (avoids crash/retry comments or duplicate tasks.jsonl rows).
      syncCancelled(job);
      // `stop` found it already ended at its usage limit: it ends as stopped, as one that waited to continue would.
      if (s.limit && job.ended) { job.stopped = true; delete job.ended; }
      if (s.limit && !job.stopped && !job.outOfTime && !job.limited && !job.closed) {
        limitEnd(job, s.limit, jobs, cfg.accounts);
        running.add(live(job));
        if (job.conflict) merging.add(job.repo.toLowerCase());
        continue;
      }
      ends.set(job, s);
      // A follow-up on a pull request other than a review that ended done, with no question, reason or rerun in its result, left its
      // worktree's head on its branch, which becomes its flow run's (flow-runner.mts adoptHead).
      const clean = s.result !== null && !s.result.question && !s.result.reason && !s.result.rerun;
      if (job.followUp && job.pr !== undefined && !job.review && job.left === undefined && s.status === 'done' && clean && !job.stopped && !job.outOfTime && !job.cancelled && job.worktree) {
        try {
          const head = hookFreeGit(job.worktree)('rev-parse', 'HEAD').trim();
          if (COMMIT.test(head)) job.left = [head];
        } catch (e) { log(`${job.repo}: ${what} ${job.job} head not read: ${message(e)}`, 'warn'); }
      }
      // A flow run's step worker stopped past its usage cap waits for the owner, as a capped build's pull request does, and holds its run:
      // its end is recorded as capped, and its issue gets needs-human and the command that raises its cap. Once the owner's cap of its task
      // is set after that stop (`cedarloom cap`), needs-human goes and it continues in the run's worktree as a worker at its usage limit
      // does (continueLimited). Past the wait limit it is set aside, its cap still read; one whose step or run ended meanwhile ends with it.
      if (job.flow && job.capped !== undefined && !job.stopped && !job.cancelled && job.issue !== undefined) {
        let open: boolean;
        try { open = stepRuns(job as Job & { flow: NonNullable<Job['flow']> }); } catch (e) {
          log(`${job.repo}: ${what} ${job.job}: its flow run ${job.flow.run} not read: ${message(e)}`, 'warn');
          running.add(live(job));
          continue;
        }
        // The stop that waits: an owner wait closed before, as by an earlier cap's raise, is past.
        const stop = job.waited?.find((w) => w.cause === 'owner' && w.to === undefined)?.from;
        if (!open) {
          if (stop !== undefined) {
            ownerLift(homeOf(job), job.issue, 'issue');
            endWaits(job, now);
            job.handled = true;
            writeJobs(jobs);
            log(`${job.repo}#${job.issue}: ${what} ${job.job} of flow run ${job.flow.run} ends with its step, ${labelsOf(job.repo).needsHuman} off`);
            continue;
          }
        } else {
          if (stop === undefined) {
            ownerLabel(homeOf(job), job.issue, 'issue', `${what} ${job.job} of flow run ${job.flow.run} stopped after ${limitOf(job)}`, job.capped.metric);
            trackerOf(homeOf(job)).comment(homeOf(job), job.issue, agentPost(`The CedarLoom worker of step \`${job.flow.step}\` of flow run ${job.flow.run} on this issue ran out of time (${limitOf(job)}) and was stopped, so its run waits for you. To go on with a higher cap or none: \`cedarloom cap ${refOf(homeOf(job), job.issue, job.key === true)} ${job.capped.metric === 'tokens' ? '<tokens|x2|unlimited>' : '<x2|unlimited>'}\`.`));
            ended(job, outcomeOf(job, s), s);
            wait(job, 'owner', now);
            writeJobs(jobs);
            log(`${job.repo}#${job.issue}: ${what} ${job.job} of flow run ${job.flow.run} stopped after ${limitOf(job)}, labelled ${labelsOf(job.repo).needsHuman}`);
          } else if (owner !== null && Date.parse(owner.at) > Date.parse(stop)) {
            ownerLift(homeOf(job), job.issue, 'issue');
            job.limited = true;
            wait(job, 'limit', now);
            writeJobs(jobs);
            log(`${job.repo}#${job.issue}: ${what} ${job.job} of flow run ${job.flow.run} continues under its new cap, ${labelsOf(job.repo).needsHuman} off`);
            if (job.waitedOut) aside.set(live(job), job); else running.add(live(job));
            continue;
          } else if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
          if (job.waitedOut) aside.set(live(job), job); else running.add(live(job));
          continue;
        }
      }
      // A flow run's step outside parallel branches and fanOut targets, on an issue, ends as a build worker without a pull request does: its
      // question, where its brief offered one (flow.asks), goes to the issue with needs-human, and the step's worker, stopped, holds its
      // run until a reply continues it (queueFlowSteps) or the wait limit sets it aside; a default needsHuman allows is posted once; while
      // the step runs and its run built nothing (mayEndDone), a done commit closes the issue at never, else goes to the owner, and ends
      // the run. An asked worker whose step or run ended meanwhile ends with it.
      if (job.flow && job.issue !== undefined && !job.flow.branchPath?.length && job.flow.target === undefined && !job.stopped && !job.cancelled && !job.outOfTime) {
        const n = job.issue, run = job.flow.run, flow = job as Job & { flow: NonNullable<Job['flow']> };
        if (job.asked) {
          let open: boolean;
          try { open = stepRuns(flow); } catch (e) {
            log(`${job.repo}#${n}: ${what} ${job.job}: its flow run ${run} not read: ${message(e)}`, 'warn');
            running.add(live(job));
            continue;
          }
          if (!open) {
            ownerLift(homeOf(job), n, 'issue');
            endWaits(job, now);
            job.handled = true;
            writeJobs(jobs);
            log(`${job.repo}#${n}: ${what} ${job.job} of flow run ${run} ends with its step, ${labelsOf(job.repo).needsHuman} off`);
            continue;
          }
          if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
          if (job.waitedOut) aside.set(live(job), job);
          else running.add(live(job));
          continue;
        }
        const { question, taken } = workerEnd(s, false, () => levelAt(askOf(job.repo, 'questions'), job.role?.risk ?? 'routine'));
        if (question && job.flow.asks) {
          if (s.status === 'needs-you') { try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: ${what} ${job.job} not stopped: ${message(e)}`, 'warn'); } }
          // The label first, as adding it again changes nothing: a poll that fails between the two posts the question once.
          ownerLabel(homeOf(job), n, 'issue', `${what} ${job.job} of flow run ${run} asked a question`);
          trackerOf(homeOf(job)).comment(homeOf(job), n, agentPost(questionComment(question)));
          ended(job, 'question', s);
          job.asked = true;
          wait(job, 'owner', now);
          writeJobs(jobs);
          running.add(live(job));
          log(`${job.repo}#${n}: ${what} ${job.job} of flow run ${run} asked a question, labelled ${labelsOf(job.repo).needsHuman}`);
          continue;
        }
        // A question no reply continues (resumeOnReply off, an outside tracker), as a default needsHuman always leaves to the owner, goes to
        // the issue once, as a build worker's does (settle): its step fails below, and its run's end gives the issue to the owner
        // (flowEnded). Once: a poll that fails to record the step's end below does not post it again.
        if (question) {
          if (!job.questionPosted) {
            trackerOf(homeOf(job)).comment(homeOf(job), n, agentPost(questionComment(question)));
            job.questionPosted = true;
            writeJobs(jobs);
          }
          if (s.status === 'done') s = { ...s, status: 'failed', reason: 'its worker left a question for the owner' };
        }
        // Once: a poll that fails to record the step's end below does not post it again.
        if (taken && !job.defaultPosted) {
          defaulted({ repo: homeOf(job), n, kind: 'worker', ask: taken.ask, reason: 'a question of its worker', choice: taken.text, ...(job.role ? { risk: job.role.risk } : {}) }, (allow) => allow ? '' : trackerOf(homeOf(job)).comment(homeOf(job), n, agentPost(defaultComment(taken.text, taken.ask))));
          job.defaultPosted = true;
          writeJobs(jobs);
        }
        const done = s.status === 'done' ? s.result?.done : undefined;
        let may = false;
        if (typeof done === 'string') { try { may = mayEndDone(flow, s); } catch (e) { log(`${job.repo}#${n}: ${what} ${job.job}: its flow run ${run} not read: ${message(e)}`, 'warn'); } }
        if (typeof done === 'string' && may) {
          const sha = /^[0-9a-f]{40}$/.test(done) ? done : null;
          // An issue this job closed already, on a poll whose run end failed, is not read again: closeDone would find it finished.
          const closed = job.doneClosed ?? (sha === null ? null : closeDone({ ...job, ready: labelsOf(job.repo).ready }, sha, appBot));
          if (closed === undefined) {
            note(memory, `${job.repo}#${n}`, `${what} ${job.job} reports its issue done, by a bot, and the GitHub App bot login was not read this poll: it waits for the next poll`);
            continue;
          }
          if (closed !== null && job.doneClosed === undefined) {
            job.doneClosed = closed;
            writeJobs(jobs);
          }
          // The run ends first: a poll that fails after it finds the run ended and records the step's end as any other.
          try { endFlowRun(run, closed === null ? 'escalated' : 'done', closed ?? `its step's worker reports every done check passing on the default branch${sha ? ` at ${sha}` : ', at a commit it did not name in full,'} and built nothing`, flowHooks); } catch (e) {
            // Its end not recorded, the job waits for the next poll; an error after it, as a worktree not removed, is only logged.
            if (openFlowRuns().some((r) => r.runId === run)) {
              log(`${job.repo}#${n}: flow run ${run} not ended, tried again next poll: ${message(e)}`, 'warn');
              running.add(live(job));
              continue;
            }
            log(`${job.repo}#${n}: flow run ${run}: ${message(e)}`, 'warn');
          }
          ended(job, closed === null ? 'question' : 'closed', s);
          job.handled = true;
          writeJobs(jobs);
          log(`${job.repo}#${n}: ${what} ${job.job} reports its issue done: ${closed ?? `flow run ${run} ended escalated, to the owner`}`);
          continue;
        }
      }
      if (job.flow) {
        // Nobody answers a flow run's step: one that waits is stopped. Its end goes to its flow run, then its ended event with its usage to
        // tasks.jsonl: no pull request, label or follow-up.
        if (s.status === 'needs-you') { try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: ${what} ${job.job} not stopped: ${message(e)}`, 'warn'); } }
        const end = s.status === 'needs-you' ? { ...s, status: 'stopped' as const, reason: "stopped by the watcher: nobody answers a flow run's step" } : s;
        try {
          const line = flowStepEnded(job as Job & { flow: NonNullable<Job['flow']> }, end, flowHooks);
          ended(job, end.status === 'done' && !job.stopped && !end.result?.question ? null : outcomeOf(job, end), end);
          job.handled = true;
          writeJobs(jobs);
          log(`${job.repo}: ${what} ${job.job} ${end.status}: ${line}`);
        } catch (e) { log(`${job.repo}: ${what} ${job.job} ${end.status}: its step's end not recorded, tried again next poll: ${message(e)}`, 'warn'); }
        continue;
      }
      if (job.schedule) {
        // Nobody answers a scheduled run: one that waits is stopped. Handled before the plan, so a run never files twice.
        if (s.status === 'needs-you') { try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: ${job.schedule} run ${job.job} not stopped: ${message(e)}`, 'warn'); } }
        const end = s.status === 'needs-you' ? { ...s, status: 'stopped' as const, reason: 'stopped by the watcher: nobody answers a scheduled run' } : s;
        ended(job, s.status === 'done' && !job.stopped && !s.result?.question ? null : outcomeOf(job, end), end);
        job.handled = true;
        writeJobs(jobs);
        // Only the analysis runs as a scheduled job; any other schedule's run (a maintain or backlog run an earlier version started) files nothing.
        const filed = job.schedule === 'analyze' ? endAnalysis(job, s, cfg, memory) : 'nothing filed: this version runs no scheduled job but the analysis';
        log(`${job.repo}: ${what} ${job.job} ${s.status}${job.stopped ? ', stopped by cedarloom stop' : job.outOfTime ? `, stopped after ${limitOf(job)}` : ''}: ${filed}`);
        continue;
      }
      // A job without a pull request that no path above ended, none of which the watcher starts, ends as its worker did and leaves.
      if (job.pr === undefined) {
        job.handled = true;
        ended(job, outcomeOf(job, s) ?? 'failed', s);
        log(`${job.repo} ${job.branch}: worker ${job.job} ${s.status} without a pull request`);
        continue;
      }
      if (job.outOfTime) {
        const raise = job.capped === undefined ? '' : ` To go on with a higher cap or none: \`cedarloom cap ${job.repo}#${job.pr} ${job.capped.metric === 'tokens' ? '<tokens|x2|unlimited>' : '<x2|unlimited>'}\`, or for none add the label \`${labelsOf(job.repo).uncapped}\`.`;
        // Looser than always, a capped worker's pull request with no red check takes the default: no needs-human, the usual rules. At never
        // every worker out of time does, also with a red check and after answering trusted text.
        const level = levelAt(askOf(job.repo, 'cappedStop'), job.role?.risk ?? 'routine');
        const ask = level === 'never' || (job.capped !== undefined && !job.requested) ? level : 'always';
        const viewed = ask === 'always' ? null : repositoryOf(job.repo).pullRequest(job.repo, job.pr);
        const read = viewed && repositoryOf(job.repo).commitChecks(job.repo, viewed.headRefOid);
        const view = viewed && read && { labels: viewed.labels, checks: withoutBots(read, () => repoConfig(job.repo)?.cfg.reviewBots.logins ?? [], () => read).checks };
        if (view && ask !== 'always' && capDefault(ask, view, labelsOf(job.repo).needsHuman)) {
          // cl:session goes first, as for a worker that ended, so held() lets the usual rules go on; a failed call keeps the job for the
          // next poll.
          dropLabel(job.repo, job.pr, 'pull request', labelsOf(job.repo).session);
          // At never, a stop elevated takes too counts as the usage cap's default.
          const pr = job.pr, kind = ask !== 'never' || (job.capped !== undefined && !job.requested && capDefault('elevated', view, labelsOf(job.repo).needsHuman)) ? 'usage cap' : 'out of time';
          defaulted({ repo: job.repo, n: pr, kind, ask, reason: `its worker ran out of time (${limitOf(job)})`, ...(job.role ? { risk: job.role.risk } : {}) }, (allow) => allow ? '' : comment(job.repo, pr, `${OUT_OF_TIME} (${limitOf(job)}) and was stopped. ${ask === 'never' ? `${TOOK} the usual rules instead of asking: it gets no \`${labelsOf(job.repo).needsHuman}\`, follow-ups go on within their caps, and it merges once green.` : `No check of its pull request is red, so by \`needsHuman\` ${ask} CedarLoom takes the default in place of asking you: it goes on by its usual rules and merges once green.`} To look first, add \`${labelsOf(job.repo).needsHuman}\`.${raise}`));
          job.handled = true;
          ended(job, outcomeOf(job, s), s);
          log(`${job.repo}#${job.pr}: worker ${job.job} stopped after ${limitOf(job)}${ask === 'never' ? '' : ', no red check'}: no ${labelsOf(job.repo).needsHuman} by needsHuman ${ask}`);
          continue;
        }
        // The label first: a failed comment is posted again next poll, a posted one never twice.
        const stopped = `worker ${job.job} stopped after ${limitOf(job)}, labelled ${labelsOf(job.repo).needsHuman}`;
        ownerLabel(job.repo, job.pr, 'pull request', stopped, job.capped?.metric ?? null);
        // A capped one names the command that sets its cap again, removes this needs-human and lets a follow-up go on (capCommand).
        comment(job.repo, job.pr, `${OUT_OF_TIME} (${limitOf(job)}) and was stopped, so it waits for you.${raise}`);
        job.handled = true;
        ended(job, outcomeOf(job, s), s);
        log(`${job.repo}#${job.pr}: ${stopped}`);
        continue;
      }
      // A review follow-up that ended on a head that moved since, as its brief ends it, ends stopped too, and one that waits for an
      // answer about that head stops first: no question of a head that is gone. The new head gets its own. One that finished (done)
      // keeps its end: the head may have moved after it.
      if (job.review && !job.stopped && job.pr !== undefined && s.status !== 'done') {
        const now = repositoryOf(job.repo).pullRequest(job.repo, job.pr).headRefOid;
        if (now !== job.head) {
          if (s.status === 'needs-you') provider(job.sessionProvider, 'stop', job.job);
          job.stopped = true;
          job.moved = now;
          // Its try does not count at the old head either, should the branch go back to it.
          if (job.counted) noTried(job.repo, job.pr, job.job, job.counted);
        }
      }
      // needs-you is a question too, posted once while the worker waits (asked); its end still gets handled, with the question of
      // its result. `stop` is the owner's: no comment on its pull request.
      const { question, taken, ended: end } = workerEnd(s, !!job.stopped, () => levelAt(askOf(job.repo, 'questions'), job.role?.risk ?? 'routine'));
      // Its needsHuman read can take a while: a take meanwhile holds its label, comments and end.
      if (takeLanded(job)) continue;
      // A worker that ended leaves its pull request to the watcher. cl:session goes first, so a failed removal posts no question twice;
      // a call that fails holds the pull request this poll (running, in the catch) and is tried again next poll.
      // A follow-up that crashed within QUICK_MINUTES costs no try (decide): it may have ended right after the last poll. Its count
      // comment, which countJob posted above, is recorded and NO_TRY posted before its end, so a failed write or post is done again
      // next poll.
      if (end && job.followUp && crashed(job, s)) job.quick ??= before - Date.parse(job.started) < QUICK_MINUTES * 60_000;
      const quick = end && job.quick === true;
      if (end) dropLabel(job.repo, job.pr, 'pull request', labelsOf(job.repo).session);
      if (quick) {
        if (job.counted) noTried(job.repo, job.pr, job.job, job.counted);
        comment(job.repo, job.pr, NO_TRY);
      }
      const pr = job.pr;
      if (taken) defaulted({ repo: job.repo, n: pr, kind: 'worker', ask: taken.ask, reason: 'a question of its worker', choice: taken.text, ...(job.role ? { risk: job.role.risk } : {}) }, (allow) => allow ? '' : comment(job.repo, pr, defaultComment(taken.text, taken.ask)));
      const said = `worker ${job.job} ${job.cancelled ? 'cancelled by cedarloom cancel' : job.moved ? `stopped: its head moved to ${job.moved}` : job.stopped ? 'stopped by cedarloom stop' : s.status}${question ? `, question posted, labelled ${labelsOf(job.repo).needsHuman}` : taken ? `, its default posted by needsHuman ${taken.ask}` : !job.stopped && s.reason ? `: ${s.reason}` : ''}${end ? `, ${labelsOf(job.repo).session} off` : ''}${quick ? ', counts no try' : ''}`;
      if (question) {
        // The question first, then the label: replies (watch.mts) reads that order back as the label's reason.
        comment(job.repo, job.pr, questionComment(question));
        ownerLabel(job.repo, job.pr, 'pull request', said);
      }
      if (end) {
        job.handled = true;
        ended(job, outcomeOf(job, s), s);
      } else job.asked = true;
      log(`${job.repo}#${job.pr}: ${said}`);
    } catch (e) {
      // A worker whose state cannot be read may still run: no second worker starts beside it. One whose job folder is gone runs nowhere.
      if (!dropped.has(job)) {
        running.add(live(job));
        if (job.conflict || job.regenerate) merging.add(job.repo.toLowerCase());
      }
      log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job}: ${message(e)}`, 'error');
    }
  }
  const host = measureMachine(DIR);
  // One unreadable reading, as a vm_stat that fails under the pressure that paused follow-ups, resumes none: UNREAD_POLLS in a row do.
  memory.unread = host.machine ? 0 : (memory.unread ?? 0) + 1;
  if ((host.machine || memory.unread >= UNREAD_POLLS) && throttleFollowUps(jobs, running, host)) writeJobs(jobs);
  // A job that ended this poll stops its containers, so the next workers get their memory; its cleanup removes them later. One whose
  // job folder is gone may still run: its containers stay.
  for (const job of unhandled.filter((j) => j.handled && j.worktree && !dropped.has(j))) {
    const lines = removals({ ...endContainers(job.worktree as string, cfg.containerEngine), removed: [] });
    if (lines.length) log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} ended: ${lines.join('; ')}`);
  }
  // A job that has waited host.json's containers.idleMinutes, for an answer, its usage limit or set aside, stops its containers too.
  const unrun = unhandled.filter((j) => !j.handled && j.worktree && !dropped.has(j));
  for (const id of idleJobs(unrun.map((j) => ({ job: j.job, runs: !(waiting.has(live(j)) || j.limited || j.waitedOut) })), (memory.idle ??= new Map()), Date.now(), (host.config ?? HOST_DEFAULTS).containerIdleMinutes)) {
    const job = unrun.find((j) => j.job === id) as Job;
    const lines = removals({ ...endContainers(job.worktree as string, cfg.containerEngine), removed: [] });
    if (lines.length) log(`${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}: worker ${job.job} idle: ${lines.join('; ')}`);
  }
  // A failed end without a result file and without a pull request (a follow-up's is its starting point) adds to its agent's ends in a
  // row; any other end clears them. The NO_RESULT_ENDS-th holds the agent's starts for an hour (admitted).
  const noResult = (memory.noResult ??= new Map());
  for (const [job, s] of ends) {
    if (!job.handled || !job.agent) continue;
    const was = noResult.get(job.agent) ?? { ends: 0, until: 0 };
    const count = crashed(job, s) && (job.pr === undefined || job.followUp === true) ? was.ends + 1 : 0;
    if (count < NO_RESULT_ENDS) { noResult.set(job.agent, { ...was, ends: count }); continue; }
    noResult.set(job.agent, { ends: 0, until: Date.now() + HOUR });
    log(`${job.agent}: ${NO_RESULT_ENDS} workers in a row ended without a result, no start on ${job.agent} for an hour`, 'warn');
  }
  // An end that failed part-way keeps its job, to be ended again next poll. One with a pull request stays, handled, until it merges
  // or closes (pollRepo), so a merge still records its outcome.
  const freed = jobs.filter((j) => dropped.has(j) && j.handled && j.pr === undefined);
  if (freed.length) {
    for (const j of freed) log(`${j.repo}: worker ${j.job}: job folder gone, dropped`);
    jobs.splice(0, jobs.length, ...jobs.filter((j) => !freed.includes(j)));
    writeJobs(jobs);
  }
  // This poll's: a `poll` during it counts for the next one.
  const asked = memory.asked === true;
  memory.asked = false;
  // A listing at or after listedFrom is this poll's own.
  const listedFrom = Date.now();
  const listedRepos = watched(cfg, memory);
  for (const k of memory.scoped.keys()) if (!listedRepos.some(([repo]) => repo.toLowerCase() === k)) memory.scoped.delete(k);
  readHeads(listedRepos, memory);
  const queueDue = asked || Date.now() - (memory.issuesRead.get(QUEUE_READ) ?? 0) >= ALERT_POLL;
  if (queueDue) memory.issuesRead.set(QUEUE_READ, Date.now());
  memory.serverPools ??= noPools();
  const pools = memory.serverPools;
  syncPools(pools, cfg.modelServers, jobs, (j) => running.has(live(j as Job)), serversUp());
  // When a model server's job finishes cleanly leaving the server up, clear issuesRead so waiting routine issues are picked on this poll.
  if ([...ends.entries()].some(([j, s]) => j.handled && s.status === 'done' && pools[serverIdOf(j) ?? '']?.up)) {
    for (const [repo] of listedRepos) memory.issuesRead.delete(repo.toLowerCase());
    memory.issuesRead.delete(QUEUE_READ);
  }
  const poll: Poll = { ...memory, begun: Date.now(), asked, cfg, configs: new Map(), runFiles: new Map(), jobs, caps, takes, appBot, running, waiting, aside, merging, redWaits: new Set(), hostWaits: new Set(), starts: [], committed: new Map(), unguarded: new Map(), queued: queueDue ? readQueue(listedRepos, memory) : new Map(), started: {}, handled: [], pulls: new Map(), serverPools: pools };
  // Unread run slots would let ready issues start past the limits, so no ready or queued issue is read until the next read period.
  try { holdRunSlots(poll, listedRepos); } catch (e) {
    poll.asked = false;
    poll.queued.clear();
    for (const [repo] of listedRepos) poll.issuesRead.set(repo.toLowerCase(), Date.now());
    poll.issuesRead.set(QUEUE_READ, Date.now());
    note(poll, 'flow runs', `their slots not read, so no ready issue starts this poll: ${message(e)}`, 'error');
  }
  try { settleFlowRuns(); } catch (e) { note(poll, 'flow run ends', `not settled, tried again next poll: ${message(e)}`, 'error'); }
  // The repositories whose poll failed: the change probe keeps reading their pull requests.
  const unread: string[] = [];
  // The repositories whose poll failed with an error the last poll did not log for them.
  const newlyFailed: string[] = [];
  // The config files whose errors failed a repository's poll, with their repositories and errors; the repositories whose config this poll read.
  const failedFiles = new Map<string, { repos: Set<string>; errors: Set<string> }>();
  const readRepos = new Set<string>();
  for (const [repo, path] of listedRepos) {
    try {
      // The watcher's login, read once; without it no repository is polled, while the workers above are still handled.
      memory.self ||= ownRepository().login();
      if (!memory.self) throw new Error('gh names no login');
      pollRepo(repo, path, { ...poll, self: memory.self });
      poll.seen.delete(repo);
      if (poll.configs.has(repo.toLowerCase())) readRepos.add(repo.toLowerCase());
    } catch (e) {
      unread.push(repo.toLowerCase());
      if (poll.seen.get(repo) !== message(e)) newlyFailed.push(repo.toLowerCase());
      // A config file's error is the same for each repository that reads it: one owner step by that file, with its key.
      const file = configFileOf(message(e));
      if (file) {
        poll.seen.set(repo, message(e));
        const failed = failedFiles.get(file) ?? { repos: new Set<string>(), errors: new Set<string>() };
        failed.repos.add(repo.toLowerCase());
        failed.errors.add(message(e).slice(file.length + 2));
        failedFiles.set(file, failed);
      } else note(poll, repo, message(e), 'error');
    }
  }
  // One stable note per file: all its errors of this poll, in order.
  for (const [file, { repos, errors }] of failedFiles) { refusedBy.set(file, new Set([...(refusedBy.get(file) ?? []), ...repos])); note(poll, file, [...errors].sort().join('; '), 'error', 'owner'); }
  // A file's step ends once each repository that failed on it, still listed, read its config without error.
  const listedLower = new Set(listedRepos.map(([repo]) => repo.toLowerCase()));
  for (const n of notes.values()) {
    if (n.hold !== 'owner' || !n.key.startsWith('/') || !n.key.endsWith('.json') || failedFiles.has(n.key)) continue;
    if ([...(refusedBy.get(n.key) ?? [])].every((repo) => readRepos.has(repo) || !listedLower.has(repo))) { refusedBy.delete(n.key); note(poll, n.key, 'read without errors'); }
  }
  const repos = dropUnlisted(cfg, memory, listedFrom, listedRepos, newlyFailed);
  endUnlisted(jobs, new Set(listedRepos.filter(([repo]) => !repos.some(([kept]) => kept === repo)).map(([repo]) => repo.toLowerCase())));
  // A repository of jobs.json that is not polled (switched off, say) still frees the jobs of its merged and closed pull requests.
  const polled = new Set(repos.map(([repo]) => repo.toLowerCase()));
  for (const repo of new Map(jobs.filter((j) => !polled.has(j.repo.toLowerCase())).map((j) => [j.repo.toLowerCase(), j.repo])).values()) {
    try {
      retireClosed(repo, repositoryOf(repo).pullRequests(repo, { state: 'open', limit: 200 }), poll);
      poll.seen.delete(`${repo} jobs`);
    } catch (e) { note(poll, `${repo} jobs`, `not retired, tried again next poll: ${message(e)}`, 'warn'); }
  }
  try { queueFlowSteps(poll, repos, flowHooks); } catch (e) { note(poll, 'flow runs', `steps not started, tried again next poll: ${message(e)}`, 'error'); }
  continueLimited(poll);
  startAll(poll);
  if (poll.lastReady) memory.lastReady = poll.lastReady;
  try { pollLeftover(poll, repos); } catch (e) { note(poll, 'leftover run', message(e), 'error'); }
  for (const [key, pool] of Object.entries(pools)) {
    const id = key.split('@')[0]!;
    // A retired server counts only the job it had: jobs name the id, which another server now has.
    const reaped = reapIdle({ pool, running: key === id ? jobs.filter((j) => serverIdOf(j) === id && !j.handled && running.has(live(j))).length : Number(pool.activeJob !== null), stop: () => stopServer(id, pool.ref) });
    if (reaped.action === 'stopped') log(`${key}: stopped the idle model server`);
    else if (reaped.action === 'stop-failed') log(`${key}: could not stop the idle model server: ${reaped.reason}`, 'warn');
    if (reaped.action === 'stopped' && key !== id) delete pools[key];
  }
  writeJobs(jobs);
  writePulls(cfg, repos, poll.pulls, memory.discovered);
  try { pruneCaps(jobs); } catch (e) { note(poll, 'caps', `not pruned, tried again next poll: ${message(e)}`, 'warn'); }
  try { pruneClosedClaims(jobs); } catch (e) { note(poll, 'taken', `not pruned, tried again next poll: ${message(e)}`, 'warn'); }
  log(`GitHub calls this poll: ${calls.rest} REST, ${calls.unchanged} of them answered 304 (not counted by GitHub), ${calls.graphql} GraphQL`, 'debug');
  return { cfg, repos, handled: poll.handled, unread: unread.filter((r) => repos.some(([repo]) => repo.toLowerCase() === r)), scopes: scopesNow(poll), machine: host.machine };
}
