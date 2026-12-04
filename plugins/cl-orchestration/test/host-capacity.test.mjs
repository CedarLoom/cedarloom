import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { admit, capacity, estimate, measure, parseHost, parsePs, parseSysctl, parseVmStat, reserved, share, SWAP_BURST, SWAP_DRIFT, SWAP_RATE, WANT_TTL_MS } from '../skills/coordinate/host-capacity.mts';

const GiB = 2 ** 30;
const OFF = { state: 'off', why: 'cswap not installed' };
const CONFIG = { maxWorkers: 'auto', reservePct: 10, usage: 'auto', weeklyReservePct: 10, projects: {} };
// A 10 GiB machine keeps a 1 GiB reserve; with a 1 GiB estimate, available memory of 2 GiB leaves room for one more worker.
const machine = (fields = {}) => ({ available: 2 * GiB, total: 10 * GiB, pressure: 1, swapped: 100 * GiB, load: 1, cores: 8, diskFree: 50 * GiB, ...fields });
const decide = ({ memory = {}, ...fields } = {}) => admit({ machine: machine(), memory: { estimate: GiB, pending: 0, lastSwapped: 100 * GiB, lastSwappedAt: -60_000, ...memory }, usage: OFF, burn: { b5: null, b7: null }, config: CONFIG, working: 1, model: null, diskFloor: 20 * GiB, now: 0, ...fields });

test('host capacity: little available memory starts fewer workers, plenty starts more up to the cores', () => {
  assert.equal(decide().limit, 2);
  assert.equal(decide({ machine: machine({ available: 1.5 * GiB }) }).limit, 1);
  assert.deepEqual([decide({ machine: machine({ available: 40 * GiB }) }).limit, decide({ machine: machine({ available: 40 * GiB }) }).limitedBy], [8, 'ceiling']);
  assert.equal(decide({ machine: machine({ available: 40 * GiB }), config: { ...CONFIG, maxWorkers: 3 } }).limit, 3);
  assert.equal(decide({ machine: machine({ available: 400 * GiB, total: 400 * GiB, cores: 128, load: 0 }) }).limit, 64);
});

test('host capacity: memory exactly at the reserve plus the estimate admits one more, a byte less none', () => {
  assert.equal(decide().limit, 2);
  assert.equal(decide({ machine: machine({ available: 2 * GiB - 1 }) }).limit, 1);
  // A larger reserve takes the room.
  assert.equal(decide({ config: { ...CONFIG, reservePct: 20 } }).limit, 1);
});

test('host capacity: swap growing faster than its rate, critical pressure, load at all cores and disk at the floor each hold every start, warn pressure none', () => {
  const held = (fields) => { const { limit, limitedBy } = decide(fields); return [limit, limitedBy]; };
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
  const limit = (swapped, lastSwappedAt) => decide({ machine: machine({ swapped }), memory: { lastSwappedAt } }).limit;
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
  const spent = { state: 'read', accounts: [{ number: 1, active: true, status: 'relogin_required', age: 10, five: null, seven: null, models: {} }] };
  assert.deepEqual([decide({ usage: spent }).limit, decide({ usage: spent }).limitedBy], [0, 'account']);
});

test('host capacity: host.json is optional, and an unknown setting or a bad value is refused', () => {
  assert.deepEqual(parseHost(null), CONFIG);
  assert.deepEqual(parseHost('{"maxWorkers": 4, "memory": {"reservePct": 15}, "usage": {"enabled": false, "weeklyReservePct": 20}, "projects": {"alpha": {"maxWorkers": 2}}}'), { maxWorkers: 4, reservePct: 15, usage: false, weeklyReservePct: 20, projects: { alpha: 2 } });
  for (const text of ['', '[]', '{"maxWorker": 4}', '{"maxWorkers": 0}', '{"maxWorkers": 65}', '{"maxWorkers": "2"}', '{"memory": {"reservePct": 95}}', '{"usage": {"enabled": true}}', '{"projects": []}', '{"projects": {"alpha": 2}}', '{"projects": {"alpha": {"maxWorkers": 0}}}', '{"projects": {"alpha": {"workers": 1}}}', '{"projects": {"a b": {"maxWorkers": 1}}}']) assert.throws(() => parseHost(text), Error, text);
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
    '',
  ].join('\n');
  assert.deepEqual(parsePs(ps), [{ pid: 200, bytes: 900000 * 1024, codex: false }, { pid: 300, bytes: 400000 * 1024, codex: true }]);
  assert.throws(() => parsePs('PID PPID RSS COMM\n'));
  assert.throws(() => parsePs(''));
});

