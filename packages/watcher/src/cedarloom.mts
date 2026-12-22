// The watcher (docs/watcher/index.md): polls the open pull requests, security alerts and, where the default trigger build is on, ready issues of the watched repositories
// (every repository with a watch entry and every repository of watch.owners it can push to), starts follow-up, fix and build workers, flow runs and the
// weekly analysis through the configured session provider, merges on green CI where the config allows it, cleans up daily, and stops
// everything on `stop`; `end` ends the watcher alone, and the next start picks up its running workers from jobs.json. A supervisor runs
// it and starts it again after an end no stop asked for (supervisor.mts); the user's service manager runs the supervisor and starts it
// again after a kill or a reboot (service.mts). No agent runs until a worker starts. SIGUSR1 (`poll`) wakes
// it early, as a change does, and that poll reads the ready issues too.
// Usage: node cedarloom.mts start [--debug] | stop | end | status | resources [--since <t>] | list | poll | cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>
//   | logs [--since <t>] [--level <level>] [-n <lines>] | sensitive <json> | clones <json> | actions --since <t>
import { execFile, execFileSync, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, statfsSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { parseArgs } from 'node:util';
import { levelAt } from '@cedarloom/config/config';
import { workerHost, workerTools } from '@cedarloom/providers/session/registry';
import { imageRepository } from '@cedarloom/providers/sandbox/registry';
import { PROVIDERS, type SessionLink, type Status } from '@cedarloom/contracts/session';
import type { Kept as Refused } from '@cedarloom/contracts/session';
import { hookFreeGit } from '@cedarloom/shared/git';
import { parseQuestion, QUESTION } from '@cedarloom/shared/question';
import { budget, calls, onRateLimit } from '@cedarloom/providers/registry';
import { DEFAULTS as HOST_DEFAULTS, endContainers, followUpThrottle, idleJobs, measureMachine, readMachine, type HostConfig, type Machine } from './capacity.mts';
import { keepPoll, pastReadings, readResources, type Resources } from './resources.mts';
import { BRANCH } from '@cedarloom/config/policy';
import { escaped, watcherEnv } from '@cedarloom/shared/child';
import { guardProblem } from '@cedarloom/guard/probe';
import { LEVELS, logLines, readLog, rotate, stamp, type Level, type LogLevel } from '@cedarloom/shared/log';
import { extensionNotify } from '@cedarloom/extensions/notify';
import { notify, notifyUrl, send } from '@cedarloom/providers/notify/registry';
import { cleanAgentWorktrees, cleanBranches, cleanUnlisted, expiredRuns, finished, heldPaths, jobsAt, mergedLookup, nextCleanup, pruneDependencies, retain, retire, salvageDue, staleContainers, sweepCompileCache, sweepRuns, sweepSessions, unlisted, unlistedKept, walk } from './cleanup.mts';
import { actionCounts, actionNotices } from '@cedarloom/guard/action-log';
import { prober, waker } from './events.mts';
import { ANSWERS, dockerReadings, readings, step, type Incident } from './machine.mts';
import { ENTRY_ID, isMarks, marked } from './attention-marks.mts';
import { ENTRY, entryOf, queued, refOf, resolve, type Place, type QueueEdit } from './queue.mts';
import { PLANNED_REASONS, runsOf, supervise, took, type PlannedReason } from './supervisor.mts';
import { load, manager, unload } from './service.mts';
import { applied, capOf, keysOf, next as nextCap, overrides, parse as parseCaps, VALUE, type Caps } from './caps.mts';
import { CAPS as DEFAULT_CAPS, measure as usageOf, NAMES, onOf, type Metric } from '@cedarloom/shared/metrics';
import { since as sinceOf, within } from './tasks.mts';
import { type Outcome } from '@cedarloom/shared/task-record';
import { TOOK, capDefault, withoutBots, defaultComment, capStopped, labelComment, NO_TRY, OUT_OF_TIME, POLL, questionComment, QUICK_MINUTES, heldFiles, pace, workerEnd, type Budget, type OwnerLists, type Pr } from './watch.mts';
import { acquireClaim, activeClaims, appendEvent, checkSummary, effectiveClaimKeys, isStage, listRuns, readJournal, reduceRun, releaseClaim, runsRoot, type GateState, type RunState } from '@cedarloom/flow/journal';
import { requireProgram, withLock } from '@cedarloom/shared/lock';
import { signalGroup } from '@cedarloom/shared/process-group';
import { OWNER_KIND_NAMES } from '@cedarloom/contracts/owner-paths';
import { NEEDS_HUMAN } from '@cedarloom/shared/ranks';
import { claimRun, isTakeRun, takeMoved, unsandboxed } from './run-journal.mts';
import { askOf, ATTENTION, CAPS, CLEAN_NOW, noTried, type Cleaned, cleaned, cloneDir, cloneOf, CLONES, isClone, rememberAll, comment, COMMIT, type Config, cwds, DIR, dropLabel, edited, exec, HEARTBEAT, homeOf, POLL_STATE, HOUR, isUp, type Job, JOBS, labelsOf, lead, live, loader, log, logAt, type Memory, message, MISHAP, missingJob, mappedOf, namesOf, note, noteHeld, notes, NOTES, ownerLabel, ownerLift, ownRepository, ownState, pending, type Poll, type PolledEntry, type PolledRepo, type Proc, PULLS, QUEUE, type Queued, readJobs, readJson, removals, repoConfig, repositoryOf, RESOURCES, SALVAGE, setUserConfig, STOP_REASON, syncCancelled, type TakesSnapshot, trackerOf, unlabel, VERSION, watched, watchEntries, WATCHER, type Watcher, writeJobs, writeJson, configFileOf } from './common.mts';
import { capabilitiesOf, ciWaited, collectEnded, configDirs, DISK_FLOOR, ended, endWaits, expireRefusals, GONE, limitOf, markStopped, NO_RESULT_ENDS, provider, QUEUE_READ, readCaps, runStart, scopesNow, spent, startAll, timesOf } from './starts.mts';
import { agentPost } from '@cedarloom/shared/thread';
import { closeDone, continueLimited, defaulted, isTaken, labelTimes, late, limitEnd, setAside, stalled, texts, uncapped, wait, waitsOn } from './ends.mts';
import { markRed } from './red.mts';
import { noPools, reapIdle, serverIdOf, serversUp, stopServer, syncPools } from './model-servers.mts';
import { flowHooks, holdRunSlots, openBlockers, resolveClass, settleFlowRuns, taskRisk } from './issues.mts';
import { gradeModels, storedSources } from '@cedarloom/config/model-override';
import { expired, OVERRIDES, readOverrides, type Stored, storedOf } from './overrides.mts';
import { noteOwnerSettings } from './owner-settings.mts';
import { advanceFlowRuns, endFlowRun, flowOverrideSteps, flowStepEnded, mayEndDone, openFlowRuns, pickAt, queueFlowSteps, stepRuns, stopFlowRun } from './flow-runner.mts';
import { endAnalysis, fileHealthIssues, pollLeftover, stopLeftover } from './runs.mts';
import { ALERT_POLL, counted, countJob, pollRepo, retireClosed } from './poll.mts';
import { batchCommand, BATCH_USAGE } from './batch-command.mts';
import { refreshViews } from '@cedarloom/extensions/views';
import { startTime } from '@cedarloom/shared/lock';
import { sameRepo } from '@cedarloom/shared/repository';
const { result: RESULT, jobContainers, removeContainers } = workerTools;

// The least time between the end of a poll and one a change or `poll` wakes early, so they cost at most a poll a minute (docs/watcher/index.md#change-probe).
const HINT_GAP = 60_000;
// The providers whose job folders lie in <state>/cedarloom/session/<provider>/.
const UNLISTED_PROVIDERS = ['plain', 'terminal'];
const STOP_WAIT = 10 * 60_000;
// The polls in a row whose machine reading failed after which paused follow-ups resume (throttleFollowUps).
const UNREAD_POLLS = 3;
// How long a follow-up stays paused for machine pressure: it holds its memory while paused, so the readings may not recover without it.
const PAUSE_LIMIT = 30 * 60_000;
// How long start waits for the supervisor it started to name itself.
const START_WAIT = 30_000;
const CAP_USAGE = 'cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>';
const MODEL_USAGE = 'model list | model choices <owner/repo#n|KEY-n> | model set <owner/repo#n|KEY-n> <cli|app> <model:<value>|effort:<value>|vendor:<value>>... [--expect <iso time|none>] [--until <iso time>] | model clear <owner/repo#n|KEY-n> [--expect <iso time|none>]';
const QUEUE_USAGE = 'queue add|move|remove <owner/repo#n | KEY-n> [<position>]';
const ATTENTION_USAGE = 'attention list | attention seen|resolve|restore <id>...';
const TAKE_USAGE = 'take <owner/repo#n>';
const HANDBACK_USAGE = 'handback <owner/repo#n> [--push | --discard] [--stage build|review|merge] [--summary <text>]';
const GATE_USAGE = 'gate approve|reject <owner/repo#n> [--head <sha>] [--reason <text>]';
const CANCEL_USAGE = 'cancel <owner/repo#n>';
const SELF = fileURLToPath(import.meta.url);
onRateLimit((line) => log(line, 'warn'));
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
// The claims of the takes' runs: a job's own run holds none, and the runs of ended jobs stay until the daily cleanup.
const takeClaims = () => activeClaims({ only: isTakeRun });
// Active claims from open run journals. Always preserves readable active claims; when runs/ or any take's run journal (claimRun)
// cannot be read, marks partial: true so previously taken jobs and affected runs fail closed. A job's own run holds no take.
function readActiveTakes(say: (line: string, level: Level) => void = log): TakesSnapshot {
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
const takenOf = (takes: TakesSnapshot, job: Job, jobs: Job[]): string | null => {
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
const linkOf = (session: unknown): SessionLink | null => {
  const l = session as Partial<SessionLink> | null | undefined;
  return l && typeof l === 'object' && typeof l.id === 'string' && l.id && typeof l.open === 'string' && l.open ? { id: l.id, open: l.open } : null;
};
const jobAt = (job: Job) => `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
// Whether job's take is recorded taken, its worker's exit confirmed (stopForTake), by the take runs the poll read.
const takenStopped = (takes: TakesSnapshot, job: Job, jobs: Job[]) => keysOf(job, jobs).some((k) => Object.hasOwn(takes.claims, k) && takes.runs.some((r) => r.runId === takes.claims[k]!.runId && r.claim.state === 'taken'));
// How long `take` and `stop` wait for another caller's stop of the same take: a plain stop takes up to ten seconds.
const TAKE_STOP_WAIT = 60_000;
// Stops the worker of job for its take of generation, and records the claim taken once its exit is confirmed: the stop returned with
// no container kept running or unread, and its status reads no worker that runs or waits, or its provider no longer knows the job.
// Under the take run's stop.lock, waited for up to wait ms, so `take`, a poll and `stop` never stop one take's worker at once; inside it
// a claim already taken is not stopped again, as its worktree may be the owner's by now, and one no longer active at generation throws.
// Throws while the worker may still run. Returns the status it read, if any.
function stopForTake(job: Job, generation: number, wait = TAKE_STOP_WAIT): Status | undefined {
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
function finishTake(run: RunState, jobs: Job[]) {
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
const releaseOf = (takes: TakesSnapshot, job: Job) => {
  const claim = takes.runs.find((r) => r.runId === claimRun(job.job))?.claim;
  return claim && !claim.active && claim.acquiredAt !== null && claim.releasedAt !== null ? (claim as typeof claim & { acquiredAt: string; releasedAt: string }) : undefined;
};
// Marks job for the take at (null: none): a new take sets takenAt and clears the last release and its stage, and a follow-up the
// machine's limits paused is paused no more once its take is recorded taken (stopped, or a release of a taken claim), as the take
// stopped its worker. The end of a
// take is marked once (released), with the stage its release names, which ends its owner wait; so is a take of the job's run that
// was taken and released between two polls, which no poll saw taken. True when job changed.
function markTaken(job: Job, take: string | null, stopped: boolean, now: number, release: ReturnType<typeof releaseOf>): boolean {
  let changed = false;
  if (take !== null && (job.takenAt !== take || job.released !== undefined)) { job.takenAt = take; delete job.released; delete job.stage; changed = true; }
  if (stopped && job.paused) { delete job.paused; endWaits(job, now, 'unwatched'); changed = true; }
  if (take === null && (isTaken(job) || (release !== undefined && !(Date.parse(release.releasedAt) <= Date.parse(job.released ?? ''))))) {
    if (release !== undefined) job.takenAt = release.acquiredAt;
    job.released = new Date(now).toISOString();
    // A flow run's step job continues its step's worker at any stage: its run goes on at that step.
    if (job.flow) job.stage = 'build';
    else if (release?.stage) job.stage = release.stage;
    else delete job.stage;
    if (release?.state === 'taken' && job.paused) { delete job.paused; endWaits(job, now, 'unwatched'); }
    endWaits(job, now, 'owner');
    changed = true;
  }
  return changed;
}
// The outcome of a worker that ended. One with a pull request, a follow-up, has none, the merge or close of that pull request decides,
// unless it ran out of time, `cedarloom stop` stopped it (the watcher stops a waiting worker when a reply starts the next) or it
// failed. One without a pull request whose result file holds a question ends as question.
export const outcomeOf = (job: Pick<Job, 'outOfTime' | 'stalled' | 'capped' | 'stopped' | 'pr' | 'refused'>, s: Pick<Status, 'status' | 'result'>): Exclude<Outcome, 'merged' | 'closed'> | null => (job.outOfTime ? (job.capped ? 'capped' : job.stalled ? 'stalled' : 'timed out') : job.stopped ? 'stopped' : job.pr === undefined && s.result?.question ? 'question' : s.status === 'failed' ? (job.refused ? 'refused' : 'failed') : job.pr !== undefined ? null : s.status === 'stopped' ? 'stopped' : 'failed');

// A status read that failed on a missing job folder or job.json: each provider prints the read's error on a line of its stderr.
const gone = (e: unknown, id: string) => /^ENOENT: .*[\\/]([^\\/]+)[\\/]job\.json'$/m.exec(String((e as { stderr?: string }).stderr ?? ''))?.[1] === id;
// Sends the queued notices through the notify providers.
export async function sendNotices(userFile: string | undefined) {
  for (const text of pending.splice(0)) await notify(text, userFile, log, extensionNotify);
}
// A regenerate job past this many active minutes is stopped; each of its steps stops after 30 (regenerate.mts).
const REGENERATE_MINUTES = 60;

// Whether job is past the wait limit at now: a wait of a cause other than unwatched lasts, and its run's waits less the time no watcher
// ran reach hours (the user config's caps.waits).
function pastWaits(job: Pick<Job, 'started' | 'begun' | 'waited' | 'released'>, now: number, hours: number): boolean {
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

// The owner's queue (queue.json), read as ready issues are: at start, every 10 minutes, on `poll` (which the cedarloom command's queue
// edits send) and on the next poll after a queued start found no room. Gives the issues it starts by the repository they build in
// (queue.mts resolve): a watched repository's own, and an outside tracker's that the user config's providers.issueMap maps to a watched
// repository, with that tracker; logs each held entry once and takes its closed entries out of the file. A file that cannot be read
// holds the queue, logged.
function readQueue(repos: [string, string | undefined][], memory: Memory): Map<string, Queued[]> {
  const found = new Map<string, Queued[]>();
  let entries: unknown;
  try { entries = readJson<unknown>(QUEUE, []); } catch (e) { note(memory, 'queue', `not read: ${message(e)}`, 'warn'); return found; }
  if (!Array.isArray(entries) || !entries.every((e) => typeof e === 'string')) { note(memory, 'queue', 'not read: not a list of issues', 'warn'); return found; }
  memory.seen.delete('queue');
  const watched = new Map(repos.map(([repo]) => [repo.toLowerCase(), repo]));
  const place: Place = (tracker) => {
    const own = watched.get(tracker.toLowerCase()), mapped = mappedOf(tracker);
    if (own !== undefined && mapped) return `${tracker} is both a watched repository and a providers.issueMap key`;
    if (own !== undefined) return { repo: own };
    if (!mapped) return `${tracker} is not watched and not in providers.issueMap`;
    return watched.get(mapped.repo.toLowerCase()) === undefined ? `${tracker} maps to ${mapped.repo}, which is not watched` : { repo: watched.get(mapped.repo.toLowerCase()) as string };
  };
  type Issue = Omit<Queued, 'queued'> & { state: string; pulled: boolean };
  const read = new Map<string, Issue>();
  // A queued issue: its state, text, labels and the pull requests that close it, read through its tracker's provider.
  const issue = (ref: string) => {
    const { tracker = '', n = 0, key = false } = entryOf(ref) ?? {};
    const at = place(tracker);
    if (typeof at === 'string') throw new Error(at);
    const k = ref.toLowerCase();
    if (!read.has(k)) {
      const found = trackerOf(tracker).issue(tracker, n);
      if (!found) throw new Error(`${ref} is no issue`);
      // An open pull request from the repository itself that closes it (a worker's `Closes` line links one; an outsider's comes from a fork).
      const pulled = found.closedBy.some((p) => p.state === 'OPEN' && !p.isCrossRepository);
      const outside = sameRepo(at.repo, tracker) ? {} : { tracker, key };
      read.set(k, { number: n, title: found.title, state: found.state, labels: found.labels.map((name) => ({ name })), ...(found.assignees ? { assignees: found.assignees } : {}), createdAt: found.createdAt, updatedAt: found.updatedAt, body: found.body, pulled, ...outside });
    }
    return { repo: at.repo, tracker, key, n, ...(read.get(k) as Issue) };
  };
  const { start, held, closed } = resolve(entries, (ref) => {
    const i = issue(ref);
    return { open: i.state === 'OPEN', labels: i.labels.map((l) => l.name), pulled: i.pulled, blockers: () => openBlockers(i.tracker, i.n, i.key) };
  }, place, labelsOf);
  for (const entry of entries) {
    const why = held.find((h) => h.entry === entry);
    if (why) noteHeld(memory, `queue ${entry}`, `held: ${why.reason}`);
    else memory.seen.delete(`queue ${entry}`);
  }
  if (closed.length) {
    // Read again, under the lock the cedarloom command's edits take. A failed write leaves them for the next poll.
    try {
      edited(QUEUE, () => writeJson(QUEUE, readJson<string[]>(QUEUE, []).filter((e) => !closed.some((c) => c.toLowerCase() === e.toLowerCase()))));
      log(`queue: ${closed.join(', ')} closed, out of the queue`);
    } catch (e) { log(`queue: ${closed.join(', ')} closed, not taken out: ${message(e)}`, 'warn'); }
  }
  for (const { ref, position, head } of start) {
    const { repo, n, title, labels, assignees, createdAt, updatedAt, body, tracker, key } = issue(ref);
    const outside = sameRepo(repo, tracker) ? {} : { tracker, key };
    found.set(repo.toLowerCase(), [...(found.get(repo.toLowerCase()) ?? []), { number: n, title, labels, ...(assignees ? { assignees } : {}), createdAt, updatedAt, body, queued: position, ...(head ? { head } : {}), ...outside }]);
  }
  return found;
}

// The most pull requests the count query lists in one query (readHeads).
const LISTED = 500;

// Each watched repository's default branch, whether its newest commit is red, into memory.red before any start, and its number of open
// pull requests into memory.open: one read (openPullRequests) per 50 repositories of one repository provider. A repository with open
// pull requests at the last read also gets their list, as gh pr list gives it, into memory.lists: the count then plus 10, newest first,
// below 100 at that read (pollRepo). A read that fails (a repository gone, say), and a repository whose providers cannot be read, leave
// those repositories red as their last read had them, and without a count or list.
function readHeads(repos: [string, string | undefined][], memory: Memory) {
  const open = (memory.open ??= new Map()), lists = (memory.lists ??= new Map());
  const before = new Map(open);
  open.clear();
  lists.clear();
  const byProvider = new Map<string, [string, string | undefined][]>();
  for (const entry of repos) {
    let name: string;
    try { name = namesOf(entry[0]).repository; } catch (e) { note(memory, `${entry[0]} providers`, `not read, its default branch taken as at its last read: ${message(e)}`, 'warn'); continue; }
    memory.seen.delete(`${entry[0]} providers`);
    byProvider.set(name, [...(byProvider.get(name) ?? []), entry]);
  }
  for (const [provider, group] of byProvider) for (let i = 0; i < group.length; i += 50) {
    const part = group.slice(i, i + 50);
    // The size of each list asked, 0 for none: at most LISTED pull requests a query, so it stays well below GitHub's node limit, which
    // counts each list's labels and checks as asked; a repository past it lists by gh pr list (pollRepo).
    let left = LISTED;
    const asked = part.map(([repo]) => {
      const last = before.get(repo.toLowerCase()) ?? 0;
      // A list of 100 comes back full every time: gh pr list reads it.
      const n = last && last < 100 ? Math.min(100, last + 10) : 0;
      if (n > left) return 0;
      left -= n;
      return n;
    });
    try {
      const found = repositoryOf(part[0]?.[0] ?? '').openPullRequests(part.map(([repo], j) => ({ repo, list: asked[j] ?? 0 })));
      part.forEach(([repo], j) => {
        const got = found[j];
        if (typeof got?.count === 'number') open.set(repo.toLowerCase(), got.count);
        if (got?.prs && asked[j]) lists.set(repo.toLowerCase(), { prs: got.prs, asked: asked[j] ?? 0 });
        const head = got?.head;
        markRed(memory.red, repo, head && COMMIT.test(head.oid) ? { oid: head.oid, state: ownState(repo, head.oid, head.state).state } : null);
      });
      memory.seen.delete(`default branches ${provider} ${i}`);
    } catch (e) { note(memory, `default branches ${provider} ${i}`, `not read, taken as at their last read: ${message(e)}`, 'warn'); }
  }
}

// Pauses running follow-ups past a hard machine-wide threshold and resumes paused ones once the readings recover (capacity.mts
// followUpThrottle). One paused PAUSE_LIMIT resumes whatever the readings, and is not paused again. Returns true when any job changed state.
export function throttleFollowUps(
  jobs: Job[],
  running: Set<string>,
  host: { config: HostConfig | null; machine: Machine | null },
  act: (job: Job, command: 'pause' | 'resume') => { paused?: unknown; resumed?: unknown; reason?: unknown } = (j, cmd) => provider(j.sessionProvider, cmd, j.job) as { paused?: unknown; resumed?: unknown; reason?: unknown },
  now = Date.now(),
): boolean {
  const followUps = jobs.filter((j) => !j.handled && !isTaken(j) && !j.stopped && !j.outOfTime && !j.limited && !j.waitedOut && !j.regenerate && j.followUp === true && running.has(live(j)) && (j.paused || !waitsOn(j, 'owner')));
  const overdue = followUps.filter((j) => j.paused && (j.waited ?? []).some((w) => w.cause === 'unwatched' && w.to === undefined && now - Date.parse(w.from) >= PAUSE_LIMIT));
  const decision = followUpThrottle(host.machine, host.config, followUps.filter((j) => !j.pauseSpent && !overdue.includes(j)));
  const steps: [Job, 'pause' | 'resume', string][] = [
    ...overdue.map((j): [Job, 'resume', string] => [j, 'resume', `paused ${PAUSE_LIMIT / 60_000} minutes, the longest a pause lasts`]),
    ...decision.jobs.flatMap((id): [Job, 'pause' | 'resume', string][] => {
      const job = followUps.find((j) => j.job === id);
      return job && decision.action !== 'none' ? [[job, decision.action, decision.reason ?? '']] : [];
    }),
  ];
  let changed = false;
  for (const [job, command, reason] of steps) {
    const at = `${job.repo}${job.pr === undefined ? ` ${job.branch}` : `#${job.pr}`}`;
    try {
      const out = act(job, command);
      if (command === 'pause') {
        if (out.paused === true) {
          job.paused = true;
          wait(job, 'unwatched', now);
          changed = true;
          log(`${at}: worker ${job.job} paused: ${reason}`, 'warn');
        } else log(`${at}: worker ${job.job} not paused: ${escaped(String(out.reason ?? 'not supported'))}`, 'warn');
      } else if (out.resumed === true) {
        delete job.paused;
        if (overdue.includes(job)) job.pauseSpent = true;
        endWaits(job, now, 'unwatched');
        changed = true;
        log(`${at}: worker ${job.job} resumed: ${reason}`);
      } else log(`${at}: worker ${job.job} not resumed: ${escaped(String(out.reason ?? 'not supported'))}`, 'warn');
    } catch (e) {
      log(`${at}: worker ${job.job} not ${command === 'pause' ? 'paused' : 'resumed'}: ${message(e)}`, 'warn');
    }
  }
  return changed;
}

const APP_BOT_TTL = 60 * 60_000;
const APP_BOT_RETRY = 5 * 60_000;
const APP_BOT_KEEP = 6 * APP_BOT_TTL;
// Resolves and caches the configured GitHub App's canonical <slug>[bot] login from GET /app (user config only), refreshed hourly.
// Null without an App. Fails closed (undefined, which counts as no bot) on any error so no bot login is ever guessed from pull request
// or issue metadata, and a check that would end for good on a missing login can wait for the next poll. A failed refresh keeps the
// login GET /app gave for the same App and key up to APP_BOT_KEEP after it was read, and a failed lookup is tried again after
// APP_BOT_RETRY, not on every poll.
function resolveAppBot(memory: Memory): string | null | undefined {
  let app: ReturnType<typeof workerTools.configuredApp>;
  try { app = workerTools.configuredApp(); } catch (e) {
    delete memory.appBotCache;
    delete memory.appBotRetry;
    note(memory, 'github app bot login', `not read: ${message(e)}`, 'warn');
    return undefined;
  }
  if (!app) {
    delete memory.appBotCache;
    delete memory.appBotRetry;
    memory.seen.delete('github app bot login');
    return null;
  }
  const key = `${app.client}\0${process.env['GH_HOST'] || 'github.com'}\0${JSON.stringify(app.key)}`;
  const cached = memory.appBotCache?.key === key && Date.now() - memory.appBotCache.at < APP_BOT_KEEP ? memory.appBotCache : undefined;
  if (cached && Date.now() - cached.at < APP_BOT_TTL) return cached.login;
  if (memory.appBotRetry?.key === key && Date.now() - memory.appBotRetry.at < APP_BOT_RETRY) return cached?.login;
  try {
    const login = workerTools.appBotLogin(app);
    memory.appBotCache = { key, login, at: Date.now() };
    delete memory.appBotRetry;
    memory.seen.delete('github app bot login');
    return login;
  } catch (e) {
    if (!cached) delete memory.appBotCache;
    memory.appBotRetry = { key, at: Date.now() };
    note(memory, 'github app bot login', `not read: ${message(e)}${cached ? `, the last one (${cached.login}) kept` : ''}`, 'warn');
    return cached?.login;
  }
}

// A repository of a watch.owners listing whose poll failed with a new error may be gone (deleted or renamed): its owner is listed again
// now, unless this poll listed it already, and one the new listing leaves out is dropped from this poll's repositories, so pulls.json
// loses it. One with a watch entry is kept: its error is a config mistake the owner must see. A listing that fails keeps the last one
// (watched), so a transient error drops nothing, and an error that repeats waits for the hourly listing.
function dropUnlisted(cfg: Config, memory: Memory, listedFrom: number, repos: [string, string | undefined][], failed: string[]) {
  const entries = watchEntries(cfg.watch);
  const owners = new Set(failed.filter((r) => !entries.has(r)).map((r) => r.split('/')[0] ?? ''));
  const stale = [...owners].flatMap((o) => { const listing = memory.discovered.get(o); return listing && listing.at < listedFrom ? [listing] : []; });
  if (!stale.length) return repos;
  for (const listing of stale) listing.at = 0;
  const still = new Set(watched(cfg, memory).map(([repo]) => repo.toLowerCase()));
  return repos.filter(([repo]) => {
    if (still.has(repo.toLowerCase())) return true;
    log(`${repo}: not listed by its owner any more, dropped from the watcher's state`);
    memory.seen.delete(repo);
    return false;
  });
}

