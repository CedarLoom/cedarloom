// The user flow triggers the poll fires: each enabled trigger of a repository, but the default ones (pollIssues and pollShape start
// those). A trigger reads its events since its cursor (trigger-state.mts) from the provider that reports them, from the run journals
// for run.ended, or from its schedule, and starts its flow as a flow run on each event once, by the event's key (startTriggered).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, anyOf, CHAINED_OUTCOMES, type EventFilter, type EventMatch, type EventSubject, TRIGGER_EVENTS, type TriggerEvent } from '@cedarloom/contracts/trigger-events';
import { nextDue } from '@cedarloom/shared/schedule-time';
import { GROUP_RUN, groupEnd, groupNonce, stepEnv } from '@cedarloom/flow/point-step';
import { program } from '@cedarloom/shared/git';
import { classModels, overrideBelow } from '@cedarloom/config/model-override';
import type { Item } from '@cedarloom/contracts/tracker';
import type { PullRequest } from '@cedarloom/contracts/tracker';
import { ANALYZE_FLOW, eventSupport, inActiveHours, READ_TRIGGERS, runPair, TRIAGE_FLOW, type TriggerSpec, triggerState, withinRunWindow } from '@cedarloom/config/triggers';
import type { TrackerEntry } from '@cedarloom/config/config';
import type { Candidate } from '@cedarloom/config/account-usage';
import { isFlowRun, issueHome, newFlowRunId, openFlowRuns, type FlowStart, Unread } from './runs/facts.mts';
import { startFlowRun } from './runs/start.mts';
import { listRuns, MAX_CHAIN_DEPTH, type RunState } from '@cedarloom/flow/journal';
import { CHANGE_PAGE, issueChange, mergesSince } from './schedules.mts';
import { background, backgroundRun } from './background.mts';
import { type Config, homeOf, key, labelsOf, log, message, note, type Poll, repositoryOf, type Role, sameLabel, trackerOf, trackersOf, watched } from './common.mts';
import { FlowValidationError } from '@cedarloom/config/flow';
import { endHolds } from './runs/trust.mts';
import { unsandboxed } from './run-journal.mts';
import { issueLoginAt } from './branch-rules.mts';
import { headOf } from './ends.mts';
import { issueTrust, OUTSIDE, uncounted } from './issue-trust.mts';
import { flowHooks } from './runs/ended.mts';
import { taskRisk } from './select/issue-reads.mts';
import { readyHold } from './start-points.mts';
import { refOf } from './queue.mts';
import { branchStem } from './ready.mts';
import { admitted, MIN_ROOM, queue } from './starts.mts';
import { advanceCursor, dropUnread, dropUnstarted, lastStart, markedDue, markEvent, passEvent, startedKeys, startTriggered, triggerCursor } from './trigger-state.mts';
import { isOwnAuthor } from './records/pull-request.mts';
import { sameRepo } from '@cedarloom/shared/repository';
import { weekHold } from './week.mts';

// The subject kind of each event category with an issue, pull request or flow run; the others' runs start with no issue.
const SUBJECTS: Partial<Record<string, 'issue' | 'pull-request' | 'run'>> = { issues: 'issue', 'pull-requests': 'pull-request', runs: 'run' };

// The run.ended events of repo since: each flow run of repo that ended after since, of a template and with an outcome filter names
// where it names them, by its end, keyed by the run and trigger, which the run each starts follows; with each run by its event's key. A
// stopped run is none, whatever the filter: stopping a run in a chain ends the chain.
export function runsEnded(repo: string, trigger: string, filter: EventFilter, since: string): { matches: EventMatch[]; runs: Map<string, RunState> } {
  const runs = new Map<string, RunState>();
  const matches = listRuns({ only: isFlowRun }).runs
    .filter((r) => r.status === 'ended' && r.endedAt !== null && sameRepo(r.repo, repo) && after(r.endedAt, since) && anyOf(filter.templates, [r.template]) && (CHAINED_OUTCOMES as readonly (string | null)[]).includes(r.outcome) && anyOf(filter.outcomes, [r.outcome]))
    .map((r): EventMatch => {
      const key = `${r.runId}:${trigger}`;
      runs.set(key, r);
      return { key, at: r.endedAt!, subject: { kind: 'run', number: null, title: r.template, url: '' } };
    });
  return { matches, runs };
}
// A schedule trigger's event: the latest time it came due after its cursor, by now, once; the times it missed before that, while the
// watcher was off, start nothing. From 32 days back at most, as every schedule comes due within 31 days; a cursor over an hour ahead of
// now, which a clock set ahead left, counts as none, so the schedule fires its latest time again, once by its key.
function lastDue(spec: TriggerSpec, cursor: string, now: Date): Due[] {
  let due: number | null = null;
  const back = now.getTime() - 32 * 86_400_000, set = Date.parse(cursor);
  const from = set > now.getTime() + 3_600_000 ? back : Math.max(set, back);
  for (let t = nextDue(spec.at ?? '', spec.timezone, from); t <= now.getTime(); t = nextDue(spec.at ?? '', spec.timezone, t)) due = t;
  if (due === null) return [];
  const at = new Date(due).toISOString();
  return [{ key: `schedule:${at}`, at, subject: null }];
}
// An event the poll fires on: a provider's or a run's, or a schedule's due time or a count of merges, which have no subject; cursor, what
// the trigger's cursor takes once it passed, where that is no time (a merges trigger's default branch head).
type Due = Omit<EventMatch, 'subject'> & { subject: EventSubject | null; cursor?: string };

