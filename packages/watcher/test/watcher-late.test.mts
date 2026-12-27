import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Job, Memory } from '../src/common.mts';
import { memory } from './poll-memory.mts';
import { fileURLToPath } from 'node:url';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { startTime } from '@cedarloom/shared/lock';
import { capsOf, stallOf } from '@cedarloom/shared/metrics';
import type { Event } from '@cedarloom/shared/task-record';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-late-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// A home that does not exist: the host check cannot read the machine or any agent's usage and allows 2.
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
// gh finds no pull request and no issue; each call is logged.
const bin = join(root, 'bin');
mkdirSync(bin);
const ghCalls = join(root, 'gh.log');
// gh finds a green default branch without a cedarloom.json, no issue, and pull requests #7 and #8 of o/r open.
writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncat > /dev/null\necho "$*" >> '${ghCalls}'\ncase "$*" in "label list"*) echo '[]' ;; *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;; "api graphql"*) echo '{"data":{"repository":{"issue":null}}}' ;; "api user"*) echo me ;; "pr list -R o/r --state open --limit"*) echo '[{"number":7,"headRefName":"feat/7-x","isCrossRepository":false},{"number":8,"headRefName":"feat/8-x","isCrossRepository":false}]' ;; *) echo '[]' ;; esac\n`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
// A session provider whose jobs run in the worktree <root>/w/<job>, a job q... waiting for an answer, a job p... at its prompt without a
// result file, which nudge nudges, and a job x... ended at its usage limit; continue moves a job's worktree to the new job n-<job>, and fails for a job x.... It logs each call.
const providerCalls = join(root, 'provider.log');
const providerScript = installSessionProvider(`import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
appendFileSync(${JSON.stringify(providerCalls)}, args.join(' ') + '\\n');
if (args[0] === 'continue' && args[1].startsWith('x')) { console.error('no continue'); process.exit(2); }
const worktree = ${JSON.stringify(join(root, 'w'))} + '/' + args[1];
console.log(JSON.stringify(args[0] === 'status' && args[1].startsWith('x') ? { job: args[1], status: 'failed', result: null, reason: 'the worker stopped at the claude usage limit', worktree }
  : args[0] === 'status' && args[1].startsWith('p') ? { job: args[1], status: 'needs-you', result: null, worktree, nudge: true }
  : args[0] === 'status' ? { job: args[1], status: args[1].startsWith('q') ? 'needs-you' : 'running', result: null, worktree }
  : args[0] === 'nudge' ? { job: args[1], nudged: true }
  : args[0] === 'continue' ? { job: 'n-' + args[1], worktree, branch: 'feat/7-x' } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
const config = (over: object = {}) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: providerScript, workerPermissionMode: 'bypassPermissions', watch: { repos: {} }, ...over }));
config();
const { cycle, unwatched } = await import('../src/poll/cycle.mts');
const { outcomeOf, polledStatus } = await import('../src/poll/jobs.mts');
const { cappedRun } = await import('../src/poll.mts');
const { ciWaited, spent, timesOf } = await import('../src/starts.mts');
const { defaultBranch } = await import('../src/common.mts');
const WATCHER = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
// One poll over jobs, else over jobs.json as it is; returns jobs.json after it, the provider's calls and the agent's workers (its slots).
const poll = async (jobs?: object[]) => {
  if (jobs) writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(providerCalls, '');
  const log = console.log;
  console.log = () => {};
  let scopes: Awaited<ReturnType<typeof cycle>>['scopes'] = [];
  try { ({ scopes } = await cycle(memory())); } finally { console.log = log; }
  const after: Job[] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  return { jobs: after, calls: readFileSync(providerCalls, 'utf8').trim().split('\n').filter(Boolean), workers: scopes.find((s) => s.name === 'host')?.workers ?? 0 };
};
// The ended events of job id in tasks.jsonl.
const endedOf = (id: string) => readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.event === 'ended' && e.job === id);
// The watcher script's command, as the cedarloom command runs it.
const script = (...args: string[]) => {
  const out = spawnSync(process.execPath, [WATCHER, ...args], { encoding: 'utf8', env: process.env });
  return { status: out.status, stderr: out.stderr, json: out.status === 0 ? JSON.parse(out.stdout) : null };
};
// A worktree <root>/w/<id> on its branch with a commit no remote holds and an uncommitted edit.
const worktree = (id: string) => {
  const path = join(root, 'w', id);
  mkdirSync(path, { recursive: true });
  const git = initRepo(path);
  writeFileSync(join(path, 'work.txt'), 'committed\n');
  git('add', 'work.txt');
  git('commit', '-qm', 'work');
  writeFileSync(join(path, 'work.txt'), 'committed\nuncommitted\n');
  return { path, head: String(git('rev-parse', 'HEAD')).trim() };
};
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const hoursAgo = (n: number) => minutesAgo(n * 60);