// The jobs of the repositories dropUnlisted dropped end with them: each unhandled one is stopped where it runs and marked handled, so
// no poll checks, continues or reports it again. A stop that fails is logged; the job is marked all the same, as no later poll drops
// the repository again.
function endUnlisted(jobs: Job[], dropped: Set<string>) {
  const unlisted = jobs.filter((j) => !j.handled && dropped.has(j.repo.toLowerCase()));
  for (const job of unlisted) {
    try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: worker ${job.job} not stopped: ${message(e)}`, 'warn'); }
    job.stopped = true;
    job.handled = true;
    ended(job, 'stopped', { status: 'stopped', result: null, reason: 'stopped by the watcher: its repository is not listed by its owner any more' });
    endWaits(job, Date.now());
    log(`${job.repo}: worker ${job.job} ended, its repository is not listed by its owner any more`);
  }
  if (unlisted.length) writeJobs(jobs);
}

// The repositories (lower case) that failed on each config file, until the file reads without errors; a file refused before any repository polls has none.
const refusedBy = new Map<string, Set<string>>();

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

// The machine checks (machine.mts), before each poll, on the engine the user config names (containerEngine) and no other: an unused
// engine holds nothing. Each failed check is logged; a notification goes out at an incident's start and at its recovery, and a Podman
// that does not answer gets one `podman machine start` per incident, which the poll does not wait for.
export async function checkMachine(machine: { incident: Incident | null }) {
  const cfg = loader([]);
  const engine = cfg.containerEngine;
  if (engine === null) {
    if (machine.incident) log('machine check: no containerEngine, the machine incident ends');
    machine.incident = null;
    return;
  }
  // An incident of the engine the config named before ends: the other engine never reads its check.
  if (machine.incident && !machine.incident.reading.command.startsWith(`${engine} `)) {
    log(`machine check: containerEngine is ${engine} now, the machine incident ends`);
    machine.incident = null;
  }
  // An engine on no folder of PATH fails its answers check.
  const run = (args: string[]) => execFileSync(requireProgram(engine), args, { encoding: 'utf8', env: watcherEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, killSignal: 'SIGKILL', windowsHide: true });
  const now = engine === 'docker' ? dockerReadings(run) : readings(run, process.platform === 'linux');
  for (const r of now) if (!r.ok) log(`machine check: ${r.check} failed (${r.value})`, 'warn');
  const { incident, notification } = step(machine.incident, now);
  machine.incident = incident;
  if (incident && !incident.started && now.some((r) => r.check === ANSWERS && !r.ok)) {
    incident.started = true;
    const done = (e: unknown) => (e ? log(`machine check: podman machine start failed: ${message(e)}`, 'warn') : log('machine check: podman machine start ran'));
    try { execFile(requireProgram('podman'), ['machine', 'start'], { env: watcherEnv(), timeout: 5 * 60_000, killSignal: 'SIGKILL', windowsHide: true }, done); } catch (e) { done(e); }
  }
  if (notification) await notify(notification, cfg.files.user, log, extensionNotify);
}

// The guard's newest failure to run on this host, which hooks/guard/guard.mts keeps in guard-failure.json, and, at the watcher's start
// and hourly after, a guard hook of the watcher's own plugin copy that does not run (packages/guard/src/probe.mts): each logged as an error
// and returned as the owner's notice, once per cause a day, which guard-noticed.json keeps for each. A file that holds no failure throws.
let probed = 0;
type Noticed = { at: string; cause: string; sent: number };
export function guardFailures(now = Date.now()): string[] {
  const noticed = readJson<{ kept?: Noticed; probe?: Noticed }>(join(DIR, 'guard-noticed.json'), {});
  const found: { source: 'kept' | 'probe'; at: string; agent: unknown; cause: unknown }[] = [];
  if (now - probed >= HOUR) {
    probed = now;
    const problem = guardProblem();
    if (problem) found.push({ source: 'probe', at: new Date(now).toISOString(), agent: 'the watcher\'s plugin copy', cause: `its hook does not run: ${problem}` });
  }
  const kept = readJson<unknown>(join(DIR, 'guard-failure.json'), null);
  if (kept !== null) {
    if (typeof kept !== 'object' || typeof (kept as Record<string, unknown>)['at'] !== 'string') throw new Error('guard-failure.json holds no failure');
    const { at, agent, cause } = kept as { at: string; agent?: unknown; cause?: unknown };
    if (!(Date.parse(at) <= Date.parse(noticed.kept?.at ?? ''))) found.push({ source: 'kept', at, agent, cause });
  }
  const notices: string[] = [];
  for (const f of found) {
    const cause = escaped(String(f.cause).slice(0, 200)), last = noticed[f.source];
    if (cause === last?.cause && now - last.sent < 24 * HOUR) continue;
    const repair = f.agent === 'opencode' ? 'run git restore . and git pull in the clone of its plugin' : 'run cedarloom update';
    const line = `the guard could not run on ${escaped(String(f.agent).slice(0, 40))} at ${escaped(f.at.slice(0, 40))} (${cause}): ${repair}, then cedarloom doctor`;
    log(`guard: ${line}`, 'error');
    notices.push(`CedarLoom: ${line}.`);
    noticed[f.source] = { at: f.at, cause, sent: now };
  }
  if (notices.length) writeJson(join(DIR, 'guard-noticed.json'), noticed);
  return notices;
}

// With notify.heartbeat in the user config, one GET to that URL after a finished poll, to `<url>/fail` while a machine incident is
// open, so a service such as healthchecks.io reports a watcher that went quiet (https://healthchecks.io/docs/signaling_failures/).
// heartbeat.json keeps the last ping's time and whether it was sent, which `cedarloom doctor` shows; why one failed is in the log only,
// so no text of the response reaches the file.
export async function heartbeat(userFile: string | undefined, failing: boolean) {
  const url = notifyUrl(userFile, 'heartbeat', 'heartbeat', log);
  if (!url) return;
  const why = await send(failing ? `${url.replace(/\/+$/, '')}/fail` : url, {}, 'heartbeat', log);
  try { writeJson(HEARTBEAT, { at: new Date().toISOString(), sent: why === null }); } catch (e) { log(`heartbeat.json not written: ${message(e)}`, 'warn'); }
}

// The paths every process of this user holds open, working folders included, from one lsof run; openPaths: none, logged, when lsof
// fails.
const lsofPaths = () => heldPaths(exec(requireProgram('lsof'), ['-n', '-P', '-w', '-F', 'n']));
const openPaths = (kept: string) => {
  try { return lsofPaths(); } catch (e) { log(`cleanup: open files not read, ${kept} kept: ${message(e)}`, 'warn'); return undefined; }
};
const MIB = 2 ** 20;
const logRemovals = (at: string, out: { removed: { path: string; bytes: number }[]; failed: { path: string; why: string }[] }) => {
  for (const r of out.removed) log(`${at}: removed ${r.path} (${(r.bytes / MIB).toFixed(1)} MiB on disk)`);
  for (const f of out.failed) log(`${at}: ${f.path} not removed: ${f.why}`, 'warn');
};
// Claude Code's session scratch root, as its CLAUDE_CODE_TMPDIR documents it, and its config folders: each ~/.claude* folder and
// CLAUDE_CONFIG_DIR.
const scratchRoot = () => {
  const set = process.env['CLAUDE_CODE_TMPDIR'];
  return join(set && isAbsolute(set) ? set : process.platform === 'darwin' ? '/tmp' : tmpdir(), `claude-${process.getuid?.()}`);
};

// A row of clean --dry-run: one job folder the cleanup covers, its age in days (since its start; for a folder no jobs.json record
// lists, since its last change), the size of its worktree (of the job folder for an unlisted one; null when not read) and what the
// cleanup would do with it, why.
type CleanRow = { job: string; repo: string | null; pr: number | null; age: number; bytes: number | null; verdict: 'remove' | 'salvage' | 'prune dependencies' | 'keep'; reason: string };

// The cleanup's verdict on each job folder it covers (cleanup), changing nothing: each jobs.json job, then each job folder of
// UNLISTED_PROVIDERS that no record lists. A built-in provider answers through its cleanup's --dry-run; an extension session provider, whose
// cleanup may not know that flag, is not asked.
function cleanPlan(): CleanRow[] {
  const now = Date.now(), day = 24 * HOUR;
  const size = (path: string | undefined) => { if (!path) return null; try { return walk(path).bytes; } catch { return null; } };
  const dry = (name: string, id: string) => provider(name, 'cleanup', id, '--dry-run') as Refused;
  const date = (time: number) => new Date(time).toISOString().slice(0, 10);
  let open: string[] | undefined;
  try { open = lsofPaths(); } catch { open = undefined; }
  const { jobs } = readJobs();
  const rows: CleanRow[] = [];
  for (const job of jobs.filter((j) => !j.continued)) {
    const row = (bytes: number | null, verdict: CleanRow['verdict'], reason: string) => rows.push({ job: job.job, repo: job.repo, pr: job.pr ?? null, age: Math.floor((now - Date.parse(job.started)) / day), bytes, verdict, reason });
    try {
      if (!PROVIDERS.includes(job.sessionProvider)) { row(null, 'keep', 'not checked: an extension session provider'); continue; }
      const { daysKept: days } = loader(['--repo', job.repo]);
      const s = provider(job.sessionProvider, 'status', job.job) as Status;
      const bytes = size(s.worktree);
      const pr = job.pr === undefined ? null : repositoryOf(job.repo).pullRequest(job.repo, job.pr);
      const why = job.pr === undefined || job.closed ? retire(job, s.status, pr?.state ?? null, now, days) : null;
      if (why) {
        const out = dry(job.sessionProvider, job.job);
        const due = salvageDue(job, pr?.state ?? null, pr?.closedAt ?? null, now, days);
        if (out.wouldRemove) row(bytes, 'remove', why);
        else if (due && out.salvage === true) row(bytes, 'salvage', `${why}; ${out.reason}, saved to ${join(SALVAGE, job.job)} first`);
        else if (out.salvage === true && pr?.closedAt) row(bytes, 'keep', `${out.reason}; salvaged from ${date(Date.parse(pr.closedAt) + days * day)}`);
        else row(bytes, 'keep', [out.reason ?? 'refused', ...(typeof out.salvage === 'string' && pr?.closedAt ? [out.salvage] : [])].join('; '));
        continue;
      }
      const dependencies = s.worktree && finished(job, s.status) ? pruneDependencies(job, s.status, s.worktree, s.sandbox, s.repo, hookFreeGit(s.worktree), open ?? [], false).removed : [];
      const folders = `${dependencies.length} dependency folders, ${dependencies.reduce((sum, d) => sum + d.bytes, 0)} bytes`;
      if (dependencies.length) row(bytes, open ? 'prune dependencies' : 'keep', open ? folders : `${folders}, kept: no lsof to see the processes that hold them`);
      else row(bytes, 'keep', pr && !job.closed ? `its pull request is ${pr.state.toLowerCase()}` : finished(job, s.status) ? `ended; it goes ${days} days after its start` : `the worker is ${s.status}`);
    } catch (e) { row(null, 'keep', `not checked: ${message(e)}`); }
  }
  const { daysKept } = loader([]);
  const listed = new Set(jobs.map((j) => j.job));
  for (const name of UNLISTED_PROVIDERS) {
    for (const { job, dir, changed } of unlisted(join(DIR, '..', 'session', name), listed)) {
      let last = now;
      const row = (verdict: CleanRow['verdict'], reason: string) => rows.push({ job, repo: null, pr: null, age: Math.floor((now - last) / day), bytes: size(dir), verdict, reason });
      try {
        last = changed();
        if (now - last < unlistedKept(daysKept)) { row('keep', `no jobs.json record lists it; it goes ${daysKept} days after its last change`); continue; }
        const out = dry(name, job);
        row(out.wouldRemove ? 'remove' : 'keep', out.wouldRemove ? 'no jobs.json record lists it' : out.reason ?? 'refused');
      } catch (e) { row('keep', `not checked: ${message(e)}`); }
    }
  }
  return rows;
}

// clean: asks the running watcher for its daily cleanup at its next poll, which it wakes.
function cleanNow() {
  if (!lead(readJson<Watcher | null>(WATCHER, null))) throw new Error('the watcher is not running; it cleans up when it starts');
  writeFileSync(CLEAN_NOW, '', { mode: 0o600 });
  return { cleanup: 'requested', ...wakeNow() };
}

// The daily cleanup, on this machine only: removes ended workers through the provider (their containers, running ones stopped first, and images too), also for a
// repository whose config is refused, as daysKept is the machine's; prunes worktrees whose folder is gone,
// removes merged agent worktrees and deletes local branches of merged pull requests in the watched clones that exist; it makes no clone and deletes none. In a finished worker
// it keeps it removes the dependency folders, and it removes old Claude Code session scratch folders; without lsof both stay. Work only
// this machine holds stays, listed in the log, until a built-in provider salvages it daysKept days after its pull request merged or
// closed (salvageDue), and so do stopped containers outside the providers' state folders and low disk. Containers a worker
// started in the worktree of a plain job that no longer runs, or in a plain slot no job holds, go, running ones stopped first, and
// other stopped ones whose folder is gone a day after they stopped, each with the images built for it, and on those engines and containerEngine the shared dev container
// images and package cache volumes of the repositories it no longer covers. watched: what the last poll watched; the
// repositories of jobs.json that it no longer watches (archived, switched off, no longer pushable) get the cleanup too. A job folder of
// UNLISTED_PROVIDERS that no jobs.json record lists goes through the provider's cleanup daysKept days after its last change. While
// scripts (monitor.scripts) is on, the mishap detectors run last.
export function cleanup(watched: [string, string | undefined][], daysKept: number, scripts: boolean, containerEngine: string | null) {
  log('cleanup started');
  const open = openPaths('dependency folders');
  const { jobs } = readJobs();
  const repos = new Map(watched.map(([repo, path]) => [repo.toLowerCase(), [repo, path] as const]));
  for (const job of jobs) if (!repos.has(job.repo.toLowerCase())) repos.set(job.repo.toLowerCase(), [job.repo, undefined]);
  const clones: string[] = [];
  for (const [repo, path] of repos.values()) {
    const at = `cleanup ${repo}`;
    // The workers need only daysKept, which the project config may not set: they go also when the repository's config is refused.
    try {
      const { daysKept: days } = loader(['--repo', repo]);
      for (const job of jobs.filter((j) => sameRepo(j.repo, repo) && !j.continued)) {
        try {
          let s: Status;
          try {
            s = provider(job.sessionProvider, 'status', job.job) as Status;
          } catch (e) {
            // A job with a pull request stays until its pull request's closed event is written (retireClosed).
            if (job.handled && job.count === undefined && (job.pr === undefined || job.closed) && missingJob(e)) {
              jobs.splice(jobs.indexOf(job), 1);
              log(`${at}: worker ${job.job}: state gone, removed from jobs.json`);
              continue;
            }
            throw e;
          }
          const pr = job.pr === undefined ? null : repositoryOf(repo).pullRequest(repo, job.pr);
          const why = job.pr === undefined || job.closed ? retire(job, s.status, pr?.state ?? null, Date.now(), days) : null;
          if (why) {
            // The provider refuses a running worker, an unfinished git operation and a worktree with uncommitted, untracked or unpushed
            // work; a built-in one salvages that work daysKept days after its pull request closed, and removes it then.
            const salvage = PROVIDERS.includes(job.sessionProvider) && salvageDue(job, pr?.state ?? null, pr?.closedAt ?? null, Date.now(), days) ? ['--salvage', join(SALVAGE, job.job)] : [];
            const out = provider(job.sessionProvider, 'cleanup', job.job, ...salvage) as Cleaned;
            log(`${at}: worker ${job.job}: ${why}, ${cleaned(out)}`);
            if (out.removed) { jobs.splice(jobs.indexOf(job), 1); continue; }
          }
          // A provider without a worktree yet reports none.
          if (open && s.worktree) logRemovals(`${at}: worker ${job.job}`, pruneDependencies(job, s.status, s.worktree, s.sandbox, s.repo, hookFreeGit(s.worktree), open));
        } catch (e) { log(`${at}: worker ${job.job}: ${message(e)}`, 'warn'); }
      }
      writeJobs(jobs);
    } catch (e) { log(`${at}: workers not checked: ${message(e)}`, 'error'); }
    try {
      const read = repoConfig(repo);
      if (!read) { log(`${at}: no commits yet, skipped`); continue; }
      const { base } = read;
      const clone = cloneOf(repo, path, false);
      if (clone === undefined) continue;
      clones.push(clone);
      const git = hookFreeGit(clone);
      // A worktree whose folder is gone holds nothing; git marks it prunable.
      const prunable = git('worktree', 'list', '--porcelain', '-z').split('\0\0').map((record) => record.split('\0'))
        .filter((lines) => lines.some((l) => l.startsWith('prunable'))).map((lines) => lines[0]?.slice('worktree '.length));
      if (prunable.length) { git('worktree', 'prune'); log(`${at}: pruned worktrees ${prunable.join(', ')}`); }
      // shortcut: the newest 5000 merged pull requests; a branch merged before them stays, so raise the limit if such branches pile up.
      const mergedOf = mergedLookup(() => repositoryOf(repo).pullRequests(repo, { state: 'merged', limit: 5000 })
        .filter((pr) => !pr.isCrossRepository && COMMIT.test(pr.headRefOid)));
      try {
        const agents = cleanAgentWorktrees(hookFreeGit, clone, mergedOf, cwds);
        if (agents.removed.length) log(`${at}: removed agent worktrees ${agents.removed.join(', ')}`);
        for (const k of agents.kept) log(`${at}: kept agent worktree ${k.worktree}: ${k.why}`);
      } catch (e) { log(`${at}: agent worktrees not checked: ${message(e)}`, 'warn'); }
      const { deleted, kept } = cleanBranches(git, base, mergedOf);
      if (deleted.length) log(`${at}: deleted branches ${deleted.join('; ')}`);
      for (const k of kept) log(`${at}: kept branch ${k.branch}: ${k.why}`);
    } catch (e) { log(`${at}: ${message(e)}`, 'warn'); }
  }
  const listed = new Set(jobs.map((j) => j.job));
  for (const name of UNLISTED_PROVIDERS) {
    try {
      const { removed, kept } = cleanUnlisted(join(DIR, '..', 'session', name), listed, Date.now(), daysKept, (id) => {
        const out = provider(name, 'cleanup', id) as Cleaned;
        if (out.removed && out.containers && (out.containers.removed.length || out.containers.kept.length)) log(`cleanup: ${name} job folder ${id}: ${cleaned(out)}`);
        return out;
      });
      if (removed.length) log(`cleanup: ${name} job folders no jobs.json record lists, removed: ${removed.join(', ')}`);
      for (const k of kept) log(`cleanup: ${name} job folder ${k.job}, which no jobs.json record lists, kept: ${k.why}`);
    } catch (e) { log(`cleanup: ${name} job folders not read: ${message(e)}`, 'warn'); }
  }
  try {
    const expired = expiredRuns(jobs, Date.now(), daysKept * HOUR * 24);
    for (const u of expired.unreadable) log(`cleanup: run journal ${u.runId} unreadable, kept: ${u.error}`, 'warn');
    const { removed, kept } = sweepRuns(expired.runs);
    if (removed.length) log(`cleanup: run journals removed: ${removed.join(', ')}`);
    for (const k of kept) log(`cleanup: run journal ${k.run} kept: ${k.why}`, 'warn');
  } catch (e) { log(`cleanup: run journals not read: ${message(e)}`, 'warn'); }
  // The containers a worker started in the worktree of a plain job that no longer runs, in a plain slot no job holds, or in another
  // folder that is gone, which no job's cleanup reaches (staleContainers), and the images built for them; then the shared images and
  // volumes of the repositories this cleanup does not cover, named from each clone it covers as devcontainer.mts names them from a
  // worker's worktree. A clone that exists but cannot be
  // named stops this step, so no image or volume of a watched repository goes for it; one not cloned yet has none.
  try {
    const plain = join(DIR, '..', 'session', 'plain');
    const covered = new Set([...repos.values()].map(([repo, path]) => cloneDir(repo, path)).filter((dir) => existsSync(dir)).map((dir) => imageRepository(dir)));
    const roots = PROVIDERS.map((name) => join(DIR, '..', 'session', name));
    const jobs = jobsAt(roots);
    const lines = removals(removeContainers(staleContainers(jobContainers(roots, undefined, (folder) => { const held = jobs.jobsOf(folder); return held.length === 1 ? held[0]?.id : undefined; }), Date.now(), plain, jobs, (id) => workerHost('plain').alive(id) === true), { watched: covered, engines: containerEngine === null ? [] : [containerEngine] }));
    if (lines.length) log(`cleanup: worker containers: ${lines.join('; ')}`);
  } catch (e) { log(`cleanup: worker containers: ${message(e)}`, 'warn'); }
  for (const engine of ['podman', 'docker']) {
    let path: string;
    try { path = requireProgram(engine); } catch { continue; }
    try {
      const names = exec(path, ['ps', '-a', '--filter', 'status=exited', '--format', '{{.Names}}']).split('\n').filter(Boolean);
      if (names.length) log(`cleanup: ${names.length} stopped ${engine} containers, not removed: ${names.join(', ')}`);
    } catch (e) { log(`cleanup: ${engine} containers not read: ${message(e)}`, 'warn'); }
  }
  // Read again: the work above can take minutes.
  const openNow = process.getuid && openPaths('session scratch folders');
  if (openNow) {
    try { logRemovals('cleanup: session scratch', sweepSessions(scratchRoot(), configDirs(), openNow, Date.now())); } catch (e) { log(`cleanup: session scratch: ${message(e)}`, 'warn'); }
  }
  for (const path of new Set([DIR, ...clones])) {
    try {
      const disk = statfsSync(path);
      if (disk.bavail * disk.bsize < DISK_FLOOR) log(`cleanup: low disk: ${((disk.bavail * disk.bsize) / 2 ** 30).toFixed(1)} GiB free at ${path}, under ${DISK_FLOOR / 2 ** 30}`, 'warn');
    } catch (e) { log(`cleanup: free disk at ${path} not read: ${message(e)}`, 'warn'); }
  }
  try {
    if (sweepCompileCache(join(DIR, '..', 'compile-cache'), VERSION)) log(`cleanup: compile cache emptied for plugin version ${VERSION}`);
  } catch (e) { log(`cleanup: compile cache: ${message(e)}`, 'warn'); }
  // The mishap detectors print a line per cause they recorded.
  if (scripts) try { for (const line of exec(process.execPath, [MISHAP, 'detect']).split('\n').filter(Boolean)) log(`cleanup: mishap ${line}`); } catch (e) { log(`cleanup: mishaps not detected: ${message(e)}`, 'warn'); }
  log('cleanup done');
}

// The workers of jobs.json still alive, for an end line: those not handled, stopped, ended or waiting after a usage limit, a plain
// worker only while its process runs.
function alive(): string {
  const runs = (j: Job) => { try { return workerHost(j.sessionProvider).alive(j.job) !== false; } catch { return false; } };
  try {
    const n = readJobs().jobs.filter((j) => !j.handled && !j.stopped && !j.ended && !j.limited && runs(j)).length;
    return `${n} worker${n === 1 ? '' : 's'} alive`;
  } catch (e) { return `workers alive not read: ${message(e)}`; }
}

type RateLimits = Record<'core' | 'graphql', { limit: number; remaining: number; reset: number }>;
// The account's core and GraphQL rate limits, reset in epoch ms; null when the read fails. GitHub does not count this read.
function rateLimits(): RateLimits | null {
  try {
    const r = ownRepository().rateLimits();
    return { core: { ...r.core, reset: r.core.reset * 1000 }, graphql: { ...r.graphql, reset: r.graphql.reset * 1000 } };
  } catch { return null; }
}
// Each rate limit at a poll's end with what the poll's own calls spent of it: REST calls less those answered 304, and GraphQL calls.
const budgetsOf = (after: RateLimits): Budget[] => [{ ...after.core, spent: calls.rest - calls.unchanged }, { ...after.graphql, spent: calls.graphql }];

// pulls.json: per watched repository its poll time and config, per discovered watch.owners login its poll time, and per open pull
// request (owner/repo#n) its listed fields, its checks and updatedAt. A watched repository whose poll failed this cycle keeps its previous
// entry with its old poll time so it ages out after two polls; an unwatched repository is dropped.
function writePulls(cfg: Config, repos: [string, string | undefined][], polled: Map<string, PolledRepo>, discovered: Memory['discovered']) {
  const watched = new Set(repos.map(([repo]) => repo.toLowerCase()));
  let prevRepos: Record<string, PolledEntry> = {};
  let prevPulls: Record<string, Pr> = {};
  try {
    const doc = readJson<unknown>(PULLS, null);
    if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
      const r = (doc as Record<string, unknown>)['repos'];
      const p = (doc as Record<string, unknown>)['pulls'];
      if (r && typeof r === 'object' && !Array.isArray(r)) prevRepos = r as Record<string, PolledEntry>;
      if (p && typeof p === 'object' && !Array.isArray(p)) prevPulls = p as Record<string, Pr>;
    }
  } catch { /* starts over */ }
  const nextRepos: Record<string, PolledEntry> = {};
  const nextPulls: Record<string, Pr> = {};
  for (const [repo, entry] of Object.entries(prevRepos)) {
    const lower = repo.toLowerCase();
    if (!watched.has(lower) || polled.has(lower)) continue;
    nextRepos[repo] = entry;
  }
  for (const [k, pr] of Object.entries(prevPulls)) {
    const split = k.lastIndexOf('#');
    const lower = split > 0 ? k.slice(0, split).toLowerCase() : '';
    if (!watched.has(lower) || polled.has(lower)) continue;
    nextPulls[k] = pr;
  }
  for (const entry of polled.values()) {
    const { repo, prs, ...meta } = entry;
    nextRepos[repo] = meta;
    for (const pr of prs) nextPulls[`${repo}#${pr.number}`] = pr;
  }
  const recorded = new Set(Object.keys(nextRepos).map((r) => r.toLowerCase()));
  const now = new Date().toISOString();
  const owners: Record<string, string> = {};
  for (const owner of Object.keys(cfg.watch.owners)) {
    const lower = owner.toLowerCase();
    if (cfg.watch.owners[owner]?.enabled !== false && discovered.has(lower) && repos.every(([r]) => r.split('/')[0]?.toLowerCase() !== lower || recorded.has(r.toLowerCase()))) owners[owner] = now;
  }
  try { writeJson(PULLS, { owners, repos: nextRepos, pulls: nextPulls }); } catch (e) { log(`pulls.json not written: ${message(e)}`, 'error'); }
}

