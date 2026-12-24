import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Usage } from '@cedarloom/config/account-usage';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { gone } from '../../shared/test/leftovers.mts';
import { memory } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-limit-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// A home that does not exist: the host check cannot read the machine or any agent's usage and allows 2.
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data') });
// gh lists pull request #7 as open and gives a green default branch without a cedarloom.json; no repository is watched.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}'; exit ;; esac\necho '[{"number":7,"headRefName":"feat/7-x","isCrossRepository":false}]'\n`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
// A session provider: the old job stopped at the claude usage limit, which resets at 14:00; continue starts the new job.
const runs = join(root, 'provider.log');
const provider = installSessionProvider(`import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
appendFileSync(${JSON.stringify(runs)}, args.join(' ') + '\\n');
const [cmd, id] = args;
console.log(JSON.stringify(cmd === 'continue' ? { job: 'new', worktree: '/w/new', branch: 'feat/7-x' }
  : cmd === 'status' && id === 'old' ? { job: id, status: 'failed', worktree: '/w/old', branch: 'feat/7-x', result: null, reason: 'the worker stopped at the claude usage limit', limit: { agent: 'claude', resetsAt: '2099-12-03T14:00:00.000Z' } }
  : cmd === 'status' ? { job: id, status: 'running', result: null } : { job: id, stopped: false, reason: 'the worker is not running' }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, workerPermissionMode: 'bypassPermissions', watch: { repos: {} } }));
const { cycle } = await import('../src/poll/cycle.mts');

test('watcher usage limit: a follow-up that stopped at the claude limit pauses claude until its 14:00 reset and continues on the antigravity candidate', () => {
  const role = { build: { candidates: [{ agent: 'claude', model: 'opus' }, { agent: 'antigravity', model: 'gemini-3-pro-high' }] } };
  const started = new Date().toISOString();
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, agent: 'claude', role }]));
  const log = console.log;
  console.log = () => {};
  const before = Date.now();
  try { cycle(memory()); } finally { console.log = log; }
  const after = Date.now();

  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'limits.json'), 'utf8')), { claude: '2099-12-03T14:00:00.000Z' });
  assert.ok(readFileSync(runs, 'utf8').split('\n').includes('continue old --agent antigravity --permission-mode bypassPermissions --model gemini-3-pro-high'));
  const [job, ...more] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  // The new run names the CedarLoom version of the watcher that started it.
  const { version } = JSON.parse(readFileSync(new URL('../../../plugins/cedarloom/package.json', import.meta.url), 'utf8'));
  const { begun, waited, ...rest } = job;
  assert.deepEqual([rest, more], [{ job: 'new', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, agent: 'antigravity', model: 'gemini-3-pro-high', role, first: 'old', sandbox: 'none', worktree: '/w/new', version }, []]);
  // Its limit wait began and ended in this poll, at its continue, where the new run's time starts.
  const during = (time: string) => Date.parse(time) >= before && Date.parse(time) <= after;
  assert.deepEqual(waited.map((w: { cause: string; from: string; to: string }) => [w.cause, during(w.from), during(w.to)]), [['limit', true, true]]);
  assert.ok(during(begun), begun);
  const [{ at: _at, tokens: _tokens, sessions: _sessions, ...event }] = readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(event, { event: 'ended', repo: 'o/r', issue: null, pr: 7, job: 'old', kind: 'follow-up', start: started, exitAt: null, active: 0, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: 'limit', sessionProvider: provider, agent: 'claude', model: null, effort: null, calls: 'unreadable' });
});

test('watcher usage limit: a worker that `cedarloom stop` found ended at its limit ends as stopped and does not continue', () => {
  writeFileSync(runs, '');
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: new Date().toISOString(), agent: 'claude', ended: true }]));
  const log = console.log;
  console.log = () => {};
  try { cycle(memory()); } finally { console.log = log; }

  assert.ok(!readFileSync(runs, 'utf8').includes('continue'));
  const [job] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  assert.deepEqual([job.job, job.stopped, job.limited], ['old', true, undefined]);
});

// A Claude reading: the signed-in account at 60% of its weekly line of 100, so 40% weekly room, whose 7-day window resets in hours.
const HOUR = 3_600_000;
const reading = (now: number, hours: number): Usage => ({ state: 'on', agents: [{ agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [{ agent: 'claude', id: '1', active: true, disabled: false, status: 'ok', age: 0, five: { pct: 0, resetsAt: now + HOUR }, seven: { pct: 60, resetsAt: now + hours * HOUR }, models: {} }] }] });
const lines = { fiveHour: 90, weekly: 100 };
const rate = { b5: 1, b7: 1 };
test('watcher leftover: scoring on expiring room: 40% weekly room 6 hours before its reset queues one batch, 3 days before it none', async () => {
  const { keptOf, leftover, nextRun } = await import('../src/leftover.mts');
  const now = Date.parse('2099-12-01T08:00:00.000Z');
  // Two build workers at 1 point per worker-hour could use 12 of the 40 points in 6 hours, 144 in 3 days.
  const at = (hours: number) => [{ agent: 'claude' as const, left: leftover(reading(now, hours), 'claude', rate, 2, lines, now) }];
  assert.deepEqual(nextRun(keptOf({}), at(6)), { agent: 'claude', hours: 1, until: now + 6 * HOUR });
  assert.equal(nextRun(keptOf({}), at(72)), null);
});

test('watcher leftover: a scoring batch per judge agent: each agent with room gets one batch in its window, the first in the list first', async () => {
  const { begun, keptOf, leftover, nextRun } = await import('../src/leftover.mts');
  const now = Date.parse('2099-12-01T08:00:00.000Z');
  const room = leftover(reading(now, 6), 'claude', rate, 2, lines, now)!;
  const judges: Parameters<typeof nextRun>[1] = [{ agent: 'claude', left: room }, { agent: 'codex', left: { ...room, resetsAt: now + 30 * HOUR } }];
  let kept = keptOf({ used: { judge: { claude: now + 6 * HOUR } } });
  const next = nextRun(kept, judges)!;
  assert.deepEqual(next, { agent: 'codex', hours: 1, until: now + 30 * HOUR });
  kept = begun(kept, next.agent, now + 30 * HOUR);
  assert.deepEqual(kept.used, { judge: { claude: now + 6 * HOUR, codex: now + 30 * HOUR } });
  assert.equal(nextRun(kept, judges), null);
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
  const run = spawn(process.execPath, [fileURLToPath(new URL('../src/leftover-run.mts', import.meta.url)), String(until), script], { detached: true, stdio: ['ignore', fd, fd] });
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 300 && alive(-run.pid!); i++) await new Promise((done) => setTimeout(done, 100));
  assert.ok(Date.now() >= until);
  assert.equal(alive(-run.pid!), false);
  const text = Buffer.alloc(fstatSync(fd).size);
  readSync(fd, text, 0, text.length, 0);
  closeSync(fd);
  const [first, ...rest] = text.toString('utf8').trim().split('\n');
  assert.ok(await gone(Number(first!.split(' ')[1])), 'the grandchild still runs');
  assert.deepEqual(rest, ['leftover run exit 1']);
});