// What a fire that started no run and was held by nothing gives.
const NOTHING_DUE = 'nothing due';
// The newest commits of the default branch the providers read.
const HISTORY = 100;
// The issues one read of the changed ones lists.
const UPDATED = 100;
// How long a precheck may run, and how many a trigger runs a poll.
const PRECHECK_MS = 30_000;
const MAX_PRECHECKS = 5;
// Runs a trigger's precheck in cwd, in the flow points' step environment (no token, git without its system or global config, gh with an
// empty config folder), within PRECHECK_MS: its exit status, or null with why where it did not end by an exit.
export function runPrecheck(run: string[], cwd: string): { status: number | null; error: string | null } {
  const file = program(run[0] ?? '', process.env['PATH']);
  if (!file) return { status: null, error: `${run[0] ?? ''} not found on PATH` };
  const gh = mkdtempSync(join(tmpdir(), 'cedarloom-precheck-'));
  try {
    const nonce = groupNonce();
    const r = spawnSync(process.execPath, ['-e', GROUP_RUN, String(PRECHECK_MS), 'drop', file, ...run.slice(1)], { cwd, env: stepEnv(process.env, gh), input: nonce, stdio: ['pipe', 'ignore', 'pipe'], encoding: 'utf8', timeout: PRECHECK_MS + 5000, killSignal: 'SIGTERM', windowsHide: true });
    if (r.error) return { status: null, error: r.error.message };
    const { status, why, said } = groupEnd(r.stderr, nonce);
    if (why === 'timeout') return { status: null, error: `ran past ${PRECHECK_MS / 1000} seconds` };
    if (why === 'nostart') return { status: null, error: 'did not start' };
    if (status === null) return { status: null, error: why ? `ended by ${why}` : (said.trim().split('\n').at(-1) ?? '') || 'ended without saying how' };
    return { status, error: null };
  } finally { rmSync(gh, { recursive: true, force: true }); }
}
// The failed runs in a row of trigger name of repo, newest first, back to a run that did not fail or a manual one (cedarloom triggers
// run), which resets it; with the newest run's start.
export function failedRow(repo: string, name: string, runs: RunState[]): { row: number; last: string | null } {
  const mine = runs.filter((r) => sameRepo(r.repo, repo) && r.trigger === name && r.startedAt !== null).sort((a, b) => Date.parse(b.startedAt!) - Date.parse(a.startedAt!));
  let row = 0;
  for (const r of mine) {
    if (r.dedupKey?.startsWith('manual:') || r.status !== 'ended' || r.outcome !== 'failed') break;
    row++;
  }
  return { row, last: mine[0]?.startedAt ?? null };
}
// Why a schedule trigger backs off from its due time at, or null: after 2 failed runs in a row it fires on every 2nd due time since its
// newest run's start (last), after 3 on every 4th, after 4 or more on every 8th.
export function backedOff(spec: TriggerSpec, at: string, { row, last }: { row: number; last: string | null }): string | null {
  if (row < 2 || last === null) return null;
  const every = Math.min(2 ** (row - 1), 8);
  let due = 0;
  for (let t = nextDue(spec.at ?? '', spec.timezone, Date.parse(last)); t <= Date.parse(at) && due < every; t = nextDue(spec.at ?? '', spec.timezone, t)) due++;
  return due >= every ? null : `backoff: ${row} runs failed in a row, so it fires on every ${every === 2 ? '2nd' : `${every}th`} due time`;
}
// Why a background trigger of repo starts no due run now, or null: backgroundRun holds it, or the candidates its run starts on
// (room) have no room under the worker cap or no more than MIN_ROOM percent usage room left (unknown room counts as room).
function backgroundHold(repo: string, cfg: Config, now: Date, runs: RunState[], room: () => { fits: boolean; line: string; room: number | null }): string | null {
  const open = backgroundRun(repo, cfg, now, runs);
  if (open) return open;
  // Read only now: a room that does not fit holds Kaizen's own runs (starts.mts admitted).
  const { fits, line, room: left } = room();
  if (!fits) return line;
  return left !== null && left <= MIN_ROOM ? `the usage room is not above ${MIN_ROOM}%` : null;
}
// The last start of a default run trigger's pair (runPair), the run trigger or its -merges twin, whichever started later: the default
// branch head and time it started at; null for a trigger of no pair, or a pair that started no run.
function pairStart(repo: string, name: string) {
  const pair = runPair(name);
  if (pair === null) return null;
  const [a, b] = [lastStart(repo, pair), lastStart(repo, `${pair}-merges`)];
  return a === null || (b !== null && b.at > a.at) ? b : a;
}
// The head a merges trigger counts from: its cursor, or a -merges twin's pair's last start head where that is the newer of them in the
// default branch's newest commits (history), so one run of the pair does not follow the other's at once. A head not among them is older.
export function countFrom(repo: string, name: string, cursor: string, history: { oid: string }[]): string {
  const head = pairStart(repo, name)?.head;
  const at = (oid: string) => { const i = history.findIndex((c) => c.oid === oid); return i < 0 ? Infinity : i; };
  return head !== undefined && at(head) < at(cursor) ? head : cursor;
}
// A merges trigger's event: count merges to the default branch since its cursor, the head the watcher last fired it at or first saw, bots'
// merges left out (schedules.mts mergesSince), once per head; branch, the default branch's head and its newest commits.
function mergesDue(spec: TriggerSpec, cursor: string, branch: { oid: string; history: { oid: string; bot: boolean }[] }, now: Date): Due[] {
  // A cursor past the newest commits the provider reads, a full page of them, lies more merges back than any count.
  const past = branch.history.length >= HISTORY && !branch.history.some((c) => c.oid === cursor);
  if (!past && mergesSince(branch.history, cursor) < (spec.count ?? 1)) return [];
  return [{ key: `merges:${branch.oid}`, at: now.toISOString(), subject: null, cursor: branch.oid }];
}

