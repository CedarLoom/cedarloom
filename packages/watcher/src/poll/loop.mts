// The watcher process: it polls, cleans up daily, advances its flow runs and waits for the next poll or a change.
import { existsSync, rmSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { extensionNotify } from '@cedarloom/extensions/notify';
import { refreshViews } from '@cedarloom/extensions/views';
import { actionNotices } from '@cedarloom/guard/action-log';
import { notice } from '@cedarloom/contracts/notify';
import { notify } from '@cedarloom/providers/notify/registry';
import { budget, calls } from '@cedarloom/providers/registry';
import { accountsMap } from '@cedarloom/config/config';
import { userFile } from '@cedarloom/config/files';
import { readAccounts } from '@cedarloom/config/provider-reads';
import { startTime } from '@cedarloom/shared/lock';
import { type LogLevel, rotate } from '@cedarloom/shared/log';
import { cleanupDue, retain } from '../cleanup.mts';
import { CLEAN_NOW, configFileOf, DIR, HOUR, isUp, log, logAt, type Memory, message, note, ownRepository, pending, POLL_STATE, readJobs, readJson, repositoryOf, RESOURCES, STOP_REASON, UNCUT, VERSION, type Watcher, WATCHER, writeJson } from '../common.mts';
import { askUsage, pollUsage } from '../capacity.mts';
import { prober, waker } from '../events.mts';
import { advanceFlowRuns } from '../flow-runner.mts';
import { heartbeat, writeNotes } from '../records/pulls.mts';
import { alive, isStopIntent, matchesTargets, readOwn, resources, SUPERVISOR, takeStopIntent, type TargetProc } from '../records/watcher-process.mts';
import { keepPoll, withoutCpu } from '../resources.mts';
import { unsandboxed } from '../run-journal.mts';
import { fileHealthIssues } from '../runs.mts';
import { flowHooks } from '../runs/ended.mts';
import { DISK_FLOOR } from '../capacity.mts';
import { took } from '../supervisor.mts';
import { stepSent, unsentSteps } from '../unsent-steps.mts';
import { type Budget, pace, POLL } from '../watch.mts';
import { cycle, refusedBy } from './cycle.mts';
import { cleanup, freeAt } from './daily-cleanup.mts';
import { checkMachine, guardFailures } from './machine-checks.mts';
import { resolveAppBot } from './repositories.mts';

// The least time between the end of a poll and one a change or `poll` wakes early, so they cost at most a poll a minute (docs/watcher/index.md#change-probe).
const HINT_GAP = 60_000;
// The least time between two signs of life of a round.
const BEAT_GAP = 30_000;
// Sends the queued notices through the notify providers, each owner step marked once it is sent.
export async function sendNotices(userFile: string | undefined) {
  for (const [id, step] of unsentSteps()) { await notify(step, userFile, log, extensionNotify); stepSent(id); }
  for (const queued of pending.splice(0)) await notify(queued, userFile, log, extensionNotify);
}

// The polls in a row that failed after which the owner gets one notice: a shorter failure, as a network that drops, passes by itself.
const FAILED_POLLS = 3;
// Counts the polls in a row that failed, each given with why it did, undefined for a good one, and queues that notice.
export function failureCount() {
  let failed = 0;
  return (why: string | undefined) => {
    failed = why === undefined ? 0 : failed + 1;
    if (failed === FAILED_POLLS) pending.push(notice('polls fail', `CedarLoom: the last ${FAILED_POLLS} polls of the watcher failed, so nothing is followed up, merged or started: ${why}`));
  };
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

// poll: the poll interval, which only a test shortens: no command, config key or variable sets it.
export async function run(level: LogLevel, poll = POLL) {
  logAt(level);
  // Its supervisor names itself and when it started, and is recorded only while it is still the parent: an orphan's parent is another process.
  const [named = '', supAt = ''] = (process.env[SUPERVISOR] ?? '').split(' ');
  const sup = Number(named);
  const self: Watcher = { pid: process.pid, started: startTime(process.pid) ?? '', at: new Date().toISOString(), level, version: VERSION, ...(sup === process.ppid ? { supervisor: { pid: sup, started: startTime(sup) ?? '', at: supAt } } : {}) };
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
  // A round and the cleanup run synchronously, so the signal's handler waits for their end: between two of their steps the watcher ends
  // here where a stop is pending, once save wrote what the steps before changed.
  const endIfAsked = (save?: () => void) => {
    const planned = takeStopIntent(selfTargets);
    if (!planned) return;
    try { save?.(); } catch (e) { log(`jobs.json not written: ${message(e)}`, 'error'); }
    end(`planned (${planned})`);
    process.exit(0);
  };
  const wake = waker();
  const probe = prober((repo, numbers) => repositoryOf(repo).pullRequestDigest(repo, numbers), (line) => log(line, 'warn'), budget.paused);
  const memory: Memory = { scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), sessionSeen: new Map(), machine: { incident: null }, pollMs: poll };
  // The last poll of the watcher before stays in watcher.json until this one ends a poll, so a crash before then loses no unwatched time.
  const last = readOwn<Watcher>(WATCHER)?.polled;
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
  const count = failureCount();
  let pollBegan = Date.now();
  const pollEnded = (failed = false) => {
    pollDone = true;
    // A failed poll observed no branch, so it leaves the last record and its time, and health reads the branches as stale in time; a record that cannot be read is logged.
    try {
      if (!failed) {
        const before = readOwn<{ rounds?: string[]; red?: Record<string, { oid: string; since: string }> }>(POLL_STATE);
        writeJson(POLL_STATE, { at: new Date().toISOString(), ms: Date.now() - pollBegan, rounds: [...(before?.rounds ?? []), new Date(pollBegan).toISOString()].slice(-3), red: Object.fromEntries([...memory.red].flatMap(([repo, r]) => (r.since === undefined ? [] : [[repo, { oid: r.oid, since: before?.red?.[repo]?.oid === r.oid ? before.red[repo].since : new Date(r.since).toISOString() }]]))) });
      }
    } catch (e) { log(`poll.json not written: ${message(e)}`, 'error'); }
    // A failed poll read no machine and checked no room: the last ones would pass for current.
    if (failed) {
      delete self.machine;
      for (const s of self.scopes ?? []) delete (s as { room?: unknown }).room;
    }
    self.polled = self.beat = new Date().toISOString();
    delete self.began;
    try { writeJson(WATCHER, self); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); }
    writeNotes();
  };
  // The sign of life, given between a round's steps and while its flow runs advance: a round that hangs in a step gives none.
  memory.beat = () => {
    rmSync(UNCUT, { force: true });
    endIfAsked(memory.save);
    if (Date.now() - Date.parse(self.beat ?? '') < BEAT_GAP) return;
    self.beat = new Date().toISOString();
    try { writeJson(WATCHER, self); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); }
  };
  for (;;) {
    endIfAsked();
    // An update of Node.js deleted this one, which each worker and script would start by: the supervisor starts the watcher on the new one.
    if (!existsSync(process.execPath)) { end(`${process.execPath} is gone`); process.exit(1); }
    pollDone = false;
    pollBegan = Date.now();
    self.began = self.beat = new Date(pollBegan).toISOString();
    try { writeJson(WATCHER, self); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); }
    try {
      try { await checkMachine(memory.machine); } catch (e) { log(`machine check failed: ${message(e)}`, 'error'); }
      const { cfg, repos, handled, unread, scopes, machine, startNewSteps } = cycle(memory);
      // With no repository read, as after the host's sign-in expired, the poll did nothing, though it ended. A pause for a rate limit ends by itself.
      if (repos.length && unread.length === repos.length && !budget.paused()) self.failed = `no repository was read: ${memory.seen.get(repos[0]![0]) ?? 'see the log'}`; else delete self.failed;
      self.scopes = scopes;
      self.machine = machine;
      pollEnded();
      probe.watch(handled, unread);
      // Their scripts run beside this process, each stopped at its own time limit, so a timer gives the sign.
      const beating = setInterval(memory.beat, BEAT_GAP);
      try { await advanceFlowRuns({ ...flowHooks, appBot: resolveAppBot(memory), untrusted: (run) => unsandboxed(readJobs().jobs, run.startedAt ?? '') }, (line) => log(line, 'warn')); } finally { clearInterval(beating); }
      // A step that became ready now starts in this round, not the next.
      const after = startNewSteps();
      self.scopes = after.scopes;
      try { writeJson(WATCHER, self); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); }
      // Once at start, after the catch-up, then on the first poll after each cleanupTime; a failed run waits for the next one.
      // Between them, a disk at or below the floor under which no worker starts gets one, at most one an hour.
      // clean asks for it at once; its request goes as it is read, so that one request runs one cleanup.
      endIfAsked();
      let asked = false;
      try { unlinkSync(CLEAN_NOW); asked = true; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log(`cleanup: ${CLEAN_NOW} not read: ${message(e)}`, 'warn'); }
      const due = asked ? 'asked' : cleanupDue(memory.cleaned, cfg.watch.cleanupTime, Date.now(), freeAt(homedir()), DISK_FLOOR);
      if (due) {
        memory.cleaned = Date.now();
        // Not awaited: it ends by measuring the disk, which can take minutes.
        void cleanup(repos, cfg.daysKept, cfg.monitor.scripts, cfg.containerEngine, due, endIfAsked).catch((e) => log(`cleanup failed: ${message(e)}`, 'error'));
        if (cfg.monitor.issues && due !== 'low disk') try { log(`health notices: ${fileHealthIssues(cfg, memory)}`); } catch (e) { log(`health notices not filed: ${message(e)}`, 'warn'); }
        try {
          const gone = retain(DIR, join(DIR, '..'), new Date(Date.now() - cfg.watch.logDays * 24 * HOUR).toISOString());
          if (gone.length) log(`cleanup: older than watch.logDays: ${gone.join(', ')}`);
        } catch (e) { log(`cleanup: records older than watch.logDays not deleted: ${message(e)}`, 'warn'); }
      }
      endIfAsked();
      for (const failed of pollUsage(DIR, cfg.agents, after.workers, (agents) => askUsage(agents, (due) => readAccounts(due, accountsMap(cfg.accounts))))) log(`usage reading: ${failed}`, 'warn');
      try { rotate(DIR); } catch (e) { log(`watcher.log not rotated: ${message(e)}`, 'warn'); }
      try { pending.push(...actionNotices().map((body) => notice('new action kind', body))); } catch (e) { log(`action log: new kinds not noticed: ${message(e)}`, 'warn'); }
      try { pending.push(...guardFailures().map((body) => notice('guard failure', body))); } catch (e) { log(`guard check: ${message(e)}`, 'warn'); }
      count(self.failed);
      await sendNotices(cfg.files.user);
      await heartbeat(cfg.files.user, memory.machine.incident !== null);
      // A minute for the views due, so a slow extension delays the poll only so long; the rest run at the next poll.
      try { await refreshViews(process.env, Date.now(), (line) => log(line, 'warn'), Date.now() + 60_000); } catch (e) { log(`extension views not refreshed: ${message(e)}`, 'warn'); }
      log(`poll done: ${repos.length} repositories`, 'debug');
    } catch (e) {
      // A user config the cycle cannot read at its start: one owner step by that file, as for a repository's config file.
      const file = configFileOf(message(e));
      if (file) { if (!refusedBy.has(file)) refusedBy.set(file, new Set()); note(memory, file, message(e).slice(file.length + 2), 'error', 'owner'); } else log(`poll failed: ${message(e)}`, 'error');
      self.failed = message(e);
      count(self.failed);
      try { await sendNotices(userFile(process.env)); } catch (error) { log(`notices not sent: ${message(error)}`, 'error'); }
    }
    if (!pollDone) pollEnded(true);
    keepPoll(RESOURCES, () => resources([], withoutCpu), (line) => log(line, 'warn'));
    // A budget short of its reset holds every GitHub call for the wait pace gives, for workers and the owner; the polls go on, so
    // workers are still checked and stopped, and the machine check and heartbeat run.
    const after = rateLimits();
    const wait = after ? pace(budgetsOf(after), Date.now(), poll) : poll;
    if (after) log(`GitHub budget: core ${after.core.remaining} of ${after.core.limit} left, GraphQL ${after.graphql.remaining} of ${after.graphql.limit}`, 'debug');
    if (after && wait > poll && budget.hold(Date.now() + wait)) log(`GitHub budget short: no GitHub call for ${Math.ceil(wait / 60_000)} minutes, core ${after.core.remaining} of ${after.core.limit} left until ${new Date(after.core.reset).toISOString()}, GraphQL ${after.graphql.remaining} of ${after.graphql.limit} until ${new Date(after.graphql.reset).toISOString()}`, 'warn');
    // Added up, as a poll that fails at its start books none of it.
    const slept = await wake.sleep(poll, Math.min(HINT_GAP, poll), probe.changed);
    memory.slept = (memory.slept ?? 0) + slept;
  }
}