// notes.json at a watcher's start, empty, and after each of its polls.
const writeNotes = () => { try { writeJson(NOTES, [...notes.values()]); } catch (e) { log(`notes.json not written: ${message(e)}`, 'error'); } };

// Planned stop intent written before SIGTERM so the watcher records why a planned run ended (stop, update, restart, handover, shutdown).
// Targets match both pid and process start time (as isUp checks them) so a reused PID never inherits a stale intent.
type TargetProc = { pid: number; started: string };
type StopIntent = { reason: PlannedReason; targets: TargetProc[]; at: string };
const END_REASONS = ['restart', 'update'] as const;
const isTargetProc = (v: unknown): v is TargetProc =>
  Boolean(v && typeof v === 'object' && !Array.isArray(v) && typeof (v as TargetProc).pid === 'number' && typeof (v as TargetProc).started === 'string');
const isStopIntent = (v: unknown): v is StopIntent =>
  Boolean(v && typeof v === 'object' && !Array.isArray(v)
    && (PLANNED_REASONS as readonly string[]).includes(String((v as StopIntent).reason))
    && Array.isArray((v as StopIntent).targets) && (v as StopIntent).targets.every(isTargetProc));
const matchesTargets = (intent: StopIntent, targets: TargetProc[]) =>
  intent.targets.some((t) => targets.some((s) => s.pid === t.pid && s.started === t.started));