const started = '2026-12-01T10:00:00Z';
const at = (time: string) => Date.parse(`2026-12-01T${time}Z`);

const iso = (time: string) => `2026-12-01T${time}Z`;
const MIN = 60_000;
// A follow-up's job on pull request #7.
const followUp = (over: Partial<Job> = {}): Job => ({ job: 'a', sessionProvider: providerScript, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, ...over });

test('watcher: job waits: polls that read needs-you, a sleep and a restart record waits by cause, and active time leaves them out, overlaps once', () => {
  const job = followUp();
  const memory: Pick<Memory, 'clock' | 'slept' | 'polled'> = {};
  // Each poll at its wall time, after the minutes the computer slept in the wait before it.
  const poll = (time: string, status: Parameters<typeof polledStatus>[1], slept = 0) => { memory.slept = slept * MIN; unwatched(memory, [job], at(time)); polledStatus(job, status, at(time)); };
  poll('10:00:00', 'running');
  poll('10:30:00', 'needs-you');
  // The computer slept from 10:50 to 11:20, while the worker waited.
  poll('11:20:00', 'needs-you', 30);
  poll('11:30:00', 'running');
  poll('11:40:00', 'running');
  assert.deepEqual(job.waited, [{ cause: 'owner', from: '2026-12-01T10:30:00.000Z', to: '2026-12-01T11:30:00.000Z' }, { cause: 'unwatched', from: '2026-12-01T10:50:00.000Z', to: '2026-12-01T11:20:00.000Z' }]);
  // The watcher ended after its poll at 11:40 and started at 12:40: jobs.json keeps the waits, watcher.json the last poll.
  const kept = JSON.parse(JSON.stringify(job));
  const restarted = { polled: at('11:40:00') };
  unwatched(restarted, [kept], at('12:40:00'));
  polledStatus(kept, 'running', at('12:40:00'));
  assert.deepEqual(timesOf(kept, at('13:00:00')), { active: 60, waits: { owner: 60, limit: 0, unwatched: 90, ci: 0 } });
  // A handled job gets no wait, and a sleep of a minute none either.
  const handled = { ...kept, waited: [], handled: true };
  unwatched({ polled: at('12:40:00') }, [handled], at('13:40:00'));
  assert.deepEqual(handled.waited, []);
  const steady = { clock: at('13:00:00'), slept: MIN };
  assert.equal(unwatched(steady, [kept], at('13:05:00')), false);
});

test('watcher: job ci wait: the CI watch calls the scan reads, at their own times, are the job\'s ci waits, and active time leaves them out, overlaps once', () => {
  const job = followUp();
  // It watched CI from 10:00 to 10:04, then waited on the owner from 10:05 to 10:10; the poll at 10:10 read the watch.
  polledStatus(job, 'needs-you', at('10:05:00'));
  polledStatus(job, 'running', at('10:10:00'));
  ciWaited(job, [{ from: iso('10:00:00'), to: iso('10:04:00') }]);
  assert.deepEqual(timesOf(job, at('10:10:00')), { active: 1, waits: { owner: 5, limit: 0, unwatched: 0, ci: 4 } });
  // A watch from 10:40 still runs at the read at 10:55; the computer slept from 10:50 to 11:00; the read at 11:05 finds it ended at 11:00.
  ciWaited(job, [{ from: iso('10:00:00'), to: iso('10:04:00') }, { from: iso('10:40:00'), to: iso('10:55:00') }]);
  job.waited!.push({ cause: 'unwatched', from: iso('10:50:00'), to: iso('11:00:00') });
  ciWaited(job, [{ from: iso('10:00:00'), to: iso('10:04:00') }, { from: iso('10:40:00'), to: iso('11:00:00') }]);
  assert.deepEqual(job.waited!.filter((w) => w.cause === 'ci').map((w) => [w.from, w.to]), [[iso('10:00:00'), iso('10:04:00')], [iso('10:40:00'), iso('11:00:00')]]);
  assert.deepEqual(timesOf(job, at('11:05:00')), { active: 36, waits: { owner: 5, limit: 0, unwatched: 10, ci: 24 } });
});

test('watcher: continued waits: a continued run\'s waits carry the limit wait it continued from, and its ci wait counts its own CI watch', () => {
  // It continued at 11:00 after a usage limit from 10:30, in a new worktree; the run before it watched CI from 10:10 to 10:20.
  const job = followUp({ job: 'b', first: 'a', begun: iso('11:00:00'), waited: [{ cause: 'ci', from: iso('10:10:00'), to: iso('10:20:00') }, { cause: 'limit', from: iso('10:30:00'), to: iso('11:00:00') }] });
  ciWaited(job, [{ from: iso('11:22:00'), to: iso('11:30:00') }]);
  assert.deepEqual(timesOf(job, at('12:00:00')), { active: 52, waits: { owner: 0, limit: 30, unwatched: 0, ci: 8 } });
  // At its own usage limit at 12:00 it waits to continue: list shows that wait as it lasts, and its stop at 13:00 keeps it, past its exit at 12:00.
  job.waited!.push({ cause: 'limit', from: iso('12:00:00') });
  assert.deepEqual(timesOf(job, at('12:20:00')).waits.limit, 50);
  job.waited!.at(-1)!.to = iso('13:00:00');
  assert.deepEqual(timesOf(job, at('12:00:00')).waits.limit, 90);
});

