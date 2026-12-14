import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from './git-repo.mjs';
import { capsOf } from '../watcher/metrics.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-late-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// A home that does not exist: the host check cannot read the machine or any host's usage and allows 2.
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
// gh finds no pull request and no issue; each call is logged.
const bin = join(root, 'bin');
mkdirSync(bin);
const ghCalls = join(root, 'gh.log');
// gh finds no issue, and pull request #7 of o/r open, which no job of these tests links by its branch.
writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${ghCalls}'\ncase "$*" in "api graphql"*) echo '{"data":{"repository":{"issue":null}}}' ;; "api user"*) echo me ;; "pr list -R o/r --state open --limit"*) echo '[{"number":7,"headRefName":"feat/7-x","isCrossRepository":false}]' ;; *) echo '[]' ;; esac\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
// A session provider whose jobs run in the worktree <root>/w/<job>, a job q... waiting for an answer, a job p... at its prompt without a
// result file, which nudge nudges, and a job x... ended at its usage limit; continue moves a job's worktree to the new job n-<job>, and fails for a job x.... It logs each call.
const providerCalls = join(root, 'provider.log');
const providerScript = join(root, 'provider.mjs');
writeFileSync(providerScript, `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(providerCalls)}, args.join(' ') + '\\n');
if (args[0] === 'continue' && args[1].startsWith('x')) { console.error('no continue'); process.exit(2); }
const worktree = ${JSON.stringify(join(root, 'w'))} + '/' + args[1];
console.log(JSON.stringify(args[0] === 'status' && args[1].startsWith('x') ? { job: args[1], status: 'failed', result: null, reason: 'the worker stopped at the claude usage limit', worktree }
  : args[0] === 'status' && args[1].startsWith('p') ? { job: args[1], status: 'needs-you', result: null, worktree, nudge: true }
  : args[0] === 'status' ? { job: args[1], status: args[1].startsWith('q') ? 'needs-you' : 'running', result: null, worktree }
  : args[0] === 'nudge' ? { job: args[1], nudged: true }
  : args[0] === 'continue' ? { job: 'n-' + args[1], worktree, branch: 'feat/7-x' } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
const config = (over = {}) => writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: providerScript, workerPermissionMode: 'bypassPermissions', watch: { repos: {} }, ...over }));
config();
const { cappedRun, ciWaited, cycle, defaultBranch, lastWrite, late, outcomeOf, polledStatus, spent, stalled, timesOf, unwatched, withPr } = await import('../watcher/cedarloom.mts');
const WATCHER = fileURLToPath(new URL('../watcher/cedarloom.mts', import.meta.url));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Set(), machine: { incident: null } });
// One poll over jobs, else over jobs.json as it is; returns jobs.json after it, the provider's calls and the host's workers (its slots).
const poll = (jobs) => {
  if (jobs) writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(providerCalls, '');
  const log = console.log;
  console.log = () => {};
  let scopes;
  try { ({ scopes } = cycle(memory())); } finally { console.log = log; }
  return { jobs: JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), calls: readFileSync(providerCalls, 'utf8').trim().split('\n').filter(Boolean), workers: scopes.find((s) => s.name === 'host')?.workers ?? 0 };
};
// The ended events of job id in tasks.jsonl.
const endedOf = (id) => readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.event === 'ended' && e.job === id);
// The watcher script's command, as the cedarloom command runs it.
const script = (...args) => {
  const out = spawnSync(process.execPath, [WATCHER, ...args], { encoding: 'utf8', env: process.env });
  return { status: out.status, stderr: out.stderr, json: out.status === 0 ? JSON.parse(out.stdout) : null };
};
// A worktree <root>/w/<id> on its branch with a commit no remote holds and an uncommitted edit.
const worktree = (id) => {
  const path = join(root, 'w', id);
  mkdirSync(path, { recursive: true });
  const git = initRepo(path);
  writeFileSync(join(path, 'work.txt'), 'committed\n');
  git('add', 'work.txt');
  git('commit', '-qm', 'work');
  writeFileSync(join(path, 'work.txt'), 'committed\nuncommitted\n');
  return { path, head: String(git('rev-parse', 'HEAD')).trim() };
};
const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString();
const hoursAgo = (n) => minutesAgo(n * 60);

const started = '2026-12-01T10:00:00Z';
const at = (time) => Date.parse(`2026-12-01T${time}Z`);

const iso = (time) => `2026-12-01T${time}Z`;
const MIN = 60_000;

test('watcher: job waits: polls that read needs-you, a sleep and a restart record waits by cause, and active time leaves them out, overlaps once', () => {
  const job = { job: 'a', repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started };
  const memory = {};
  // Each poll at its wall time and its monotonic clock, in minutes since the watcher started.
  const poll = (time, status, mono) => { unwatched(memory, [job], at(time), mono * MIN); polledStatus(job, status, at(time)); };
  poll('10:00:00', 'running', 0);
  poll('10:30:00', 'needs-you', 30);
  // The computer slept from 10:50 to 11:20, while the worker waited.
  poll('11:20:00', 'needs-you', 50);
  poll('11:30:00', 'running', 60);
  poll('11:40:00', 'running', 70);
  assert.deepEqual(job.waited, [{ cause: 'owner', from: '2026-12-01T10:30:00.000Z', to: '2026-12-01T11:30:00.000Z' }, { cause: 'unwatched', from: '2026-12-01T10:50:00.000Z', to: '2026-12-01T11:20:00.000Z' }]);
  // The watcher ended after its poll at 11:40 and started at 12:40: jobs.json keeps the waits, watcher.json the last poll.
  const kept = JSON.parse(JSON.stringify(job));
  const restarted = { polled: at('11:40:00') };
  unwatched(restarted, [kept], at('12:40:00'), 0);
  polledStatus(kept, 'running', at('12:40:00'));
  assert.deepEqual(timesOf(kept, at('13:00:00')), { active: 60, waits: { owner: 60, limit: 0, unwatched: 90, ci: 0 } });
  // A handled job gets no wait, and a poll within a minute of the last one's clock none either.
  const handled = { ...kept, waited: [], handled: true };
  unwatched({ polled: at('12:40:00') }, [handled], at('13:40:00'), 0);
  assert.deepEqual(handled.waited, []);
  const steady = { clock: { wall: at('13:00:00'), mono: 0 } };
  assert.equal(unwatched(steady, [kept], at('13:05:00'), 4 * MIN), false);
});

test('watcher: job ci wait: the CI watch calls the scan reads, at their own times, are the job\'s ci waits, and active time leaves them out, overlaps once', () => {
  const job = { job: 'a', repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started };
  // It watched CI from 10:00 to 10:04, then waited on the owner from 10:05 to 10:10; the poll at 10:10 read the watch.
  polledStatus(job, 'needs-you', at('10:05:00'));
  polledStatus(job, 'running', at('10:10:00'));
  ciWaited(job, [{ from: iso('10:00:00'), to: iso('10:04:00') }]);
  assert.deepEqual(timesOf(job, at('10:10:00')), { active: 1, waits: { owner: 5, limit: 0, unwatched: 0, ci: 4 } });
  // A watch from 10:40 still runs at the read at 10:55; the computer slept from 10:50 to 11:00; the read at 11:05 finds it ended at 11:00.
  ciWaited(job, [{ from: iso('10:00:00'), to: iso('10:04:00') }, { from: iso('10:40:00'), to: iso('10:55:00') }]);
  job.waited.push({ cause: 'unwatched', from: iso('10:50:00'), to: iso('11:00:00') });
  ciWaited(job, [{ from: iso('10:00:00'), to: iso('10:04:00') }, { from: iso('10:40:00'), to: iso('11:00:00') }]);
  assert.deepEqual(job.waited.filter((w) => w.cause === 'ci').map((w) => [w.from, w.to]), [[iso('10:00:00'), iso('10:04:00')], [iso('10:40:00'), iso('11:00:00')]]);
  assert.deepEqual(timesOf(job, at('11:05:00')), { active: 36, waits: { owner: 5, limit: 0, unwatched: 10, ci: 24 } });
});

test('watcher: continued waits: a continued run\'s waits carry the limit wait it continued from, and its ci wait counts its own CI watch', () => {
  // It continued at 11:00 after a usage limit from 10:30, in a new worktree; the run before it watched CI from 10:10 to 10:20.
  const job = { job: 'b', first: 'a', repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, begun: iso('11:00:00'), waited: [{ cause: 'ci', from: iso('10:10:00'), to: iso('10:20:00') }, { cause: 'limit', from: iso('10:30:00'), to: iso('11:00:00') }] };
  ciWaited(job, [{ from: iso('11:22:00'), to: iso('11:30:00') }]);
  assert.deepEqual(timesOf(job, at('12:00:00')), { active: 52, waits: { owner: 0, limit: 30, unwatched: 0, ci: 8 } });
  // At its own usage limit at 12:00 it waits to continue: list shows that wait as it lasts, and its stop at 13:00 keeps it, past its exit at 12:00.
  job.waited.push({ cause: 'limit', from: iso('12:00:00') });
  assert.deepEqual(timesOf(job, at('12:20:00')).waits.limit, 50);
  job.waited.at(-1).to = iso('13:00:00');
  assert.deepEqual(timesOf(job, at('12:00:00')).waits.limit, 90);
});

test('watcher: late counts active time: a scheduled run is out of time after scheduleHours of it, a worker never; an answer, a usage limit or a sleep does not count, a continued run counts from its own start', () => {
  const run = { schedule: 'maintain' };
  const owner = (from, to) => ({ cause: 'owner', from: iso(from), ...(to ? { to: iso(to) } : {}) });
  for (const [job, time, out] of [
    [run, '11:59:59', false],
    [run, '12:00:00', true],
    [{ ...run, handled: true }, '12:00:00', false],
    // It waits for an answer since 11:00, and once answered at 11:30 its time goes on from where it was.
    [{ ...run, waited: [owner('11:00:00')] }, '13:00:00', false],
    [{ ...run, waited: [owner('11:00:00', '11:30:00')] }, '12:29:59', false],
    [{ ...run, waited: [owner('11:00:00', '11:30:00')] }, '12:30:00', true],
    // A sleep from 10:30 to 11:30 apart.
    [{ ...run, waited: [{ cause: 'unwatched', from: iso('10:30:00'), to: iso('11:30:00') }] }, '12:59:59', false],
    [{ ...run, waited: [{ cause: 'unwatched', from: iso('10:30:00'), to: iso('11:30:00') }] }, '13:00:00', true],
    // It continued at 11:00 after its usage limit.
    [{ ...run, begun: iso('11:00:00'), waited: [{ cause: 'limit', from: iso('10:30:00'), to: iso('11:00:00') }] }, '12:59:59', false],
    [{ ...run, begun: iso('11:00:00'), waited: [{ cause: 'limit', from: iso('10:30:00'), to: iso('11:00:00') }] }, '13:00:00', true],
    [{ ...run, stopped: true }, '12:00:00', false],
    [{ ...run, ended: true }, '12:00:00', false],
    [{ ...run, outOfTime: true, ended: true }, '11:00:00', true],
    // A worker has its minutes cap instead.
    [{ followUp: true, pr: 7 }, '23:00:00', false],
    [{ alerts: ['dependabot-1'] }, '23:00:00', false],
    [{ issue: 3, ready: 'cl:ready' }, '23:00:00', false],
  ]) assert.equal(late({ started, ...job }, at(time), 2), out, JSON.stringify({ job, time }));
});

// A Claude Code config folder with the transcripts of worktree /w/job-a, each written at its time.
function transcripts(files) {
  const dir = mkdtempSync(join(tmpdir(), 'stall-'));
  for (const [file, time] of Object.entries(files)) {
    const path = join(dir, 'projects', '-w-job-a', file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '{}\n');
    utimesSync(path, at(time) / 1000, at(time) / 1000);
  }
  return dir;
}
const quiet = (job, dir, time, watching = 0) => stalled({ started, ...job }, at(time), lastWrite('/w/job-a', [dir]), watching);

test('watcher: a worker stalls after 15 minutes without a transcript write, a scheduled run and a worker with no transcript never', () => {
  const dir = transcripts({ 's1.jsonl': '10:05:00' });
  for (const [job, time, out] of [
    [{ pr: 9 }, '10:19:59', false],
    [{ pr: 9 }, '10:20:00', true],
    [{ followUp: true, pr: 7 }, '10:20:00', true],
    [{ alerts: ['dependabot-1'] }, '10:20:00', true],
    [{ issue: 3, ready: 'cl:ready' }, '10:20:00', true],
    [{ schedule: 'maintain' }, '12:00:00', false],
    [{ pr: 9, stopped: true }, '12:00:00', false],
  ]) assert.equal(quiet(job, dir, time), out, JSON.stringify({ job, time }));
  assert.equal(quiet({ pr: 9 }, transcripts({}), '12:00:00'), false);
  // The watcher woke from a sleep or started at 11:50: the time before it does not count.
  assert.equal(quiet({ pr: 9 }, dir, '12:04:59', at('11:50:00')), false);
  assert.equal(quiet({ pr: 9 }, dir, '12:05:00', at('11:50:00')), true);
  assert.equal(outcomeOf({ outOfTime: true, stalled: true, pr: 9 }, { status: 'stopped', result: null }), 'stalled');
});

test('watcher: a recent subagent write keeps a worker running', () => {
  const dir = transcripts({ 's1.jsonl': '10:05:00', 's1/subagents/agent-a.jsonl': '10:30:00' });
  assert.equal(quiet({ pr: 9 }, dir, '10:44:59'), false);
  assert.equal(quiet({ pr: 9 }, dir, '10:45:00'), true);
});

test('watcher: a worker waiting never stalls while it waits for an answer, and its 15 minutes start again once it runs again', () => {
  const dir = transcripts({ 's1.jsonl': '10:05:00' });
  assert.equal(quiet({ pr: 9, waited: [{ cause: 'owner', from: iso('10:10:00') }] }, dir, '12:00:00'), false);
  const answered = [{ cause: 'owner', from: iso('10:10:00'), to: iso('11:00:00') }];
  assert.equal(quiet({ pr: 9, waited: answered }, dir, '11:14:59'), false);
  assert.equal(quiet({ pr: 9, waited: answered }, dir, '11:15:00'), true);
});

test('watcher: a worker with a pull request on its branch but no readable result file ends done, one without stays failed', () => {
  const job = { pr: 7 };
  for (const reason of ['the worker ended without .cedarloom/result.json', '.cedarloom/result.json: pr is no string']) {
    const s = withPr({ status: 'failed', result: null, reason }, 7);
    assert.equal(s.status, 'done');
    assert.equal(outcomeOf(job, s), null);
  }
});

test('watcher: the pull request decides the outcome of a build or fix worker whatever its reason, a follow-up one with a reason failed', () => {
  const s = { status: 'failed', result: { question: null, reason: 'Done: checks green, handed to the watcher.' } };
  for (const job of [{ pr: 7 }, { pr: 7, alerts: ['dependabot-1'] }, { pr: 7, red: 'abc' }]) assert.equal(outcomeOf(job, withPr(s, 7)), null, JSON.stringify(job));
  assert.equal(outcomeOf({ pr: 7, followUp: true }, s), 'failed');
  assert.equal(outcomeOf({}, s), 'failed');
  assert.equal(outcomeOf({ pr: 7, outOfTime: true }, s), 'timed out');
});

test('watcher: a worker that asked a question without a pull request ends with the question outcome, one with a pull request leaves it to the pull request', () => {
  const asked = { question: 'Which command prints the data?', reason: null };
  assert.equal(outcomeOf({ issue: 3 }, { status: 'done', result: asked }), 'question');
  assert.equal(outcomeOf({ alerts: ['dependabot-1'] }, { status: 'failed', result: { ...asked, reason: 'unclear' } }), 'question');
  assert.equal(outcomeOf({ pr: 7 }, { status: 'done', result: asked }), null);
  assert.equal(outcomeOf({ issue: 3, stopped: true }, { status: 'done', result: asked }), 'stopped');
});

test('watcher: a repository with no default branch ref has no commits, a default branch whose name fails the check is an error', () => {
  assert.equal(defaultBranch(null), null);
  assert.equal(defaultBranch(undefined), null);
  assert.equal(defaultBranch({ name: 'main' }), 'main');
  assert.throws(() => defaultBranch({ name: '-x' }), /the default branch has no plain name/);
});

test('watcher: usage unreadable: a job whose usage cannot be read records unreadable, never null', () => {
  assert.deepEqual(spent({ repo: 'o/r', job: 'j', started }), { tokens: 'unreadable', sessions: 'unreadable', calls: 'unreadable', ci: null });
});

test('watcher: a capped run continues: the next run on its pull request takes over its worktree, while it is the newest job there', () => {
  const capped = { job: 'a', repo: 'o/r', pr: 7, capped: true, handled: true };
  assert.equal(cappedRun([capped], 'O/R', 7), capped);
  assert.equal(cappedRun([capped, { job: 'b', repo: 'o/r', pr: 8 }], 'o/r', 7), capped);
  // A later run on the pull request, one not yet handled, one out of time below its cap, or another pull request: none.
  for (const [jobs, pr] of [
    [[capped, { job: 'b', repo: 'o/r', pr: 7, handled: true }], 7],
    [[{ ...capped, handled: undefined }], 7],
    [[{ job: 'a', repo: 'o/r', pr: 7, outOfTime: true, handled: true }], 7],
    [[capped], 8],
  ]) assert.equal(cappedRun(jobs, 'o/r', pr), null, JSON.stringify(jobs));
});

// An ended event of a job of kind with its active minutes and outcome.
const endedRun = (kind, active, over = {}) => ({ event: 'ended', at: '2026-12-01T10:00:00.000Z', repo: 'o/r', issue: 1, pr: null, job: 'j', kind, start: '2026-12-01T09:00:00.000Z', exitAt: null, active, waits: { owner: 0, limit: 0, unwatched: 0 }, outcome: null, sessionProvider: 'plain', host: 'claude', model: null, effort: null, tokens: 'unreadable', sessions: 'unreadable', calls: null, ...over });
const runs = (count, kind, active, over) => Array.from({ length: count }, () => endedRun(kind, active, over));

test('watcher: time cap history: a kind\'s minutes cap is 1.5 times the 99th percentile of its active time, rounded up, at most 120; below 10 ended jobs 60, 90 for build; a scheduled run has none', () => {
  const minutes = (events, kind) => capsOf(events, kind, ['minutes']).minutes;
  // Start values: 9 ended jobs, an event without active time and ones stopped at a cap, stalled or out of time do not count.
  const left = ['capped', 'stalled', 'timed out', 'limit'].map((outcome) => endedRun('follow-up', 20, { outcome }));
  const nine = [...runs(9, 'follow-up', 20), endedRun('follow-up', undefined), endedRun('follow-up', 0), ...left, endedRun('follow-up', 20, { overridden: true })];
  assert.equal(minutes(nine, 'follow-up'), 60);
  assert.equal(minutes(runs(9, 'build', 20), 'build'), 90);
  for (const kind of ['conflict', 'fix']) assert.equal(minutes([], kind), 60);
  // A steady history: 1.5 times 20.
  assert.equal(minutes(runs(10, 'follow-up', 20), 'follow-up'), 30);
  // The last 50 with an outlier: the 99th percentile 60.8, times 1.5 is 91.2, rounded up to 100; an older one is out of the 50.
  assert.equal(minutes([endedRun('build', 115), ...runs(49, 'build', 20), endedRun('build', 100)], 'build'), 100);
  // Its ceiling.
  assert.equal(minutes(runs(10, 'build', 100), 'build'), 120);
  assert.deepEqual(capsOf(runs(10, 'schedule', 20), 'schedule', ['minutes']), {});
  assert.deepEqual(capsOf(runs(10, 'build', 20), 'build', []), {});
});

test('watcher: nudge: the poll nudges a worker its status offers it for, which then runs and opens no owner wait; one that asked gets none', () => {
  const at = { sessionProvider: providerScript, repo: 'o/r', branch: 'feat/1-x', issue: 1, started: minutesAgo(30), host: 'claude' };
  const nudged = poll([{ ...at, job: 'p1' }]);
  assert.deepEqual([nudged.calls, nudged.jobs[0].waited, nudged.workers], [['status p1', 'nudge p1'], undefined, 1]);
  assert.deepEqual(poll([{ ...at, job: 'p2', asked: true }]).calls, ['status p2']);
});

test('watcher: time cap stop: a build past its active minutes stops as capped with its worktree, commit and uncommitted edit kept; one under them runs on; cap x2 doubles them', () => {
  const under = { job: 'u1', sessionProvider: providerScript, repo: 'o/r', branch: 'feat/1-x', issue: 1, started: minutesAgo(60), host: 'claude', caps: { minutes: 90 } };
  // 60 active minutes of 90: it runs on, and its use shows.
  const first = poll([under]);
  assert.deepEqual([first.jobs[0].outOfTime, first.jobs[0].used.minutes, first.calls], [undefined, 60, ['status u1']]);
  // 100 minutes since its start, 20 of them waiting for an answer: 80 active minutes, under its 90.
  assert.equal(poll([{ ...under, started: minutesAgo(100), waited: [{ cause: 'owner', from: minutesAgo(50), to: minutesAgo(30) }] }]).jobs[0].outOfTime, undefined);
  // 100 minutes since its start, 20 of them in a CI watch this poll reads first: 80 active minutes, it runs on.
  const cwd = join(root, 'w', 'u2');
  const folder = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 's-u2.jsonl'), [
    { cwd, timestamp: minutesAgo(30), type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'Bash', input: { command: 'gh run watch 7' } }] } },
    { cwd, timestamp: minutesAgo(10), type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'ok' }] } },
  ].map((l) => `${JSON.stringify(l)}\n`).join(''));
  const watched = poll([{ ...under, job: 'u2', started: minutesAgo(100) }]).jobs[0];
  assert.deepEqual([watched.outOfTime, watched.used.minutes], [undefined, 80]);
  const { path, head } = worktree('c1');
  const { jobs, calls } = poll([{ ...under, job: 'c1', issue: 2, branch: 'feat/2-x', started: minutesAgo(91) }]);
  assert.deepEqual([jobs[0].capped, jobs[0].handled, calls.filter((c) => !c.startsWith('status'))], [{ metric: 'minutes', cap: 90 }, true, ['stop c1']]);
  const [event] = endedOf('c1');
  assert.deepEqual([event.outcome, event.reason], ['capped', { class: 'cap', text: 'stopped after its usage cap of 90 active minutes' }]);
  // Nothing removed its worktree: the commit and the uncommitted edit are there.
  const git = (...a) => spawnSync('git', ['-C', path, ...a], { encoding: 'utf8' }).stdout.trim();
  assert.deepEqual([git('rev-parse', 'HEAD'), readFileSync(join(path, 'work.txt'), 'utf8')], [head, 'committed\nuncommitted\n']);
  assert.equal(script('cap', 'o/r#2', 'x2').json.metrics.minutes.cap, 180);
});

test('watcher: schedule hours ci: the CI watch the scan reads before the stop decision keeps a scheduled run under its scheduleHours running', () => {
  // 70 minutes since its start, of scheduleHours 1; its session watched CI from 65 to 50 minutes ago: 55 active minutes.
  const cwd = join(root, 'w', 'k1');
  const folder = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 's-k1.jsonl'), [
    { cwd, timestamp: minutesAgo(65), type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'Bash', input: { command: 'gh run watch 9 --exit-status' } }] } },
    { cwd, timestamp: minutesAgo(50), type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'ok' }] } },
  ].map((l) => `${JSON.stringify(l)}\n`).join(''));
  config({ scheduleHours: 1 });
  try {
    const [after] = poll([{ job: 'k1', sessionProvider: providerScript, repo: 'o/r', branch: 'cedarloom/maintain', schedule: 'maintain', started: minutesAgo(70), host: 'claude' }]).jobs;
    assert.deepEqual([after.outOfTime, after.handled], [undefined, undefined]);
  } finally { config(); }
});

// A follow-up on pull request #7 that asked its question hours ago and waits for the answer since, its run started a day before.
const asking = (id, hours, over = {}) => ({ job: id, sessionProvider: providerScript, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: hoursAgo(48), host: 'claude', asked: true, waited: [{ cause: 'owner', from: hoursAgo(hours) }], ...over });
// A build worker that stopped at the claude usage limit hours ago and waits to continue on claude, which waits for its reset.
const claude = { build: { candidates: [{ host: 'claude', model: 'opus' }] } };
const limited = (id, hours) => ({ job: id, sessionProvider: providerScript, repo: 'o/r', branch: 'feat/9-x', issue: 9, started: hoursAgo(hours + 1), host: 'claude', role: claude, limited: true, outcome: true, waited: [{ cause: 'limit', from: hoursAgo(hours) }] });
const resetLater = () => writeFileSync(join(dir, 'limits.json'), JSON.stringify({ claude: '2099-12-03T14:00:00.000Z' }));

test('watcher: wait limit: past 24 hours of owner or limit waits a job is set aside, its session stopped, its worktree kept and its slots freed; unwatched time does not count, and with waits off it is not', () => {
  resetLater();
  // 23 hours of waiting for an answer: it keeps its slot.
  const under = poll([asking('q1', 23)]);
  assert.deepEqual([under.jobs[0].waitedOut, under.calls, under.workers], [undefined, ['status q1'], 1]);
  // 30 hours, 10 of them while no watcher ran: 20 count.
  assert.equal(poll([asking('q1', 30, { waited: [{ cause: 'owner', from: hoursAgo(30) }, { cause: 'unwatched', from: hoursAgo(20), to: hoursAgo(10) }] })]).jobs[0].waitedOut, undefined);
  // 25 hours: its session stops, it frees its slot and stays in jobs.json, its ended event marks it and has no worker outcome.
  const { path, head } = worktree('q2');
  const out = poll([asking('q2', 25)]);
  assert.deepEqual([out.jobs[0].waitedOut, out.jobs[0].handled, out.calls, out.workers], [true, undefined, ['status q2', 'stop q2'], 0]);
  const [event] = endedOf('q2');
  assert.deepEqual([event.waitedOut, event.outcome, event.waits.owner], [true, null, 25 * 60]);
  const git = (...a) => spawnSync('git', ['-C', path, ...a], { encoding: 'utf8' }).stdout.trim();
  assert.deepEqual([git('rev-parse', 'HEAD'), readFileSync(join(path, 'work.txt'), 'utf8')], [head, 'committed\nuncommitted\n']);
  // The next poll leaves it set aside: no status read, no slot.
  assert.deepEqual([poll().calls, poll().workers], [[], 0]);
  assert.equal(script('list').json[0].status, 'waited out');
  // A job that waits to continue after its usage limit: no session to stop, its slot freed.
  const left = poll([limited('l1', 25)]);
  assert.deepEqual([left.jobs[0].waitedOut, left.calls, left.workers], [true, [], 0]);
  assert.deepEqual([poll([limited('l1', 23)]).jobs[0].waitedOut, poll([limited('l1', 23)]).workers], [undefined, 1]);
  // With waits off, neither is set aside.
  config({ caps: { waits: false } });
  try {
    const off = poll([asking('q3', 25), limited('l3', 25)]);
    assert.deepEqual([off.jobs.map((j) => j.waitedOut), off.workers], [[undefined, undefined], 2]);
  } finally { config(); }
});

test('watcher: waited out continues: a set-aside job continues in its worktree through continue once its wait ends, and a reply continues a set-aside follow-up', () => {
  resetLater();
  const { path, head } = worktree('l2');
  assert.equal(poll([limited('l2', 25)]).jobs[0].waitedOut, true);
  // Its host's reset came: the next poll continues it on claude, where its worktree moves to the new run.
  writeFileSync(join(dir, 'limits.json'), '{}');
  const { jobs, calls } = poll();
  assert.deepEqual(calls, ['continue l2 --host claude --permission-mode bypassPermissions --model opus']);
  const [next] = jobs;
  assert.deepEqual([next.job, next.first, next.waitedOut, next.limited, next.worktree, next.waited.every((w) => w.to !== undefined)], ['n-l2', 'l2', undefined, undefined, path, true]);
  const git = (...a) => spawnSync('git', ['-C', path, ...a], { encoding: 'utf8' }).stdout.trim();
  assert.deepEqual([git('rev-parse', 'HEAD'), readFileSync(join(path, 'work.txt'), 'utf8')], [head, 'committed\nuncommitted\n']);
  // A follow-up set aside while it waited for an answer: the follow-up a reply starts continues in its worktree.
  // One whose continue fails ends as a failed worker on the next poll, its worktree kept.
  const failing = worktree('x1');
  writeFileSync(join(dir, 'limits.json'), '{}');
  assert.deepEqual(poll([limited('x1', 25)]).jobs.map((j) => [j.waitedOut, j.stuck]), [[true, true]]);
  const after = poll();
  assert.deepEqual([after.jobs[0].handled, after.calls[0], endedOf('x1').at(-1).outcome], [true, 'status x1', 'failed']);
  assert.equal(readFileSync(join(failing.path, 'work.txt'), 'utf8'), 'committed\nuncommitted\n');
  const aside = { ...asking('q4', 25), waitedOut: true };
  assert.equal(cappedRun([aside], 'o/r', 7), aside);
  assert.equal(cappedRun([aside, { job: 'b', repo: 'o/r', pr: 7, handled: true }], 'o/r', 7), null);
});
