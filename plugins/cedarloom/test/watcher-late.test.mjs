import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cappedRun, defaultBranch, lastWrite, late, outcomeOf, spent, stalled, withPr } from '../watcher/cedarloom.mts';
import { usageCap } from '../watcher/tasks.mts';

const started = '2026-12-01T10:00:00Z';
const at = (time) => Date.parse(`2026-12-01T${time}Z`);

test('watcher: a follow-up or fix worker is out of time 2 hours after it started or ran again after it waited, a scheduled run after scheduleHours', () => {
  for (const [job, time, out] of [
    [{ followUp: true, pr: 7 }, '11:59:59', false],
    [{ followUp: true, pr: 7 }, '12:00:00', true],
    [{ alerts: ['dependabot-1'] }, '12:00:00', true],
    [{ alerts: ['dependabot-1'], pr: 8 }, '12:00:00', true],
    [{ followUp: true, handled: true }, '12:00:00', false],
    [{ followUp: true, waits: true }, '12:00:00', false],
    [{ followUp: true, resumed: '2026-12-01T11:00:00Z' }, '12:59:59', false],
    [{ followUp: true, resumed: '2026-12-01T11:00:00Z' }, '13:00:00', true],
    [{ schedule: 'maintain', waits: true }, '13:00:00', true],
    [{ alerts: ['dependabot-1'], stopped: true }, '12:00:00', false],
    [{ alerts: ['dependabot-1'], ended: true }, '12:00:00', false],
    [{ alerts: ['dependabot-1'], outOfTime: true, ended: true }, '11:00:00', true],
    // A build worker has no limit.
    [{ issue: 3, ready: 'cl:ready' }, '23:00:00', false],
    [{ pr: 9 }, '23:00:00', false],
    [{ schedule: 'maintain' }, '12:59:59', false],
    [{ schedule: 'maintain' }, '13:00:00', true],
  ]) assert.equal(late({ started, ...job }, at(time), 3), out, JSON.stringify({ job, time }));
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
  assert.equal(outcomeOf({ outOfTime: true, stalled: true, pr: 9 }, 'stopped'), 'stalled');
});

test('watcher: a recent subagent write keeps a worker running', () => {
  const dir = transcripts({ 's1.jsonl': '10:05:00', 's1/subagents/agent-a.jsonl': '10:30:00' });
  assert.equal(quiet({ pr: 9 }, dir, '10:44:59'), false);
  assert.equal(quiet({ pr: 9 }, dir, '10:45:00'), true);
});

test('watcher: a worker waiting never stalls while it waits for an answer, and its 15 minutes start again once it runs again', () => {
  const dir = transcripts({ 's1.jsonl': '10:05:00' });
  assert.equal(quiet({ pr: 9, waits: true }, dir, '12:00:00'), false);
  assert.equal(quiet({ pr: 9, resumed: '2026-12-01T11:00:00Z' }, dir, '11:14:59'), false);
  assert.equal(quiet({ pr: 9, resumed: '2026-12-01T11:00:00Z' }, dir, '11:15:00'), true);
});

test('watcher: a worker with a pull request on its branch but no readable result file ends done, one without stays failed', () => {
  const job = { pr: 7 };
  for (const reason of ['the worker ended without .cedarloom/result.json', '.cedarloom/result.json: pr is no string']) {
    const s = withPr({ status: 'failed', result: null, reason }, 7);
    assert.equal(s.status, 'done');
    assert.equal(outcomeOf(job, s.status), null);
  }
  // A reason the worker wrote itself stays a failure.
  const own = { status: 'failed', result: { question: null, reason: 'tests red' } };
  assert.equal(outcomeOf(job, withPr(own, 7).status), 'failed');
});

test('watcher: a repository with no default branch ref has no commits, a default branch whose name fails the check is an error', () => {
  assert.equal(defaultBranch(null), null);
  assert.equal(defaultBranch(undefined), null);
  assert.equal(defaultBranch({ name: 'main' }), 'main');
  assert.throws(() => defaultBranch({ name: '-x' }), /the default branch has no plain name/);
});

// An ended event of a job of kind that used n tokens.
const run = (kind, n, outcome = null) => ({ event: 'ended', at: started, repo: 'o/r', issue: 1, pr: null, job: 'j', kind, start: started, exitAt: null, outcome, runtime: 'plain', host: 'claude', model: null, effort: null, tokens: [{ host: 'claude', model: 'm', account: null, subagent: false, input_tokens: n, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }], sessions: ['s'], calls: null });
const runs = (count, kind, n) => Array.from({ length: count }, () => run(kind, n));

test('watcher: usage cap: four times the median of up to the last 50 ended jobs of a kind with tokens, from 10 on', () => {
  assert.equal(usageCap(runs(9, 'build', 1000), 'build'), null);
  // An unreadable run, one with 0 tokens, a limit end and another kind do not count.
  assert.equal(usageCap([...runs(9, 'build', 1000), { ...run('build', 1000), tokens: 'unreadable' }, run('build', 0), run('build', 1000, 'limit'), run('fix', 1000)], 'build'), null);
  assert.equal(usageCap([...runs(9, 'build', 1000), run('build', 3000)], 'build'), 4000);
  assert.equal(usageCap([...runs(60, 'build', 9000), ...runs(50, 'build', 500)], 'build'), 2000);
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