// The text of a run of no issue: the trigger, and the event's link or the schedule's due time.
const subjectless = (name: string, spec: TriggerSpec, m: Due) =>
  `Flow trigger ${name} fired on ${spec.trigger}: ${m.subject === null ? (m.cursor === undefined ? `${spec.at ?? ''} came due at ${m.at}` : `${spec.count ?? 1} merges came to the default branch, up to ${m.cursor}`) : /^https:\/\/\S+$/.test(m.subject.url) ? m.subject.url : m.key}\n`;

// The branch a trigger's run of issue or pull request n starts on, where it continues no pull request's head branch.
const triggerBranch = (trigger: string, n: number, tracker: string | null) => (tracker === null ? `cedarloom/${trigger}-${n}` : `cedarloom/${trigger}/${branchStem(tracker, n)}`);

// What the triggers read and start through: the events of a capability's provider, an issue and a pull request read again, a
// branch's head on origin (null where it is not there), and a flow run's start.
export type TriggerIo = {
  events: (capability: 'issues' | 'repository', repo: string, event: TriggerEvent, filter: EventFilter, since: string) => EventMatch[];
  // The issue with who edited it, which its text counts by.
  issue: (repo: string, n: number) => Item;
  pull: (repo: string, n: number) => PullRequest;
  head: (repo: string, branch: string) => string | null;
  start: (start: FlowStart) => void;
  // The outside trackers (providers.issueMap) whose issues build in repo, each with its entry.
  trackers: (poll: Poll, repo: string) => [string, TrackerEntry][];
  // The default branch's head and its newest commits; null for a branch with no commit.
  history: (repo: string) => { oid: string; history: { oid: string; bot: boolean }[] } | null;
  // The room of a role's candidates under the worker cap and their usage room (starts.mts admitted).
  room: (poll: Poll, role: Role) => { fits: boolean; line: string; room: number | null };
  // Runs a trigger's precheck in cwd: its exit status, null with why where it did not end by an exit.
  precheck: (run: string[], cwd: string) => { status: number | null; error: string | null };
  // Whether an issue or pull request of repo other than the watcher's own plans changed since a time (schedules.mts issueChange).
  changed: (repo: string, since: string, self: string, appBot: string | null) => boolean;
  // The numbers of the issues of repo changed since a time, null where more did than one read lists.
  updated: (repo: string, since: string) => number[] | null;
  // Runs a background trigger's fire at its turn in the start order (starts.mts queue), after the ready issues; run gives its hold,
  // NOTHING_DUE where it had nothing to start, or null where it started a run.
  later: (poll: Poll, repo: string, title: string, run: () => string | null) => void;
};
const IO: TriggerIo = {
  events: (capability, repo, ...ask) => (capability === 'issues' ? trackerOf(repo) : repositoryOf(repo)).triggerEvents(repo, ...ask),
  issue: (repo, n) => trackerOf(repo).read(repo, n, true),
  pull: (repo, n) => repositoryOf(repo).pullRequest(repo, n),
  head: (repo, branch) => headOf({ repo, branch }),
  start: (start) => { startFlowRun(start, flowHooks); },
  // A key that is a watched repository too is held, as the queue holds it.
  trackers: (poll, repo) => {
    const mapped = trackersOf(repo);
    if (!mapped.length) return [];
    const own = new Set(watched(poll.cfg, poll).map(([r]) => r.toLowerCase()));
    for (const [tracker] of mapped.filter(([t]) => own.has(t.toLowerCase()))) note(poll, `${tracker} triggers`, 'held: it is both a watched repository and a providers.issueMap key', 'warn');
    return mapped.filter(([tracker]) => !own.has(tracker.toLowerCase()));
  },
  history: (repo) => repositoryOf(repo).defaultBranch(repo, [])?.head ?? null,
  room: (poll, role) => admitted(poll, role),
  precheck: (run, cwd) => runPrecheck(run, cwd),
  changed: (repo, since, self, appBot) => issueChange(trackerOf(repo).updatedSince(repo, since, CHANGE_PAGE), self, labelsOf(repo), appBot),
  updated: (repo, since) => {
    const items = trackerOf(repo).updatedSince(repo, since, UPDATED);
    return items.length < UPDATED ? items.map((i) => i.number) : null;
  },
  later: (poll, repo, title, run) => queue(poll, { repo, work: 'scheduled', at: `${repo} ${title}`, title }, (hold, idle) => {
    const line = run();
    // A hold counts in the start order; a fire that found nothing due starts nothing and holds nothing.
    if (line === NOTHING_DUE) idle();
    else if (line !== null) hold(line, line.startsWith('held: ') ? undefined : null);
  }),
};

