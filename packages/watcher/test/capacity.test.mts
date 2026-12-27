import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { admit, askUsage, capacity, cpuBusy, endContainers, estimate, followUpThrottle, gatesOf, idleJobs, measure, parsePs, parseSysctl, parseVmStat, pollUsage, reserved, SWAP_BURST, SWAP_DRIFT, SWAP_RATE, type Machine, type Readings, type Sample } from '../src/capacity.mts';
import type { Candidate, Job } from '../src/common.mts';
import { pastReadings } from '../src/day-readings.mts';
import { throttleFollowUps } from '../src/poll/machine-checks.mts';
import { atWork, slotsTaken, workersByAgent } from '../src/starts.mts';
import { readAccount } from '@cedarloom/providers/accounts/run';
import type { Usage } from '@cedarloom/config/account-usage';
import { HOST_DEFAULTS, type HostConfig, parseHost } from '@cedarloom/config/host';
import type { Account, AgentUsage, Lines, Window } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';

const GiB = 2 ** 30;
const MiB = 2 ** 20;
const OFF: Usage = { state: 'off', why: 'usage.enabled is false' };
const CONFIG: HostConfig = { maxWorkers: 'auto', reservePct: 10, compressorPct: 25, hardCompressorPct: 35, minFreeMiB: 64, hardMinFreeMiB: 16, holdCpuPct: 85, hardCpuPct: 98, holdLoadPerCore: 1, hardLoadPerCore: 2, containerIdleMinutes: 60, usage: 'auto' };
const LINES: Record<Agent, Lines> = { claude: { fiveHour: 90, weekly: 95 }, codex: { fiveHour: 90, weekly: 95 }, antigravity: { fiveHour: 90, weekly: 95 }, copilot: { fiveHour: 90, weekly: 95 }, opencode: { fiveHour: 90, weekly: 95 } };
// A 10 GiB machine keeps a 1 GiB reserve; with a 1 GiB estimate, available memory of 2 GiB leaves room for one more worker. Its CPU use is
// unread unless a test sets it, so the load average decides.
const machine = (fields: Partial<Machine> = {}): Machine => ({ available: 2 * GiB, free: 2 * GiB, compressor: 0, total: 10 * GiB, pressure: 1, swapped: 100 * GiB, cpu: null, load: 1, cores: 8, diskFree: 50 * GiB, ...fields });
type Input = Parameters<typeof admit>[0];
const decide = ({ memory = {}, ...fields }: Partial<Omit<Input, 'memory'>> & { memory?: Partial<Input['memory']> } = {}) => admit({ machine: machine(), memory: { estimate: GiB, pending: 0, lastSwapped: 100 * GiB, lastSwappedAt: -60_000, ...memory }, usage: OFF, burn: { b5: null, b7: null }, config: CONFIG, working: 1, active: 1, others: 0, candidate: { agent: 'claude', model: 'opus' }, lines: LINES, diskFloor: 20 * GiB, now: 0, ...fields });

test('host capacity: little available memory starts fewer workers, plenty starts more up to the cores', () => {
  assert.equal(decide().limit, 2);
  assert.equal(decide({ machine: machine({ available: 1.5 * GiB }) }).limit, 1);
  assert.deepEqual([decide({ machine: machine({ available: 40 * GiB }) }).limit, decide({ machine: machine({ available: 40 * GiB }) }).limitedBy], [8, 'ceiling']);
  assert.equal(decide({ machine: machine({ available: 40 * GiB }), config: { ...CONFIG, maxWorkers: 3 } }).limit, 3);
  assert.equal(decide({ machine: machine({ available: 400 * GiB, total: 400 * GiB, cores: 256, load: 0 }) }).limit, 128);
});

test('host capacity: memory exactly at the reserve plus the estimate admits one more, a byte less none', () => {
  assert.equal(decide().limit, 2);
  assert.equal(decide({ machine: machine({ available: 2 * GiB - 1 }) }).limit, 1);
  // A larger reserve takes the room.
  assert.equal(decide({ config: { ...CONFIG, reservePct: 20 } }).limit, 1);
});

test('host capacity: swap growing faster than its rate, critical pressure, load at all cores and disk at the floor each hold every start, warn pressure none', () => {
  const held = (fields: Parameters<typeof decide>[0]) => { const { limit, limitedBy } = decide(fields); return [limit, limitedBy]; };
  assert.deepEqual(held({ machine: machine({ swapped: 100 * GiB + SWAP_RATE + 1 }) }), [1, 'memory']);
  assert.deepEqual(held({ machine: machine({ pressure: 2 }) }), [2, 'memory']);
  assert.deepEqual(held({ machine: machine({ pressure: 4 }) }), [1, 'memory']);
  assert.deepEqual(held({ machine: machine({ load: 8 }) }), [1, 'load']);
  assert.deepEqual(held({ machine: machine({ load: 7.9 }) }), [2, 'memory']);
  assert.deepEqual(held({ machine: machine({ diskFree: 20 * GiB }) }), [1, 'disk']);
  // No swap counter from an earlier precheck, and Linux's missing pressure level, hold nothing.
  assert.equal(decide({ memory: { lastSwapped: null, lastSwappedAt: null }, machine: machine({ swapped: 10 ** 12, pressure: null }) }).limit, 2);
});

test('host capacity: swap growth holds at the rate over a short span and at the burst plus the drift over a long one', () => {
  const limit = (swapped: number, lastSwappedAt: number) => decide({ machine: machine({ swapped }), memory: { lastSwappedAt } }).limit;
  // A minute apart: growth at the rate starts, a byte more holds; seconds apart, the growth counts over a minute.
  assert.equal(limit(100 * GiB + SWAP_RATE, -60_000), 2);
  assert.equal(limit(100 * GiB + SWAP_RATE + 1, -60_000), 1);
  assert.equal(limit(100 * GiB + SWAP_RATE + 1, -5_000), 1);
  // Thirty minutes apart, the span no longer dilutes a squeeze: 20 GiB of new swap holds, growth at the burst plus the drift starts.
  assert.equal(limit(120 * GiB, -30 * 60_000), 1);
  assert.equal(limit(100 * GiB + SWAP_BURST + 30 * SWAP_DRIFT, -30 * 60_000), 2);
  assert.equal(limit(100 * GiB + SWAP_BURST + 30 * SWAP_DRIFT + 1, -30 * 60_000), 1);
  // Slow growth over a night, 2 GiB an hour for eight hours, starts.
  assert.equal(limit(116 * GiB, -8 * 60 * 60_000), 2);
  // Shrinking swap, or a counter that restarted with the machine, holds nothing.
  assert.equal(limit(99 * GiB, -60_000), 2);
  assert.equal(limit(0, -60_000), 2);
});

