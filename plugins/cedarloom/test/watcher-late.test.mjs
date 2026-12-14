import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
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
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
mkdirSync(process.env.HOME, { recursive: true });
// gh finds no pull request and no issue; each call is logged.
const bin = join(root, 'bin');
mkdirSync(bin);
const ghCalls = join(root, 'gh.log');
writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${ghCalls}'\ncase "$*" in "api graphql"*) echo '{"data":{"repository":{"issue":null}}}' ;; "api user"*) echo me ;; *) echo '[]' ;; esac\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
// A runtime adapter whose jobs run in the worktree <root>/w/<job>; it logs each call.
const adapterCalls = join(root, 'adapter.log');
const runtime = join(root, 'adapter.mjs');
writeFileSync(runtime, `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(adapterCalls)}, args.join(' ') + '\\n');
console.log(JSON.stringify(args[0] === 'status' ? { job: args[1], status: 'running', result: null, worktree: ${JSON.stringify(join(root, 'w'))} + '/' + args[1] } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ runtime, watch: { repos: {} } }));
const { cappedRun, cycle, defaultBranch, lastWrite, late, outcomeOf, polledStatus, spent, stalled, timesOf, unwatched, withPr } = await import('../watcher/cedarloom.mts');
const WATCHER = fileURLToPath(new URL('../watcher/cedarloom.mts', import.meta.url));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Set(), machine: { incident: null } });
// One poll over jobs; returns jobs.json after it and the adapter's calls.
const poll = (jobs) => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(adapterCalls, '');
  const log = console.log;
  console.log = () => {};
  try { cycle(memory()); } finally { console.log = log; }
  return { jobs: JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), calls: readFileSync(adapterCalls, 'utf8').trim().split('\n').filter(Boolean) };
};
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
  assert.deepEqual(timesOf(kept, at('13:00:00')), { active: 60, waits: { owner: 60, limit: 0, unwatched: 90 } });
  // A handled job gets no wait, and a poll within a minute of the last one's clock none either.
  const handled = { ...kept, waited: [], handled: true };
  unwatched({ polled: at('12:40:00') }, [handled], at('13:40:00'), 0);
  assert.deepEqual(handled.waited, []);
  const steady = { clock: { wall: at('13:00:00'), mono: 0 } };
  assert.equal(unwatched(steady, [kept], at('13:05:00'), 4 * MIN), false);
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
  assert.deepEqual(spent({ repo: 'o/r', job: 'j', started }), { tokens: 'unreadable', sessions: 'unreadable', calls: 'unreadable' });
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
const endedRun = (kind, active, over = {}) => ({ event: 'ended', at: '2026-12-01T10:00:00.000Z', repo: 'o/r', issue: 1, pr: null, job: 'j', kind, start: '2026-12-01T09:00:00.000Z', exitAt: null, active, waits: { owner: 0, limit: 0, unwatched: 0 }, outcome: null, runtime: 'plain', host: 'claude', model: null, effort: null, tokens: 'unreadable', sessions: 'unreadable', calls: null, ...over });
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

test('watcher: time cap stop: a build past its active minutes stops as capped with its worktree, commit and uncommitted edit kept; one under them runs on; cap x2 doubles them', () => {
  const under = { job: 'u1', runtime, repo: 'o/r', branch: 'feat/1-x', issue: 1, started: minutesAgo(60), host: 'claude', caps: { minutes: 90 } };
  // 60 active minutes of 90: it runs on, and its use shows.
  const first = poll([under]);
  assert.deepEqual([first.jobs[0].outOfTime, first.jobs[0].used.minutes, first.calls], [undefined, 60, ['status u1']]);
  // 100 minutes since its start, 20 of them waiting for an answer: 80 active minutes, under its 90.
  assert.equal(poll([{ ...under, started: minutesAgo(100), waited: [{ cause: 'owner', from: minutesAgo(50), to: minutesAgo(30) }] }]).jobs[0].outOfTime, undefined);
  const { path, head } = worktree('c1');
  const { jobs, calls } = poll([{ ...under, job: 'c1', issue: 2, branch: 'feat/2-x', started: minutesAgo(91) }]);
  assert.deepEqual([jobs[0].capped, jobs[0].handled, calls.filter((c) => !c.startsWith('status'))], [{ metric: 'minutes', cap: 90 }, true, ['stop c1']]);
  const [event] = readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.job === 'c1');
  assert.deepEqual([event.outcome, event.reason], ['capped', { class: 'cap', text: 'stopped after its usage cap of 90 active minutes' }]);
  // Nothing removed its worktree: the commit and the uncommitted edit are there.
  const git = (...a) => spawnSync('git', ['-C', path, ...a], { encoding: 'utf8' }).stdout.trim();
  assert.deepEqual([git('rev-parse', 'HEAD'), readFileSync(join(path, 'work.txt'), 'utf8')], [head, 'committed\nuncommitted\n']);
  assert.equal(script('cap', 'o/r#2', 'x2').json.metrics.minutes.cap, 180);
});
