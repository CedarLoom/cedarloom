import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-limit-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// A home that does not exist: the host check cannot read the machine or any host's usage and allows 2.
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data') });
// gh logs each call and lists pull request #7 as open; no repository is watched, so a comment or label would show here.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
writeFileSync(calls, '');
writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${calls}'\necho '[{"number":7,"headRefName":"feat/7-x","isCrossRepository":false}]'\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
// A session provider: the old job stopped at the claude usage limit, which resets at 14:00; continue starts the new job.
const provider = join(root, 'provider.mjs');
const runs = join(root, 'provider.log');
writeFileSync(provider, `import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(runs)}, args.join(' ') + '\\n');
const [cmd, id] = args;
console.log(JSON.stringify(cmd === 'continue' ? { job: 'new', worktree: '/w/new', branch: 'feat/7-x' }
  : cmd === 'status' && id === 'old' ? { job: id, status: 'failed', worktree: '/w/old', branch: 'feat/7-x', result: null, reason: 'the worker stopped at the claude usage limit', limit: { host: 'claude', resetsAt: '2099-12-03T14:00:00.000Z' } }
  : cmd === 'status' ? { job: id, status: 'running', result: null } : { job: id, stopped: false, reason: 'the worker is not running' }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, workerPermissionMode: 'bypassPermissions', watch: { repos: {} } }));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), refused: new Set(), machine: { incident: null } });
const { cycle } = await import('../watcher/cedarloom.mts');

test('watcher usage limit: a follow-up that stopped at the claude limit pauses claude until its 14:00 reset and continues on the antigravity candidate, with no comment, label or count', () => {
  const role = { build: { candidates: [{ host: 'claude', model: 'opus' }, { host: 'antigravity', model: 'gemini-3-pro-high' }] } };
  const started = new Date().toISOString();
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, host: 'claude', role }]));
  const log = console.log;
  console.log = () => {};
  const before = Date.now();
  try { cycle(memory()); } finally { console.log = log; }
  const after = Date.now();

  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'limits.json'), 'utf8')), { claude: '2099-12-03T14:00:00.000Z' });
  assert.ok(readFileSync(runs, 'utf8').split('\n').includes('continue old --host antigravity --permission-mode bypassPermissions --model gemini-3-pro-high'));
  const [job, ...more] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  // The new run names the CedarLoom version of the watcher that started it.
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const { begun, waited, ...rest } = job;
  assert.deepEqual([rest, more], [{ job: 'new', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, host: 'antigravity', model: 'gemini-3-pro-high', role, first: 'old', worktree: '/w/new', version }, []]);
  // Its limit wait began and ended in this poll, at its continue, where the new run's time starts.
  const during = (time) => Date.parse(time) >= before && Date.parse(time) <= after;
  assert.deepEqual(waited.map((w) => [w.cause, during(w.from), during(w.to)]), [['limit', true, true]]);
  assert.ok(during(begun), begun);
  const [{ at, tokens, sessions, ...event }] = readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(event, { event: 'ended', repo: 'o/r', issue: null, pr: 7, job: 'old', kind: 'follow-up', start: started, exitAt: null, active: 0, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: 'limit', sessionProvider: 'other', host: 'claude', model: null, effort: null, calls: 'unreadable' });
  // Besides the read of the cl:uncapped label, no call to GitHub.
  assert.deepEqual(readFileSync(calls, 'utf8').split('\n').filter((c) => c && !c.includes('issueOrPullRequest')), ['pr list -R o/r --state open --limit 200 --json number,headRefName,isCrossRepository']);
});

test('watcher usage limit: a worker that `cedarloom stop` found ended at its limit ends as stopped and does not continue', () => {
  writeFileSync(runs, '');
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: new Date().toISOString(), host: 'claude', ended: true }]));
  const log = console.log;
  console.log = () => {};
  try { cycle(memory()); } finally { console.log = log; }

  assert.ok(!readFileSync(runs, 'utf8').includes('continue'));
  const [job] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  assert.deepEqual([job.job, job.stopped, job.limited], ['old', true, undefined]);
});

// A Claude reading: the signed-in account at 60% of its weekly line of 100, so 40% weekly room, whose 7-day window resets in hours.
const HOUR = 3_600_000;
const reading = (now, hours) => ({ state: 'on', hosts: [{ host: 'claude', reader: 'cswap', state: 'read', accounts: [{ host: 'claude', id: '1', active: true, disabled: false, status: 'ok', age: 0, five: { pct: 0, resetsAt: now + HOUR }, seven: { pct: 60, resetsAt: now + hours * HOUR }, models: {} }] }] });
const lines = { fiveHour: 90, weekly: 100 };
const rate = { b5: 1, b7: 1 };

test('watcher leftover: bench on expiring room: 40% weekly room 6 hours before its reset queues one bench run, 3 days before it none', async () => {
  const { keptOf, leftover, nextRun } = await import('../watcher/leftover.mts');
  const now = Date.parse('2099-12-01T08:00:00.000Z');
  const kept = keptOf({});
  // Two build workers at 1 point per worker-hour could use 12 of the 40 points in 6 hours, 144 in 3 days.
  const soon = leftover(reading(now, 6), 'claude', rate, 2, lines, now);
  const suites = [{ name: 'default', runs: 1 }];
  assert.deepEqual(nextRun(kept, { left: soon, suites }, []), { kind: 'bench', suite: 'default', model: null, hours: 1.5 });
  assert.equal(nextRun({ ...kept, used: { bench: now + 6 * HOUR } }, { left: soon, suites }, []), null);
  assert.equal(nextRun(kept, { left: leftover(reading(now, 72), 'claude', rate, 2, lines, now), suites }, []), null);
});

test('watcher leftover: bench on new model: a Claude row models.json gains queues one bench run for that model', async () => {
  const { claudeModels, keptOf, leftover, nextRun, withModels } = await import('../watcher/leftover.mts');
  const now = Date.parse('2099-12-01T08:00:00.000Z');
  const grades = (rows) => ({ grades: { claude: rows, codex: { frontier: { model: 'gpt-6.2-sol' } } } });
  const before = grades({ frontier: { model: 'opus' }, standard: { model: 'sonnet' }, fast: { model: 'haiku' } });
  const first = withModels(keptOf({}), claudeModels(before), true);
  assert.deepEqual(first, { seen: ['opus', 'sonnet', 'haiku'], pending: [], used: { judge: {} }, suites: {} });
  const added = withModels(first, claudeModels(grades({ frontier: { model: 'opus' }, next: { model: 'fable' }, standard: { model: 'sonnet' }, fast: { model: 'haiku' } })), true);
  assert.deepEqual(added.pending, ['fable']);
  assert.deepEqual(nextRun(added, { left: leftover(reading(now, 6), 'claude', rate, 2, lines, now), suites: [{ name: 'default', runs: 1 }] }, []), { kind: 'bench', suite: 'default', model: 'fable', hours: 1.5 });
});

test('watcher leftover: leftover suites in turn: with two suites, two windows run each once, the older first; a suite never run goes first', async () => {
  const { begun, keptOf, leftover, nextRun } = await import('../watcher/leftover.mts');
  const now = Date.parse('2099-12-01T08:00:00.000Z'), week = 7 * 24 * HOUR;
  const suites = [{ name: 'web', runs: 1 }, { name: 'api', runs: 1 }];
  let kept = keptOf({ suites: { web: now - 2 * week, api: now - 3 * week } });
  const ran = [];
  for (const at of [now, now + week]) {
    const left = leftover(reading(at, 6), 'claude', rate, 2, lines, at);
    const next = nextRun(kept, { left, suites }, []);
    ran.push(next.suite);
    kept = begun(kept, next, left.resetsAt, at);
    assert.equal(nextRun(kept, { left, suites }, []), null);
  }
  assert.deepEqual(ran, ['api', 'web']);
  assert.deepEqual(kept, { seen: null, pending: [], used: { bench: now + week + 6 * HOUR, judge: {} }, suites: { web: now + week, api: now } });
  const later = now + 2 * week;
  const room = leftover(reading(later, 6), 'claude', rate, 2, lines, later);
  assert.equal(nextRun(kept, { left: room, suites: [...suites, { name: 'docs', runs: 1 }] }, []).suite, 'docs');
  // 6 hours before the reset hold 4 runs of 1.5 hours: a suite of 5 never run is skipped, so it holds no other suite.
  assert.equal(nextRun(kept, { left: room, suites: [{ name: 'big', runs: 5 }, ...suites] }, []).suite, 'api');
});

test('watcher leftover: a scoring batch per judge host: each host with room gets one batch in its window, the first in the list first', async () => {
  const { begun, keptOf, leftover, nextRun } = await import('../watcher/leftover.mts');
  const now = Date.parse('2099-12-01T08:00:00.000Z');
  const room = leftover(reading(now, 6), 'claude', rate, 2, lines, now);
  const judges = [{ host: 'claude', left: room }, { host: 'codex', left: { ...room, resetsAt: now + 30 * HOUR } }];
  let kept = keptOf({ used: { judge: { claude: now + 6 * HOUR } } });
  const next = nextRun(kept, null, judges);
  assert.deepEqual(next, { kind: 'judge', host: 'codex', hours: 1 });
  kept = begun(kept, next, now + 30 * HOUR, now);
  assert.deepEqual(kept.used, { judge: { claude: now + 6 * HOUR, codex: now + 30 * HOUR } });
  assert.equal(nextRun(kept, null, judges), null);
});

test('watcher leftover: leftover run stops at its reset: with no watcher running, its process group, a grandchild too, ends at the reset and the log ends with its exit status', async () => {
  // The script starts a grandchild that runs on, names it and runs on itself.
  const script = join(root, 'leftover-script.mjs'), out = join(root, 'leftover-run.log');
  writeFileSync(script, `import { spawn } from 'node:child_process';
console.log('grandchild ' + spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid);
setInterval(() => {}, 1000);
`);
  const until = Date.now() + 5000;
  // Read back through the same descriptor, never by path again.
  const fd = openSync(out, 'w+');
  const run = spawn(process.execPath, [fileURLToPath(new URL('../watcher/leftover-run.mts', import.meta.url)), String(until), script], { detached: true, stdio: ['ignore', fd, fd] });
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 300 && alive(-run.pid); i++) await new Promise((done) => setTimeout(done, 100));
  assert.ok(Date.now() >= until);
  assert.equal(alive(-run.pid), false);
  const text = Buffer.alloc(fstatSync(fd).size);
  readSync(fd, text, 0, text.length, 0);
  closeSync(fd);
  const [first, ...rest] = text.toString('utf8').trim().split('\n');
  assert.equal(alive(Number(first.split(' ')[1])), false);
  assert.deepEqual(rest, ['leftover run exit 1']);
});