test('host capacity: starts reserved moments ago take their estimate from the available memory', () => {
  const plenty = machine({ available: 3 * GiB });
  assert.equal(decide({ machine: plenty, memory: { pending: 1 } }).limit, 2);
  assert.equal(decide({ machine: plenty, memory: { pending: 2 } }).limit, 1);
});

test('host capacity: an unreadable machine allows at most 2, an invalid host.json nothing, and usage below the working count starts nothing', () => {
  assert.equal(decide({ machine: null }).limit, 2);
  assert.equal(decide({ machine: null, config: { ...CONFIG, maxWorkers: 1 } }).limit, 1);
  assert.deepEqual([decide({ config: null }).limit, decide({ config: null }).limitedBy], [0, 'ceiling']);
  const spent: Usage = { state: 'on', agents: [{ agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [{ agent: 'claude', id: '1', active: true, disabled: false, status: 'relogin_required', age: 10, five: null, seven: null, models: {} }] }] };
  assert.deepEqual([decide({ usage: spent }).limit, decide({ usage: spent }).limitedBy], [0, 'account']);
});

test('host capacity: host.json is optional, and an unknown setting or a bad value is refused', () => {
  assert.deepEqual(parseHost(null), CONFIG);
  assert.deepEqual(parseHost('{"maxWorkers": 4, "memory": {"reservePct": 15, "compressorPct": 20, "hardCompressorPct": 30, "minFreeMiB": 256, "hardMinFreeMiB": 64}, "cpu": {"holdPct": 70, "hardPct": 100}, "load": {"holdPerCore": 1.5, "hardPerCore": 3}, "containers": {"idleMinutes": 15}, "usage": {"enabled": false}}'), {
    maxWorkers: 4, reservePct: 15, compressorPct: 20, hardCompressorPct: 30, minFreeMiB: 256, hardMinFreeMiB: 64, holdCpuPct: 70, hardCpuPct: 100, holdLoadPerCore: 1.5, hardLoadPerCore: 3, containerIdleMinutes: 15, usage: false,
  });
  for (const text of [
    '', '[]', '{"maxWorker": 4}', '{"maxWorkers": 0}', '{"maxWorkers": 129}', '{"maxWorkers": "2"}',
    '{"memory": {"reservePct": 95}}', '{"memory": {"compressorPct": 0}}', '{"memory": {"compressorPct": 40, "hardCompressorPct": 35}}',
    '{"memory": {"minFreeMiB": 128, "hardMinFreeMiB": 256}}', '{"load": {"holdPerCore": 3, "hardPerCore": 2}}', '{"load": {"holdPerCore": 0}}',
    '{"cpu": {"holdPct": 9}}', '{"cpu": {"hardPct": 101}}', '{"cpu": {"holdPct": 90, "hardPct": 80}}', '{"cpu": {"holdPct": 85.5}}', '{"containers": {"idleMinutes": 0}}',
    '{"usage": {"enabled": true}}', '{"cpu.holdPct": 90}', '{"memory": null}', '{"projects": {"alpha": {"maxWorkers": 2}}}',
  ]) assert.throws(() => parseHost(text), Error, text);
});

test('host capacity: the estimate is the 90th percentile of each session\'s peak, and follows the samples', () => {
  const light = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((pid) => ({ pid, bytes: pid * GiB / 10, at: 1 }));
  assert.deepEqual(estimate(light), { bytes: 0.9 * GiB, workers: 10, from: 'samples' });
  // A heavy build of session 3 raises its peak, and so the estimate.
  assert.deepEqual(estimate([...light, { pid: 3, bytes: 4 * GiB, at: 2 }]), { bytes: 1 * GiB, workers: 10, from: 'samples' });
  assert.deepEqual(estimate([...light, ...[11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((pid) => ({ pid, bytes: 8 * GiB, at: 2 }))]), { bytes: 8 * GiB, workers: 20, from: 'samples' });
  assert.deepEqual(estimate(light.slice(0, 4)), { bytes: 3 * GiB, workers: 4, from: 'seed' });
});

test('host capacity: ps gives one sample per outermost agent session, summing its whole process tree', () => {
  const ps = [
    '    1     0   1000 /sbin/launchd',
    '  100     1  20000 /Applications/Some App.app/Contents/MacOS/app',
    '  200   100 300000 /Users/me/.local/bin/claude',
    '  201   200 500000 node',
    '  202   201 100000 /Users/me/.local/bin/claude',
    '  300     1 400000 codex',
    '  400     1      0 claude',
    '  500     1 600000 /opt/homebrew/Caskroom/antigravity-cli/1.5.25/antigravity',
    '  600     1 700000 /home/me/.local/bin/agy',
    '  700     1 800000 /Applications/Antigravity.app/Contents/MacOS/Antigravity',
    '  800     1 900000 antigravity',
    '',
  ].join('\n');
  assert.deepEqual(parsePs(ps).sessions, [
    { pid: 200, bytes: 900000 * 1024 },
    { pid: 300, bytes: 400000 * 1024 },
    { pid: 500, bytes: 600000 * 1024 },
    { pid: 600, bytes: 700000 * 1024 },
  ]);
  assert.throws(() => parsePs('PID PPID RSS COMM\n'));
  assert.throws(() => parsePs(''));
});

test('host capacity: vm_stat and sysctl give available memory, free, compressor, swap and pressure, and refuse anything else', () => {
  const vm = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                                     7352.\nPages active:                                 411965.\nPages inactive:                               408998.\nPages purgeable:                                   2.\nPages occupied by compressor:                 390145.\nSwapins:                                  3180000000.\nSwapouts:                                 3199343323.\n';
  assert.deepEqual(parseVmStat(vm), { available: (7352 + 408998 + 2) * 16384, free: 7352 * 16384, compressor: 390145 * 16384, swapped: 19343323 * 16384 });
  assert.throws(() => parseVmStat(vm.replace('page size of 16384 bytes', '')));
  assert.throws(() => parseVmStat(vm.replace('Pages occupied by compressor:                 390145.\n', '')));
  assert.equal(parseSysctl('2\n'), 2);
  for (const text of ['3\n', '1\n6\n', '', 'sysctl: unknown oid']) assert.throws(() => parseSysctl(text), Error, text);
});

// The readings of a macOS machine with 10 GiB of memory, a 1 GiB reserve, room for the given number of 1 GiB workers and no usage reader.
const VM = (gib: number, swapouts: number, compressor = 0, inactive = 0) => `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: ${gib * 65536}.\nPages inactive: ${inactive * 65536}.\nPages purgeable: 0.\nPages occupied by compressor: ${compressor * 65536}.\nSwapins: 0.\nSwapouts: ${swapouts}.\n`;
const reader = ({ room = 1, swapouts = 100, vmStat, ps = '1 0 1000 /sbin/launchd\n', usage = (agents) => agents.map((agent) => ({ agent, reader: 'none', state: 'unknown', why: 'not on PATH' })) }: { room?: number; swapouts?: number; vmStat?: string; ps?: string; usage?: Readings['usage'] } = {}) => (): Readings => ({
  platform: 'darwin', ps: () => ps, vmStat: () => vmStat ?? VM(room + 1, swapouts), sysctl: () => '1\n', procVmstat: () => '', usage, total: 10 * GiB, free: 0, cpu: null, load: 1, parallelism: 6, diskFree: 50 * GiB, diskTotal: 100 * GiB,
});
const folder = (files: Record<string, unknown> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-host-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), typeof text === 'string' ? text : JSON.stringify(text));
  return dir;
};
// Ten sampled sessions of 1 GiB each: a measured estimate of 1 GiB.
const SAMPLED: { swap: []; reserves: []; matched: []; samples: Sample[] } = { swap: [], reserves: [], matched: [], samples: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((pid) => ({ pid, bytes: GiB, at: 1 })) };
const OPUS: Candidate = { agent: 'claude', model: 'opus' };
const check = (dir: string, read: () => Readings, working = 0, candidates: Candidate[] = [OPUS]) => capacity({ folder: dir, working, active: working, byAgent: { claude: working }, lines: LINES, diskFloor: GiB, candidates, jobs: ['job-1'] }, measure(dir, [...new Set(candidates.map((c) => c.agent))], read));

