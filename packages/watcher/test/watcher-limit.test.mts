import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startTime } from '../../shared/src/lock.mts';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { gone } from '../../shared/test/leftovers.mts';
import { memory, pollOf } from './poll-memory.mts';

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
writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in "label list"*) echo '[]' ;; *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}'; exit ;; esac\necho '[{"number":7,"headRefName":"feat/7-x","isCrossRepository":false}]'\n`, { mode: 0o755 });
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
const { scopeHeld, scopesNow } = await import('../src/starts.mts');

test('watcher usage limit: a follow-up that stopped at the claude limit pauses claude until its 14:00 reset and continues on the antigravity candidate', async () => {
  const role = { build: { candidates: [{ agent: 'claude', model: 'opus' }, { agent: 'antigravity', model: 'gemini-3-pro-high' }] } };
  const started = new Date().toISOString();
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, agent: 'claude', role }]));
  const log = console.log;
  console.log = () => {};
  const before = Date.now();
  try { await cycle(memory()); } finally { console.log = log; }
  const after = Date.now();

  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'limits.json'), 'utf8')), { claude: '2099-12-03T14:00:00.000Z' });
  assert.ok(readFileSync(runs, 'utf8').split('\n').includes('continue old --agent antigravity --permission-mode bypassPermissions --model gemini-3-pro-high'));
  const [job, ...more] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  // The new run names the CedarLoom version of the watcher that started it.
  const { version } = JSON.parse(readFileSync(new URL('../../../plugins/cedarloom/package.json', import.meta.url), 'utf8'));
  const { begun, launched, waited, ...rest } = job;
  assert.deepEqual([rest, more], [{ job: 'new', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started, agent: 'antigravity', model: 'gemini-3-pro-high', role, first: 'old', sandbox: 'none', worktree: '/w/new', version }, []]);
  // Its limit wait began and ended in this poll, at its continue, where the new run's time starts.
  const during = (time: string) => Date.parse(time) >= before && Date.parse(time) <= after;
  assert.deepEqual(waited.map((w: { cause: string; from: string; to: string }) => [w.cause, during(w.from), during(w.to)]), [['limit', true, true]]);
  assert.ok(during(launched) && launched <= begun && during(begun), `${launched} ${begun}`);
  const [{ at: _at, tokens: _tokens, sessions: _sessions, ...event }] = readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(event, { event: 'ended', repo: 'o/r', issue: null, pr: 7, job: 'old', kind: 'follow-up', start: started, exitAt: null, active: 0, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: 'limit', sessionProvider: provider, agent: 'claude', model: null, effort: null, calls: 'unreadable' });
});

test('watcher usage limit: a worker that `cedarloom stop` found ended at its limit ends as stopped and does not continue', async () => {
  writeFileSync(runs, '');
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'old', sessionProvider: provider, repo: 'o/r', pr: 7, followUp: true, branch: 'feat/7-x', started: new Date().toISOString(), agent: 'claude', ended: true }]));
  const log = console.log;
  console.log = () => {};
  try { await cycle(memory()); } finally { console.log = log; }

  assert.ok(!readFileSync(runs, 'utf8').includes('continue'));
  const [job] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  assert.deepEqual([job.job, job.stopped, job.limited], ['old', true, undefined]);
});

// One poll with kaizen.auto as given, the judge switched on, and its lines about Kaizen's own run.
const state = join(dir, 'kaizen-auto.json');
async function kaizenPoll(auto?: object): Promise<string[]> {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, watch: { repos: {} }, features: { judge: true }, models: { judge: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] }, ...(auto ? { kaizen: { auto } } : {}) }));
  const lines: string[] = [], log = console.log;
  console.log = (line: string) => { lines.push(line); };
  try { await cycle(memory()); } finally { console.log = log; }
  return lines.filter((l) => l.includes('kaizen run'));
}
// A process group that goes on, recorded as Kaizen's own run.
function going() {
  // It ends by itself, so a failed test leaves none behind.
  const { pid } = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20_000)'], { detached: true, stdio: 'ignore' });
  writeFileSync(state, JSON.stringify({ at: new Date().toISOString(), run: { pid, started: startTime(pid!) } }));
  return pid!;
}