// Fires the user triggers of repo (cfg its config, base its default branch, clone its watched clone), as the poll reads issues. Each
// trigger is held, logged once per reason: one whose event its provider does not report, outside its activeHours, at its
// maxRunsPerWindow or under a ready.before hold, the last two leaving its cursor at the event they held. A trigger seen the first time
// fires on no event before it, unless its event is a state, which it fires on as it holds now. A run of an issue's event starts on
// cedarloom/<trigger>-<n> from the default branch; one of a pull request's event continues its head branch, only for an open pull
// request the watcher's login opened into base, and one of a merged or closed pull request starts as an issue's does (pastPullStart).
// An issue or open pull request with cl:session or cl:needs-human, an issue that is gone or whose text does not count
// (issue-trust.mts), an issue or open pull request an open flow run or a worker holds, and a start the flow refuses start nothing, and the cursor moves
// past their event, though an event of the cursor's own second is judged again on the next read, and an issue event whose issue holds the
// outside line once that line is gone (trigger-state.mts markedDue); another failed start leaves it to the
// next poll. An event that started its run passes first, read again or replayed. A run.ended event starts its run after the run that
// ended, one deeper in its chain: on that run's issue of repo, checked as an issue's event is, closed too after a merged run, else on
// cedarloom/<trigger>-<run ID>; one past MAX_CHAIN_DEPTH starts nothing. A schedule's due time and an event with no issue, pull request
// or flow run (a release, a CI run, a push) start a run of no issue on cedarloom/<run ID>, its text the trigger and the event's link. A
// schedule or merges trigger is background work: it fires at its turn in the start order, after the ready issues, and starts nothing
// while a ready issue of repo waits or backgroundHold holds it. A cursor read for another event, which a trigger whose event changed
// left, counts as none.
// writes: whether a login can write to repo.
export function fireTriggers(repo: string, clone: () => string, base: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll, now = new Date(), io: TriggerIo = IO) {
  // The flow runs, read once and again after each start, which a later trigger's holds count.
  let runs: ReturnType<typeof listRuns>['runs'] | undefined;
  const all = () => (runs ??= listRuns({ only: isFlowRun }).runs);
  const startsOf = (name: string) => all()
    .filter((r) => sameRepo(r.repo, repo) && r.trigger === name && r.startedAt !== null).map((r) => new Date(r.startedAt!));
  // The default branch, read once for the merges triggers.
  let branch: ReturnType<TriggerIo['history']> | undefined;
  for (const [name, spec] of Object.entries(cfg.flow.triggers).sort(([a], [b]) => a.localeCompare(b))) {
    if (READ_TRIGGERS.includes(name) || !triggerState(cfg, name).on) continue;
    // The prechecks a trigger runs this poll, over the repository and each outside tracker.
    const prechecks = { ran: 0 };
    // Logged each poll: the trigger fires again only once it no longer fails.
    const go = (home: string, issues: string) => () => { try { return fire(repo, home, issues, name, spec, clone, base, cfg, writes, poll, now, () => startsOf(name), all, prechecks, { ...io, history: () => (branch ??= io.history(repo)), start: (start) => { io.start(start); runs = undefined; } }); } catch (e) { log(`${home} trigger ${name}: not fired: ${message(e)}`, 'warn'); return `held: not fired: ${message(e)}`; } };
    if (background(spec)) io.later(poll, repo, `trigger ${name}`, go(repo, cfg.providers.issues));
    else go(repo, cfg.providers.issues)();
    // An issue event fires on the issues of each outside tracker that builds in repo too, each with its own cursor.
    if (TRIGGER_EVENTS[spec.trigger].capability === 'issues') for (const [tracker, { issues }] of io.trackers(poll, repo)) go(tracker, issues)();
  }
}

// Why the end of run starts nothing, or nothing now (hold), or null: a worker outside a sandbox could have written it (trust.mts endHolds).
function endUnproven(run: RunState, poll: Poll): { hold: string } | { skip: string } | null {
  const why = unsandboxed(poll.jobs, run.startedAt ?? '');
  try { return why === null || endHolds(run, why) ? null : { hold: `a gate of flow run ${run.runId} does not pass at the forge now` }; } catch (e) {
    if (e instanceof Unread) return { hold: `flow run ${run.runId}: ${e.message}` };
    if (!(e instanceof FlowValidationError)) throw e;
    return { skip: `only the run journal says flow run ${run.runId} ended ${run.outcome}: ${e.message}` };
  }
}