test('host capacity: an empty or corrupt memory samples file measures with the seed', () => {
  // Room for two 1 GiB workers is less than the 3 GiB seed needs; room for three is enough.
  for (const text of ['', '{corrupt', '{"swap":[],"reserves":[],"matched":[],"samples":[{"pid":1,"bytes":-5,"at":1}]}']) {
    assert.equal(check(folder({ 'worker-memory.json': text }), reader({ room: 2 })).fits, false, text);
    assert.equal(check(folder({ 'worker-memory.json': text }), reader({ room: 3 })).fits, true, text);
  }
});

test('host capacity: the "auto" ceiling is every core, on a Mac with efficiency cores and on Linux', () => {
  // A Mac with 6 performance and 12 efficiency cores, and a Linux machine with 4 cores, each with room for 40 workers.
  const mac = () => ({ ...reader({ room: 40 })(), parallelism: 18 });
  const linux = () => ({ ...reader()(), platform: 'linux', procVmstat: () => 'pswpin 0\npswpout 0\n', free: 41 * GiB, parallelism: 4 });
  for (const [read, limit] of [[mac, 18], [linux, 4]] as const) {
    const { limit: got, limitedBy } = check(folder({ 'worker-memory.json': SAMPLED }), read);
    assert.deepEqual([got, limitedBy], [limit, 'ceiling']);
  }
});

test('host capacity: a reserved start is charged to memory, a start that only fit is not', () => {
  const dir = folder({ 'worker-memory.json': SAMPLED });
  assert.equal(check(dir, reader({ room: 1 })).fits, true);
  // A count without a reservation leaves the room free.
  assert.equal(check(dir, reader({ room: 1 })).fits, true);
  reserved(dir, Date.now(), 'job-1');
  assert.equal(check(dir, reader({ room: 1 })).fits, false);
  assert.equal(check(dir, reader({ room: 2 })).fits, true);
});

test('host capacity: a reserved start\'s pending ends on sample of a new session tree, or once its job no longer runs', () => {
  // Hours later, its worker still unmeasured, a reserve holds.
  const at = (dir: string, ps: string, jobs: string[]) => capacity({ folder: dir, working: 0, active: 0, byAgent: {}, lines: LINES, diskFloor: GiB, candidates: [OPUS], jobs }, measure(dir, ['claude'], reader({ room: 1, ps })), () => Date.now() + 5 * H).fits;
  const idle = '1 0 1000 /sbin/launchd\n';
  const dir = folder({ 'worker-memory.json': SAMPLED });
  reserved(dir, Date.now(), 'job-1');
  assert.equal(at(dir, idle, ['job-1']), false);
  // The worker's session tree is sampled: its memory counts in what is available, and its reserve ends.
  assert.equal(at(dir, `${idle}4242 1 300000 /Users/me/.local/bin/claude\n`, ['job-1']), true);
  assert.equal(at(dir, idle, ['job-1']), true);
  // Two starts before the first one's tree is sampled: that tree ends one reserve alone, on later prechecks too.
  const two = folder({ 'worker-memory.json': SAMPLED });
  reserved(two, Date.now(), 'job-1');
  reserved(two, Date.now(), 'job-2');
  const one = `${idle}4242 1 300000 /Users/me/.local/bin/claude\n`;
  assert.equal(at(two, one, ['job-1', 'job-2']), false);
  assert.equal(at(two, one, ['job-1', 'job-2']), false);
  // A reserve whose job no longer runs ends unmeasured.
  const gone = folder({ 'worker-memory.json': SAMPLED });
  reserved(gone, Date.now(), 'job-2');
  assert.equal(at(gone, idle, ['job-2']), false);
  assert.equal(at(gone, idle, []), true);
});

test('host capacity: a line held by memory names largest other process tree and its size, beside the workers', () => {
  // A Podman machine's VM of 9.2 GiB beside a terminal that runs a 2 GiB worker.
  const ps = ['1 0 1000 /sbin/launchd', '50 1 9646899 /opt/homebrew/bin/vfkit', '60 1 200000 /Applications/Terminal.app/Contents/MacOS/Terminal', '61 60 2097152 /Users/me/.local/bin/claude', ''].join('\n');
  const held = check(folder({ 'worker-memory.json': SAMPLED }), reader({ room: 0, ps }));
  assert.deepEqual([held.fits, held.limitedBy], [false, 'memory']);
  assert.match(held.line, /vfkit.*9\.2 GiB/);
  assert.doesNotMatch(check(folder({ 'worker-memory.json': SAMPLED }), reader({ room: 3, ps })).line, /largest process tree/);
});