test('watcher kaizen by itself: off it starts nothing; on it starts one run an hour, within its hours', async () => {
  for (const f of ['limits.json', 'jobs.json']) rmSync(join(dir, f), { force: true });
  assert.deepEqual(await kaizenPoll(), []);
  const hour = (h: number) => `${String((new Date().getHours() + h + 24) % 24).padStart(2, '0')}:00`;
  assert.deepEqual(await kaizenPoll({ tokensPerWeek: 1000, hours: `${hour(2)}-${hour(4)}` }), []);
  assert.throws(() => readFileSync(state), { code: 'ENOENT' });
  assert.match((await kaizenPoll({ tokensPerWeek: 1000 })).join('\n'), /started \d+ on claude/);
  const { run } = JSON.parse(readFileSync(state, 'utf8'));
  assert.ok(await gone(run.pid));
  assert.match((await kaizenPoll({ tokensPerWeek: 1000 })).join('\n'), /ended with exit status 0/);
  assert.deepEqual(await kaizenPoll({ tokensPerWeek: 1000 }), []);
  writeFileSync(state, JSON.stringify({ at: new Date(Date.now() - 3_700_000).toISOString() }));
  assert.match((await kaizenPoll({ tokensPerWeek: 1000 })).join('\n'), /started \d+ on claude/);
  assert.ok(await gone(JSON.parse(readFileSync(state, 'utf8')).run.pid));
});

test('watcher kaizen by itself: its hours end at their end, also where a clock change repeats it', async () => {
  const { windowEnd } = await import('../src/runs.mts');
  const zone = process.env['TZ'];
  process.env['TZ'] = 'America/New_York';
  try {
    const end = (hours: string, now: string) => new Date(windowEnd(hours, new Date(now))).toISOString();
    assert.equal(end('01:00-01:30', '2026-11-01T06:10:20Z'), '2026-11-01T06:30:00.000Z');
    assert.equal(end('22:00-06:00', '2026-12-10T04:00:00Z'), '2026-12-10T11:00:00.000Z');
  } finally { if (zone === undefined) delete process.env['TZ']; else process.env['TZ'] = zone; }
});

test('watcher kaizen by itself: a run stops once it is switched off, and once a start waits, which holds the next one too', async () => {
  const off = going();
  assert.match((await kaizenPoll()).join('\n'), /stopped: kaizen\.auto is off/);
  assert.ok(await gone(off));
  const { pollKaizen } = await import('../src/runs.mts');
  const poll = () => ({ seen: new Map(), hostWaits: new Set(['no room']), readyWaits: new Map(), cfg: { kaizen: { auto: { tokensPerWeek: 1000, actions: ['score'], repos: null, hours: null } } } }) as unknown as Parameters<typeof pollKaizen>[0];
  const lines: string[] = [], log = console.log;
  console.log = (line: string) => { lines.push(line); };
  const waiting = going();
  try { pollKaizen(poll(), []); assert.ok(await gone(waiting)); writeFileSync(state, '{}'); pollKaizen(poll(), []); } finally { console.log = log; }
  assert.match(lines[0]!, /stopped: a start waits \(no room\)/);
  assert.match(lines[1]!, /held: a start waits \(no room\)/);
});

test('watcher timed run: with no watcher running, its process group, a grandchild too, ends at its time and the log ends with its exit status', async () => {
  // The script starts a grandchild that runs on, names it and runs on itself.
  const script = join(root, 'timed-script.mjs'), out = join(root, 'timed-run.log');
  writeFileSync(script, `import { spawn } from 'node:child_process';
console.log('grandchild ' + spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid);
setInterval(() => {}, 1000);
`);
  const until = Date.now() + 5000;
  // Read back through the same descriptor, never by path again.
  const fd = openSync(out, 'w+');
  const run = spawn(process.execPath, [fileURLToPath(new URL('../src/timed-run.mts', import.meta.url)), String(until), script], { detached: true, stdio: ['ignore', fd, fd] });
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 300 && alive(-run.pid!); i++) await new Promise((done) => setTimeout(done, 100));
  assert.ok(Date.now() >= until);
  assert.equal(alive(-run.pid!), false);
  const text = Buffer.alloc(fstatSync(fd).size);
  readSync(fd, text, 0, text.length, 0);
  closeSync(fd);
  const [first, ...rest] = text.toString('utf8').trim().split('\n');
  assert.ok(await gone(Number(first!.split(' ')[1])), 'the grandchild still runs');
  assert.deepEqual(rest, ['run exit 1']);
});