const hasLiveStopIntent = (): boolean => {
  try {
    const doc = readJson<unknown>(STOP_REASON, null);
    return isStopIntent(doc) && doc.targets.some((t) => isUp(t));
  } catch { return false; }
};
const readStopIntent = (targets: TargetProc[]): StopIntent | null => {
  try {
    const doc = readJson<unknown>(STOP_REASON, null);
    return isStopIntent(doc) && matchesTargets(doc, targets) ? doc : null;
  } catch { return null; }
};
const writeStopIntent = (reason: PlannedReason, targets: TargetProc[]) => {
  try { writeJson(STOP_REASON, { reason, targets, at: new Date().toISOString() }); } catch (e) { console.error(`stop-reason.json not written: ${message(e)}`); }
};
const clearStopIntent = (targets: TargetProc[]) => {
  try {
    if (!readStopIntent(targets)) return;
    unlinkSync(STOP_REASON);
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
};
const takeStopIntent = (targets: TargetProc[]): PlannedReason | null => {
  const intent = readStopIntent(targets);
  if (!intent) return null;
  try { unlinkSync(STOP_REASON); } catch { /* already gone */ }
  return intent.reason;
};

async function run(level: LogLevel) {
  logAt(level);
  // Its supervisor names itself and when it started, and is recorded only while it is still the parent: an orphan's parent is another process.
  const [named = '', supAt = ''] = (process.env[SUPERVISOR] ?? '').split(' ');
  const sup = Number(named);
  const self: Watcher = { pid: process.pid, started: startTime(process.pid) ?? '', at: new Date().toISOString(), level, ...(sup === process.ppid ? { supervisor: { pid: sup, started: startTime(sup) ?? '', at: supAt } } : {}) };
  const selfTargets: TargetProc[] = [{ pid: process.pid, started: self.started ?? '' }, ...(self.supervisor ? [{ pid: self.supervisor.pid, started: self.supervisor.started }] : [])];
  // Drop any leftover stop intent whose targets are no longer alive (or corrupt) while keeping one targeting this run or its supervisor.
  try {
    const existing = readJson<unknown>(STOP_REASON, null);
    if (existing !== null && (!isStopIntent(existing) || (!matchesTargets(existing, selfTargets) && !existing.targets.some((t) => isUp(t))))) unlinkSync(STOP_REASON);
  } catch { /* absent or unreadable */ }
  // One line for every end the process sees (all but SIGKILL and a power loss), in the log at every level but off and in watcher.json
  // for `status`.
  let ended = false;
  const end = (why: string) => {
    if (ended) return;
    ended = true;
    const line = log(`ended: ${why} after ${took(process.uptime() * 1000)}, ${alive()}`, 'error');
    try { writeJson(WATCHER, { ...self, ended: line }); } catch { /* the log holds it */ }
  };
  process.on('exit', (code) => end(`exit code ${code}`));
  // Before Node prints the stack and exits; an unhandled rejection arrives here too.
  process.on('uncaughtExceptionMonitor', (e, origin) => end(`${origin === 'unhandledRejection' ? 'unhandled rejection' : 'uncaught exception'}: ${message(e instanceof Error ? e : new Error(String(e)))}`));
  // The polls run synchronously, so a signal ends the watcher between two of them. Only SIGTERM carries a planned stop intent.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => {
    const planned = signal === 'SIGTERM' ? takeStopIntent(selfTargets) : null;
    end(planned ? `planned (${planned})` : `signal ${signal}`);
    process.exit(0);
  });
  const wake = waker();
  const probe = prober((repo, numbers) => repositoryOf(repo).pullRequestDigest(repo, numbers), (line) => log(line, 'warn'), budget.paused);
  const memory: Memory = { scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), sessionSeen: new Map(), machine: { incident: null } };
  // The last poll of the watcher before stays in watcher.json until this one ends a poll, so a crash before then loses no unwatched time.
  const last = readJson<Watcher | null>(WATCHER, null)?.polled;
  const polled = Date.parse(last ?? '');
  if (last !== undefined && !Number.isNaN(polled)) { memory.polled = polled; self.polled = last; }
  // `poll` wakes it as a change does, and its poll reads the ready issues too; with a handler Node also opens no inspector on the signal.
  process.on('SIGUSR1', () => { memory.asked = true; wake.hint(); });
  try { writeJson(WATCHER, self); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); }
  writeNotes();
  // At level error with the end lines, so a log at every level but off marks where each run starts.
  log('started', 'error');
  // When the last poll ended, for `status`: once its cycle ends, before the cleanup, which can take long, or once it failed. The record
  // names this process and its supervisor, as its start wrote them.
  let pollDone = false;
  let pollBegan = Date.now();
  const pollEnded = (failed = false) => {
    pollDone = true;
    // A failed poll observed no branch, so it leaves the last record and its time, and health reads the branches as stale in time; a record that cannot be read is logged.
    try {
      if (!failed) {
        const before = readJson<{ red?: Record<string, { oid: string; since: string }> } | null>(POLL_STATE, null);
        writeJson(POLL_STATE, { at: new Date().toISOString(), ms: Date.now() - pollBegan, red: Object.fromEntries([...memory.red].flatMap(([repo, r]) => (r.since === undefined ? [] : [[repo, { oid: r.oid, since: before?.red?.[repo]?.oid === r.oid ? before.red[repo].since : new Date(r.since).toISOString() }]]))) });
      }
    } catch (e) { log(`poll.json not written: ${message(e)}`, 'error'); }
    self.polled = new Date().toISOString();
    try { writeJson(WATCHER, self); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); }
    writeNotes();
  };
  for (;;) {
    pollDone = false;
    pollBegan = Date.now();
    try {
      try { await checkMachine(memory.machine); } catch (e) { log(`machine check failed: ${message(e)}`, 'error'); }
      const { cfg, repos, handled, unread, scopes, machine } = cycle(memory);
      self.scopes = scopes;
      self.machine = machine;
      pollEnded();
      probe.watch(handled, unread);
      await advanceFlowRuns({ ...flowHooks, untrusted: (run) => unsandboxed(readJobs().jobs, run.startedAt ?? '') }, (line) => log(line, 'warn'));
      // Once at start, after the catch-up, then on the first poll after each cleanupTime; a failed run waits for the next one.
      // clean asks for it at once; its request goes as it is read, so that one request runs one cleanup.
      let asked = false;
      try { unlinkSync(CLEAN_NOW); asked = true; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log(`cleanup: ${CLEAN_NOW} not read: ${message(e)}`, 'warn'); }
      if (asked || memory.cleaned === undefined || Date.now() >= nextCleanup(memory.cleaned, cfg.watch.cleanupTime)) {
        memory.cleaned = Date.now();
        try { cleanup(repos, cfg.daysKept, cfg.monitor.scripts, cfg.containerEngine); } catch (e) { log(`cleanup failed: ${message(e)}`, 'error'); }
        if (cfg.monitor.issues) try { log(`health notices: ${fileHealthIssues(cfg, memory)}`); } catch (e) { log(`health notices not filed: ${message(e)}`, 'warn'); }
        try {
          const gone = retain(DIR, join(DIR, '..'), new Date(Date.now() - cfg.watch.logDays * 24 * HOUR).toISOString());
          if (gone.length) log(`cleanup: older than watch.logDays: ${gone.join(', ')}`);
        } catch (e) { log(`cleanup: records older than watch.logDays not deleted: ${message(e)}`, 'warn'); }
      }
      try { rotate(DIR); } catch (e) { log(`watcher.log not rotated: ${message(e)}`, 'warn'); }
      try { pending.push(...actionNotices()); } catch (e) { log(`action log: new kinds not noticed: ${message(e)}`, 'warn'); }
      try { pending.push(...guardFailures()); } catch (e) { log(`guard check: ${message(e)}`, 'warn'); }
      await sendNotices(cfg.files.user);
      await heartbeat(cfg.files.user, memory.machine.incident !== null);
      // A minute for the views due, so a slow extension delays the poll only so long; the rest run at the next poll.
      try { await refreshViews(process.env, Date.now(), (line) => log(line, 'warn'), Date.now() + 60_000); } catch (e) { log(`extension views not refreshed: ${message(e)}`, 'warn'); }
      log(`poll done: ${repos.length} repositories`, 'debug');
    } catch (e) {
      // A user config the cycle cannot read at its start: one owner step by that file, as for a repository's config file.
      const file = configFileOf(message(e));
      if (file) { if (!refusedBy.has(file)) refusedBy.set(file, new Set()); note(memory, file, message(e).slice(file.length + 2), 'error', 'owner'); } else log(`poll failed: ${message(e)}`, 'error');
    }
    if (!pollDone) pollEnded(true);
    keepPoll(RESOURCES, () => resources([]), (line) => log(line, 'warn'));
    // A budget short of its reset holds every GitHub call for the wait pace gives, for workers and the owner; the polls go on, so
    // workers are still checked and stopped, and the machine check and heartbeat run.
    const after = rateLimits();
    const wait = after ? pace(budgetsOf(after), Date.now()) : POLL;
    if (after) log(`GitHub budget: core ${after.core.remaining} of ${after.core.limit} left, GraphQL ${after.graphql.remaining} of ${after.graphql.limit}`, 'debug');
    if (after && wait > POLL && budget.hold(Date.now() + wait)) log(`GitHub budget short: no GitHub call for ${Math.ceil(wait / 60_000)} minutes, core ${after.core.remaining} of ${after.core.limit} left until ${new Date(after.core.reset).toISOString()}, GraphQL ${after.graphql.remaining} of ${after.graphql.limit} until ${new Date(after.graphql.reset).toISOString()}`, 'warn');
    await wake.sleep(POLL, HINT_GAP, probe.changed);
  }
}
// The variable through which the supervisor names itself and its start time to the watcher it starts: <pid> <ISO time>.
const SUPERVISOR = 'CEDARLOOM_SUPERVISOR';