test('host capacity: a load hold names the load first, and the candidate\'s agent and model only where its usage binds', () => {
  // One worker runs on 18 cores at load 27: the agent holds every start, whatever the candidate.
  const loaded = () => ({ ...reader({ room: 5 })(), load: 27, parallelism: 18 });
  const held = check(folder({ 'worker-memory.json': SAMPLED }), loaded, 1);
  assert.deepEqual([held.fits, held.limitedBy], [false, 'load']);
  assert.match(held.line, /^load: load 27\.0 at or above 18 cores; 1 worker jobs running, /);
  assert.doesNotMatch(held.line, /opus/);
});

test('host capacity: job end stops the containers its worktree started, on containerEngine, else on Podman and Docker, never another folder\'s', () => {
  const root = folder();
  const worktree = join(root, 'worktree');
  mkdirSync(worktree);
  const calls = join(root, 'calls');
  const running = { Running: true };
  writeFileSync(join(root, 'inspect.json'), JSON.stringify([
    { Id: 'a1', Name: '/app', State: running, Config: { Labels: { 'devcontainer.local_folder': worktree } } },
    { Id: 'b2', Name: '/db', State: { Running: false }, Config: { Labels: { 'com.docker.compose.project.working_dir': join(worktree, 'compose') } } },
    { Id: 'c3', Name: '/other', State: running, Config: { Labels: { 'devcontainer.local_folder': join(root, 'elsewhere') } } },
  ]));
  const bin = folder({
    podman: `#!/bin/sh\necho "podman $*" >> '${calls}'\ncase "$1" in ps) echo a1; echo b2; echo c3 ;; inspect) /bin/cat '${join(root, 'inspect.json')}' ;; esac\n`,
    docker: `#!/bin/sh\necho "docker $*" >> '${calls}'\n`,
  });
  chmodSync(join(bin, 'podman'), 0o755);
  chmodSync(join(bin, 'docker'), 0o755);
  const path = process.env['PATH'];
  let any, docker;
  try {
    process.env['PATH'] = bin;
    any = endContainers(worktree, null);
    docker = endContainers(worktree, 'docker');
  } finally { process.env['PATH'] = path; }
  assert.deepEqual(any, { stopped: ['podman app'], kept: [] });
  assert.deepEqual(docker, { stopped: [], kept: [] });
});

test('host capacity: prechecks seconds apart hold every start once swap grows faster than its rate over a minute, and start again when it shrinks', () => {
  const dir = folder({ 'worker-memory.json': SAMPLED });
  const at = (pages: number, t: number) => capacity({ folder: dir, working: 0, active: 0, byAgent: {}, lines: LINES, diskFloor: GiB, candidates: [OPUS], jobs: [] }, measure(dir, ['claude'], reader({ room: 5, swapouts: pages })), () => t).fits;
  // A precheck every 10 seconds while swap grows by 1.5 times the rate a minute (65536 pages of 16 KiB per step).
  const fits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((k) => at(100 + 65536 * k, 10 ** 12 + 10_000 * k));
  assert.deepEqual(fits, [true, true, true, true, true, false, false, false, false, false, false, false, false]);
  assert.equal(at(100, 10 ** 12 + 130_000), true);
});

test('host capacity: a reading that fails or cannot be read allows at most 2, and an invalid host.json nothing, without throwing', () => {
  for (const read of [() => { throw new Error('no vm_stat'); }, reader({ vmStat: 'garbage' })]) {
    assert.equal(check(folder({ 'worker-memory.json': SAMPLED }), read, 1).limit, 2);
    assert.equal(check(folder({ 'worker-memory.json': SAMPLED, 'host.json': { maxWorkers: 1 } }), read, 0).limit, 1);
  }
  assert.equal(check(folder({ 'host.json': '{"maxWorkers": 129}' }), reader({ room: 5 })).limit, 0);
  const unreadable = folder();
  mkdirSync(join(unreadable, 'host.json'));
  assert.equal(check(unreadable, reader({ room: 5 })).limit, 0);
  // A host lock folder that does not exist yet is made for the samples.
  assert.equal(check(join(folder(), 'agent'), reader({ room: 3 })).fits, true);
});

// Hardcoded readings, fresh now: windows that reset in four hours and three days.
const H = 3_600_000;
const window = (pct: number): Window => ({ pct, resetsAt: Date.now() + 4 * H });
const account = (agent: Agent, id: string, p5: number, { models = {}, active = true }: { models?: Account['models']; active?: boolean } = {}): Account => ({ agent, id, active, disabled: false, status: 'ok', age: 0, five: window(p5), seven: { pct: 10, resetsAt: Date.now() + 72 * H }, models });
const readings = (...agents: AgentUsage[]) => reader({ room: 5, usage: (wanted) => agents.filter((h) => wanted.includes(h.agent)) });

test('host capacity: Claude reads the signed-in account through Claude Code\'s get_usage, and unknown without claude', async () => {
  // The answer captured from Claude Code 2.1.334, its spend settings cleared; the stand-in answers only a get_usage request and stays up as Claude Code does.
  const answer = fileURLToPath(new URL('fixtures/claude/get-usage.jsonl', import.meta.url));
  const claude = folder({ claude: `#!/bin/sh\nread line\ncase "$line" in *'"subtype":"get_usage"'*) /bin/cat '${answer}' ;; esac\nexec /bin/sleep 30\n` });
  chmodSync(join(claude, 'claude'), 0o755);
  const path = process.env['PATH'];
  try {
    process.env['PATH'] = claude;
    assert.deepEqual(await readAccount('claude'), { agent: 'claude', reader: 'claude get_usage', state: 'read', accounts: [{
      agent: 'claude', id: 'signed-in', active: true, disabled: false, status: 'ok', age: 0,
      five: { pct: 72, resetsAt: 1796773200780 }, seven: { pct: 53, resetsAt: 1797080400780 }, models: { fable: { five: null, seven: { pct: 0, resetsAt: 1797080400000 } } },
    }] });
    process.env['PATH'] = folder();
    assert.equal((await readAccount('claude')).state, 'unknown');
  } finally { process.env['PATH'] = path; }
});