test('watcher: a worker that asked a question without a pull request ends with the question outcome, one with a pull request leaves it to the pull request', () => {
  const asked: Parameters<typeof outcomeOf>[1]['result'] = { question: { text: 'Which command prints the data?', options: { A: { label: 'Run export' }, B: { label: 'Run dump' } }, recommended: 'A', why: 'Documented in README.' }, reason: null };
  const onIssue: Pick<Job, 'issue' | 'pr' | 'stopped'> = { issue: 3 };
  assert.equal(outcomeOf(onIssue, { status: 'done', result: asked }), 'question');
  assert.equal(outcomeOf({ pr: 7 }, { status: 'done', result: asked }), null);
  assert.equal(outcomeOf({ ...onIssue, stopped: true }, { status: 'done', result: asked }), 'stopped');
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

test('watcher: a Copilot CLI job records the sessions of its worktree since its start, with tokens unreadable', (t) => {
  const before = process.env['COPILOT_HOME'], home = mkdtempSync(join(tmpdir(), 'copilot-'));
  t.after(() => { if (before === undefined) delete process.env['COPILOT_HOME']; else process.env['COPILOT_HOME'] = before; });
  process.env['COPILOT_HOME'] = home;
  for (const [id, cwd] of [['mine', '/w/job'], ['other', '/w/else']] as const) {
    mkdirSync(join(home, 'session-state', id), { recursive: true });
    writeFileSync(join(home, 'session-state', id, 'events.jsonl'), `${JSON.stringify({ type: 'session.start', data: { context: { cwd } } })}\n`);
  }
  const job = { repo: 'o/r', job: 'j', started, agent: 'copilot' as const, worktree: '/w/job' };
  assert.deepEqual(spent(job), { tokens: 'unreadable', sessions: ['mine'], calls: 'unreadable', ci: null });
  assert.equal(spent({ ...job, started: '2999-01-01T00:00:00.000Z' }).sessions, 'unreadable');
});

test('watcher: a capped run continues: the next run on its pull request takes over its worktree, while it is the newest job there', () => {
  type Run = Pick<Job, 'job' | 'repo' | 'pr' | 'capped' | 'handled' | 'outOfTime'>;
  const unhandled: Run = { job: 'a', repo: 'o/r', pr: 7, capped: { metric: 'minutes', cap: 90 } };
  const capped: Run = { ...unhandled, handled: true };
  assert.equal(cappedRun([capped], 'O/R', 7), capped);
  assert.equal(cappedRun([capped, { job: 'b', repo: 'o/r', pr: 8 }], 'o/r', 7), capped);
  // A later run on the pull request, one not yet handled, one out of time below its cap, or another pull request: none.
  const none: [Run[], number][] = [
    [[capped, { job: 'b', repo: 'o/r', pr: 7, handled: true }], 7],
    [[unhandled], 7],
    [[{ job: 'a', repo: 'o/r', pr: 7, outOfTime: true, handled: true }], 7],
    [[capped], 8],
  ];
  for (const [jobs, pr] of none) assert.equal(cappedRun(jobs, 'o/r', pr), null, JSON.stringify(jobs));
});

// An ended event of a job of kind with its active minutes and outcome.
type Ended = Extract<Event, { event: 'ended' }>;
const endedRun = (kind: Ended['kind'], active: number, over: Partial<Ended> = {}): Ended => ({ event: 'ended', at: '2026-12-01T10:00:00.000Z', repo: 'o/r', issue: 1, pr: null, job: 'j', kind, start: '2026-12-01T09:00:00.000Z', exitAt: null, active, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: null, sessionProvider: 'plain', agent: 'claude', model: null, effort: null, tokens: 'unreadable', sessions: 'unreadable', calls: null, ...over });
const runs = (count: number, kind: Ended['kind'], active: number, over?: Partial<Ended>) => Array.from({ length: count }, () => endedRun(kind, active, over));

test('watcher: time cap history: a kind\'s minutes cap is 1.5 times the 99th percentile of its active time, rounded up, at most 120; below 10 ended jobs 60, 90 for build', () => {
  const minutes = (events: Event[], kind: Ended['kind']) => capsOf(events, kind, ['minutes']).minutes;
  // Start values: 9 ended jobs, an event without active time and ones stopped at a cap, stalled or out of time do not count.
  const left = (['capped', 'stalled', 'timed out', 'limit'] as const).map((outcome) => endedRun('follow-up', 20, { outcome }));
  // As read from a file written before active time was recorded.
  const untimed: Event = JSON.parse(JSON.stringify({ ...endedRun('follow-up', 20), active: undefined }));
  const nine = [...runs(9, 'follow-up', 20), untimed, endedRun('follow-up', 0), ...left, endedRun('follow-up', 20, { overridden: true })];
  assert.equal(minutes(nine, 'follow-up'), 60);
  assert.equal(minutes(runs(9, 'build', 20), 'build'), 90);
  for (const kind of ['conflict', 'fix'] as const) assert.equal(minutes([], kind), 60);
  // A steady history: 1.5 times 20.
  assert.equal(minutes(runs(10, 'follow-up', 20), 'follow-up'), 30);
  // The last 50 with an outlier: the 99th percentile 60.8, times 1.5 is 91.2, rounded up to 100; an older one is out of the 50.
  assert.equal(minutes([endedRun('build', 115), ...runs(49, 'build', 20), endedRun('build', 100)], 'build'), 100);
  // Its ceiling.
  assert.equal(minutes(runs(10, 'build', 100), 'build'), 120);
  assert.deepEqual(capsOf(runs(10, 'build', 20), 'build', []), {});
});

test('watcher: nudge: the poll nudges a worker its status offers it for, which then runs and opens no owner wait; one that asked gets none', async () => {
  const at = { sessionProvider: providerScript, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: minutesAgo(30), agent: 'claude' };
  const nudged = await poll([{ ...at, job: 'p1' }]);
  assert.deepEqual([nudged.calls, nudged.jobs[0]!.waited, nudged.workers], [['status p1', 'nudge p1'], undefined, 1]);
  assert.deepEqual((await poll([{ ...at, job: 'p2', asked: true }])).calls, ['status p2']);
});

test('watcher: time cap stop: a worker past its active minutes stops as capped with its worktree, commit and uncommitted edit kept; one under them runs on; cap x2 doubles them', async () => {
  const under = { job: 'u1', sessionProvider: providerScript, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: minutesAgo(60), agent: 'claude', caps: { minutes: 90 } };
  // 60 active minutes of 90: it runs on, and its use shows.
  const first = await poll([under]);
  assert.deepEqual([first.jobs[0]!.outOfTime, first.jobs[0]!.used!.minutes, first.calls], [undefined, 60, ['status u1']]);
  // 100 minutes since its start, 20 of them waiting for an answer: 80 active minutes, under its 90.
  assert.equal((await poll([{ ...under, started: minutesAgo(100), waited: [{ cause: 'owner', from: minutesAgo(50), to: minutesAgo(30) }] }])).jobs[0]!.outOfTime, undefined);
  // 100 minutes since its start, 20 of them in a CI watch this poll reads first: 80 active minutes, it runs on.
  const cwd = join(root, 'w', 'u2');
  const folder = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 's-u2.jsonl'), [
    { cwd, timestamp: minutesAgo(30), type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'Bash', input: { command: 'gh run watch 7' } }] } },
    { cwd, timestamp: minutesAgo(10), type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'ok' }] } },
  ].map((l) => `${JSON.stringify(l)}\n`).join(''));
  const watched = (await poll([{ ...under, job: 'u2', started: minutesAgo(100) }])).jobs[0]!;
  assert.deepEqual([watched.outOfTime, watched.used!.minutes], [undefined, 80]);
  const { path, head } = worktree('c1');
  const { jobs, calls } = await poll([{ ...under, job: 'c1', started: minutesAgo(91) }]);
  assert.deepEqual([jobs[0]!.capped, jobs[0]!.handled, calls.filter((c) => !c.startsWith('status'))], [{ metric: 'minutes', cap: 90 }, true, ['stop c1']]);
  // It did not finish, so a draft for an objection stays one (merge/objection.mts).
  assert.ok(jobs[0]!.cut);
  const [event] = endedOf('c1');
  assert.deepEqual([event.outcome, event.reason], ['capped', { class: 'cap', text: 'stopped after its usage cap of 90 active minutes' }]);
  // Nothing removed its worktree: the commit and the uncommitted edit are there.
  const git = (...a: string[]) => spawnSync('git', ['-C', path, ...a], { encoding: 'utf8' }).stdout.trim();
  assert.deepEqual([git('rev-parse', 'HEAD'), readFileSync(join(path, 'work.txt'), 'utf8')], [head, 'committed\nuncommitted\n']);
  assert.equal(script('cap', 'o/r#7', 'x2').json.metrics.minutes.cap, 180);
});