// The supervisor at level, which it passes to the watcher. Its own end and each end of the watcher make an error line, so every level
// but off logs them.
async function superviseWatcher(level: LogLevel) {
  logAt(level);
  const at = new Date().toISOString();
  process.env[SUPERVISOR] = `${process.pid} ${at}`;
  let ended = false;
  const end = (why: string) => {
    if (ended) return;
    ended = true;
    log(`supervisor ended: ${why} after ${took(process.uptime() * 1000)}, ${alive()}`, 'error');
  };
  process.on('exit', (code) => end(`exit code ${code}`));
  // Set before the watcher starts: until then a signal only keeps it from starting. The supervisor ends once its watcher has.
  // Under a user service manager (launchd or systemd), an unplanned SIGTERM to the supervisor is a machine shutdown or service stop.
  const selfProc: TargetProc = { pid: process.pid, started: startTime(process.pid) ?? '' };
  let stopped = false;
  let stop = () => { stopped = true; };
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => {
    if (signal === 'SIGTERM' && process.env['CEDARLOOM_SERVICE'] && !hasLiveStopIntent()) writeStopIntent('shutdown', [selfProc]);
    end(`signal ${signal}`);
    stop();
  });
  // A watcher whose supervisor was killed runs on, and the service's manager started this one: two watchers would poll at once.
  const before = readJson<Watcher | null>(WATCHER, null);
  const left = isUp(before) ? before : null;
  // The supervisor names itself in watcher.json, with a watcher left running; the last poll of the watcher before stays, so the new
  // one counts the time since as unwatched.
  const record = () => {
    const w = readJson<Watcher | null>(WATCHER, null);
    const kept = left && isUp(left) ? { pid: left.pid, started: left.started, ...(left.level === undefined ? {} : { level: left.level }) } : {};
    writeJson(WATCHER, { ...(w?.polled === undefined ? {} : { polled: w.polled }), level, ...kept, supervisor: { ...selfProc, at } });
  };
  record();
  try {
    if (left) {
      const leftTarget: TargetProc = { pid: left.pid, started: left.started };
      log(`supervisor: the watcher ${left.pid} of an ended supervisor runs; it ends after its poll, then this supervisor starts the watcher`, 'error');
      writeStopIntent('handover', [leftTarget]);
      try { process.kill(left.pid, 'SIGTERM'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e; }
      while (!stopped && isUp(left)) await new Promise((resolve) => setTimeout(resolve, 1000));
      // Keep the handover intent while the orphan still polls so it logs planned (handover) when it handles SIGTERM.
      if (!isUp(left)) clearStopIntent([leftTarget]);
      if (stopped) return;
      // Its end wrote watcher.json.
      record();
    }
    const s = supervise(process.execPath, [SELF, 'run', level], (line) => log(line, 'error'), undefined, () => `, ${alive()}`);
    stop = s.stop;
    const gaveUp = await s.done;
    if (gaveUp) try { writeJson(WATCHER, { ...readJson<Watcher>(WATCHER, {}), ended: stamp('error', escaped(gaveUp)) }); } catch { /* the log holds it */ }
  } finally {
    if (!left || !isUp(left)) clearStopIntent([selfProc]);
  }
}

// The permission modes in which a worker runs unattended, asking nobody before it acts.
const UNATTENDED_MODES = ['auto', 'dontAsk', 'bypassPermissions'];

// Starts the supervisor at the user config's watch.logLevel, or with debug at debug: under the user's service manager (service.mts),
// else in the background, where a reboot or a killed supervisor leaves the watcher down. Its answer warns while unattended workers run
// without a sandbox.
function start(debug: boolean) {
  // Reads the user config once, so a bad config or loader fails here and not in the log.
  const { watch, sandbox, workerPermissionMode } = loader([]);
  const warning = sandbox === 'none' && UNATTENDED_MODES.includes(workerPermissionMode) ? { warning: `warning: sandbox is none and workerPermissionMode is ${workerPermissionMode}: unattended workers reach your whole account (home folder, SSH keys, other repositories)` } : {};
  // The cedarloom state folder (the watcher's and the providers' files) and the clones (with the worktrees beside them) hold private
  // repository names, issues, source and briefs: their owner's only.
  for (const dir of [DIR, CLONES]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  chmodSync(CLONES, 0o700);
  const w = readJson<Watcher | null>(WATCHER, null);
  // shortcut: two starts in the same second can both pass this check; take a lock file if that happens.
  const running = lead(w);
  if (running) throw new Error(`a watcher runs already (process ${running.pid})`);
  const log = join(DIR, 'watcher.log');
  const level = debug ? 'debug' : watch.logLevel;
  // In the state folder: a watcher started inside a worktree would count as a process working in it (staleSession). The service file
  // names this node and plugin folder; cedarloom update restarts through start, which writes it again.
  const service = manager();
  if (service.kind) return { ...load(service.kind, [process.execPath, SELF, 'supervise', level], DIR, log), log, ...warning };
  const out = openSync(log, 'a');
  // Without the Orca session tag of the agent session that starts it: Orca signals every process that carries it when it closes that
  // session, which would end the supervisor, the watcher and its workers with it.
  const env = { ...process.env };
  delete env['ORCA_PROVIDER_TREE'];
  const child = spawn(process.execPath, [SELF, 'supervise', level], { cwd: DIR, env, detached: true, stdio: ['ignore', out, out], windowsHide: true });
  child.on('error', () => {});
  closeSync(out);
  if (child.pid === undefined) throw new Error('the watcher did not start');
  child.unref();
  // The supervisor names itself in watcher.json: once it has, a second start refuses.
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const named = () => readJson<Watcher | null>(WATCHER, null)?.supervisor?.pid === child.pid;
  for (const end = Date.now() + START_WAIT; !named() && Date.now() < end;) Atomics.wait(pause, 0, 0, 100);
  if (!named()) throw new Error(`the watcher did not start: its supervisor ${child.pid} wrote no watcher.json within ${START_WAIT / 1000} s; see ${log}`);
  return { pid: child.pid, log, note: service.note, ...warning };
}

// Ends the watcher process through its supervisor, which restarts nothing after it, waiting for a poll that runs, and with kill, kills it
// after STOP_WAIT. Without kill a watcher still in its poll is left to end after it (`ending`): a kill mid-poll can leave a worker
// started but not yet in jobs.json. Unloads the service start wrote (service.mts); a manager that fails it is named in service, and the
// rest still runs.
function endWatcher(kill: boolean, reason: PlannedReason): { watcher: 'not running' | 'stopped' | 'ending'; service?: string } {
  let service: string | undefined;
  const unloaded = () => { try { unload(DIR); } catch (e) { service = `not unloaded: ${message(e)}`; process.exitCode = 1; } };
  const ended = (watcher: 'not running' | 'stopped' | 'ending') => ({ watcher, ...(service === undefined ? {} : { service }) });
  const w = readJson<Watcher | null>(WATCHER, null);
  const first = lead(w);
  if (!w || !first) { unloaded(); return ended('not running'); }
  const targets: TargetProc[] = [w.supervisor, w].filter((p): p is Proc => isUp(p)).map(({ pid, started }) => ({ pid, started }));
  writeStopIntent(reason, targets);
  // A watcher that ends between the check and the signal is no error.
  const signal = (pid: number, name: NodeJS.Signals) => { try { process.kill(pid, name); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e; } };
  signal(first.pid, 'SIGTERM');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const end = Date.now() + STOP_WAIT; lead(w) && Date.now() < end;) Atomics.wait(pause, 0, 0, 1000);
  // After the wait, so the manager has no supervisor to signal once the watcher ended; one still waiting for its watcher's poll gets
  // the manager's SIGTERM and SIGKILL, which leave that watcher running. Before a kill, which the manager would answer with a restart.
  unloaded();
  if (!lead(w)) { clearStopIntent(targets); return ended('stopped'); }
  if (!kill) return ended('ending');
  // The supervisor first, so it starts nothing more; the record read again names a watcher that started after the first read.
  const current = readJson<Watcher | null>(WATCHER, null);
  const aliveWatcher = isUp(current) ? current : isUp(w) ? w : null;
  for (const p of [w.supervisor, w, current]) if (isUp(p)) signal(p.pid, 'SIGKILL');
  // Its children (a GitHub call, a `podman machine start`) outlive a killed watcher: they run in the process group of the supervisor,
  // whose id is its process id (start's detached spawn, or the service manager's).
  try { signalGroup((w.supervisor ?? first).pid, 'SIGTERM'); } catch { /* none left, or no process groups (Windows) */ }
  clearStopIntent(targets);
  if (aliveWatcher) {
    const elapsed = aliveWatcher.at ? Math.max(0, Date.now() - Date.parse(aliveWatcher.at)) : 0;
    const line = stamp('error', escaped(`ended: planned (${reason}) after ${took(elapsed)}, ${alive()}`));
    if ((current ?? w).level !== 'off') try { appendFileSync(join(DIR, 'watcher.log'), `${line}\n`); } catch { /* best effort */ }
    try { writeJson(WATCHER, { ...(current ?? w), ended: line }); } catch { /* the log holds it */ }
  }
  return ended('stopped');
}

// The watcher alone, for `cedarloom update` and restarts: its workers keep running, and the next start reads them from jobs.json.
// Exits 1 while it still ends its poll, or when the service was not unloaded.
function end() {
  const raw = process.env['CEDARLOOM_END_REASON'];
  if (raw !== undefined && !(END_REASONS as readonly string[]).includes(raw)) throw new Error(`CEDARLOOM_END_REASON takes ${END_REASONS.join(' or ')}, not ${raw}`);
  const out = endWatcher(false, (raw as (typeof END_REASONS)[number] | undefined) ?? 'restart');
  if (out.watcher === 'ending') process.exitCode = 1;
  return out;
}

function stop() {
  const { watcher, service } = endWatcher(true, 'stop');
  // A provider that cannot stop a worker (one that names a thread to stop in its app, say) fails: the others still get stopped.
  const notStopped: { job: string; repo: string; pr?: number; message: string }[] = [];
  const { jobs } = readJobs();
  const stopOne = (job: Job) => {
    try {
      const out = provider(job.sessionProvider, 'stop', job.job) as { stopped?: boolean };
      // The next start hands a stopped job over without a comment or issue (cycle). A worker that ended on its own before `stop`: keep
      // its result for the next poll, and list no longer reports it running.
      if (!markStopped(job, out) && out.stopped === false && !job.stopped && !job.outOfTime) { job.ended = true; delete job.paused; endWaits(job, Date.now()); }
      return { ...job, ...out };
    } catch (e) {
      let said: unknown;
      try { said = (JSON.parse((e as { stdout?: string }).stdout ?? '') as { reason?: unknown }).reason; } catch { /* no JSON on stdout: stderr says it */ }
      const text = typeof said === 'string' && said ? escaped(said) : message(e);
      notStopped.push({ job: job.job, repo: job.repo, ...(job.pr === undefined ? {} : { pr: job.pr }), message: text });
      return { ...job, error: text };
    }
  };
  // Handled jobs have already ended; stopping them again fails when their provider state is gone. A job a person took is left as it is:
  // its take stopped its worker, or, still taking, has it stopped here (stopForTake), a failure reported as not stopped.
  const takes = readActiveTakes((line) => console.error(line));
  for (const run of takes.runs) {
    const job = jobs.find((j) => j.job === run.jobId);
    if (!job || run.status !== 'open' || !run.claim.active || run.claim.state !== 'taking') continue;
    try { stopForTake(job, run.claim.generation); } catch (e) { notStopped.push({ job: job.job, repo: job.repo, ...(job.pr === undefined ? {} : { pr: job.pr }), message: message(e) }); }
  }
  const kept = jobs.filter((j) => !j.handled && takenOf(takes, j, jobs) !== null);
  const active = jobs.filter((j) => !j.handled && !kept.includes(j));
  const workers = active.map(stopOne);
  if (active.length) writeJobs(jobs);
  // Stop every model server, and a start of one still running, so `cedarloom stop` never leaves a GPU machine burning units.
  let servers: Record<string, string> = {};
  try { servers = loader([]).modelServers; } catch (e) { notStopped.push({ job: 'model servers', repo: 'extensions', message: `the user config was not read, so only the model servers this watcher started were stopped: ${message(e)}` }); }
  const known = [...Object.entries(servers).map(([id, ref]) => ({ id, ref })), ...serversUp()];
  for (const [i, { id, ref }] of known.entries()) {
    if (known.findIndex((k) => k.id === id && k.ref === ref) !== i) continue;
    const res = stopServer(id, ref);
    if (!res.ok) notStopped.push({ job: `${id} model server`, repo: ref, message: res.reason });
  }
  if (notStopped.length) process.exitCode = 1;
  const leftover = stopLeftover('cedarloom stop');
  return { watcher, ...(service === undefined ? {} : { service }), workers, notStopped, kept: kept.map((j) => ({ job: j.job, repo: j.repo, ...(j.pr === undefined ? {} : { pr: j.pr }) })), ...(leftover ? { leftover } : {}) };
}