function fire(repo: string, home: string, issues: string, name: string, spec: TriggerSpec, clone: () => string, base: string, cfg: Config, writes: (login: string | undefined) => boolean, poll: Poll, now: Date, startsOf: () => Date[], runs: () => RunState[], prechecks: { ran: number }, io: TriggerIo): string | null {
  const at = `${home} trigger ${name}`;
  // An outside tracker's issue event: home is the tracker, whose cursor, started keys and claim the run counts by; repo is where it builds.
  const outside = home !== repo, byKey = outside && !home.includes('/');
  // A line it logs and gives back, as its turn in the start order shows it.
  const said = (line: string) => { note(poll, at, line); return line; };
  const { capability, category, state } = TRIGGER_EVENTS[spec.trigger];
  const subject = SUBJECTS[category];
  const support = eventSupport(spec, { issues, repository: cfg.providers.repository });
  if (!support.supported) return said(`held: ${support.reason ?? `its provider does not report ${spec.trigger}`}`);
  // An issue.matched query is written in its provider's language: another tracker's provider cannot read the repository's.
  if (outside && spec.trigger === 'issue.matched' && issues !== cfg.providers.issues) return said(`held: its query is written for ${cfg.providers.issues}, which ${issues} does not read`);
  if (!inActiveHours(spec, now)) return said(`held: outside its activeHours ${spec.activeHours ?? ''}`);
  const pair = outside ? null : runPair(name);
  const shared = pairStart(repo, name);
  const tip = spec.trigger === 'merges' || pair !== null ? io.history(repo) : null;
  if (spec.trigger === 'merges' && tip === null) return said('held: the default branch has no commit to count merges from');
  const cursor = triggerCursor(home, name, spec.trigger);
  if (cursor === null && !state) {
    const from = (spec.trigger === 'merges' ? tip?.oid : undefined) ?? now.toISOString();
    // A start that failed of its old event, which it reads no more, is given up first: it would hold back the new cursor.
    for (const key of dropUnread(home, name, new Set())) note(poll, `${at} ${key}`, 'no run: its start failed, and its event is past', 'warn');
    advanceCursor(home, name, spec.trigger, from);
    return said(`fires on its events from ${from}`);
  }
  // From a second before the cursor: an event of the cursor's own second it has not passed yet (one held after another started at that
  // time) is read again, and one that started finds its key started.
  const since = cursor === null || Number.isNaN(Date.parse(cursor)) ? cursor ?? new Date(0).toISOString() : new Date(Date.parse(cursor) - 1000).toISOString();
  const ended = spec.trigger === 'run.ended' ? runsEnded(repo, name, spec.filter ?? {}, since) : null;
  const read: Due[] = capability === 'clock' ? lastDue(spec, cursor ?? now.toISOString(), now)
    : spec.trigger === 'merges' && tip !== null ? mergesDue(spec, countFrom(repo, name, cursor ?? tip.oid, tip.history), tip, now)
    : (ended?.matches ?? io.events(capability as 'issues' | 'repository', home, spec.trigger as TriggerEvent, spec.filter ?? {}, since))
      .filter((m) => subject === undefined || (m.subject.kind === subject && (subject === 'run' || m.subject.number !== null)));
  // A start that failed of an event this read no longer gives is given up: it would hold back every other.
  for (const key of dropUnread(home, name, new Set(read.map((m) => m.key)))) note(poll, `${at} ${key}`, `no run: its start failed, and its event is past`, 'warn');
  // The cursor stays before an ended run that waits (endUnproven), so a later one's failed start is read again: its key holds back none.
  if (ended !== null) dropUnread(home, name, new Set());
  // The events of issues that held the outside line and changed since: no read gives them again, and the cursor is past them.
  const marked = capability !== 'issues' ? [] : markedDue(home, name, spec.trigger, (from) => io.updated(home, from), now)
    .filter((e) => !read.some((m) => m.key === e.key)).map((e): Due => ({ key: e.key, at: e.on, subject: { kind: 'issue', number: e.n, title: null, url: '' } }));
  const matches = [...read, ...marked].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const started = startedKeys(home, name);
  const recent = startsOf();
  let last = cursor, held: string | null = null, fired = false, waits = false;
  // An event that waits alone (endUnproven) keeps the cursor before it: a later one is marked passed by its key instead.
  // shortcut: trigger-state.mts keeps the newest MAX_SEEN keys, so past that many ends during one wait an old one starts again; keep every key after the cursor once a repository reaches that.
  const later = (m: Due) => { if (waits) { if (!started.has(m.key)) passEvent(home, name, m.key); return; } const t = m.cursor ?? m.at; if (m.cursor !== undefined || last === null || Date.parse(t) > Date.parse(last)) last = t; };
  // An event that starts no run passes, with a start of it that failed before, so it holds back no other event.
  const pass = (m: Due, where: string, why: string, level: 'info' | 'warn') => { dropUnstarted(home, name, m.key); note(poll, where, `no run: ${why}`, level); later(m); };
  for (const m of matches) {
    // An event that started its run already, read again from the cursor's second or replayed, passes before any hold or check.
    if (started.has(m.key)) { later(m); continue; }
    // A schedule whose runs failed in a row fires on every 2nd, 4th, then 8th due time: a time it backs off from passes.
    const backoff = capability === 'clock' ? backedOff(spec, m.at, failedRow(repo, name, runs())) : null;
    if (backoff !== null) { note(poll, at, backoff); later(m); continue; }
    // A default run trigger's due time starts nothing where nothing changed since the pair's last start: no merge to the default branch,
    // and for backlog no issue change either. Its time passes.
    if (spec.trigger === 'schedule' && pair !== null && shared !== null && tip !== null && mergesSince(tip.history, shared.head) === 0
      && (pair !== 'backlog' || !io.changed(repo, shared.at, issueLoginAt(repo, poll), cfg.providers.issues === 'github' ? poll.appBot ?? null : null))) {
      pass(m, at, `nothing changed since its last run at ${shared.at}: no merge${pair === 'backlog' ? ' and no issue change' : ''}`, 'info');
      continue;
    }
    // At its turn in the start order (fireTriggers), a background trigger waits while a ready issue of repo that could be picked waits:
    // only with something due, as one with nothing to do holds no start.
    if (background(spec) && poll.readyWaits.has(repo.toLowerCase())) { held = said('held: a ready issue of the repository waits'); break; }
    if (!withinRunWindow(spec, recent, now)) {
      held = said(`held: ${spec.maxRunsPerWindow?.runs} runs in ${spec.maxRunsPerWindow?.minutes} minutes (maxRunsPerWindow)`);
      break;
    }
    const week = weekHold(poll, repo);
    if (week !== null) { held = said(`held: ${week}`); break; }
    // A run.ended event's run follows the run that ended, on that run's issue of repo, if any, one deeper in its chain.
    const parent = ended?.runs.get(m.key) ?? null;
    const depth = parent === null ? null : parent.chainDepth + 1;
    // A triage run lists the open tickets itself, so it follows no one ticket, and an open one takes a new ticket too.
    const triage = spec.flow === TRIAGE_FLOW, triaging = triage ? openFlowRuns(runs()).find((r) => r.template === TRIAGE_FLOW && sameRepo(r.repo, repo)) : undefined;
    const n = triage ? null : parent !== null ? (parent.tracker === null ? parent.issue : null) : subject === undefined ? null : m.subject!.number!;
    const where = n === null ? `${repo} trigger ${name} ${parent?.runId ?? m.key}` : `${refOf(home, n, byKey)} trigger ${name}`;
    const runId = newFlowRunId();
    const unproven = parent === null ? null : endUnproven(parent, poll);
    // The forge may take long to pass a gate of an ended run, as a review: it holds back no other run's end.
    if (unproven !== null && 'hold' in unproven) { note(poll, where, held = `held: ${unproven.hold}`); waits = true; continue; }
    if (unproven !== null) { pass(m, where, unproven.skip, 'warn'); continue; }
    const found: Found = depth !== null && depth > MAX_CHAIN_DEPTH ? { skip: `flow run ${parent!.runId} is ${parent!.chainDepth} deep in its chain, and a chain goes ${MAX_CHAIN_DEPTH} deep at most` }
      : triaging ? { skip: `flow run ${triaging.runId} triages the open tickets` }
      : triage ? { body: subjectless(name, spec, m), title: `trigger ${name}`, labels: [], branch: `cedarloom/${runId}` }
      : subject === 'pull-request' && PAST_PULLS.includes(spec.trigger) ? pastPullStart(io.pull(repo, n!), repo, n!, runs(), writes, poll)
      : subject === 'pull-request' ? pullStart(io.pull(repo, n!), repo, n!, base, poll)
      : n !== null ? issueStart(() => io.issue(home, n), repo, home, n, spec.trigger === 'issue.closed' || parent?.outcome === 'merged', cfg, writes, poll)
      : parent !== null ? { body: `Flow trigger ${name} fired on ${spec.trigger}: flow run ${parent.runId} of ${parent.template ?? ''} ended ${parent.outcome ?? ''}\n`, title: `flow run ${parent.runId}`, labels: [], branch: `cedarloom/${name}-${parent.runId}` }
      : { body: subjectless(name, spec, m), title: `trigger ${name}`, labels: [], branch: `cedarloom/${runId}` };
    if ('hold' in found) { held = said(`held: ${found.hold}`); break; }
    if ('skip' in found) {
      pass(m, where, found.skip, depth !== null && depth > MAX_CHAIN_DEPTH ? 'warn' : 'info');
      if (found.skip === OUTSIDE && subject === 'issue') markEvent(home, name, m.key, { event: spec.trigger, n: n!, on: m.at }, now);
      continue;
    }
    // The owner may have taken the label off while the issue waited for its release.
    const labels = marked.includes(m) && spec.trigger !== 'issue.unlabeled' ? spec.filter?.labels ?? [] : [];
    if (labels.length && !labels.some((l) => found.labels.some((has) => sameLabel(has, l)))) { pass(m, where, `it has none of the labels ${labels.join(', ')} any more`, 'info'); continue; }
    const branch = found.branch ?? triggerBranch(name, n!, outside ? home : null);
    // A run of no subject has no labels, so it takes the class of an issue without a risk label.
    const risk = taskRisk(repo, found.labels);
    // The trigger's models take the build step, which must not run below its floor where floored (critical work).
    const below = spec.models === undefined ? null : overrideBelow('build', spec.models as Candidate[], classModels(cfg.models, risk).floors, risk, cfg.grades);
    if (below !== null) { pass(m, where, `the trigger's models run below the floor: ${below}`, 'warn'); continue; }
    if (background(spec)) {
      // Room on the candidates the run starts on: the analysis's own role, else its risk class's level where levels are set (classModels).
      const build = spec.flow === ANALYZE_FLOW ? cfg.models.analyze : spec.models ? { candidates: spec.models as Candidate[] } : cfg.models.levels?.build[risk] ?? cfg.models.build;
      const busy = backgroundHold(repo, cfg, now, runs(), () => io.room(poll, { build, ...(spec.models ? { override: true as const } : {}) }));
      if (busy !== null) { held = said(`held: ${busy}`); break; }
    }
    const hold = readyHold(cfg.flow.points.ready.before, { repo, ...(outside ? { tracker: home } : {}), issue: subject === 'pull-request' ? null : n, title: found.title, labels: found.labels, risk, branch });
    if (hold !== null) { held = said(`held: ${hold}`); break; }
    // The precheck, last: exit 1 skips the event with no session, marked passed so a later read passes it; exit 0 starts it, and so does
    // any other end (fails open). At most MAX_PRECHECKS a poll, as each may take PRECHECK_MS and the poll waits for it.
    if (spec.precheck !== undefined) {
      if (prechecks.ran++ >= MAX_PRECHECKS) { held = said(`held: ${MAX_PRECHECKS} prechecks ran this poll`); break; }
      const checked = io.precheck(spec.precheck, clone());
      note(poll, where, checked.status === 0 ? 'precheck run' : checked.status === 1 ? 'precheck skip' : `precheck error: ${checked.error ?? `exit ${checked.status}`}, so it runs`, checked.status === 0 || checked.status === 1 ? 'info' : 'warn');
      if (checked.status === 1) { dropUnstarted(home, name, m.key); passEvent(home, name, m.key); later(m); continue; }
    }
    const start: FlowStart = {
      repo, clone: clone(), base, branch, issue: subject === 'pull-request' ? null : n, ...(outside && n !== null ? { tracker: home, ...(byKey ? { key: true } : {}) } : {}), title: found.title, body: found.body, risk, labels: found.labels,
      taskKeys: n === null ? [] : [key(home, n)], template: spec.flow, ...(spec.models === undefined ? {} : { models: { build: { candidates: spec.models as Candidate[], from: 'trigger' as const, by: name, asked: [] } } }), ...(spec.step === undefined ? {} : { step: spec.step }), sandbox: poll.cfg.sandbox, files: [], config: cfg,
      continues: io.head(repo, branch) !== null, ...(found.closed ? { closed: true } : {}), ...(parent === null ? {} : { chain: { parentRunId: parent.runId, depth: depth! } }),
    };
    let run: { started: boolean; runId: string };
    try {
      run = startTriggered({ repo: home, trigger: name, event: spec.trigger, dedupKey: m.key, cursor: waits || marked.includes(m) ? null : m.cursor ?? m.at, runId, ...(pair === null || tip === null ? {} : { head: tip.oid }) }, (id) => {
        io.start({ ...start, runId: id, trigger: { name, event: spec.trigger, dedupKey: m.key } });
      });
    } catch (e) {
      // A start the flow refuses (its template, branch or worktree) passes its event; any other failure leaves it to the next poll.
      if (!(e instanceof FlowValidationError)) throw e;
      pass(m, where, message(e), 'warn');
      continue;
    }
    later(m);
    if (run.started) {
      fired = true;
      recent.push(now);
      note(poll, where, `flow run ${run.runId} of ${spec.flow} started on ${branch} by ${spec.trigger} (${m.key})${parent === null ? '' : `, after flow run ${parent.runId}, ${depth} deep in its chain`}`);
    }
  }
  if (last !== null && last !== cursor) advanceCursor(home, name, spec.trigger, last);
  return fired ? null : held ?? NOTHING_DUE;
}