test('watcher: last output: a running Claude Code worker of the plain provider has the time of its last transcript write, not of its empty output file; one from before its launch or of another worktree is none, as is one beside a status not read or before the first poll of a restarted watcher', async (t) => {
  // The transcripts are looked for beside the home folder's too, which must exist.
  mkdirSync(join(root, 'home'));
  // A watcher of this process that started and ended its last poll then.
  const watching = (started: string, polled: string) => {
    writeFileSync(join(dir, 'watcher.json'), JSON.stringify({ pid: process.pid, started: startTime(process.pid), at: started }));
    writeFileSync(join(dir, 'poll.json'), JSON.stringify({ at: polled }));
  };
  watching(minutesAgo(60), minutesAgo(0));
  t.after(() => { for (const path of [join(root, 'home'), join(dir, 'watcher.json'), join(dir, 'poll.json')]) rmSync(path, { recursive: true }); });
  const written = async (minutes: number, folderOf = (cwd: string) => cwd) => {
    const id = randomUUID();
    const folder = join(root, 'state', 'cedarloom', 'session', 'plain', id), cwd = join(root, 'w', id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'job.json'), JSON.stringify({ job: id, pid: process.pid, started: startTime(process.pid), repo: root, worktree: cwd, gitDir: root, branch: 'feat/7-x', agent: 'claude', sandbox: 'none' }));
    writeFileSync(join(folder, 'output.jsonl'), '');
    const transcripts = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(transcripts, { recursive: true });
    const file = join(transcripts, 's.jsonl'), at = new Date(minutesAgo(minutes));
    // Whole seconds: utimesSync takes seconds as a floating number, which can lose a millisecond.
    at.setMilliseconds(0);
    writeFileSync(file, `${JSON.stringify({ type: 'user', cwd: folderOf(cwd) })}\n`);
    utimesSync(file, at, at);
    await poll([{ job: id, sessionProvider: 'plain', repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', launched: minutesAgo(50), started: minutesAgo(30), agent: 'claude' }]);
    return [script('list').json[0].status, script('list').json[0].lastOutput, at.toISOString()];
  };
  const [status, last, at] = await written(40);
  assert.deepEqual([status, last], ['running', at]);
  assert.deepEqual((await written(55)).slice(0, 2), ['running', null]);
  // Another worktree whose path gives the same transcript folder.
  assert.deepEqual((await written(40, (cwd) => cwd.replaceAll('-', '_'))).slice(0, 2), ['running', null]);
  // The watcher started again and has ended no poll yet.
  await written(40);
  watching(minutesAgo(1), minutesAgo(2));
  assert.deepEqual([script('list').json[0].status, script('list').json[0].lastOutput], ['running', null]);
  watching(minutesAgo(60), minutesAgo(0));
  // Its status cannot be read: the time an earlier poll read goes.
  await written(40);
  const [job] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')) as Job[];
  assert.ok(job?.lastOutput);
  writeFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', job.job, 'job.json'), '{');
  await poll();
  assert.deepEqual([script('list').json[0].status, script('list').json[0].lastOutput], ['running', null]);
});

// The folder of an ended srt job of the plain provider: its sweep fails where the job's home folder is missing, and has nothing to end without srt.json.
function unswept(id: string) {
  const folder = join(root, 'state', 'cedarloom', 'session', 'plain', id);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'job.json'), JSON.stringify({ job: id, pid: 99_999_999, started: 'ended', repo: root, worktree: worktree(id).path, gitDir: root, branch: 'feat/3-x', agent: 'claude', sandbox: 'srt' }));
  writeFileSync(join(folder, 'srt.json'), '{}');
  return folder;
}
test('watcher: a worker whose processes may still run keeps its job and slot past its time limit, and ends once they are gone', { skip: process.platform !== 'darwin' && 'srt ends them itself on Linux' }, async () => {
  const id = randomUUID(), folder = unswept(id);
  const held = await poll([{ job: id, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/8-x', pr: 8, followUp: true, started: minutesAgo(91), agent: 'claude', sandbox: 'srt', caps: { minutes: 90 } }]);
  assert.deepEqual([held.jobs[0]!.handled, held.workers, held.jobs[0]!.capped, endedOf(id)], [undefined, 1, { metric: 'minutes', cap: 90 }, []]);
  // A status that fails another way confirms nothing.
  const record = readFileSync(join(folder, 'job.json'));
  writeFileSync(join(folder, 'job.json'), '{');
  const unread = await poll();
  assert.deepEqual([unread.jobs[0]!.handled, unread.workers], [undefined, 1]);
  writeFileSync(join(folder, 'job.json'), record);
  rmSync(join(folder, 'srt.json'));
  assert.equal((await poll()).jobs[0]!.handled, true);
  assert.deepEqual(endedOf(id).map((e) => e.outcome), ['capped']);
});

// A codex follow-up on pull request #7 in the worktree <root>/w/<id>, started minutes ago, that stalls after 30 active minutes without progress.
const idle = (id: string, minutes: number, over: object = {}) => ({ job: id, sessionProvider: providerScript, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: minutesAgo(minutes), agent: 'codex', stall: 30, worktree: join(root, 'w', id), ...over });

test('watcher: stall no progress: 30 active minutes without a new HEAD or a change in git status stop a worker as stalled with its work kept; progress, a wait and progress off do not', async () => {
  const { path } = worktree('s1');
  const git = (...a: string[]) => spawnSync('git', ['-C', path, ...a], { encoding: 'utf8' }).stdout.trim();
  // 20 minutes in, the first read records what it reads, which is no progress yet.
  const first = (await poll([idle('s1', 20)])).jobs[0]!;
  assert.deepEqual([first.outOfTime, first.lastProgress, typeof first.state], [undefined, undefined, 'string']);
  // A newer write of a file git status already lists is progress: its 40 minutes without one so far are its longest gap.
  const later = (Date.now() + 60_000) / 1000;
  utimesSync(join(path, 'work.txt'), later, later);
  const edited = (await poll([idle('s1', 40, { state: first.state })])).jobs[0]!;
  assert.deepEqual([edited.outOfTime, edited.state === first.state, edited.maxGap, typeof edited.lastProgress], [undefined, false, 40, 'string']);
  assert.equal(script('list').json[0].lastProgress, edited.lastProgress);
  // A new HEAD alone is progress.
  git('commit', '-q', '--allow-empty', '-m', 'more');
  const committed = (await poll([idle('s1', 40, { state: edited.state })])).jobs[0]!;
  assert.deepEqual([committed.outOfTime, committed.state === edited.state], [undefined, false]);
  // 40 active minutes since its start without progress: stopped as stalled, its commits and uncommitted edit kept.
  const head = git('rev-parse', 'HEAD');
  const { jobs, calls } = await poll([idle('s1', 40, { state: committed.state })]);
  assert.deepEqual([jobs[0]!.stalled, jobs[0]!.handled, calls.filter((c) => !c.startsWith('status'))], [true, true, ['stop s1']]);
  const event = endedOf('s1').at(-1);
  assert.deepEqual([event.outcome, event.reason, event.maxGap], ['stalled', { class: 'out of time', text: 'stopped after 30 active minutes without progress' }, 40]);
  assert.deepEqual([git('rev-parse', 'HEAD'), git('log', '-1', '--format=%s'), readFileSync(join(path, 'work.txt'), 'utf8')], [head, 'more', 'committed\nuncommitted\n']);
  // 40 minutes since its last progress, 15 of them waiting for an answer; one that waits now: none stalls.
  const waits = await poll([
    idle('s1', 50, { state: committed.state, lastProgress: minutesAgo(40), waited: [{ cause: 'owner', from: minutesAgo(30), to: minutesAgo(15) }] }),
    idle('q5', 60, { state: committed.state, worktree: path, waited: [{ cause: 'owner', from: minutesAgo(50) }] }),
  ]);
  assert.deepEqual(waits.jobs.map((j) => j.outOfTime), [undefined, undefined]);
  // With progress off in caps, it runs on.
  config({ caps: { progress: false } });
  try {
    assert.equal((await poll([idle('s1', 40, { state: committed.state })])).jobs[0]!.outOfTime, undefined);
  } finally { config(); }
});

test('watcher: stall no progress in a checkout with a submodule: a newer file time is progress, and without one it stalls; git status never runs there', async () => {
  const { path } = worktree('s2');
  const git = (...a: string[]) => spawnSync('git', ['-C', path, ...a], { encoding: 'utf8' });
  // A gitlink in the index, as a submodule leaves: hookFreeGit refuses git status here.
  git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD').stdout.trim()},sub`);
  const first = (await poll([idle('s2', 20)])).jobs[0]!;
  assert.equal(typeof first.state, 'string');
  const later = (Date.now() + 60_000) / 1000;
  mkdirSync(join(path, 'src'));
  writeFileSync(join(path, 'src', 'new.txt'), 'x\n');
  utimesSync(join(path, 'src', 'new.txt'), later, later);
  const edited = (await poll([idle('s2', 40, { state: first.state })])).jobs[0]!;
  assert.deepEqual([edited.outOfTime, edited.state === first.state, typeof edited.lastProgress], [undefined, false, 'string']);
  // A file in a dependency folder is no progress.
  mkdirSync(join(path, 'node_modules'));
  writeFileSync(join(path, 'node_modules', 'dep.js'), 'x\n');
  utimesSync(join(path, 'node_modules', 'dep.js'), later + 60, later + 60);
  const { jobs } = await poll([idle('s2', 40, { state: edited.state })]);
  assert.deepEqual([jobs[0]!.stalled, jobs[0]!.handled], [true, true]);
});

test('watcher: stall no progress where hookFreeGit refuses the worktree: its files\' change times stand in, and without a newer one it stalls', async () => {
  const { path } = worktree('s3');
  // A config key that runs a command, which a worker can set: hookFreeGit refuses every git call here.
  spawnSync('git', ['-C', path, 'config', 'core.pager', 'cat']);
  const first = (await poll([idle('s3', 20)])).jobs[0]!;
  assert.equal(typeof first.state, 'string');
  const later = (Date.now() + 60_000) / 1000;
  writeFileSync(join(path, 'new.txt'), 'x\n');
  utimesSync(join(path, 'new.txt'), later, later);
  const edited = (await poll([idle('s3', 40, { state: first.state })])).jobs[0]!;
  assert.deepEqual([edited.outOfTime, edited.state === first.state], [undefined, false]);
  const { jobs } = await poll([idle('s3', 40, { state: edited.state })]);
  assert.deepEqual([jobs[0]!.stalled, jobs[0]!.handled], [true, true]);
});

test('watcher: stall history: a kind\'s stall minutes are 1.5 times the 99th percentile of its ended jobs\' maxGap, rounded up, at least 30; 60 below 10 of them, stalled ones left out', () => {
  const gaps = (count: number, kind: Ended['kind'], maxGap: number, over: Partial<Ended> = {}) => runs(count, kind, 20, { maxGap, ...over });
  // 9 jobs with a maxGap: a stalled one and one without maxGap do not count.
  assert.equal(stallOf([...gaps(9, 'build', 10), ...gaps(1, 'build', 10, { outcome: 'stalled' }), endedRun('build', 20)], 'build'), 60);
  // A steady history: 1.5 times 10 is 15, raised to 30.
  assert.equal(stallOf(gaps(10, 'fix', 10), 'fix'), 30);
  // 1.5 times 30 is 45, rounded up to 50; another kind's jobs do not count.
  assert.equal(stallOf([...gaps(10, 'follow-up', 30), ...gaps(10, 'build', 100)], 'follow-up'), 50);
  // The last 50 with an outlier: the 99th percentile 60.8, times 1.5 is 91.2, rounded up to 100; an older one is out of the 50.
  assert.equal(stallOf([...gaps(1, 'build', 115), ...gaps(49, 'build', 20), ...gaps(1, 'build', 100)], 'build'), 100);
});


// A follow-up on pull request #7 that asked its question hours ago and waits for the answer since, its run started a day before.
const asking = (id: string, hours: number, over: object = {}) => ({ job: id, sessionProvider: providerScript, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: hoursAgo(48), agent: 'claude', asked: true, waited: [{ cause: 'owner', from: hoursAgo(hours) }], ...over });
// A follow-up that stopped at the claude usage limit hours ago and waits to continue on claude, which waits for its reset.
const claude = { build: { candidates: [{ agent: 'claude', model: 'opus' }] } };
const limited = (id: string, hours: number) => ({ job: id, sessionProvider: providerScript, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: hoursAgo(hours + 1), agent: 'claude', role: claude, limited: true, outcome: true, waited: [{ cause: 'limit', from: hoursAgo(hours) }] });
const resetLater = () => writeFileSync(join(dir, 'limits.json'), JSON.stringify({ claude: '2099-12-03T14:00:00.000Z' }));

test('watcher: wait limit: past 24 hours of owner or limit waits a job is set aside, its session stopped, its worktree kept and its slots freed; unwatched time does not count, and with waits off it is not', async () => {
  resetLater();
  // 23 hours of waiting for an answer: it keeps its slot.
  const under = await poll([asking('q1', 23)]);
  assert.deepEqual([under.jobs[0]!.waitedOut, under.calls, under.workers], [undefined, ['status q1'], 1]);
  // 30 hours, 10 of them while no watcher ran: 20 count.
  assert.equal((await poll([asking('q1', 30, { waited: [{ cause: 'owner', from: hoursAgo(30) }, { cause: 'unwatched', from: hoursAgo(20), to: hoursAgo(10) }] })])).jobs[0]!.waitedOut, undefined);
  // 25 hours: its session stops, it frees its slot and stays in jobs.json, its ended event marks it and has no worker outcome.
  const { path, head } = worktree('q2');
  const out = await poll([asking('q2', 25)]);
  assert.deepEqual([out.jobs[0]!.waitedOut, out.jobs[0]!.handled, out.calls, out.workers], [true, undefined, ['status q2', 'stop q2'], 0]);
  const [event] = endedOf('q2');
  assert.deepEqual([event.waitedOut, event.outcome, event.waits.owner], [true, null, 25 * 60]);
  const git = (...a: string[]) => spawnSync('git', ['-C', path, ...a], { encoding: 'utf8' }).stdout.trim();
  assert.deepEqual([git('rev-parse', 'HEAD'), readFileSync(join(path, 'work.txt'), 'utf8')], [head, 'committed\nuncommitted\n']);
  // The next poll leaves it set aside: no status read, no slot.
  assert.deepEqual([(await poll()).calls, (await poll()).workers], [[], 0]);
  assert.equal(script('list').json[0].status, 'waited out');
  // A job that waits to continue after its usage limit: no session to stop, its slot freed.
  const left = await poll([limited('l1', 25)]);
  assert.deepEqual([left.jobs[0]!.waitedOut, left.calls, left.workers], [true, [], 0]);
  assert.deepEqual([(await poll([limited('l1', 23)])).jobs[0]!.waitedOut, (await poll([limited('l1', 23)])).workers], [undefined, 1]);
  // With waits off, neither is set aside.
  config({ caps: { waits: false } });
  try {
    const off = await poll([asking('q3', 25), { ...limited('l3', 25), pr: 8, branch: 'feat/8-x' }]);
    assert.deepEqual([off.jobs.map((j) => j.waitedOut), off.workers], [[undefined, undefined], 2]);
  } finally { config(); }
});

test('watcher: a job no flow run or pull request holds is stopped and ends as failed with the reason, never continued', async () => {
  writeFileSync(join(dir, 'limits.json'), '{}');
  const loose = { sessionProvider: providerScript, repo: 'o/r', branch: 'feat/9-x', issue: 9, started: hoursAgo(1), agent: 'claude', role: claude };
  const { jobs, calls, workers } = await poll([{ ...loose, job: 'b1' }, { ...loose, job: 'b2', limited: true, outcome: true, waited: [{ cause: 'limit', from: hoursAgo(1) }] }]);
  assert.deepEqual([jobs.map((j) => j.handled), calls, workers], [[true, true], ['stop b1', 'stop b2'], 0]);
  for (const id of ['b1', 'b2']) {
    const event = endedOf(id).at(-1);
    assert.deepEqual([event.outcome, event.reason.text], ['failed', 'no flow run or pull request holds it']);
  }
});

test('watcher: waited out continues: a set-aside job continues in its worktree through continue once its wait ends, and a reply continues a set-aside follow-up', async () => {
  resetLater();
  const { path, head } = worktree('l2');
  assert.equal((await poll([limited('l2', 25)])).jobs[0]!.waitedOut, true);
  // Its agent's reset came: the next poll continues it on claude, where its worktree moves to the new run.
  writeFileSync(join(dir, 'limits.json'), '{}');
  const { jobs, calls } = await poll();
  assert.deepEqual(calls, ['continue l2 --agent claude --permission-mode bypassPermissions --model opus']);
  const [next] = jobs;
  assert.deepEqual([next!.job, next!.first, next!.waitedOut, next!.limited, next!.worktree, next!.waited!.every((w) => w.to !== undefined)], ['n-l2', 'l2', undefined, undefined, path, true]);
  const git = (...a: string[]) => spawnSync('git', ['-C', path, ...a], { encoding: 'utf8' }).stdout.trim();
  assert.deepEqual([git('rev-parse', 'HEAD'), readFileSync(join(path, 'work.txt'), 'utf8')], [head, 'committed\nuncommitted\n']);
  // A follow-up set aside while it waited for an answer: the follow-up a reply starts continues in its worktree.
  // One whose continue fails ends as a failed worker on the next poll, its worktree kept.
  const failing = worktree('x1');
  writeFileSync(join(dir, 'limits.json'), '{}');
  assert.deepEqual((await poll([limited('x1', 25)])).jobs.map((j) => [j.waitedOut, j.stuck]), [[true, true]]);
  const after = await poll();
  assert.deepEqual([after.jobs[0]!.handled, after.calls[0], endedOf('x1').at(-1).outcome], [true, 'status x1', 'failed']);
  assert.equal(readFileSync(join(failing.path, 'work.txt'), 'utf8'), 'committed\nuncommitted\n');
  const aside: ReturnType<typeof asking> & { waitedOut: true } = { ...asking('q4', 25), waitedOut: true };
  assert.equal(cappedRun([aside], 'o/r', 7), aside);
  assert.equal(cappedRun([aside, { job: 'b', repo: 'o/r', pr: 7, handled: true }], 'o/r', 7), null);
});

test('watcher: a worker at its usage limit whose processes may still run waits to continue instead of ending', { skip: process.platform !== 'darwin' && 'srt ends them itself on Linux' }, async () => {
  const id = randomUUID();
  unswept(id);
  writeFileSync(join(dir, 'limits.json'), '{}');
  const [job] = (await poll([{ ...limited(id, 1), sessionProvider: 'plain', sandbox: 'srt' }])).jobs;
  assert.deepEqual([job!.job, job!.limited, job!.stuck], [id, true, undefined]);
});