test('host capacity: a held reading holds Claude starts and names the cause, and a Codex candidate starts', () => {
  const claude: AgentUsage = { agent: 'claude', reader: 'pool/acc', state: 'unknown', why: 'its lines unreadable: pool failed', hold: true };
  const codex: Candidate = { agent: 'codex', model: 'gpt-x', effort: 'high' };
  const read = readings(claude, { agent: 'codex', reader: 'codex-auth', state: 'read', accounts: [account('codex', '1', 10)] });
  const held = check(folder({ 'worker-memory.json': SAMPLED }), read, 0, [OPUS]);
  assert.deepEqual([held.fits, held.limitedBy], [false, 'usage-lines']);
  assert.match(held.line, /claude usage lines unknown \(pool\/acc: its lines unreadable: pool failed\)/);
  assert.deepEqual(check(folder({ 'worker-memory.json': SAMPLED }), read, 0, [OPUS, codex]).candidate, codex);
});

test('host capacity: an Antigravity account with room admits a Gemini candidate while every Claude account is at its line', () => {
  const gemini: Candidate = { agent: 'antigravity', model: 'gemini-4-neon-high' };
  const agy: Account = { agent: 'antigravity', id: 'signed-in', active: true, disabled: false, status: 'ok', age: 0, five: null, seven: null, models: { [gemini.model]: { five: window(20), seven: { pct: 30, resetsAt: null } } } };
  const read = readings({ agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [account('claude', '1', 90), account('claude', '2', 95, { active: false })] }, { agent: 'antigravity', reader: 'agy usage', state: 'read', accounts: [agy] });
  const held = check(folder({ 'worker-memory.json': SAMPLED }), read, 0, [OPUS]);
  assert.deepEqual([held.fits, held.limitedBy], [false, 'usage-5h']);
  const started = check(folder({ 'worker-memory.json': SAMPLED }), read, 0, [OPUS, gemini]);
  assert.deepEqual([started.fits, started.candidate], [true, gemini]);
});

test('host capacity: an opus candidate whose model window is full is skipped and the sonnet candidate below it starts', () => {
  const sonnet: Candidate = { agent: 'claude', model: 'sonnet' };
  const models: Account['models'] = { opus: { five: null, seven: { pct: 96, resetsAt: null } }, sonnet: { five: null, seven: { pct: 20, resetsAt: null } } };
  const read = readings({ agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [account('claude', '1', 10, { models })] });
  const picked = check(folder({ 'worker-memory.json': SAMPLED }), read, 0, [OPUS, sonnet]);
  assert.deepEqual([picked.fits, picked.candidate], [true, sonnet]);
});

test('host capacity: each agent\'s usage sample counts that agent\'s workers', () => {
  const dir = folder({ 'worker-memory.json': SAMPLED });
  const read = readings({ agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [account('claude', '1', 10)] }, { agent: 'codex', reader: 'codex', state: 'read', accounts: [account('codex', '1', 10)] });
  const codex: Candidate = { agent: 'codex', model: 'gpt-x', effort: 'high' };
  capacity({ folder: dir, working: 3, active: 3, byAgent: { claude: 1, codex: 2 }, lines: LINES, diskFloor: GiB, candidates: [OPUS, codex], jobs: [] }, measure(dir, ['claude', 'codex'], read));
  const saved = JSON.parse(readFileSync(join(dir, 'usage-samples.json'), 'utf8'));
  assert.deepEqual([saved.claude.reading.working, saved.codex.reading.working], [1, 2]);
});

test('usage readings: with no start asking, each poll keeps a reading ten minutes after the last one, for the chart of the last day', async () => {
  const dir = folder(), start = Date.parse('2026-12-14T08:00:00.000Z');
  const asked: Agent[][] = [];
  // Antigravity's reader gives no agent windows, so it never has a kept reading and is not asked at each poll for it.
  const poll = async (minutes: number, pct: number) => await pollUsage(dir, ['claude', 'antigravity'], { claude: 1 }, (agents) => {
    asked.push(agents);
    return [{ agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [account('claude', 'someone@example.com', pct)] }, { agent: 'antigravity', reader: 'agy usage', state: 'unknown', why: 'none' }];
  }, start + minutes * 60_000);
  for (const [minutes, pct] of [[0, 10], [3, 11], [9, 12], [12, 20]] as const) assert.deepEqual(await poll(minutes, pct), []);
  assert.deepEqual(asked, [['claude', 'antigravity'], ['claude', 'antigravity']]);
  assert.deepEqual(pastReadings(join(dir, 'usage.jsonl'), '2026-12-14T00:00:00.000Z'), [
    { agent: 'claude', at: '2026-12-14T08:00:00.000Z', fiveHour: [{ account: 1, pct: 10 }] },
    { agent: 'claude', at: '2026-12-14T08:12:00.000Z', fiveHour: [{ account: 1, pct: 20 }] },
  ]);
});

test('usage readings: an agent that did not answer is asked again five minutes later and reads as failed until then; one that fails at once is asked each time', () => {
  let now = 0;
  const asked: Agent[][] = [];
  const ask = (minutes: number, ms: number) => {
    now = minutes * 60_000;
    return askUsage(['claude', 'codex'], (due) => {
      asked.push(due);
      now += ms;
      return due.map((agent) => (agent === 'codex' ? { agent, reader: 'x', state: 'unknown', why: 'ran past 10 s' } : { agent, reader: 'x', state: 'read', accounts: [] }));
    }, () => now).map((u) => u.state);
  };
  for (const [minutes, ms] of [[0, 10_000], [3, 100], [6, 100], [7, 100]] as const) assert.deepEqual(ask(minutes, ms), ['read', 'unknown']);
  assert.deepEqual(asked, [['claude', 'codex'], ['claude'], ['claude', 'codex'], ['claude', 'codex']]);
});