// What a trigger's run of an event starts from: its subject's text, title and labels, and the branch it continues, if any; else why it
// starts nothing (skip, its event passed) or waits (hold, its event read again next poll).
type Found = { body: string; title: string; labels: string[]; branch?: string; closed?: true } | { skip: string } | { hold: string };

// Issue n of home, repo itself or an outside tracker whose issues build in repo, read again as the run starts; closed, whether a
// closed one starts it. One that is gone starts nothing; any other failed read throws. Its text counts by issue-trust.mts.
function issueStart(read: () => Item, repo: string, home: string, n: number, closed: boolean, cfg: Config, writes: (login: string | undefined) => boolean, poll: Pick<Poll, 'appBot' | 'jobs'>): Found {
  const outside = home !== repo;
  let item: Item;
  try { item = read(); } catch (e) {
    if (/HTTP 404|HTTP 410/.test(`${message(e)} ${String((e as { stderr?: unknown }).stderr ?? '')}`)) return { skip: `#${n} is gone` };
    throw e;
  }
  if (item.pullRequest || item.number !== n || !sameRepo(item.repo, home)) return { skip: `#${n} is no issue of ${home}` };
  if (item.state !== 'OPEN' && !closed) return { skip: `#${n} is closed` };
  if (held(home, n, null, poll, outside)) return { skip: 'an open flow run or a worker holds it' };
  const { session, needsHuman } = labelsOf(repo);
  const claimed = item.labels.find((l) => [session, needsHuman].some((name) => sameLabel(l.name, name)));
  if (claimed) return { skip: `it has ${claimed.name}` };
  const trust = issueTrust({ repo, home, cfg, appBot: poll.appBot, writes });
  // A bot's text while the App bot login is unread may be the App's: it waits for the next poll.
  if (!trust.counts(item)) return trust.waits(item) ? { hold: 'the GitHub App bot login was not read this poll' } : { skip: uncounted(item) };
  return { body: item.body, title: item.title, labels: item.labels.map((l) => l.name), ...(closed ? { closed: true } : {}) };
}