test('weekly token limit: a reached one holds new work of its host, owner or repository only, says until when, and holds no repair; unread records hold new work where a limit is set', () => {
  const DAY = 24 * 3_600_000, now = Date.now(), at = (days: number) => new Date(now + days * DAY).toISOString();
  // An output token weighs 5.
  const ended = (job: string, repo: string, days: number, output: number, over = {}) => ({ event: 'ended', at: at(days), repo, issue: null, pr: null, job, kind: 'build', start: at(days), outcome: 'done', tokens: [{ agent: 'claude', model: 'opus', account: 'a', subagent: false, reviewer: false, input_tokens: 0, output_tokens: output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }], sessions: [job], ...over });
  const records = [
    ended('past', 'o/busy', -8, 9000), ended('early', 'O/Busy', -6, 100), ended('late', 'o/busy', -2, 20),
    // The running job goes on in this one's session, whose tokens its own read counts again.
    ended('cut', 'o/busy', -1, 60, { outcome: 'limit' }),
    ended('else', 'o/other', -3, 200), ended('far', 'x/y', -4, 40),
  ];
  const running = { job: 'goes', first: 'cut', sessionProvider: provider, repo: 'o/busy', branch: 'feat/1-x', started: at(-1), spent: { tokens: 600, sessions: ['cut', 'goes'] } };
  writeFileSync(join(dir, 'tasks.jsonl'), records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const poll = (host: number | false, owner: number | false, repo: number | false) => pollOf({ maxOpenPullRequests: 20, maxNeedsOwner: 10, maxTokensPerWeek: host, watch: { owners: { o: { maxTokensPerWeek: owner, repos: { 'o/busy': { maxTokensPerWeek: repo } } } }, repos: {} } } as unknown as Parameters<typeof pollOf>[0], { jobs: [running], running: new Set(['o/busy@feat/1-x']) });
  const held = (p: ReturnType<typeof poll>) => ['o/busy', 'o/other', 'x/y'].map((repo) => scopeHeld(p, repo, true));
  const until = (days: number) => `until ${at(days).slice(0, 16)}Z at the earliest`;

  assert.deepEqual(held(poll(false, false, false)), [null, null, null]);
  assert.deepEqual(held(poll(2401, 2201, 1201)), [null, null, null]);
  // 500 + 100 + 600: it has room once the oldest job is 7 days past.
  const busy = poll(false, false, 1200);
  assert.deepEqual(held(busy), [`repo o/busy maxTokensPerWeek 1200 (1200 used in 7 days), ${until(1)}`, null, null]);
  assert.equal(scopeHeld(busy, 'o/busy', false), null);
  assert.deepEqual(scopesNow(busy).map((s) => [s.name, s.week]), [['host', undefined], ['owner o', undefined], ['repo o/busy', { limit: 1200, tokens: 1200, until: at(1) }]]);
  // The oldest two leave 1100 of 2200, the running one's 600 for a week.
  const owner = `owner o maxTokensPerWeek 1200 (2200 used in 7 days), ${until(4)}`;
  assert.deepEqual(held(poll(false, 1200, false)), [owner, owner, null]);
  const host = `host maxTokensPerWeek 600 (2400 used in 7 days), until `;
  assert.ok(held(poll(600, false, false)).every((h) => h?.startsWith(host)));

  rmSync(join(dir, 'tasks.jsonl'));
  mkdirSync(join(dir, 'tasks.jsonl'));
  const log = console.log;
  console.log = () => {};
  try { assert.deepEqual(held(poll(false, false, 1200)), ['repo o/busy maxTokensPerWeek 1200 (its use not read)', null, null]); } finally { console.log = log; rmSync(join(dir, 'tasks.jsonl'), { recursive: true }); }
});