test('host capacity: a usage term holds the candidate agent\'s workers alone, beside the workers on other agents', () => {
  // 80 points of Claude 5-hour room at 40 per worker-hour over the 2-hour look-ahead: one Claude worker.
  const usage: Usage = { state: 'on', agents: [{ agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [account('claude', '1', 10)] }] };
  const fields = { machine: machine({ available: 40 * GiB }), usage, burn: { b5: 40, b7: null } };
  // One Codex worker runs: the Claude start fits.
  assert.deepEqual([decide({ ...fields, working: 1, others: 1 }).limit, decide({ ...fields, working: 1, others: 1 }).limitedBy], [2, 'usage-5h']);
  // One Claude worker runs: the Claude start is held.
  const held = decide({ ...fields, working: 1, others: 0 });
  assert.deepEqual([held.limit, held.limitedBy], [1, 'usage-5h']);
});

test('host capacity: machine-wide reading holds every start and names the figure', () => {
  // Mac Studio (36 GiB, 18 cores) with plenty of inactive pages (10 GiB available) so the per-job memory estimate alone would admit starts,
  // while the whole machine sits at compressor 16 GiB, free 0 and load 80.
  const studio = { ...reader()(), total: 36 * GiB, parallelism: 18, load: 80, vmStat: () => VM(0, 100, 16, 10) };
  const held = check(folder({ 'worker-memory.json': SAMPLED }), () => studio, 5);
  assert.deepEqual([held.fits, held.limit, held.limitedBy], [false, 5, 'memory']);
  assert.match(held.line, /compressor 16\.0 GiB/);
  assert.match(held.line, /free 0\.0 GiB/);
  assert.match(held.line, /load 80\.0 of 18 cores/);
  // A healthy Mac with ~115 MiB Pages free, 6.2 GiB inactive and 6.0 GiB compressor (16.5% of 36 GiB) still starts workers.
  const healthyMac = machine({ total: 36 * GiB, available: 6.4 * GiB, free: 115 * MiB, compressor: 6 * GiB, load: 6, cores: 18 });
  assert.equal(decide({ machine: healthyMac, working: 1 }).limit > 1, true);
  // Each machine-wide threshold holds on its own and names its figure in the binding reason.
  const base = machine({ total: 36 * GiB, available: 12 * GiB, free: 4 * GiB, compressor: 2 * GiB, load: 4, cores: 18 });
  assert.equal(decide({ machine: base, working: 5 }).limit > 5, true);
  const byCompressor = decide({ machine: { ...base, compressor: 16 * GiB }, working: 5 });
  assert.deepEqual([byCompressor.limit, byCompressor.limitedBy], [5, 'memory']);
  assert.match(byCompressor.reason, /compressor 16\.0 GiB/);
  const byFree = decide({ machine: { ...base, free: 0 }, working: 5 });
  assert.deepEqual([byFree.limit, byFree.limitedBy], [5, 'memory']);
  assert.match(byFree.reason, /free memory 0\.0 GiB/);
  const byLoad = decide({ machine: { ...base, load: 80 }, working: 5 });
  assert.deepEqual([byLoad.limit, byLoad.limitedBy], [5, 'load']);
  assert.match(byLoad.reason, /load 80\.0 at or above 18 cores/);
});

test('host capacity: hard threshold pauses follow-ups and resumes them once readings recover', () => {
  const studio = (fields = {}) => machine({ total: 36 * GiB, available: 12 * GiB, free: 4 * GiB, compressor: 4 * GiB, load: 4, cores: 18, ...fields });
  const followUps = [{ job: 'f1' }, { job: 'f2' }];
  // Healthy reading (including typical macOS 115 MiB Pages free) and readings between hold and hard (compressor 30%, free 32 MiB, load 24) pause nothing.
  assert.equal(followUpThrottle(studio({ free: 115 * MiB, compressor: 6 * GiB }), CONFIG, followUps).action, 'none');
  assert.equal(followUpThrottle(studio({ compressor: 10.8 * GiB, free: 32 * MiB, load: 24 }), CONFIG, followUps).action, 'none');
  // Past each hard threshold (compressor >= 35%, free <= 16 MiB, critical pressure) pauses running follow-ups and names the figure.
  const byCompressor = followUpThrottle(studio({ compressor: 16 * GiB }), CONFIG, followUps);
  assert.deepEqual([byCompressor.action, byCompressor.jobs], ['pause', ['f1', 'f2']]);
  assert.match(byCompressor.reason!, /compressor 16\.0 GiB/);
  const byFree = followUpThrottle(studio({ free: 0 }), CONFIG, followUps);
  assert.deepEqual([byFree.action, byFree.jobs], ['pause', ['f1', 'f2']]);
  assert.match(byFree.reason!, /free memory 0\.0 GiB/);
  assert.equal(followUpThrottle(studio({ pressure: 4 }), CONFIG, followUps).action, 'pause');
  // A busy processor pauses none, whether its use or its load is read.
  assert.deepEqual([studio({ cpu: 1 }), studio({ load: 80 })].map((m) => followUpThrottle(m, CONFIG, followUps).action), ['none', 'none']);
  // Hysteresis: paused follow-ups stay paused while a memory reading stays in the hold band, and resume once all recover below hold.
  const paused = [{ job: 'f1', paused: true }, { job: 'f2', paused: true }];
  assert.equal(followUpThrottle(studio({ compressor: 10 * GiB }), CONFIG, paused).action, 'none');
  assert.equal(followUpThrottle(studio({ free: 32 * MiB }), CONFIG, paused).action, 'none');
  const resumed = followUpThrottle(studio({ compressor: 6 * GiB, free: 115 * MiB, load: 80 }), CONFIG, paused);
  assert.deepEqual([resumed.action, resumed.jobs], ['resume', ['f1', 'f2']]);
  // Watcher wiring: pauses only running follow-ups (never build workers or follow-ups waiting on the owner), opens and closes their unwatched wait, and resumes them on recovery.
  const jobs: Job[] = [
    { job: 'b1', sessionProvider: 'plain', repo: 'o/r', issue: 1, branch: 'feat/1-a', started: '2026-12-15T10:00:00.000Z' },
    { job: 'f1', sessionProvider: 'plain', repo: 'o/r', pr: 2, followUp: true, branch: 'feat/2-b', started: '2026-12-15T10:00:00.000Z' },
    { job: 'f2', sessionProvider: 'terminal', repo: 'o/r', pr: 3, followUp: true, branch: 'feat/3-c', started: '2026-12-15T10:00:00.000Z', waited: [{ cause: 'owner', from: '2026-12-15T10:02:00.000Z' }] },
  ];
  const running = new Set(['o/r:feat/1-a', 'o/r#2', 'o/r#3']);
  const calls: [string, string][] = [];
  const act = (job: Job, cmd: 'pause' | 'resume') => { calls.push([job.job, cmd]); return cmd === 'pause' ? { paused: true } : { resumed: true }; };
  assert.equal(throttleFollowUps(jobs, running, { config: CONFIG, machine: studio({ compressor: 16 * GiB, free: 0, load: 80 }) }, act, Date.parse('2026-12-15T10:05:00.000Z')), true);
  assert.deepEqual(calls, [['f1', 'pause']]);
  assert.equal(jobs[0]!.paused, undefined);
  assert.equal(jobs[1]!.paused, true);
  assert.equal(jobs[2]!.paused, undefined);
  assert.deepEqual(jobs[1]!.waited, [{ cause: 'unwatched', from: '2026-12-15T10:05:00.000Z' }]);
  // Still in hysteresis band: no resume call.
  assert.equal(throttleFollowUps(jobs, running, { config: CONFIG, machine: studio({ compressor: 10 * GiB }) }, act, Date.parse('2026-12-15T10:08:00.000Z')), false);
  // Readings recover: resumes f1 and closes its wait.
  assert.equal(throttleFollowUps(jobs, running, { config: CONFIG, machine: studio() }, act, Date.parse('2026-12-15T10:11:00.000Z')), true);
  assert.deepEqual(calls, [['f1', 'pause'], ['f1', 'resume']]);
  assert.equal(jobs[1]!.paused, undefined);
  assert.deepEqual(jobs[1]!.waited, [{ cause: 'unwatched', from: '2026-12-15T10:05:00.000Z', to: '2026-12-15T10:11:00.000Z' }]);
});

