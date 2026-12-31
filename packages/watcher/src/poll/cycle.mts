// One poll: the watcher's jobs, then each watched repository, then the starts (loop.mts runs it).
import { readFileSync } from 'node:fs';
import { notice } from '@cedarloom/contracts/notify';
import type { Status } from '@cedarloom/contracts/session';
import { effectiveClaimKeys, listRuns, readJournal, releaseClaim } from '@cedarloom/flow/journal';
import { budget, calls } from '@cedarloom/providers/registry';
import { giveWay } from '@cedarloom/shared/free-loop';
import { onOf } from '@cedarloom/shared/metrics';
import { loginAt } from '../branch-rules.mts';
import { type Caps, keysOf, parse as parseCaps } from '../caps.mts';
import { CAPS, configFileOf, edited, HOUR, isTaken, type Job, live, loader, log, type Memory, message, note, notes, pending, type Poll, readJobs, repositoryOf, setUserConfig, unlistedOwners, watched, writeJobs, writeJson } from '../common.mts';
import { hostPause } from '../host-pause.mts';
import { endUnpolled } from '../dequeue.mts';
import { continueLimited, uncapped } from '../ends.mts';
import { openFlowRuns, queueFlowSteps } from '../flow-runner.mts';
import { fileAlerts } from '../intake-tickets.mts';
import { holdRunSlots } from '../issues.mts';
import { noPools, reapIdle, serverIdOf, type ServerPools, serversUp, stopServer, syncPools } from '../model-servers.mts';
import { noteOwnerSettings } from '../owner-settings.mts';
import { pollRepo } from '../poll.mts';
import { readTokens } from '../provider-tokens.mts';
import { retireClosed } from '../records/closed.mts';
import { fillOrigins } from '../records/origin.mts';
import { ownAnswers, pageAnswers } from '../records/page-answers.mts';
import { writePulls } from '../records/pulls.mts';
import { finishTake, markTaken, readActiveTakes, releaseOf, takenBeside, takenOf, takenStopped } from '../records/takes.mts';
import { isTakeRun, unsandboxed } from '../run-journal.mts';
import { pollKaizen } from '../runs.mts';
import { clearEndedRuns } from '../runs/end.mts';
import { flowHooks, settleFlowRuns } from '../runs/ended.mts';
import { ALERT_POLL } from '../select/alert-runs.mts';
import { dropUnpolledReady } from '../select/ready-list.mts';
import type { HostAnswers } from '@cedarloom/contracts/tracker';
import { expireRefusals, NO_RESULT_ENDS, QUEUE_READ, readCaps, scopesNow, startAll, workersByAgent } from '../starts.mts';
import { lacksRights, noteRights } from '../token-rights.mts';
import { settleSteps } from '../unsent-steps.mts';
import { pollJobs, readStatuses } from './job-poll.mts';
import { crashed, type JobsPoll } from './jobs.mts';
import { restContainers } from './machine-checks.mts';
import { readAhead } from './read-ahead.mts';
import { dropUnlisted, endUnlisted, readHeads, readQueue, resolveAppBot } from './repositories.mts';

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
// A claim lasts while a job of its task that has not closed, or that is still taken (retireClosed ends it), is in jobs.json, as a cap
// does (pruneCaps). Non-task claims
// (runs with no task keys) are left alone; closed task claims are released through their run journal.
function pruneClosedClaims(jobs: Job[]) {
  const liveKeys = new Set(jobs.filter((j) => !j.closed || (!j.handled && isTaken(j))).flatMap((j) => keysOf(j, jobs)));
  const { runs } = listRuns({ only: isTakeRun });
  for (const run of runs) {
    if (run.status !== 'open' || !run.claim.active) continue;
    const keys = effectiveClaimKeys(run);
    if (keys.length === 0) continue;
    if (keys.some((k) => liveKeys.has(k))) continue;
    releaseClaim(run.runId, { holder: 'watcher', generation: run.claim.generation, reason: 'closed' });
  }
}
// The poll at wall. The time before it that the watcher did not watch, for over a minute: since the last poll (memory.clock), what the
// computer slept while the watcher waited (memory.slept); at the first poll, the time since the last poll of the watcher before this
// start (memory.polled). Workers were suspended too: each job of jobs not yet handled
// gets that time as an unwatched wait, so it counts as no active time, toward no stall either. True when one did.
export function unwatched(memory: Pick<Memory, 'clock' | 'slept' | 'polled'>, jobs: Job[], wall: number): boolean {
  const gap = memory.clock !== undefined ? memory.slept ?? 0 : memory.polled === undefined ? 0 : wall - memory.polled;
  memory.clock = wall;
  memory.slept = 0;
  if (gap <= 60_000) return false;
  for (const job of jobs) if (!job.handled) (job.waited ??= []).push({ cause: 'unwatched', from: new Date(wall - gap).toISOString(), to: new Date(wall).toISOString() });
  return true;
}