test('host capacity: vm_stat and sysctl give available memory, swap and pressure, and refuse anything else', () => {
  const vm = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                                     7352.\nPages active:                                 411965.\nPages inactive:                               408998.\nPages purgeable:                                   2.\nSwapins:                                  3180000000.\nSwapouts:                                 3199343323.\n';
  assert.deepEqual(parseVmStat(vm), { available: (7352 + 408998 + 2) * 16384, swapped: 19343323 * 16384 });
  assert.throws(() => parseVmStat(vm.replace('page size of 16384 bytes', '')));
  assert.equal(parseSysctl('2\n'), 2);
  for (const text of ['3\n', '1\n6\n', '', 'sysctl: unknown oid']) assert.throws(() => parseSysctl(text), Error, text);
});

// The readings of a macOS machine with 10 GiB of memory, a 1 GiB reserve, room for the given number of 1 GiB workers and no cswap.
const VM = (gib, swapouts) => `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: ${gib * 65536}.\nPages inactive: 0.\nPages purgeable: 0.\nSwapins: 0.\nSwapouts: ${swapouts}.\n`;
const reader = ({ room = 1, swapouts = 100, vmStat, cswap = () => null } = {}) => () => ({
  platform: 'darwin', ps: () => '1 0 1000 /sbin/launchd\n', vmStat: () => vmStat ?? VM(room + 1, swapouts), sysctl: () => '1\n', procVmstat: () => '', cswap, total: 10 * GiB, free: 0, load: 1, parallelism: 6, diskFree: 50 * GiB,
});
const folder = (files = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-host-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), typeof text === 'string' ? text : JSON.stringify(text));
  return dir;
};
// Ten sampled sessions of 1 GiB each: a measured estimate of 1 GiB.
const SAMPLED = { swap: [], admitted: [], samples: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((pid) => ({ pid, bytes: GiB, at: 1 })) };
const check = (dir, read, working = 0) => capacity({ folder: dir, working, diskFloor: GiB, model: null, project: 'alpha', issue: 'o/alpha#1', running: 0, wants: true }, measure(dir, read));

test('host capacity: an empty or corrupt memory samples file measures with the seed', () => {
  // Room for two 1 GiB workers is less than the 3 GiB seed needs; room for three is enough.
  for (const text of ['', '{corrupt', '{"swap":[],"admitted":[],"samples":[{"pid":1,"bytes":-5,"at":1}]}']) {
    assert.equal(check(folder({ 'worker-memory.json': text }), reader({ room: 2 })).fits, false, text);
    assert.equal(check(folder({ 'worker-memory.json': text }), reader({ room: 3 })).fits, true, text);
  }
});

test('host capacity: the "auto" ceiling is every core, on a Mac with efficiency cores and on Linux', () => {
  // A Mac with 6 performance and 12 efficiency cores, and a Linux machine with 4 cores, each with room for 40 workers.
  const mac = () => ({ ...reader({ room: 40 })(), parallelism: 18 });
  const linux = () => ({ ...reader()(), platform: 'linux', procVmstat: () => 'pswpin 0\npswpout 0\n', free: 41 * GiB, parallelism: 4 });
  for (const [read, limit] of [[mac, 18], [linux, 4]]) {
    const { limit: got, limitedBy } = check(folder({ 'worker-memory.json': SAMPLED }), read);
    assert.deepEqual([got, limitedBy], [limit, 'ceiling']);
  }
});

test('host capacity: a reserved start is charged to memory, a start that only fit is not', () => {
  const dir = folder({ 'worker-memory.json': SAMPLED });
  assert.equal(check(dir, reader({ room: 1 })).fits, true);
  // A recount or a count without a reservation leaves the room free.
  assert.equal(check(dir, reader({ room: 1 })).fits, true);
  reserved(dir, Date.now(), 'alpha', 'o/alpha#1');
  assert.equal(check(dir, reader({ room: 1 })).fits, false);
  assert.equal(check(dir, reader({ room: 2 })).fits, true);
});