test('host capacity: the steps a flow run runs at the same time take a slot each, and a follow-up takes that of the worker it replaced', () => {
  const job = (over: Partial<Job>): Job => ({ job: 'f1', sessionProvider: 'plain', repo: 'o/r', branch: 'feat/2-b', agent: 'claude', started: '2026-12-15T10:00:00.000Z', ...over });
  const step = (name: string): Partial<Job> => ({ job: name, flow: { run: 'r1', step: name, occurrence: 1, branchPath: [`reviews:${name}`], kind: 'review' } });
  assert.equal(slotsTaken({ jobs: [job(step('review')), job(step('security'))], running: new Set(['o/r@feat/2-b']) }), 2);
  assert.equal(slotsTaken({ jobs: [job(step('review')), job({ ...step('security'), handled: true })], running: new Set(['o/r@feat/2-b', 'o/r#3']) }), 2);
  // One that waits after its usage limit keeps its slot until it is set aside, and uses no agent.
  const waits = (over: Partial<Job>) => ({ jobs: [job(step('review')), job({ ...step('security'), limited: true, ...over })], running: new Set(['o/r@feat/2-b']) });
  assert.deepEqual([slotsTaken(waits({})), slotsTaken(waits({ waitedOut: true })), workersByAgent(waits({}))], [2, 1, { claude: 1 }]);
  assert.equal(slotsTaken({ jobs: [job({ pr: 2 }), job({ job: 'f2', pr: 2, followUp: true })], running: new Set(['o/r#2']) }), 1);
});

test('host capacity: a paused follow-up is no worker at work, so a busy processor still allows one start beside it', () => {
  const job = (over: Partial<Job>): Job => ({ job: 'f1', sessionProvider: 'plain', repo: 'o/r', pr: 2, followUp: true, branch: 'feat/2-b', started: '2026-12-15T10:00:00.000Z', ...over });
  const limit = (jobs: Job[]) => decide({ machine: machine({ cpu: 0.9 }), working: 1, active: atWork({ jobs, running: new Set(['o/r#2', 'o/r#3']), waiting: new Map() }) }).limit;
  assert.equal(limit([job({ paused: true })]), 2);
  assert.equal(limit([job({})]), 1);
  // A second paused one holds the next start, so no pile of them resumes together.
  assert.equal(limit([job({ paused: true }), job({ job: 'f2', pr: 3, paused: true })]), 1);
});

test('host capacity: a follow-up paused 30 minutes resumes under the same pressure and is not paused again', () => {
  const jobs: Job[] = [{ job: 'f1', sessionProvider: 'plain', repo: 'o/r', pr: 2, followUp: true, branch: 'feat/2-b', started: '2026-12-15T10:00:00.000Z' }];
  const running = new Set(['o/r#2']), calls: [string, string][] = [];
  const act = (job: Job, cmd: 'pause' | 'resume') => { calls.push([job.job, cmd]); return cmd === 'pause' ? { paused: true } : { resumed: true }; };
  const hard = { config: CONFIG, machine: machine({ free: 0, pressure: 4 }) };
  throttleFollowUps(jobs, running, hard, act, Date.parse('2026-12-15T10:05:00.000Z'));
  assert.equal(throttleFollowUps(jobs, running, hard, act, Date.parse('2026-12-15T10:34:59.000Z')), false);
  assert.equal(throttleFollowUps(jobs, running, hard, act, Date.parse('2026-12-15T10:35:00.000Z')), true);
  assert.equal(throttleFollowUps(jobs, running, hard, act, Date.parse('2026-12-15T10:40:00.000Z')), false);
  assert.deepEqual([calls, jobs[0]!.paused, jobs[0]!.waited], [[['f1', 'pause'], ['f1', 'resume']], undefined, [{ cause: 'unwatched', from: '2026-12-15T10:05:00.000Z', to: '2026-12-15T10:35:00.000Z' }]]);
});