// Pull request n of repo, pr as read again as the run starts. Only an open one the watcher's login opened into the default branch base
// from another branch, without cl:session or cl:needs-human: its run continues the pull request's head branch, which the run's pushes go
// to, as they go only to a pull request that login opened into its base (runs/push.mts pushPullRequest).
function pullStart(pr: PullRequest, repo: string, n: number, base: string, poll: Pick<Poll, 'self' | 'jobs'>): Found {
  if (pr.number !== n) return { skip: `#${n} is no pull request of ${repo}` };
  if (pr.state !== 'OPEN') return { skip: `#${n} is not open` };
  if (pr.isCrossRepository) return { skip: 'a fork\'s pull request, whose branch the watcher does not push' };
  const login = pr.author?.login ?? undefined;
  if (!isOwnAuthor(login, poll.self ?? '', null)) return { skip: `${login ?? 'an unknown account'} opened it, not the watcher's login, whose pull requests alone a run continues` };
  if (pr.baseRefName !== base || pr.headRefName === base) return { skip: `it goes from ${pr.headRefName} into ${pr.baseRefName}, not into ${base} from another branch` };
  const { session, needsHuman } = labelsOf(repo);
  const claimed = pr.labels.find((l) => [session, needsHuman].some((name) => sameLabel(l.name, name)));
  if (claimed) return { skip: `it has ${claimed.name}` };
  if (held(repo, n, pr.headRefName, poll)) return { skip: 'an open flow run or a worker holds it' };
  return { body: pr.body, title: `pull request #${n}`, labels: pr.labels.map((l) => l.name), branch: pr.headRefName };
}