test('host capacity: prechecks seconds apart hold every start once swap grows faster than its rate over a minute, and start again when it shrinks', () => {
  const dir = folder({ 'worker-memory.json': SAMPLED });
  const at = (pages, t) => capacity({ folder: dir, working: 0, diskFloor: GiB, model: null, project: 'alpha', issue: 'o/alpha#1', running: 0, wants: true }, measure(dir, reader({ room: 5, swapouts: pages })), () => t).fits;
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
  assert.equal(check(folder({ 'host.json': '{"maxWorkers": 70}' }), reader({ room: 5 })).limit, 0);
  const unreadable = folder();
  mkdirSync(join(unreadable, 'host.json'));
  assert.equal(check(unreadable, reader({ room: 5 })).limit, 0);
  // A host lock folder that does not exist yet is made for the samples.
  assert.equal(check(join(folder(), 'host'), reader({ room: 3 })).fits, true);
});

test('host capacity: the fair share gives a free slot to the project with the fewest running workers, a tie to the oldest want', () => {
  const T = 10 ** 12;
  const want = (project, first, running, last = T) => ({ project, issue: `o/${project}#1`, first, last, running });
  // alpha runs 2 workers and asks for one more slot.
  const deal = (fields) => share({ wants: [], project: 'alpha', issue: 'o/alpha#1', running: 2, free: 1, caps: {}, now: T, ...fields }).fits;
  // beta waits with fewer running workers: the one free slot is beta's, the second alpha's.
  assert.equal(deal({ wants: [want('beta', T - 1000, 0)] }), false);
  assert.equal(deal({ wants: [want('beta', T - 1000, 0)], free: 2 }), true);
  // Running workers equal: the older want first.
  assert.equal(deal({ wants: [want('beta', T - 1000, 2)] }), false);
  assert.equal(deal({ wants: [want('alpha', T - 5000, 2), want('beta', T - 1000, 2)] }), true);
  // A project alone with ready work takes every slot, however many it runs.
  assert.equal(deal({ running: 20 }), true);
  // A want not renewed within WANT_TTL_MS is gone.
  assert.equal(deal({ wants: [want('beta', T - WANT_TTL_MS - 2, 0, T - WANT_TTL_MS - 1)] }), true);
  assert.equal(deal({ wants: [want('beta', T - WANT_TTL_MS, 0, T - WANT_TTL_MS)] }), false);
  // host.json's cap: alpha at its cap takes none, even alone; beta at its cap leaves the slot to alpha.
  assert.equal(deal({ caps: { alpha: 2 } }), false);
  assert.equal(share({ wants: [], project: '__proto__', issue: 'o/p#1', running: 1, free: 1, caps: parseHost('{"projects": {"__proto__": {"maxWorkers": 1}}}').projects, now: T }).fits, false);
  assert.equal(share({ wants: [], project: 'constructor', issue: 'o/c#1', running: 1, free: 1, caps: {}, now: T }).fits, true);
  assert.equal(deal({ wants: [want('beta', T - 1000, 1)], caps: { beta: 1 } }), true);
  // Without a free slot the start waits, and its want keeps its first time with the running count of now.
  const waiting = share({ wants: [want('alpha', T - 5000, 1)], project: 'alpha', issue: 'o/alpha#1', running: 2, free: 0, caps: {}, now: T });
  assert.deepEqual([waiting.fits, waiting.wants], [false, [want('alpha', T - 5000, 2)]]);
});

test('host capacity: a start its own model window holds keeps no want, so another project takes the free slot', () => {
  const dir = folder({ 'worker-memory.json': SAMPLED });
  const week = new Date(Date.now() + 24 * 3_600_000).toISOString();
  const cswap = () => JSON.stringify({ schemaVersion: 1, accounts: [{ number: 1, active: true, usageStatus: 'ok', usageAgeSeconds: 30, usage: { fiveHour: { pct: 10, resetsAt: null }, sevenDay: { pct: 10, resetsAt: week }, scoped: [{ name: 'Model-A', pct: 95, resetsAt: week }] } }] });
  const start = (project, model) => capacity({ folder: dir, working: 0, diskFloor: GiB, model, project, issue: `o/${project}#1`, running: 0, wants: true }, measure(dir, reader({ room: 1, cswap })));
  assert.equal(start('beta', 'model-a').fits, false);
  assert.equal(start('alpha', null).fits, true);
  // Also while memory allows no start either: beta keeps no want for the slot memory frees later.
  const tie = folder({ 'worker-memory.json': SAMPLED });
  const at = (project, model, room) => capacity({ folder: tie, working: 0, diskFloor: GiB, model, project, issue: `o/${project}#1`, running: 0, wants: true }, measure(tie, reader({ room, cswap })));
  assert.equal(at('beta', 'model-a', 0).fits, false);
  assert.equal(at('alpha', null, 1).fits, true);
});