// What CedarLoom uses on this machine now (resources.mts): the jobs of jobs.json the watcher has not handled, and its own processes.
function resources(self?: number[]): Resources {
  const w = readJson<Watcher | null>(WATCHER, null);
  const jobs = readJson<Job[]>(JOBS, []).filter((j) => !j.handled).map((j) => ({ job: j.job, repo: j.repo, number: j.pr ?? j.issue ?? null, agent: j.agent ?? null, model: j.model ?? null, started: j.started, worktree: j.worktree ?? null }));
  return readResources({ jobs, supervisor: isUp(w?.supervisor) ? w.supervisor.pid : null, run: isUp(w) ? w.pid : null, plugin: PLUGIN, self, folder: DIR });
}

// Whether the watcher runs, the process `start` started (its supervisor), when its last poll ended, each scope's use against its
// limits after it and, once it ran, the end line of its last run; when the running watcher and its supervisor started, and the runs of
// the last 7 days in the log (runsOf), and needsHuman while the user config sets never. A log that cannot be read gives no runs, and
// a config that cannot be read gives no needsHuman; either writes a warning to stderr and exits 1 with the rest of the document.
function status() {
  const w = readJson<Watcher | null>(WATCHER, null);
  const ended = w ? w.ended ?? null : undefined;
  const running = lead(w);
  const log = join(DIR, 'watcher.log');
  let text = '';
  // The last 7 days, and the running watcher's run from its start.
  const week = new Date(Date.now() - 7 * 24 * HOUR).toISOString();
  const since = running?.at !== undefined && running.at < week ? running.at : week;
  // shortcut: reads the log from that time whole for the runs on each status, 0.2 s with a 3.4 MB log; read its tail from the end once logs grow far past that.
  try { text = readLog(DIR, since); } catch (e) { process.exitCode = 1; console.error(`warning: ${log} not read, no runs: ${message(e)}`); }
  const sup = w?.supervisor;
  let atNever = false;
  // The user config alone: a refused project config of the folder status runs in must not hide it.
  try { atNever = loader(['--repository', '-'], '{}').needsHuman === 'never'; } catch (e) { process.exitCode = 1; console.error(`warning: config not read, no needsHuman: ${message(e)}`); }
  const machine = w?.machine ?? readMachine();
  return {
    running: running !== null, ...(running ? { pid: running.pid } : {}), ...(ended === undefined || running ? {} : { ended }), polled: w?.polled ?? null, scopes: w?.scopes ?? [], machine, log,
    started: isUp(w) ? w.at ?? null : null, supervisor: isUp(sup) ? { pid: sup.pid, started: sup.at ?? null } : null, runs: runsOf(text, Date.now(), isUp(w) && w.level !== 'off'),
    ...(atNever ? { needsHuman: 'never' } : {}),
  };
}

// `logs [--since <t>] [--level <level>] [-n <lines>]`: the log's lines since --since (sinceOf), at --level or above it (debug: all), the
// last n of them (all), with the log file, its size and the log level of the watcher's last start (null before one).
function logs(args: string[]) {
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, level: { type: 'string' }, lines: { type: 'string', short: 'n' } } });
  const { level = 'debug', lines } = values;
  if (level === 'off' || !(LEVELS as readonly string[]).includes(level)) throw new Error(`--level takes error, warn, info or debug, not ${level}`);
  if (lines !== undefined && !/^\d{1,9}$/.test(lines)) throw new Error(`-n takes a count of lines, not ${lines}`);
  const file = join(DIR, 'watcher.log');
  const since = values.since === undefined ? null : sinceOf(values.since);
  const text = readLog(DIR, since);
  return { file, bytes: statSync(file, { throwIfNoEntry: false })?.size ?? 0, level: readJson<Watcher | null>(WATCHER, null)?.level ?? null, lines: logLines(text, { since, level: level as Level, n: lines === undefined ? Infinity : Number(lines) }) };
}

// The usage of each metric switched on and its cap in force, the one a stopped job passed (metricsOf): used as the last poll that
// found it running read it (null: not read yet), cap null for none.
function metricsOf(job: Job, caps: Caps, jobs: Job[], on: Metric[]): Partial<Record<Metric, { used: number | null; cap: number | null }>> {
  const cap = applied(capOf(caps, job, jobs), job.caps ?? {}, on);
  if (job.capped !== undefined) cap[job.capped.metric] = job.capped.cap;
  return Object.fromEntries(on.map((m) => [m, { used: job.used?.[m] ?? null, cap: cap[m] ?? null }]));
}

// The metrics the user config's caps switches on, for list and cap; a config the loader refuses gives the defaults, said with why, so
// its error hides no job.
function metricsOn(): Metric[] {
  try { return onOf(loader([]).caps); } catch (e) {
    console.error(`config not read, the default usage metrics apply: ${message(e)}`);
    return onOf(DEFAULT_CAPS);
  }
}

// The workers of jobs.json the watcher has not handled yet, as its last poll left them, each with its metrics (metricsOf), its active
// time and waits until now (timesOf), its last progress (null: none read) and its worktree as its provider last reported it, at its start or in a status (null: none yet).
function list() {
  const { jobs } = readJobs();
  const now = Date.now();
  const caps = readCaps((line) => console.error(line));
  const takes = readActiveTakes((line) => console.error(line));
  const on = metricsOn();
  return jobs.filter((j) => !j.handled).map((j) => ({
    job: j.job, sessionProvider: j.sessionProvider, repo: j.repo, branch: j.branch, started: j.started,
    ...(j.pr === undefined ? {} : { pr: j.pr }), ...(j.followUp ? { followUp: true } : {}), ...(j.issue === undefined ? {} : { issue: j.issue }), ...(j.schedule ? { schedule: j.schedule } : {}),
    status: takenOf(takes, j, jobs) !== null ? 'taken' : j.stopped ? 'stopped' : j.waitedOut ? 'waited out' : j.outOfTime ? (j.capped ? 'capped' : j.stalled ? 'stalled' : 'out of time') : j.ended ? 'ended' : j.paused ? 'paused' : waitsOn(j, 'owner') ? 'needs-you' : 'running',
    metrics: metricsOf(j, caps, jobs, on), ...timesOf(j, now), lastProgress: j.lastProgress ?? null, worktree: j.worktree ?? null, session: j.session ?? null,
  }));
}

// `cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>`: sets the owner's usage cap of a task, its issue (an outside tracker's too) or pull
// request (caps.mts), which the next
// poll enforces on its running job and the briefs of its later jobs carry, until its pull request merges or closes (pruneCaps). It
// refuses a task with no job in jobs.json, any value while no metric is on, a number while tokens is off or where its job stopped past
// another metric's cap, a cap at or under what its current job used by the last poll, and x2 where that job has no cap. On a pull request whose last worker the watcher stopped past its cap, it then removes needs-human where that stop alone
// set it (capStopped), and decide starts the follow-up that goes on; a failed removal exits 1 with the cap set.
function capCommand(target: string, value: string) {
  const entry = entryOf(target);
  if (!entry || !VALUE.test(value)) throw new Error(`usage: cedarloom.mts ${CAP_USAGE}`);
  const key = `${entry.tracker.toLowerCase()}#${entry.n}`;
  const { jobs } = readJobs();
  const mine = jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key));
  const job = mine.findLast((j) => !j.handled) ?? mine.at(-1);
  if (!job) throw new Error(`${target}: no job of the watcher works on it`);
  const on = metricsOn();
  // Read, checked and written under the lock the watcher's own writes of caps.json take.
  const cap = edited(CAPS, () => {
    let caps: Caps = {};
    try { caps = parseCaps(readFileSync(CAPS, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${CAPS}: not read, fix or remove it first: ${message(e)}`); }
    if (!on.length) throw new Error(`${target}: no usage metric is on in the user config's caps`);
    if (!['x2', 'unlimited'].includes(value) && !on.includes('tokens')) throw new Error(`${target}: tokens is off in the user config's caps; give x2 or unlimited`);
    if (!['x2', 'unlimited'].includes(value) && job.capped !== undefined && job.capped.metric !== 'tokens') throw new Error(`${target}: its job ${job.job} stopped past its ${NAMES[job.capped.metric]} cap, which a number does not raise; give x2 or unlimited`);
    const now = Object.fromEntries(Object.entries(metricsOf(job, caps, jobs, on)).flatMap(([m, u]) => (u.cap === null ? [] : [[m, u.cap]])));
    const set = nextCap(value, now, new Date().toISOString(), capOf(caps, job, jobs));
    const cap = applied(set, job.caps ?? {}, on);
    // A job that runs spends on; the next one starts at 0.
    const under = job.handled || job.outOfTime ? undefined : on.find((m) => cap[m] !== undefined && job.used?.[m] !== undefined && cap[m] <= job.used[m]);
    if (under !== undefined) throw new Error(`${target}: a cap of ${cap[under]} ${NAMES[under]} is at or under the ${job.used?.[under]} its job ${job.job} used by the last poll`);
    writeJson(CAPS, { ...caps, [key]: set });
    return cap;
  });
  const out = { task: key, job: job.job, metrics: Object.fromEntries(on.map((m) => [m, { used: job.used?.[m] ?? null, cap: cap[m] ?? null }])) };
  if (job.capped === undefined || job.pr === undefined) return out;
  if (!job.handled) return { ...out, needsOwner: `not removed: the watcher still ends the stopped job; once its ${labelsOf(job.repo).needsHuman} is on, remove it yourself` };
  try {
    const self = ownRepository().login();
    const last = labelTimes(job.repo, job.pr);
    if (!capStopped(texts(job.repo, job.pr), self, { labelled: last('labeled', labelsOf(job.repo).needsHuman), unlabelled: last('unlabeled', labelsOf(job.repo).needsHuman) }, job.started)) return { ...out, needsOwner: 'kept: it is off, or a reason other than the cap stop set it' };
    unlabel(job.repo, job.pr, 'pull request');
    return { ...out, needsOwner: 'removed' };
  } catch (e) {
    process.exitCode = 1;
    return { ...out, needsOwner: `not removed: ${message(e)}` };
  }
}

// `take <owner/repo#n>`: a person takes the live job of a task, its issue or pull request, from the watcher through the run journal
// (runs/<runId>/journal.jsonl under journal.jsonl.lock): take stops the job's worker (stopForTake) and hands over its worktree, and until
// its handback the watcher holds the job's slot and its pull request or branch and does not follow up, continue or merge it (cycle).
// take refuses a task with no running job of the watcher (not handled, stopped, out of time, set aside, waiting after its usage limit,
// ended or a regenerate job) and a task taken by any of its keys (keysOf).
function takeCommand(target: string) {
  const [, repo = '', n = ''] = ENTRY.exec(target) ?? [];
  if (!repo) throw new Error(`usage: cedarloom.mts ${TAKE_USAGE}`);
  const key = `${repo.toLowerCase()}#${n}`;
  // Canonical JOBS -> run-journal lock order prevents a concurrent `take` from reading a pre-cancel jobs.json snapshot.
  const took = edited(JOBS, () => {
    const { jobs } = readJobs();
    const mine = jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key));
    const keys = [...new Set([key, ...mine.flatMap((j) => keysOf(j, jobs))])];
    const { claims, unreadable } = takeClaims();
    if (unreadable.length > 0) {
      throw new Error(`runs/${unreadable.map((u) => u.runId).join(', ')}: unreadable run journal, fix or remove it first`);
    }
    const held = keys.filter((k) => Object.hasOwn(claims, k));
    const job = mine.findLast((j) => !j.handled && !j.stopped && !j.outOfTime && !j.waitedOut && !j.limited && !j.ended && !j.regenerate);
    if (!job) throw new Error(`${target}: no running job of the watcher works on it`);
    if (held.length) throw new Error(`${target}: already taken, as ${held.join(', ')}`);
    const ev = acquireClaim(claimRun(job.job), {
      holder: 'owner',
      taskKeys: keys,
      repo: job.repo,
      ...(job.issue !== undefined ? { issue: job.issue } : {}),
      ...(job.pr !== undefined ? { pr: job.pr } : {}),
      branch: job.branch,
      jobId: job.job,
    });
    return { job, generation: ev.generation };
  });
  // Outside jobs.json's lock: a stop takes up to ten seconds, and the poll that reads the worker's end meanwhile skips it (takeMoved).
  let s: Status | undefined;
  try { s = stopForTake(took.job, took.generation); } catch (e) {
    throw new Error(`${target}: taking, worker ${took.job.job} not stopped: ${message(e)}; the watcher stops it at its next poll`);
  }
  // The session link the provider reports for a worker with its capability link (`take --open` runs its open command): the status's
  // after the stop, which drops a link the stop closed, else, where the provider no longer knows the job, the last one jobs.json kept.
  const session = linkOf(s ? s.session : took.job.session);
  return { task: key, job: took.job.job, state: 'taken', worktree: took.job.worktree ?? s?.worktree ?? null, generation: took.generation, session };
}

// The jobs of jobs.json and the open take runs whose claim names a key of the task key, by any key of its jobs (keysOf); refuses a
// task not taken, and fails closed on an unreadable run journal.
function takenRuns(target: string, key: string) {
  const { jobs } = readJobs();
  const keys = [...new Set([key, ...jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key)).flatMap((j) => keysOf(j, jobs))])];
  const { runs, unreadable } = takeClaims();
  if (unreadable.length > 0) throw new Error(`runs/${unreadable.map((u) => u.runId).join(', ')}: unreadable run journal, fix or remove it first`);
  const taken = runs.filter((r) => r.status === 'open' && r.claim.active && effectiveClaimKeys(r).some((k) => keys.includes(k)));
  if (!taken.length) throw new Error(`${target}: not taken`);
  return { jobs, runs: taken };
}

// The git of job's worktree, with its hooks and command-running config off (hookFreeGit) and pinned to the worktree and its git folder
// (GIT_DIR, GIT_WORK_TREE), as salvage's is. Refuses a worktree whose git works elsewhere by a core.worktree, a .git file or a commondir
// a worker wrote: its top folder must be the worktree, and its git folder the worktree's own .git folder or a linked worktree of the
// repository's clone (cloneDir, whose common git folder git names), whose gitdir file names the worktree back, also as a relative path.
function worktreeGit(job: Job, worktree: string) {
  if (!lstatSync(worktree).isDirectory()) throw new Error(`its worktree ${worktree} is no folder`);
  const top = realpathSync.native(worktree);
  const own = join(top, '.git');
  const git = hookFreeGit(top);
  const at = (...args: string[]) => realpathSync.native(git('rev-parse', '--path-format=absolute', ...args).trim());
  if (at('--show-toplevel') !== top) throw new Error(`its git config moves its work tree elsewhere (core.worktree)`);
  const dir = at('--git-dir'), common = at('--git-common-dir');
  const linked = () => {
    try {
      // The clone's own git names its common folder: a watch path can be a linked worktree or a subfolder of a checkout.
      const clone = realpathSync.native(hookFreeGit(cloneDir(job.repo, watchEntries(loader([]).watch).get(job.repo.toLowerCase())?.[1]))('rev-parse', '--path-format=absolute', '--git-common-dir').trim());
      return common === clone && dirname(dir) === join(clone, 'worktrees') && realpathSync.native(resolvePath(dir, readFileSync(join(dir, 'gitdir'), 'utf8').trim())) === own;
    } catch { return false; }
  };
  if (!(dir === own && common === own) && !linked()) throw new Error(`its git folder ${dir} is neither its own .git folder nor a worktree of the repository's clone`);
  return hookFreeGit(top, undefined, undefined, { GIT_DIR: dir, GIT_WORK_TREE: top });
}