// The repositories (lower case) that failed on each config file, until the file reads without errors; a file refused before any repository polls has none.
export const refusedBy = new Map<string, Set<string>>();
// A failed end without a result file adds to its agent's ends in a row; any other end clears them. The NO_RESULT_ENDS-th and each after it hold the
// agent's starts for an hour (admitted), and the first hold sends a notice. An end found at a watcher's first poll says nothing of the agent: a shutdown ends every worker.
function noResultEnds(p: JobsPoll) {
  const { memory, ends } = p;
  if (p.before === p.wall) return;
  const noResult = (memory.noResult ??= new Map());
  for (const [job, s] of ends) {
    if (!job.handled || !job.agent) continue;
    const was = noResult.get(job.agent) ?? { ends: 0, until: 0 };
    const count = crashed(p, job, s) ? was.ends + 1 : 0;
    noResult.set(job.agent, { ends: count, until: count < NO_RESULT_ENDS ? was.until : Date.now() + HOUR });
    if (count < NO_RESULT_ENDS) continue;
    if (count === NO_RESULT_ENDS) pending.push(notice('agent held', `CedarLoom starts no worker on ${job.agent} for an hour, and for another after each further failure: its last ${count} workers ended without a result. Check on the watcher's machine that ${job.agent} is signed in and starts.`));
    log(`${job.agent}: ${count} workers in a row ended without a result, no start on ${job.agent} for an hour`, 'warn');
  }
}
// An end that failed part-way keeps its job, to be ended again next poll. One with a pull request stays, handled, until it merges
// or closes (pollRepo), so a merge still records its outcome.
function dropGone({ jobs, dropped }: JobsPoll) {
  const freed = jobs.filter((j) => dropped.has(j) && j.handled && j.pr === undefined);
  if (freed.length) {
    for (const j of freed) log(`${j.repo}: worker ${j.job}: job folder gone, dropped`);
    jobs.splice(0, jobs.length, ...jobs.filter((j) => !freed.includes(j)));
    writeJobs(jobs);
  }
}
// The model servers as the jobs and the machine leave them now.
function readServers({ cfg, memory, jobs, running, ends }: JobsPoll, listedRepos: Listed): ServerPools {
  memory.serverPools ??= noPools();
  const pools = memory.serverPools;
  syncPools(pools, cfg.modelServers, jobs, (j) => running.has(live(j as Job)), serversUp());
  // When a model server's job finishes cleanly leaving the server up, clear issuesRead so waiting low and medium issues are picked on this poll.
  if ([...ends.entries()].some(([j, s]) => j.handled && s.status === 'done' && pools[serverIdOf(j) ?? '']?.up)) {
    for (const [repo] of listedRepos) memory.issuesRead.delete(repo.toLowerCase());
    memory.issuesRead.delete(QUEUE_READ);
  }
  return pools;
}
// Holds the slots of the open flow runs, and does what ended ones left to do.
function readRuns(poll: Poll, listedRepos: Listed) {
  // Unread run slots would let ready issues start past the limits, so no ready or queued issue is read until the next read period.
  try { holdRunSlots(poll, listedRepos); } catch (e) {
    poll.asked = false;
    poll.slotsUnread = true;
    poll.queued.clear();
    for (const [repo] of listedRepos) poll.issuesRead.set(repo.toLowerCase(), Date.now());
    poll.issuesRead.set(QUEUE_READ, Date.now());
    note(poll, 'flow runs', `their slots not read, so no ready issue starts this poll: ${message(e)}`, 'error');
  }
  try { settleFlowRuns(); } catch (e) { note(poll, 'flow run ends', `not settled, tried again next poll: ${message(e)}`, 'error'); }
}
type Listed = ReturnType<typeof watched>;
// Polls each repository of turns, as they come; one that fails is noted, a config file's error once for all that read it.
async function pollRepositories(poll: Poll, memory: Memory, listedRepos: Listed, turns: AsyncIterable<Listed[number]> | Listed): Promise<{ unread: string[]; newlyFailed: string[] }> {
  // The repositories whose poll failed: the change probe keeps reading their pull requests.
  const unread: string[] = [];
  // The repositories whose poll failed with an error the last poll did not log for them.
  const newlyFailed: string[] = [];
  // The config files whose errors failed a repository's poll, with their repositories and errors; the repositories whose config this poll read.
  const failedFiles = new Map<string, { repos: Set<string>; errors: Set<string> }>();
  const readRepos = new Set<string>();
  for await (const [repo, path] of turns) {
    // Between two turns the reads of the others go on.
    await giveWay();
    memory.beat?.();
    // It counts as neither read nor failed: its token's note says why.
    if (lacksRights(repo)) {
      memory.reads?.set(repo.toLowerCase(), { ...memory.reads.get(repo.toLowerCase()), repo, error: 'its token lacks a right, see cedarloom todo' });
      continue;
    }
    try {
      const pause = hostPause(repo, false);
      if (pause) throw new Error(`${pause}, it waits for the next poll`);
      // The watcher's login at the repository's provider; without it no repository there is polled, while the workers above are still handled.
      await pollRepo(repo, path, { ...poll, self: loginAt(repo, memory) });
      poll.seen.delete(repo);
      memory.reads?.set(repo.toLowerCase(), { repo, at: Date.now() });
      if (poll.configs.has(repo.toLowerCase())) readRepos.add(repo.toLowerCase());
    } catch (e) {
      unread.push(repo.toLowerCase());
      memory.reads?.set(repo.toLowerCase(), { ...memory.reads.get(repo.toLowerCase()), repo, error: message(e).split('\n')[0] });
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
    } finally { budget.ahead.clear(repo); }
  }
  // What decides after the repositories' turns, a start above all, reads GitHub itself.
  budget.ahead.clear();
  // One stable note per file: all its errors of this poll, in order.
  for (const [file, { repos, errors }] of failedFiles) { refusedBy.set(file, new Set([...(refusedBy.get(file) ?? []), ...repos])); note(poll, file, [...errors].sort().join('; '), 'error', 'owner'); }
  // A file's step ends once each repository that failed on it, still listed, read its config without error.
  const listedLower = new Set(listedRepos.map(([repo]) => repo.toLowerCase()));
  for (const n of notes.values()) {
    if (n.hold !== 'owner' || !n.key.startsWith('/') || !n.key.endsWith('.json') || failedFiles.has(n.key)) continue;
    if ([...(refusedBy.get(n.key) ?? [])].every((repo) => readRepos.has(repo) || !listedLower.has(repo))) { refusedBy.delete(n.key); note(poll, n.key, 'read without errors'); }
  }
  return { unread, newlyFailed };
}
// A repository of jobs.json that is not polled (left alone, say) still frees the jobs of its merged and closed pull requests.
function retireUnpolled(poll: Poll, repos: Listed) {
  const { jobs } = poll;
  const polled = new Set(repos.map(([repo]) => repo.toLowerCase()));
  for (const repo of new Map(jobs.filter((j) => !polled.has(j.repo.toLowerCase())).map((j) => [j.repo.toLowerCase(), j.repo])).values()) {
    poll.beat?.();
    try {
      retireClosed(repo, repositoryOf(repo).pullRequests(repo, { state: 'open', limit: 200 }), poll);
      poll.seen.delete(`${repo} jobs`);
    } catch (e) { note(poll, `${repo} jobs`, `not retired, tried again next poll: ${message(e)}`, 'warn'); }
  }
}
// Stops each model server no job has used for its idle time.
function reapServers({ jobs, running, serverPools: pools }: Poll) {
  for (const [key, pool] of Object.entries(pools)) {
    const id = key.split('@')[0]!;
    // A retired server counts only the job it had: jobs name the id, which another server now has.
    const reaped = reapIdle({ pool, running: key === id ? jobs.filter((j) => serverIdOf(j) === id && !j.handled && running.has(live(j))).length : Number(pool.activeJob !== null), stop: () => stopServer(id, pool.ref) });
    if (reaped.action === 'stopped') log(`${key}: stopped the idle model server`);
    else if (reaped.action === 'stop-failed') log(`${key}: could not stop the idle model server: ${reaped.reason}`, 'warn');
    if (reaped.action === 'stopped' && key !== id) delete pools[key];
  }
}
// Marks the unhandled jobs for the takes read (markTaken), and writes jobs.json where one changed.
function markTakes(jobs: Job[], takes: Poll['takes']) {
  if (jobs.filter((j) => !j.handled).map((j) => markTaken(j, takenOf(takes, j, jobs), takenStopped(takes, j, jobs), Date.now(), releaseOf(takes, j), takenBeside(takes, j))).includes(true)) writeJobs(jobs);
}
function queueSteps(poll: Poll, repos: Listed) {
  try { queueFlowSteps(poll, repos, { ...flowHooks, untrusted: (run) => unsandboxed(poll.jobs, run.startedAt ?? '') }); } catch (e) { note(poll, 'flow runs', `steps not started, tried again next poll: ${message(e)}`, 'error'); }
}
// The events of each open flow run's journal.
const eventsByRun = () => new Map(openFlowRuns().map((r) => [r.runId, readJournal(r.runId).events.length]));
// What the loop does at once when a piece beside it finished, without a round: ends the workers that ended, takes the turns of the
// repositories whose reads came late, and starts the workers of the steps that became ready, by the same order and checks as the round
// of poll, from what it read of the other repositories. What a command may have changed since is read again. Gives the scopes and
// workers after it, the flow runs whose journal moved, which the loop advances, and whether a repository had its turn.
async function pass(poll: Poll, memory: Memory, listedRepos: Listed, repos: Listed) {
  const before = eventsByRun(), wall = Date.now(), turns = memory.came?.splice(0) ?? [];
  poll.starts = [];
  // A run the poll started counts by its slot and then its worker, no longer as its one claim.
  poll.claimed = false;
  try {
    const jobs = poll.jobs = readJobs().jobs;
    memory.save = () => writeJobs(jobs);
    poll.takes = readActiveTakes();
    // A take since the poll marked its jobs is in these takes, so the fence of a start (takeMoved) would not see it.
    markTakes(jobs, poll.takes);
    poll.caps = readCaps();
    // Each job and open flow run holds its slot anew, so one that ended, or opened its pull request, holds none.
    for (const held of [poll.running, poll.waiting, poll.aside, poll.merging]) held.clear();
    const p: JobsPoll = { cfg: poll.cfg, on: onOf(poll.cfg.caps), memory, jobs, caps: poll.caps, takes: poll.takes, appBot: poll.appBot, wall, before: Math.min(memory.clock ?? wall, wall), dropped: new Set(), ends: new Map(), running: poll.running, waiting: poll.waiting, aside: poll.aside, merging: poll.merging, statuses: await readStatuses(jobs) };
    pollJobs(p);
    delete poll.week;
    noResultEnds(p);
    dropGone(p);
    readServers(p, listedRepos);
    holdRunSlots(poll, listedRepos);
    if (turns.length) await pollRepositories(poll, memory, listedRepos, turns);
    queueSteps(poll, repos.filter(([repo]) => !memory.archived?.has(repo.toLowerCase())));
    await startAll(poll);
    writeJobs(jobs);
    if (turns.length) writePulls(poll.cfg, repos, poll.pulls, memory.discovered);
  } catch (e) { note(poll, 'flow runs', `new steps not started, tried again next poll: ${message(e)}`, 'error'); }
  delete memory.save;
  const after = eventsByRun();
  return { scopes: scopesNow(poll), workers: workersByAgent(poll), moved: new Set([...after].flatMap(([run, n]) => (before.get(run) === n ? [] : [run]))), turned: turns.length > 0 };
}
// One round. Its decisions run one after the other here, on the loop, which alone writes the watcher's state; what it waits for runs beside
// it: the status of the jobs, the repositories' first reads and the workers' starts. arrived: called once a late repository's reads came.
export async function cycle(memory: Memory, arrived: () => void = () => {}) {
  Object.assign(calls, { rest: 0, graphql: 0, unchanged: 0 });
  const cfg = loader();
  setUserConfig(cfg);
  // Before the first call of a host.
  readTokens(cfg, memory);
  try { noteOwnerSettings(); } catch (e) { log(`owner settings not read: ${message(e)}`, 'warn'); }
  const on = onOf(cfg.caps);
  const { all, jobs } = readJobs();
  for (const j of all.filter((j) => !jobs.includes(j))) log(`${j.repo}${j.pr === undefined ? '' : `#${j.pr}`} worker ${j.job}: dropped from jobs.json, it names no session provider to check, stop or clean it with`, 'warn');
  if (jobs.length < all.length) writeJobs(jobs);
  memory.save = () => writeJobs(jobs);
  const caps = readCaps();
  uncapped(memory, jobs, caps);
  const takes = readActiveTakes();
  for (const run of takes.runs) if (run.status === 'open' && run.claim.active && run.claim.state === 'taking') finishTake(run, jobs);
  markTakes(jobs, takes);
  const dropped = new Set<Job>();
  const running = new Set<string>();
  const waiting = new Map<string, Job>();
  const aside = new Map<string, Job>();
  const merging = new Set<string>();
  const ends = new Map<Job, Status>();
  const wall = Date.now();
  // The last poll's time: a job it saw running ended since then.
  const before = Math.min(memory.clock ?? wall, wall);
  if (unwatched(memory, jobs, wall)) writeJobs(jobs);
  for (const agent of expireRefusals(memory.refused, wall)) log(`${agent}: refused a worker an hour ago, gets starts again`);
  const appBot = resolveAppBot(memory);
  const unhandled = jobs.filter((j) => !j.handled);
  const p: JobsPoll = { cfg, on, memory, jobs, caps, takes, appBot, wall, before, dropped, ends, running, waiting, aside, merging };
  endUnlisted(jobs, (j) => j.unlisted === true);
  // A listing at or after listedFrom is this poll's own.
  const listedFrom = Date.now();
  const listedRepos = watched(cfg, memory);
  // Before anything of this poll labels: a label set again after its step was settled is told again.
  settleSteps(memory, listedRepos.map(([repo]) => repo), unlistedOwners(cfg, memory));
  // Those this round reads again have no turn left of the round before.
  memory.late ??= new Set();
  memory.came = [];
  p.statuses = await readStatuses(jobs);
  pollJobs(p);
  // After the jobs, whose poll ends a worker that a run's end could not stop.
  clearEndedRuns(memory);
  const host = restContainers(p, unhandled);
  noResultEnds(p);
  dropGone(p);
  // This poll's: a `poll` during it counts for the next one.
  const asked = memory.asked === true;
  memory.asked = false;
  for (const k of memory.scoped.keys()) if (!listedRepos.some(([repo]) => repo.toLowerCase() === k)) memory.scoped.delete(k);
  await readHeads(listedRepos, memory);
  // An archived repository takes no change: it is not polled, and what was noted of it ends.
  const live = (list: Listed) => list.filter(([repo]) => !memory.archived?.has(repo.toLowerCase()));
  for (const repo of memory.archived ?? []) for (const key of notes.keys()) if (key === repo || key.startsWith(`${repo} `) || key.startsWith(`${repo}#`)) { memory.seen.delete(notes.get(key)!.key); notes.delete(key); }
  // Before queueDue: a model server left up has the queue read on this poll.
  const pools = readServers(p, listedRepos);
  const queueDue = asked || Date.now() - (memory.issuesRead.get(QUEUE_READ) ?? 0) >= ALERT_POLL;
  if (queueDue) memory.issuesRead.set(QUEUE_READ, Date.now());
  // Kept in memory before the poll copies it, else a map the poll makes ends with it.
  memory.logins ??= new Map();
  memory.enqueued ??= new Map();
  memory.metRules ??= new Map();
  memory.stale ??= new Map();
  memory.conflicts ??= new Map();
  memory.left ??= new Map();
  memory.fronted ??= new Map();
  memory.queueless ??= new Map();
  memory.unobjected ??= new Map();
  memory.undrafted ??= new Map();
  memory.stopped ??= new Map();
  memory.openBefore ??= new Map();
  memory.reads ??= new Map();
  const poll: Poll = { ...memory, begun: Date.now(), asked, cfg, configs: new Map(), runFiles: new Map(), jobs, caps, takes, appBot, running, waiting, aside, merging, redWaits: new Set(), hostWaits: new Set(), starts: [], committed: new Map(), unguarded: new Map(), queued: queueDue ? readQueue(live(listedRepos), memory) : new Map(), started: {}, handled: [], pulls: new Map(), serverPools: pools };
  readRuns(poll, listedRepos);
  // The repositories whose poll failed, which the change probe keeps reading, and those of them the last poll logged no such error for.
  const { unread, newlyFailed } = await pollRepositories(poll, memory, listedRepos, readAhead(poll, live(listedRepos), arrived));
  const late = new Set([...memory.late, ...memory.came.map(([repo]) => repo.toLowerCase())]);
  unread.push(...listedRepos.map(([repo]) => repo.toLowerCase()).filter((repo) => late.has(repo)));
  noteRights(memory);
  const repos = dropUnlisted(cfg, memory, listedFrom, listedRepos, newlyFailed);
  const unlisted = new Set(listedRepos.filter(([repo]) => !repos.some(([kept]) => kept === repo)).map(([repo]) => repo.toLowerCase()));
  endUnlisted(jobs, (j) => unlisted.has(j.repo.toLowerCase()));
  const polled = live(repos);
  // poll.json lists exactly the repositories meant to be read, one without a turn so far too.
  memory.reads = new Map(polled.map(([repo]) => [repo.toLowerCase(), memory.reads!.get(repo.toLowerCase()) ?? { repo }]));
  retireUnpolled(poll, polled);
  try { dropUnpolledReady(polled.map(([repo]) => repo)); } catch (e) { note(poll, 'ready', `not pruned, tried again next poll: ${message(e)}`, 'warn'); }
  if (queueDue) try { endUnpolled(repos.map(([repo]) => repo), unread, poll); } catch (e) { note(poll, 'queued tasks', message(e), 'warn'); }
  memory.beat?.();
  queueSteps(poll, polled);
  continueLimited(poll);
  await startAll(poll);
  if (poll.lastReady) memory.lastReady = poll.lastReady;
  try { fileAlerts(memory, cfg.hooks.sources, appBot); } catch (e) { note(poll, 'intake', message(e), 'error'); }
  try { pollKaizen(poll, polled); } catch (e) { note(poll, 'kaizen run', message(e), 'error'); }
  reapServers(poll);
  writeJobs(jobs);
  delete memory.save;
  memory.beat?.();
  // After the starts, so none waits for what is only shown.
  let answers: Map<string, HostAnswers> | undefined, own: HostAnswers | undefined;
  try { answers = pageAnswers(polled.map(([repo]) => repo), poll); own = ownAnswers(poll); } catch (e) { note(poll, 'pages', `their data not read: ${message(e)}`, 'warn'); }
  // An entry is as old as its list, which the default branches' read before the first turn may have given.
  for (const [repo, entry] of poll.pulls) entry.polled = memory.heads?.get(repo)?.at ?? entry.polled;
  // Its entry says why it has no pull requests, so no command reads them.
  for (const [repo] of repos) if (memory.archived?.has(repo.toLowerCase())) poll.pulls.set(repo.toLowerCase(), { repo, polled: memory.heads?.get(repo.toLowerCase())?.at ?? new Date(poll.begun).toISOString(), prs: [], archived: true });
  writePulls(cfg, repos, poll.pulls, memory.discovered, answers, own);
  try { fillOrigins(polled.map(([repo]) => repo).filter((repo) => !late.has(repo.toLowerCase())), poll); } catch (e) { note(poll, 'task origins', `not filled, tried again next poll: ${message(e)}`, 'warn'); }
  try { pruneCaps(jobs); } catch (e) { note(poll, 'caps', `not pruned, tried again next poll: ${message(e)}`, 'warn'); }
  try { pruneClosedClaims(jobs); } catch (e) { note(poll, 'taken', `not pruned, tried again next poll: ${message(e)}`, 'warn'); }
  log(`GitHub calls this poll: ${calls.rest} REST, ${calls.unchanged} of them answered 304 (not counted by GitHub), ${calls.graphql} GraphQL`, 'debug');
  return { cfg, repos: polled, handled: poll.handled, unread: unread.filter((r) => repos.some(([repo]) => repo.toLowerCase() === r)), late, scopes: scopesNow(poll), workers: workersByAgent(poll), machine: host.machine, pass: () => pass(poll, memory, listedRepos, repos) };
}