test('host capacity: measured CPU use decides over the load average, which stands in only where CPU use is unread', () => {
  // The Mac of 2026-12-19: load 29.7 on 18 cores while every process together kept a quarter of the cores busy, memory normal.
  const mac = machine({ total: 36 * GiB, available: 12 * GiB, free: 4 * GiB, compressor: 2 * GiB, cores: 18, load: 29.7, cpu: 0.25 });
  assert.equal(decide({ machine: mac, working: 2 }).limit > 2, true);
  const busy = decide({ machine: { ...mac, cpu: 0.9 }, working: 2 });
  assert.deepEqual([busy.limit, busy.limitedBy, busy.reason], [2, 'cpu', 'cpu: cpu 90% busy, above 85%']);
  assert.deepEqual([decide({ machine: { ...mac, cpu: 0.85 }, working: 2 }).limit > 2, decide({ machine: { ...mac, cpu: null }, working: 2 }).limitedBy], [true, 'load']);
  // With no worker running or starting, a busy processor allows one worker, up to the hard line and past no other limit.
  const first = (m: Partial<Machine>, pending = 0) => { const d = decide({ machine: { ...mac, ...m }, working: 0, active: 0, memory: { pending } }); return [d.limit, d.limitedBy]; };
  assert.deepEqual([first({ cpu: 0.9 }), first({ cpu: null }), first({ cpu: 0.9 }, 1), first({ cpu: 0.99 }), first({ cpu: null, load: 80 }), first({ cpu: 0.9, pressure: 4 })],
    [[1, 'busy'], [1, 'busy'], [0, 'cpu'], [0, 'cpu'], [0, 'load'], [0, 'memory']]);
  // Slots no worker works in leave the one start open beside them.
  assert.equal(decide({ machine: { ...mac, cpu: 0.9 }, working: 2, active: 0 }).limit, 3);
});

test('host capacity: Windows, whose load average is 0, is read by its CPU use, and a failed CPU reading wedges nothing', () => {
  // Object.assign, not a spread: cpu takes readings Readings does not allow, as a broken reader gives.
  const windows = (cpu: number | null | undefined) => () => Object.assign(reader()(), { platform: 'win32', free: 41 * GiB, load: 0, parallelism: 4 }, { cpu });
  const idle = check(folder({ 'worker-memory.json': SAMPLED }), windows(0.1), 3);
  assert.deepEqual([idle.limit, idle.limitedBy], [4, 'ceiling']);
  const held = check(folder({ 'worker-memory.json': SAMPLED }), windows(0.95), 3);
  assert.deepEqual([held.fits, held.limitedBy], [false, 'cpu']);
  // A broken CPU reading counts as unread: on Windows, with no load average, the limit falls to 2 and holds no start forever; elsewhere
  // the load average decides. An unreadable machine resumes the follow-ups it paused.
  for (const cpu of [null, NaN, 2, undefined]) assert.equal(check(folder({ 'worker-memory.json': SAMPLED }), windows(cpu), 1).limit, 2, String(cpu));
  const linux = () => ({ ...windows(NaN)(), platform: 'linux', procVmstat: () => 'pswpin 0\npswpout 0\n', load: 3.9 });
  assert.deepEqual([check(folder({ 'worker-memory.json': SAMPLED }), linux, 3).limit, check(folder({ 'worker-memory.json': SAMPLED }), () => ({ ...linux(), load: 4 }), 3).limitedBy], [4, 'load']);
  assert.deepEqual(followUpThrottle(null, CONFIG, [{ job: 'f1', paused: true }, { job: 'f2' }]), { action: 'resume', jobs: ['f1'], reason: 'machine unreadable' });
  assert.equal(followUpThrottle(null, CONFIG, [{ job: 'f2' }]).action, 'none');
});

test('host capacity: CPU use is the busy share of every core between two counter readings', () => {
  assert.equal(cpuBusy({ at: 0, idle: 100, total: 200 }, { at: 1, idle: 175, total: 300 }), 0.25);
  // No time passed, or counters that went back (a sleep or a counter reset), give no reading.
  for (const to of [{ at: 1, idle: 100, total: 200 }, { at: 1, idle: 50, total: 300 }, { at: 1, idle: 400, total: 300 }]) assert.equal(cpuBusy({ at: 0, idle: 100, total: 200 }, to), null);
});

test('host capacity: a job whose worker has not run for the idle minutes stops its containers once, until it runs again', () => {
  const idle = new Map();
  const at = (minutes: number, runs: boolean) => idleJobs([{ job: 'w', runs }, { job: 'r', runs: true }], idle, minutes * 60_000, 60);
  assert.deepEqual([at(0, false), at(59, false), at(60, false), at(120, false)], [[], [], ['w'], []]);
  // Its worker runs again: the count starts over.
  assert.deepEqual([at(121, true), at(122, false), at(181, false), at(182, false)], [[], [], [], ['w']]);
  // A job gone from the list leaves the map.
  idleJobs([], idle, 0, 60);
  assert.equal(idle.size, 0);
});

test('gates: the resource nearest to its limit leads, one past it holds, and one past its hard limit comes first', () => {
  const gates = (fields: Partial<Machine>) => gatesOf(machine({ available: 6 * GiB, cpu: 0.4, diskFree: 60 * GiB, ...fields }), 100 * GiB, HOST_DEFAULTS).map((g) => [g.id, Math.round(g.percent), Math.round(g.limit), g.state]);
  assert.deepEqual(gates({}), [['disk', 40, 80, 'ok'], ['cpu', 40, 85, 'ok'], ['memory', 40, 90, 'ok']]);
  assert.deepEqual(gates({ cpu: 0.86 })[0], ['cpu', 86, 85, 'hold']);
  assert.deepEqual(gates({ diskFree: 10 * GiB, compressor: 4 * GiB, cpu: 0.99 }).map(([id, , , state]) => [id, state]), [['memory', 'hard'], ['cpu', 'hold'], ['disk', 'hold']]);
  assert.deepEqual(gates({ compressor: 3 * GiB })[0], ['memory', 40, 90, 'hold']);
  // With a start check's context, a gate holds what a start would.
  const idle = { active: 0, paused: false, estimate: 3 * GiB, pending: 0, lastSwapped: null, lastSwappedAt: null };
  const first = (fields: Partial<Machine>, starts: Partial<typeof idle> = {}) => gatesOf(machine({ available: 6 * GiB, cpu: 0.4, diskFree: 60 * GiB, ...fields }), 100 * GiB, HOST_DEFAULTS, { ...idle, ...starts }).map((g) => [g.id, g.state, g.by])[0];
  assert.deepEqual(first({ cpu: 0.9 }), ['cpu', 'ok', 'alone']);
  assert.deepEqual(first({ cpu: 0.9 }, { active: 1 }), ['cpu', 'hold', 'use']);
  // A follow-up paused for memory keeps memory red until it recovers, and the processor out of it.
  assert.deepEqual([first({ cpu: 0.9 }, { paused: true }), first({ compressor: 3 * GiB }, { paused: true })], [['cpu', 'ok', 'alone'], ['memory', 'hard', 'compressor']]);
  assert.deepEqual(first({ available: 2 * GiB }), ['memory', 'hold', 'room']);
});