// `handback <owner/repo#n> [--push | --discard] [--summary <text>]`: hands a task a person took back to the watcher, which goes on from
// the job's status: releases every open claim matching its keys (claim.released, reason handback, with the summary). --push first
// pushes the worktree's head to the job's branch, never forced and without tags; --discard first checks out, detached, the head of that
// branch origin holds and removes the worktree's untracked files. Either one refuses until the take's stop is confirmed (taken), runs
// the worktree's own git (worktreeGit), and only once every fetch and push URL of its origin names the job's repository, which it then
// pushes to or fetches from by URL. Refuses a task not taken; a push or reset that fails leaves the claim.
// One handback at a time, from its check of the takes through its git and release, so another cannot release the take, and a take
// follow, while this one pushes or resets its worktree. Held through git, which the journal lock never is.
const HANDBACK_LOCK = join(DIR, 'handback.lock');
const handbackCommand = (args: string[]) => withLock(HANDBACK_LOCK, () => handBack(args), TAKE_STOP_WAIT);
function handBack(args: string[]) {
  const { values, positionals } = parseArgs({ args, options: { push: { type: 'boolean' }, discard: { type: 'boolean' }, stage: { type: 'string' }, summary: { type: 'string' } }, allowPositionals: true, strict: true });
  const [target = ''] = positionals;
  const [, repo = '', n = ''] = ENTRY.exec(target) ?? [];
  if (!repo || positionals.length !== 1 || (values.push && values.discard) || (values.stage !== undefined && !isStage(values.stage))) throw new Error(`usage: cedarloom.mts ${HANDBACK_USAGE}`);
  const stage = values.stage;
  if (values.summary !== undefined) checkSummary(values.summary);
  const key = `${repo.toLowerCase()}#${n}`;
  let moved: { branch: string; head: string } | null = null;
  // A stage, a push and a reset each wait for the worker's confirmed stop: a worker that still runs would race them.
  const held = values.push || values.discard || stage !== undefined ? takenRuns(target, key) : null;
  if (held?.runs.some((r) => r.claim.state !== 'taken')) throw new Error(`${target}: its worker's stop is not confirmed yet (taking), the watcher stops it at its next poll: nothing pushed, reset or handed back`);
  if (held && stage === 'build') {
    const job = held.jobs.findLast((j) => held.runs.some((r) => r.jobId === j.job));
    // Only a provider that reports usage limits has continue.
    if (!job?.agent || !capabilitiesOf(job.sessionProvider, job.agent).limit) throw new Error(`${target}: --stage build continues the worker, which ${job ? `its session provider ${escaped(job.sessionProvider)} cannot` : 'a job that left jobs.json cannot'}: nothing handed back`);
  }
  if (held && (values.push || values.discard)) {
    const { jobs, runs } = held;
    const job = jobs.findLast((j) => runs.some((r) => r.jobId === j.job));
    if (!job) throw new Error(`${target}: the job it took has left jobs.json, so its worktree is not known: nothing pushed or reset`);
    let worktree = job.worktree;
    if (!worktree) try { worktree = (provider(job.sessionProvider, 'status', job.job) as Status).worktree; } catch (e) { if (!missingJob(e)) throw e; }
    if (!worktree) throw new Error(`${target}: its session provider names no worktree for job ${job.job}: nothing pushed or reset`);
    if (!BRANCH.test(job.branch)) throw new Error(`${target}: the job's branch ${escaped(job.branch)} has no plain name`);
    let git: ReturnType<typeof hookFreeGit>;
    try { git = worktreeGit(job, worktree); } catch (e) { throw new Error(`${target}: ${message(e)}: nothing pushed or reset`); }
    // A worker can point the worktree's origin at another repository, or add a second URL or push URL to it.
    const urls = (push: boolean) => {
      const listed = git('remote', 'get-url', '--all', ...(push ? ['--push'] : []), 'origin').split('\n').map((l) => l.trim()).filter(Boolean);
      const wrong = listed.map((url) => repositoryOf(job.repo).parseRepository(url)).filter((named) => !sameRepo(named, job.repo));
      if (!listed.length || wrong.length) throw new Error(`${target}: a ${push ? 'push URL' : 'URL'} of the worktree's origin names ${wrong[0] ?? 'no repository'}, not ${job.repo}: nothing pushed or reset`);
      return listed;
    };
    const fetchUrl = urls(false)[0] ?? '', pushUrl = urls(true)[0] ?? '';
    if (values.push) git('-c', 'push.pushOption=', 'push', '--quiet', '--no-follow-tags', '--recurse-submodules=no', pushUrl, `HEAD:refs/heads/${job.branch}`);
    else {
      try { git('fetch', '--quiet', '--no-tags', fetchUrl, `refs/heads/${job.branch}`); } catch (e) { throw new Error(`${target}: ${job.branch} not fetched from origin, nothing reset: ${message(e)}`); }
      // Detached, as the worker's start left it: no branch of the clone moves.
      git('checkout', '--quiet', '--force', '--detach', 'FETCH_HEAD');
      git('clean', '--quiet', '-fd');
    }
    moved = { branch: job.branch, head: git('rev-parse', 'HEAD').trim() };
  }
  try {
    edited(JOBS, () => {
      const runs = takenRuns(target, key).runs;
      // A push, reset or stage was checked against the takes read before it: a take that changed since is not released.
      if (held && (runs.length !== held.runs.length || runs.some((r) => !held.runs.some((h) => h.runId === r.runId && h.claim.generation === r.claim.generation)))) throw new Error(`${target}: taken again while it was handed back: not released`);
      for (const run of runs) releaseClaim(run.runId, { holder: 'owner', generation: run.claim.generation, reason: 'handback', ...(values.summary === undefined ? {} : { summary: values.summary }), ...(stage === undefined ? {} : { stage }) });
    });
  } catch (e) {
    if (!moved) throw e;
    throw new Error(`${message(e)}; the claim stays, though ${moved.branch} was already ${values.push ? 'pushed as' : 'reset to'} ${moved.head}`);
  }
  return { task: key, released: true as const, ...(moved ? { [values.push ? 'pushed' : 'reset']: moved.head, branch: moved.branch } : {}) };
}

// `gate approve|reject <owner/repo#n> [--head <sha>] [--reason <text>]`: the owner resolves an open gate of a task, its issue or pull
// request, with gate.resolved bound to the gate's head; the watcher merges an approved head while it is the pull request's head. As the
// poll looks (poll.mts holder), the newest open flow run that waits on a gate (flow-runner.mts), found by its task or its pull request,
// comes first: its newest open gate, owner or spec. The owner gate the poll opens at a high merge grade (no step of its own) must be on
// the pull request's head, which must be open. A number that names a run by its pull request and another task, by its flow run, by its
// own (a GitLab issue and merge request) is refused without --head, which then picks the gate. It refuses a task with no open gate, a pull request whose head has no open gate (its gate is on an older head), a --head that is not the gate's, and a worker
// that ran outside a sandbox, listed or left after the run started (run-journal.mts unsandboxed): such a worker could write
// the run journal, so an approval would not be the owner's alone. A flow run fails at its gate once a worker ran without a sandbox since
// it started.
export function gateCommand(args: string[]) {
  const usage = new Error(`usage: cedarloom.mts ${GATE_USAGE}`);
  const [verb = '', target = '', ...rest] = args;
  const [, repo = '', n = ''] = ENTRY.exec(target) ?? [];
  if (!repo || (verb !== 'approve' && verb !== 'reject')) throw usage;
  let parsed;
  try { parsed = parseArgs({ args: rest, options: { head: { type: 'string' }, reason: { type: 'string' } } }); } catch { throw usage; }
  const { head, reason } = parsed.values;
  const asked = head?.toLowerCase();
  if (asked !== undefined && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(asked)) throw new Error(`${target}: --head takes a full commit hash, not ${escaped(asked)}`);
  const key = `${repo}#${n}`.toLowerCase();
  const jobs = readJobs().jobs;
  const decision = verb === 'approve' ? 'approved' : 'rejected';
  const openGates = (r: RunState) => Object.values(r.gates).filter((g) => g.status === 'open');
  const headed = (r: RunState) => asked !== undefined && openGates(r).some((g) => g.headSha === asked);
  const runs = openFlowRuns();
  const byTask = runs.find((r) => r.taskKeys.includes(key));
  const byPr = runs.find((r) => r !== byTask && sameRepo(r.repo, repo) && String(r.pr) === n);
  let flow = byTask && openGates(byTask).length ? byTask : undefined;
  if (byPr && openGates(byPr).length) {
    // On GitLab an issue and a merge request can share a number: where the number also names another task, by its flow run, the run
    // of the merge request is taken only where --head names its gate alone; else --head names the other task's gate.
    const ambiguous = new Error(`${target}: names the flow run ${byPr.runId} by its pull request number and another task by its own: pass --head with the head of the gate to resolve`);
    if (byTask === undefined) flow = byPr;
    else if (asked === undefined || (headed(byPr) && flow && headed(flow))) throw ambiguous;
    else if (headed(byPr)) flow = byPr;
  }
  if (!flow) throw new Error(`${target}: no open gate`);
  const outside = unsandboxed(jobs, flow.startedAt ?? '');
  if (outside) throw new Error(`${target}: ${outside}, so its run journal is not yours alone`);
  let open = openGates(flow).at(-1)!;
  // The poll's owner gate, which no step opened, is bound to the pull request's head.
  const polled = (g: GateState) => g.kind === 'owner' && g.step === undefined;
  if (flow.pr !== null && polled(open)) {
    const pr = repositoryOf(repo).pullRequest(repo, flow.pr);
    if (pr.state !== 'OPEN') throw new Error(`${target}: pull request #${flow.pr} is ${pr.state.toLowerCase()}`);
    const onHead = openGates(flow).findLast((g) => polled(g) && g.headSha === pr.headRefOid);
    if (!onHead) throw new Error(`${target}: its gate is on ${open.headSha}, an older head than ${pr.headRefOid}`);
    open = onHead;
  }
  if (asked !== undefined && asked !== open.headSha) throw new Error(`${target}: --head ${asked} is not the head of its gate, ${open.headSha}`);
  appendEvent(flow.runId, { event: 'gate.resolved', gateId: open.gateId, decision, actor: 'owner', authenticated: true, headSha: open.headSha, ...(reason === undefined ? {} : { reason }) });
  return { task: target, ...(flow.pr === null ? {} : { pr: flow.pr }), run: flow.runId, gate: open.gateId, head: open.headSha, decision };
}

const isCancellable = (j: Job) => !j.closed && !j.handled && !j.stopped && !j.outOfTime && !j.ended && !j.stuck;

// `cancel <owner/repo#n>`: ends one task's running or waiting watcher job (including one waiting on a usage limit or set aside)
// without stopping other workers, records the stopped outcome in tasks.jsonl, and releases any active take claim in the run journal. A
// task with no such job whose flow run is open gets that run ended stopped, its worktree removed and its issue handed back.
function cancelCommand(target: string) {
  const [, repo = '', n = ''] = ENTRY.exec(target) ?? [];
  if (!repo) throw new Error(`usage: cedarloom.mts ${CANCEL_USAGE}`);
  const key = `${repo.toLowerCase()}#${n}`;
  const initial = readJobs().jobs;
  const matched = initial.filter((j) => isCancellable(j) && keysOf(j, initial).includes(key)).at(-1);
  if (!matched) {
    // A task with no such job whose flow run is open (flow-runner.mts), by its task or its pull request (an alert fix's run has no issue):
    // that run ends stopped, its newest one. The task wins, as an issue and a pull request can share a number (GitLab).
    const runs = openFlowRuns();
    const flow = runs.find((r) => r.taskKeys.includes(key)) ?? runs.find((r) => r.pr !== null && `${(r.repo ?? '').toLowerCase()}#${r.pr}` === key);
    if (!flow) throw new Error(`${target}: no running or waiting job or open flow run of the watcher works on it`);
    stopFlowRun(flow.runId, flowHooks);
    return { task: key, run: flow.runId, stopped: true };
  }
  let stopped = false;
  // A job waiting on a usage limit has no live worker process; every other job (including a non-limited set-aside job) stops its worker.
  if (!matched.limited) {
    try {
      const out = provider(matched.sessionProvider, 'stop', matched.job) as { stopped?: boolean };
      stopped = out.stopped === true;
      // Preserve the actual outcome of a live worker that already exited on its own before cancel ran.
      if (!matched.waitedOut && out.stopped === false) throw new Error(`${target}: worker ${matched.job} already ended`);
    } catch (e) {
      if (e instanceof Error && e.message === `${target}: worker ${matched.job} already ended`) throw e;
      if (missingJob(e)) {
        if (!matched.waitedOut) throw new Error(`${target}: worker ${matched.job} already ended`);
      } else {
        let said: unknown;
        try { said = (JSON.parse((e as { stdout?: string }).stdout ?? '') as { reason?: unknown }).reason; } catch { /* no JSON on stdout: stderr says it */ }
        throw new Error(`${target}: worker ${matched.job} not stopped: ${typeof said === 'string' && said ? escaped(said) : message(e)}`);
      }
    }
  }
  const say = (line: string) => console.error(line);
  const now = Date.now();
  // Publish cancellation and release active run-journal claims immediately under JOBS lock so a concurrent poll never finalizes
  // the stopped worker as an ordinary end while the transcript scan runs outside the lock.
  const published = edited(JOBS, () => {
    const { jobs } = readJobs();
    const job = jobs.find((j) => j.job === matched.job && isCancellable(j));
    if (!job) throw new Error(`${target}: job ${matched.job} already ended`);
    job.stopped = true;
    job.cancelled = true;
    if (isTaken(job)) job.released = new Date(now).toISOString();
    endWaits(job, now);
    delete job.paused;
    if (job.limited || job.waitedOut) delete job.outcome;
    delete job.limited;
    delete job.stage;
    delete job.waitedOut;
    writeJson(JOBS, jobs);
    // Release matching active run-journal claims inside the same JOBS -> run-journal lock order; an unreadable journal warns rather than failing a committed cancel.
    try {
      const keys = new Set([key, ...keysOf(job, jobs)]);
      const { runs, unreadable } = takeClaims();
      if (unreadable.length > 0) {
        say(`runs/${unreadable.map((u) => u.runId).join(', ')}: unreadable run journal while cancelling ${target}`);
      }
      for (const run of runs) {
        if (effectiveClaimKeys(run).some((k) => keys.has(k))) {
          releaseClaim(run.runId, { holder: 'owner', generation: run.claim.generation, reason: 'cancelled' });
        }
      }
    } catch (e) {
      say(`run journal: claim not released after cancel of ${target}: ${message(e)}`);
    }
    return { ...job, ...(job.waited ? { waited: job.waited.map((w) => ({ ...w })) } : {}) };
  });
  // Collect transcript exit time and token scan outside JOBS lock so a slow scan never blocks the watcher poll.
  const precomputed = published.regenerate ? undefined : collectEnded(published, say);
  if (!published.regenerate) {
    edited(JOBS, () => {
      const { jobs } = readJobs();
      const job = jobs.find((j) => j.job === matched.job);
      if (!job || job.outcome) return;
      try {
        ended(job, 'stopped', null, true, say, precomputed);
      } finally {
        writeJson(JOBS, jobs);
      }
    });
  }
  return { task: key, job: published.job, stopped };
}