// The events of a pull request that is over, whose run works on nothing of it.
const PAST_PULLS: readonly string[] = ['pr.merged', 'pr.closed'];
// The branches the runs of triggers push: cedarloom/<trigger>-<n>, cedarloom/<trigger>-<run ID> and cedarloom/<run ID>.
const RUN_BRANCH = /^cedarloom\/(?:[^/]+-\d+|(?:[^/]+-)?flow-\d+-[0-9a-f]+)$/;
// Why pull request pr of repo is one that a run of a pr.merged or pr.closed trigger opened, itself or through a run that followed it (a
// run.ended trigger's, a flow chain's); null where it is not. The runs on it tell; where the record of its run, or of one before it, is
// gone, its branch does, as a run of any trigger pushes one.
function pastEventPull(pr: PullRequest, repo: string, runs: RunState[]): string | null {
  const own = !pr.isCrossRepository, on = runs.filter((r) => r.repo !== null && sameRepo(r.repo, repo) && (r.pr === pr.number || (own && r.branch === pr.headRefName)));
  let gone = on.length === 0;
  for (const run of on) {
    let at: RunState | undefined = run;
    for (let depth = 0; at !== undefined && depth <= MAX_CHAIN_DEPTH; depth++) {
      if (at.triggerEvent !== null && PAST_PULLS.includes(at.triggerEvent)) return `flow run ${run.runId} opened it, which ${at === run ? '' : `follows flow run ${at.runId}, which `}trigger ${at.trigger ?? ''} started on ${at.triggerEvent}: such triggers would start each other without end`;
      const before: string | null = at.parentRunId;
      if (before === null) break;
      at = runs.find((r) => r.runId === before);
      gone ||= at === undefined;
    }
  }
  return gone && own && RUN_BRANCH.test(pr.headRefName) ? `its branch ${pr.headRefName} is named as a trigger's run names one, and no readable record here says what started that run` : null;
}

// Pull request n of repo, merged or closed: its run starts on a branch of its own from the default branch, so it takes a pull request of any
// branch and one another run holds, as the run that waits for its merge does. One closed without a merge counts only by an author with
// write access, as anyone opens and closes one, and only such an author's description goes along. Its labels hold nothing, as it is over.
// One such an event's run opened starts nothing (pastEventPull), else triggers whose runs open pull requests start each other without end.
function pastPullStart(pr: PullRequest, repo: string, n: number, runs: RunState[], writes: (login: string | undefined) => boolean, poll: Pick<Poll, 'self'>): Found {
  if (pr.number !== n) return { skip: `#${n} is no pull request of ${repo}` };
  if (pr.state === 'OPEN') return { skip: `#${n} is open again` };
  const own = pastEventPull(pr, repo, runs);
  if (own !== null) return { skip: own };
  const login = pr.author?.login ?? undefined, trusted = isOwnAuthor(login, poll.self ?? '', null) || writes(login);
  if (pr.state !== 'MERGED' && !trusted) return { skip: `${login ?? 'an unknown account'} opened it, who has no write access, and it was not merged` };
  return { body: trusted ? pr.body : '', title: `pull request #${n}`, labels: pr.labels.map((l) => l.name) };
}

// Whether an open flow run, or a worker of jobs.json that has not ended, holds issue or pull request n of repo, or branch, the pull
// request's head: an issue by its home, a pull request and a branch by the code repository.
const held = (repo: string, n: number, branch: string | null, poll: Pick<Poll, 'jobs'>, outside = false) =>
  openFlowRuns().some((r) => (sameRepo(issueHome(r), repo) && (r.issue === n || r.batch?.issues.includes(n) === true)) || (!outside && sameRepo(r.repo, repo) && (r.pr === n || (branch !== null && r.branch === branch))))
  || poll.jobs.some((j) => !j.handled && ((sameRepo(homeOf(j), repo) && j.issue === n) || (!outside && sameRepo(j.repo, repo) && (j.pr === n || (branch !== null && j.branch === branch)))));

