// The watcher process: it polls, cleans up daily, advances its flow runs and waits for the next poll, a change or a piece of work beside
// it that finished. This loop alone decides and writes the watcher's state, one thing after the other; what is slow runs beside it.
import { existsSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { extensionNotify } from '@cedarloom/extensions/notify';
import { refreshViews } from '@cedarloom/extensions/views';
import { actionNotices } from '@cedarloom/guard/action-log';
import { notice } from '@cedarloom/contracts/notify';
import { notify } from '@cedarloom/providers/notify/registry';
import { calls } from '@cedarloom/providers/registry';
import { accountsMap } from '@cedarloom/config/config';
import { userFile } from '@cedarloom/config/files';
import { readAccountsBeside } from '@cedarloom/config/provider-reads';
import type { Status } from '@cedarloom/contracts/session';
import { workerTools } from '@cedarloom/providers/session/registry';
import { startTime } from '@cedarloom/shared/lock';
import { type LogLevel, rotate } from '@cedarloom/shared/log';
import { chatNotify } from '../chat.mts';
import { cleanupDue, retain } from '../cleanup.mts';
import { CLEAN_NOW, configFileOf, DIR, HOUR, isUp, log, logAt, type Memory, message, note, ownRepository, pending, POLL_STATE, readJobs, readJson, repositoryOf, RESOURCES, STOP_REASON, UNCUT, VERSION, type Watcher, WATCHER, writeJson } from '../common.mts';
import { holdOwn, hostPause } from '../host-pause.mts';
import { pollUsage } from '../capacity.mts';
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
import { providerBeside, starting } from '../starts.mts';
import { cycle, refusedBy } from './cycle.mts';
import { cleanup, freeAt } from './daily-cleanup.mts';
import { checkMachine, guardFailures } from './machine-checks.mts';
import { readBeside } from './read-ahead.mts';
import { resolveAppBot } from './repositories.mts';

const { result: RESULT } = workerTools;
// The least time between the end of a poll and one a change or `poll` wakes early, so they cost at most a poll a minute (docs/watcher/index.md#change-probe).
const HINT_GAP = 60_000;
// How often the loop looks for the result file of a worker that ended.
const ENDS_GAP = 5_000;
// The least time between two signs of life of a round.
const BEAT_GAP = 30_000;
// Sends the queued notices through the notify providers, each owner step marked once it is sent.
export async function sendNotices(userFile: string | undefined) {
  for (const [id, step] of unsentSteps()) { await notify(step, userFile, log, extensionNotify, chatNotify); stepSent(id); }
  for (const queued of pending.splice(0)) await notify(queued, userFile, log, extensionNotify, chatNotify);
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
// The account's core and GraphQL rate limits, reset in epoch ms; null when the read fails. repo: any watched one, whose providers say how to ask. GitHub does not count this read.
async function rateLimits(repo: string): Promise<RateLimits | null> {
  try {
    const r = await readBeside(repo, 'rate limits', () => ownRepository().rateLimits());
    return { core: { ...r.core, reset: r.core.reset * 1000 }, graphql: { ...r.graphql, reset: r.graphql.reset * 1000 } };
  } catch { return null; }
}
// What a poll's own calls spent of each rate limit: REST calls less those answered 304, and GraphQL calls.
type Spent = Record<keyof RateLimits, number>;
const budgetsOf = (after: RateLimits, spent: Spent, before: Spent | null): Budget[] => (['core', 'graphql'] as const).map((kind) => ({ ...after[kind], spent: spent[kind], before: before && before[kind] }));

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
  // Writes what the round's steps before changed, and ends. A worker that starts now is recorded first, as it would run on unknown.
  const leave = async (why: string, save?: () => void) => {
    while (starting.size) await Promise.allSettled(starting);
    try { save?.(); } catch (e) { log(`jobs.json not written: ${message(e)}`, 'error'); }
    end(why);
    process.exit(0);
  };
  // A signal ends the watcher between two steps of a round. Only SIGTERM carries a planned stop intent.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => {
    const planned = signal === 'SIGTERM' ? takeStopIntent(selfTargets) : null;
    void leave(planned ? `planned (${planned})` : `signal ${signal}`, memory.save);
  });
  // A round and the cleanup run synchronously, so the signal's handler waits for their end: between two of their steps the watcher ends
  // here where a stop is pending, once save wrote what the steps before changed.
  const endIfAsked = (save?: () => void) => {
    // As leave waits for them; the next step asks again.
    if (starting.size) return;
    const planned = takeStopIntent(selfTargets);
    if (!planned) return;
    try { save?.(); } catch (e) { log(`jobs.json not written: ${message(e)}`, 'error'); }
    end(`planned (${planned})`);
    process.exit(0);
  };
  const wake = waker();
  const probe = prober((repo, numbers) => readBeside(repo, `probe ${repo}`, () => repositoryOf(repo).pullRequestDigest(repo, numbers)), (line) => log(line, 'warn'), (repo) => hostPause(repo, false) !== null);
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
        const before = readOwn<{ rounds?: string[]; red?: Record<string, { oid: string; since: string }>; repos?: Record<string, { since: string }> }>(POLL_STATE);
        const at = new Date().toISOString();
        // since: when the repository was last read, or first meant to be; health warns once it is old. error: its own note first, which a host that does not answer in time leaves too.
        const repos = Object.fromEntries([...memory.reads?.values() ?? []].map((r) => [r.repo, { since: r.at === undefined ? before?.repos?.[r.repo]?.since ?? at : new Date(r.at).toISOString(), error: memory.seen.get(r.repo) ?? r.error }]));
        writeJson(POLL_STATE, { at, repos, ms: Date.now() - pollBegan, rounds: [...(before?.rounds ?? []), new Date(pollBegan).toISOString()].slice(-3), red: Object.fromEntries([...memory.red].flatMap(([repo, r]) => (r.since === undefined ? [] : [[repo, { oid: r.oid, since: before?.red?.[repo]?.oid === r.oid ? before.red[repo].since : new Date(r.since).toISOString() }]]))) });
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
  // Work beside the loop whose end nothing waits for, each kind once at a time: one that hangs holds up its own kind alone, until its time limit.
  const asides = new Set<string>();
  const aside = (what: string, work: () => Promise<unknown>) => {
    if (asides.has(what)) return;
    asides.add(what);
    void work().catch((e) => log(`${what} failed: ${message(e)}`, 'warn')).finally(() => asides.delete(what));
  };
  const written = () => { try { writeJson(WATCHER, self); } catch (e) { log(`watcher.json not written: ${message(e)}`, 'error'); } };
  // Advances the flow runs, or those of only, beside the loop, which each wakes as its journal changed: the workers of its next steps start at once.
  const advance = (only?: Set<string>) => { void advanceFlowRuns({ ...flowHooks, appBot: resolveAppBot(memory), untrusted: (run) => unsandboxed(readJobs().jobs, run.startedAt ?? '') }, (line) => log(line, 'warn'), { moved: wake.step, late: memory.late, ...(only ? { only } : {}) }).catch((e) => log(`flow runs not advanced: ${message(e)}`, 'error')); };
  // A worker that wrote its result ends once its session does: the loop is woken for it then. Each result file is told of once.
  const told = new Map<string, number>();
  const watchEnds = () => {
    let running: ReturnType<typeof readJobs>['jobs'];
    try { running = readJobs().jobs.filter((j) => !j.handled && j.worktree); } catch { return; }
    for (const id of told.keys()) if (!running.some((j) => j.job === id)) told.delete(id);
    for (const { job, sessionProvider, worktree } of running) {
      const at = statSync(join(worktree!, RESULT), { throwIfNoEntry: false })?.mtimeMs;
      if (at === undefined || told.get(job) === at) continue;
      aside(`status of worker ${job}`, async () => {
        if ((await providerBeside(sessionProvider, 'status', job) as Status).status === 'running') return;
        told.set(job, at);
        wake.step();
      });
    }
  };
  setInterval(() => { memory.beat?.(); watchEnds(); }, ENDS_GAP);
  let pass: Awaited<ReturnType<typeof cycle>>['pass'] | undefined;
  // Whether the last round read no repository and none had its turn since: a slow host's turns come after the round.
  let silent = false;
  // What the last poll that called GitHub spent, null before the first.
  let lastSpent: Spent | null = null;
  // What finished beside the loop goes on at once, without a round.
  const goOn = async () => {
    if (!pass) return;
    const after = await pass();
    if (after.turned) silent = false;
    self.scopes = after.scopes;
    written();
    if (after.moved.size) advance(after.moved);
  };
  for (;;) {
    endIfAsked();
    // An update of Node.js deleted this one, which each worker and script would start by: the supervisor starts the watcher on the new one.
    if (!existsSync(process.execPath)) { end(`${process.execPath} is gone`); process.exit(1); }
    pollDone = false;
    pollBegan = Date.now();
    self.began = self.beat = new Date(pollBegan).toISOString();
    written();
    try {
      try { await checkMachine(memory.machine); } catch (e) { log(`machine check failed: ${message(e)}`, 'error'); }
      const round = await cycle(memory, wake.step);
      const { cfg, repos, handled, unread, late, scopes, workers, machine } = round;
      pass = round.pass;
      // With no repository read, as after the host's sign-in expired, the poll did nothing, though it ended. A pause for a rate limit ends by itself.
      const failing = repos.find(([repo]) => hostPause(repo, false) === null), none = failing !== undefined && unread.length === repos.length;
      if (none && (silent || !late.size)) self.failed = `no repository was read: ${memory.seen.get(failing[0]) ?? 'see the log'}`; else delete self.failed;
      silent = none;
      self.scopes = scopes;
      self.machine = machine;
      pollEnded();
      advance();
      void probe.watch(handled, unread);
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
      aside('usage reading', async () => { for (const failed of await pollUsage(DIR, cfg.agents, workers, (agents) => readAccountsBeside(agents, accountsMap(cfg.accounts)))) log(`usage reading: ${failed}`, 'warn'); });
      try { rotate(DIR); } catch (e) { log(`watcher.log not rotated: ${message(e)}`, 'warn'); }
      try { pending.push(...actionNotices().map((body) => notice('new action kind', body))); } catch (e) { log(`action log: new kinds not noticed: ${message(e)}`, 'warn'); }
      try { pending.push(...guardFailures().map((body) => notice('guard failure', body))); } catch (e) { log(`guard check: ${message(e)}`, 'warn'); }
      count(self.failed);
      aside('notices', () => sendNotices(cfg.files.user));
      aside('heartbeat', () => heartbeat(cfg.files.user, memory.machine.incident !== null));
      // A minute for the views due; the rest run at the next poll.
      aside('extension views', () => refreshViews(process.env, Date.now(), (line) => log(line, 'warn'), Date.now() + 60_000));
      // A budget short of its reset holds the watcher's every call to that host for the wait pace gives, for workers and the owner; the polls go on, so
      // workers are still checked and stopped, and the machine check and heartbeat run.
      const spent: Spent = { core: calls.rest - calls.unchanged, graphql: calls.graphql }, before = lastSpent, [first] = repos;
      // A held poll calls nothing, so it is no cheap poll between two costly ones.
      if (calls.rest || calls.graphql) lastSpent = spent;
      if (first) aside('rate limits', async () => {
        const after = await rateLimits(first[0]);
        if (!after) return;
        const wait = pace(budgetsOf(after, spent, before), Date.now(), poll);
        log(`GitHub budget: core ${after.core.remaining} of ${after.core.limit} left, GraphQL ${after.graphql.remaining} of ${after.graphql.limit}`, 'debug');
        const line = wait > poll ? holdOwn(Date.now() + wait) : null;
        if (line) log(`${line} budget short: no ${line} call for ${Math.ceil(wait / 60_000)} minutes, core ${after.core.remaining} of ${after.core.limit} left until ${new Date(after.core.reset).toISOString()}, GraphQL ${after.graphql.remaining} of ${after.graphql.limit} until ${new Date(after.graphql.reset).toISOString()}`, 'warn');
      });
      log(`poll done: ${repos.length} repositories`, 'debug');
    } catch (e) {
      // A user config the cycle cannot read at its start: one owner step by that file, as for a repository's config file.
      const file = configFileOf(message(e));
      if (file) { if (!refusedBy.has(file)) refusedBy.set(file, new Set()); note(memory, file, message(e).slice(file.length + 2), 'error', 'owner'); } else log(`poll failed: ${message(e)}`, 'error');
      self.failed = message(e);
      count(self.failed);
      aside('notices', () => sendNotices(userFile(process.env)));
    }
    if (!pollDone) pollEnded(true);
    keepPoll(RESOURCES, () => resources([], withoutCpu), (line) => log(line, 'warn'));
    // Added up, as a poll that fails at its start books none of it.
    const slept = await wake.sleep(poll, Math.min(HINT_GAP, poll), probe.changed, goOn);
    memory.slept = (memory.slept ?? 0) + slept;
  }
}