// `queue add|move|remove <owner/repo#n | KEY-n> [<position>]`: the cedarloom command's edit of queue.json (queued), under the lock the watcher's
// removal of closed entries takes. Returns the queue after it.
function queueCommand(rest: string[]) {
  const [verb = '', issue = '', at] = rest;
  const position = at === undefined ? undefined : Number(at);
  const parsed = entryOf(issue);
  if (!['add', 'move', 'remove'].includes(verb) || !parsed || rest.length > 3 || (verb === 'remove' && at !== undefined) || (position !== undefined && !(Number.isSafeInteger(position) && position >= 1))) throw new Error(`usage: cedarloom.mts ${QUEUE_USAGE}`);
  // A key names no repository: only providers.issueMap tells where its issues build.
  if (verb === 'add' && parsed.key && !mappedOf(parsed.tracker)) throw new Error(`${parsed.tracker} is not in providers.issueMap: map it to a watched repository first`);
  // Private repository names: the state folder is its owner's only, as the watcher's start makes it.
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  return edited(QUEUE, () => {
    let list: unknown;
    try { list = readJson<unknown>(QUEUE, []); } catch (e) { throw new Error(`${QUEUE}: not read, fix or remove it first: ${message(e)}`); }
    if (!(Array.isArray(list) && list.every((e) => typeof e === 'string'))) throw new Error(`${QUEUE}: not a list of issues, fix or remove it first`);
    const next = queued(list, { verb, issue, ...(position === undefined ? {} : { position }) } as QueueEdit);
    writeJson(QUEUE, next);
    return { queue: next };
  });
}

// The texts a choice list offers: each grade, effort and vendor (an agent of agents), for the whole task and for each of steps.
const choicesOf = (steps: readonly string[], agents: readonly string[]) => ['', ...steps.map((s) => `${s}:`)].flatMap((scope) => [...['fast', 'standard', 'frontier'].map((g) => `model:${scope}${g}`), ...['medium', 'high', 'xhigh', 'max'].map((e) => `effort:${scope}${e}`), ...agents.map((a) => `vendor:${scope}${a}`)]);
// A task's risk class, from its issue's Risk line and risk labels (taskRisk), and its repository's config on its default branch.
function classOf(task: string, entry: NonNullable<ReturnType<typeof entryOf>>) {
  const mapped = mappedOf(entry.tracker);
  if (entry.key && !mapped) throw new Error(`${entry.tracker} is not in providers.issueMap: map it to a watched repository first`);
  const repo = mapped?.repo ?? entry.tracker;
  const issue = trackerOf(entry.tracker).issue(entry.tracker, entry.n);
  if (!issue) throw new Error(`${task} is no issue`);
  const read = repoConfig(repo);
  if (!read) throw new Error(`${repo}: its default branch was not read`);
  const { cfg } = read;
  const risk = taskRisk(entry.tracker, sameRepo(entry.tracker, repo), entry.n, issue.body, issue.labels, {});
  // The step roles its flow takes an override on: the plan of the template its labels and risk pick.
  try { return { cfg, risk, steps: flowOverrideSteps(cfg.flow, { risk, repo, paths: [], labels: issue.labels }, pickAt(cloneOf(repo, undefined), read.base, repo)) }; } catch (e) { throw new Error(`${task}: its flow was not read: ${message(e)}`); }
}
// `model list | choices <task> | set <task> <cli|app> <text>... | clear <task>`: the cedarloom command's read or edit of overrides.json
// (overrides.mts), an edit under its lock. set replaces the task's override with texts (model:<value>, effort:<value>, as a label's
// value after its prefix), by the CLI or the app, refused where one does not parse, names a step its flow lacks, or the issue's class
// refuses it now (its Risk line, under its repository's config on its default branch): a floor, a vendor not among the agents, or a
// model that vendor does not serve. choices returns the class, the steps of its flow and each of choicesOf the class allows alone.
// With --expect <time|none> an edit is refused where the task's override is not the one set at that time (none: no override): the
// caller built it from an override another session has changed since. Returns the overrides after it, and the grades of each
// task's repository, which name a grade's models (gradesOf).
function modelCommand(args: string[]) {
  const usage = new Error(`usage: cedarloom.mts ${MODEL_USAGE}; --until is a future time`);
  let parsed;
  try { parsed = parseArgs({ args, allowPositionals: true, options: { expect: { type: 'string' }, until: { type: 'string' } } }); } catch { throw usage; }
  const { positionals: rest, values: { expect, until } } = parsed;
  if ((expect !== undefined && !rest.length) || (until !== undefined && (args[0] !== 'set' || !/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/.test(until) || !(Date.parse(until) > Date.now())))) throw usage;
  const [verb = '', task = '', ...more] = rest;
  if (verb === 'list' && rest.length === 1) return withGrades(Object.fromEntries(Object.entries(readOverrides()).filter(([, o]) => !expired(o, Date.now()))));
  const entry = entryOf(task);
  const [from = '', ...texts] = more;
  if (!entry || (expect !== undefined && verb !== 'set' && verb !== 'clear') || !(verb === 'clear' || verb === 'choices' ? rest.length === 2 : verb === 'set' && (from === 'cli' || from === 'app') && texts.length > 0)) throw new Error(`usage: cedarloom.mts ${MODEL_USAGE}`);
  if (verb === 'choices') {
    const { cfg, risk, steps } = classOf(task, entry);
    const all = choicesOf(steps, cfg.agents);
    const allowed = (texts: string[]) => { const s = storedSources(texts); return !('problems' in s) && !resolveClass(s, cfg, risk, steps).ignored; };
    // A vendor is offered where it passes alone or with a grade of its scope, and an effort where it passes with a vendor of its scope, as the app sets them together.
    const scopeOf = (t: string) => t.split(':').slice(1, -1).join(':');
    const withOne = (t: string, kind: string) => all.some((m) => m.startsWith(kind) && scopeOf(m) === scopeOf(t) && allowed([t, m]));
    const choices = all.filter((t) => allowed([t]) || (t.startsWith('vendor:') && withOne(t, 'model:')) || (t.startsWith('effort:') && withOne(t, 'vendor:')));
    // Where an effort is valid: alone, and with which agent of its scope, so a picker offers only what the pick so far allows.
    const efforts = Object.fromEntries(choices.filter((t) => t.startsWith('effort:')).map((t) => [t, { alone: allowed([t]), vendors: cfg.agents.filter((a) => allowed([t, `vendor:${scopeOf(t) ? `${scopeOf(t)}:` : ''}${a}`])) }]));
    return { risk, steps, grades: gradeModels(cfg), choices, efforts };
  }
  if (verb === 'set') {
    const sources = storedSources(texts);
    if ('problems' in sources) throw new Error(`${task}: ${sources.problems.map((p) => `${p.what}: ${p.why}`).join('; ')}`);
    const { cfg, risk, steps } = classOf(task, entry);
    const lacking = [...new Set(sources.flatMap((s) => Object.keys(s.asked)))].filter((scope) => scope !== 'task' && !(steps as string[]).includes(scope));
    if (lacking.length) throw new Error(`${task}: its flow has no ${lacking.join(' or ')} step to set (${steps.join(', ')})`);
    const { ignored = [] } = resolveClass(sources, cfg, risk, steps);
    if (ignored.length) throw new Error(`${task} (${risk}): ${ignored.map((i) => `${i.what}: ${i.why}`).join('; ')}`);
  }
  // Private repository names: the state folder is its owner's only, as the watcher's start makes it.
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  return edited(OVERRIDES, () => {
    const stored = Object.fromEntries(Object.entries(readOverrides()).filter(([, o]) => !expired(o, Date.now())));
    const was = storedOf(stored, task)?.at ?? 'none';
    if (expect !== undefined && expect !== was) throw new Error(`${task}: its override changed since you read it (${was === 'none' ? 'now none' : `now set at ${was}`}, not ${expect}): read it again`);
    const file = Object.fromEntries(Object.entries(stored).filter(([k]) => k.toLowerCase() !== task.toLowerCase()));
    const next = verb === 'set' ? { ...file, [task]: { from: from as 'cli' | 'app', at: new Date().toISOString(), ...(until === undefined ? {} : { until: new Date(until).toISOString() }), texts } } : file;
    const named = withGrades(next);
    writeJson(OVERRIDES, next);
    return named;
  });
}
// The overrides with the grades of each task's repository (its config on its default branch): none for a task whose config is not read.
function withGrades(overrides: Record<string, Stored>) {
  const grades: Record<string, ReturnType<typeof gradeModels>> = {};
  for (const task of Object.keys(overrides)) {
    const entry = entryOf(task);
    if (!entry) continue;
    const cfg = repoConfig(mappedOf(entry.tracker)?.repo ?? entry.tracker)?.cfg;
    if (cfg) grades[task] = gradeModels(cfg);
  }
  return { overrides, grades };
}

// `attention list | attention seen|resolve|restore <id>...`: the cedarloom command's read or edit of attention.json, an edit under its
// lock. Returns the marks after it.
function attentionCommand(rest: string[]) {
  const [verb = '', ...ids] = rest;
  const read = (): unknown => { try { return readJson<unknown>(ATTENTION, []); } catch (e) { throw new Error(`${ATTENTION}: not read, fix or remove it first: ${message(e)}`); } };
  const checked = (list: unknown) => { if (!isMarks(list)) throw new Error(`${ATTENTION}: not a list of attention marks, fix or remove it first`); return list; };
  if (verb === 'list' && !ids.length) return { marks: checked(read()) };
  if (!(verb === 'seen' || verb === 'resolve' || verb === 'restore') || !ids.length || !ids.every((id) => ENTRY_ID.test(id))) throw new Error(`usage: cedarloom.mts ${ATTENTION_USAGE}`);
  // Private repository names: the state folder is its owner's only, as the watcher's start makes it.
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  return edited(ATTENTION, () => {
    const next = marked(checked(read()), verb, [...new Set(ids)], new Date().toISOString());
    writeJson(ATTENTION, next);
    return { marks: next };
  });
}

// Wakes a running watcher for a poll, as a change does: at the earliest a minute after its last poll ended.
function wakeNow() {
  const w = readJson<Watcher | null>(WATCHER, null);
  if (!lead(w)) return { watcher: 'not running' };
  // Only run() writes the watcher's own process (isUp), after it set its handler: in a process without one, Node opens its inspector.
  // polled, a watcher's or the one before it's, is missing until the first poll ever ended.
  if (!isUp(w) || w.polled === undefined) return { watcher: 'not woken: it has ended no poll yet' };
  try { process.kill(w.pid, 'SIGUSR1'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') return { watcher: 'not running' }; throw e; }
  return { watcher: 'woken', pid: w.pid };
}

// The changed files of a pull request that bring needs-human back at its merge gate (heldFiles), for the CLI's todo: input is
// {"files": [...], "sensitivePaths": [...], "ownerPaths": {<kind>: {"level", "allow": [...], "block": [...]}}}, the sensitive paths that
// hold the repository's merges (none where its sensitivePaths row does not ask) and each kind of the built-in list with the level its row
// reaches. Links of the base are not read: this calls no GitHub.
function sensitive(input: string): string[] {
  const doc = JSON.parse(input) as { files?: unknown; sensitivePaths?: unknown; ownerPaths?: Record<string, { level?: unknown; allow?: unknown; block?: unknown }> } | null;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  const kinds = OWNER_KIND_NAMES.every((k) => (NEEDS_HUMAN as readonly unknown[]).includes(doc?.ownerPaths?.[k]?.level) && strings(doc?.ownerPaths?.[k]?.allow) && strings(doc?.ownerPaths?.[k]?.block));
  if (!strings(doc?.files) || !strings(doc.sensitivePaths) || !kinds) throw new Error('sensitive: input is {"files": [...], "sensitivePaths": [...], "ownerPaths": {<kind>: {"level", "allow": [...], "block": [...]}}}');
  return heldFiles(doc.files, doc.sensitivePaths, doc.ownerPaths as OwnerLists, []);
}

// The clone the watcher works in for each repository of the JSON list input (cloneDir, by its watch entry's path, case aside), and
// whether the watcher would work there (isClone). It makes no clone and reads no GitHub.
function clones(input: string): Record<string, { clone: string; cloned: boolean }> {
  const repos = JSON.parse(input) as unknown;
  if (!Array.isArray(repos) || !repos.every((r): r is string => typeof r === 'string')) throw new Error('clones: input is a JSON list of owner/repo');
  const entries = watchEntries(loader([]).watch);
  rememberAll(repos);
  return Object.fromEntries(repos.map((repo) => {
    const path = entries.get(repo.toLowerCase())?.[1];
    return [repo, { clone: cloneDir(repo, path), cloned: isClone(repo, path) }];
  }));
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain()) {
  const [command = '', ...rest] = process.argv.slice(2);
  const usage = new Error(`usage: cedarloom.mts start [--debug] | stop | end | status | resources [--since <t>] | list | poll | ${CAP_USAGE} | ${QUEUE_USAGE} | ${BATCH_USAGE} | ${MODEL_USAGE} | ${ATTENTION_USAGE} | ${TAKE_USAGE} | ${HANDBACK_USAGE} | ${GATE_USAGE} | ${CANCEL_USAGE} | logs [--since <t>] [--level <level>] [-n <lines>] | sensitive <json> | clones <json> | clean [--dry-run] | actions --since <t>`);
  // The log level start passes on to the supervisor and the supervisor to the watcher; without one, the user config's watch.logLevel.
  const level = () => {
    if (!rest.length) return loader([]).watch.logLevel;
    const [l = ''] = rest;
    if (rest.length !== 1 || !(LEVELS as readonly string[]).includes(l)) throw usage;
    return l as LogLevel;
  };
  try {
    const commands: Record<string, () => unknown> = { stop, end, status, resources, list, poll: wakeNow };
    if (command === 'run') await run(level());
    else if (command === 'supervise') await superviseWatcher(level());
    else if (command === 'start' && (!rest.length || (rest.length === 1 && rest[0] === '--debug'))) console.log(JSON.stringify(start(rest.length === 1)));
    else if (command === 'cap' && rest.length === 2) console.log(JSON.stringify(capCommand(rest[0] ?? '', rest[1] ?? '')));
    else if (command === 'queue') console.log(JSON.stringify(queueCommand(rest)));
    else if (command === 'batch') console.log(JSON.stringify(batchCommand(rest)));
    else if (command === 'model') console.log(JSON.stringify(modelCommand(rest)));
    else if (command === 'attention') console.log(JSON.stringify(attentionCommand(rest)));
    else if (command === 'take' && rest.length === 1) console.log(JSON.stringify(takeCommand(rest[0] ?? '')));
    else if (command === 'handback') console.log(JSON.stringify(handbackCommand(rest)));
    else if (command === 'gate') console.log(JSON.stringify(gateCommand(rest)));
    else if (command === 'cancel' && rest.length === 1) console.log(JSON.stringify(cancelCommand(rest[0] ?? '')));
    else if (command === 'logs') console.log(JSON.stringify(logs(rest)));
    else if (command === 'resources' && rest.length === 2 && rest[0] === '--since') console.log(JSON.stringify({ ...resources(), past: pastReadings(RESOURCES, sinceOf(rest[1] ?? '')) }));
    else if (command === 'sensitive' && rest.length === 1) console.log(JSON.stringify(sensitive(rest[0] ?? '')));
    else if (command === 'actions' && rest.length === 2 && rest[0] === '--since') console.log(JSON.stringify(actionCounts(sinceOf(rest[1] ?? ''))));
    else if (command === 'clean' && !rest.length) console.log(JSON.stringify(cleanNow()));
    else if (command === 'clean' && rest.length === 1 && rest[0] === '--dry-run') console.log(JSON.stringify({ rows: cleanPlan() }));
    else if (command === 'clones' && rest.length === 1) console.log(JSON.stringify(clones(rest[0] ?? '')));
    else if (!rest.length && Object.hasOwn(commands, command)) console.log(JSON.stringify(commands[command]?.()));
    else throw usage;
  } catch (e) {
    console.error(message(e));
    process.exitCode = 2;
  }
}
