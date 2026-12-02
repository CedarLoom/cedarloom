import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { admit, capacity, estimate, measure, parseHost, parsePs, parseSysctl, parseVmStat, reserved } from '../skills/coordinate/host-capacity.mjs';

const GiB = 2 ** 30;
const OFF = { state: 'off', why: 'cswap not installed' };
const CONFIG = { maxWorkers: 'auto', reservePct: 10, usage: 'auto', weeklyReservePct: 10 };
// A 10 GiB machine keeps a 1 GiB reserve; with a 1 GiB estimate, available memory of 2 GiB leaves room for one more worker.
const machine = (fields = {}) => ({ available: 2 * GiB, total: 10 * GiB, pressure: 1, swapouts: 100, load: 1, cores: 6, diskFree: 50 * GiB, ...fields });
const decide = ({ memory = {}, ...fields } = {}) => admit({ machine: machine(), memory: { estimate: GiB, pending: 0, lastSwapouts: 100, ...memory }, usage: OFF, burn: { b5: null, b7: null }, config: CONFIG, working: 1, model: null, diskFloor: 20 * GiB, now: 0, ...fields });

test('host capacity: little available memory starts fewer workers, plenty starts more up to the performance cores', () => {
  assert.equal(decide().limit, 2);
  assert.equal(decide({ machine: machine({ available: 1.5 * GiB }) }).limit, 1);
  assert.deepEqual([decide({ machine: machine({ available: 40 * GiB }) }).limit, decide({ machine: machine({ available: 40 * GiB }) }).limitedBy], [6, 'ceiling']);
  assert.equal(decide({ machine: machine({ available: 40 * GiB }), config: { ...CONFIG, maxWorkers: 3 } }).limit, 3);
  assert.equal(decide({ machine: machine({ available: 400 * GiB, total: 400 * GiB, cores: 128, load: 0 }) }).limit, 64);
});

test('host capacity: memory exactly at the reserve plus the estimate admits one more, a byte less none', () => {
  assert.equal(decide().limit, 2);
  assert.equal(decide({ machine: machine({ available: 2 * GiB - 1 }) }).limit, 1);
  // A larger reserve takes the room.
  assert.equal(decide({ config: { ...CONFIG, reservePct: 20 } }).limit, 1);
});

test('host capacity: rising swap, elevated pressure, load at the performance cores and disk at the floor each hold every start', () => {
  const held = (fields) => { const { limit, limitedBy } = decide(fields); return [limit, limitedBy]; };
  assert.deepEqual(held({ machine: machine({ swapouts: 101 }) }), [1, 'memory']);
  assert.deepEqual(held({ machine: machine({ pressure: 2 }) }), [1, 'memory']);
  assert.deepEqual(held({ machine: machine({ pressure: 4 }) }), [1, 'memory']);
  assert.deepEqual(held({ machine: machine({ load: 6 }) }), [1, 'load']);
  assert.deepEqual(held({ machine: machine({ load: 5.9 }) }), [2, 'memory']);
  assert.deepEqual(held({ machine: machine({ diskFree: 20 * GiB }) }), [1, 'disk']);
  // No swap counter from an earlier precheck, and Linux's missing pressure level, hold nothing.
  assert.equal(decide({ memory: { lastSwapouts: null }, machine: machine({ swapouts: 10 ** 9, pressure: null }) }).limit, 2);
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
  assert.deepEqual(parseHost('{"maxWorkers": 4, "memory": {"reservePct": 15}, "usage": {"enabled": false, "weeklyReservePct": 20}}'), { maxWorkers: 4, reservePct: 15, usage: false, weeklyReservePct: 20 });
  for (const text of ['', '[]', '{"maxWorker": 4}', '{"maxWorkers": 0}', '{"maxWorkers": 65}', '{"maxWorkers": "2"}', '{"memory": {"reservePct": 95}}', '{"usage": {"enabled": true}}', '{"projects": {}}']) assert.throws(() => parseHost(text), Error, text);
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

test('host capacity: vm_stat and sysctl give available memory, swap, pressure and performance cores, and refuse anything else', () => {
  const vm = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                                     7352.\nPages active:                                 411965.\nPages inactive:                               408998.\nPages purgeable:                                   2.\nSwapouts:                                 3199343323.\n';
  assert.deepEqual(parseVmStat(vm), { available: (7352 + 408998 + 2) * 16384, swapouts: 3199343323 });
  assert.throws(() => parseVmStat(vm.replace('page size of 16384 bytes', '')));
  assert.deepEqual(parseSysctl('2\n6\n'), { pressure: 2, cores: 6 });
  // A Mac without performance levels prints the pressure level alone.
  assert.deepEqual(parseSysctl('1\n'), { pressure: 1, cores: null });
  for (const text of ['3\n6\n', '1\n0\n', '', 'sysctl: unknown oid']) assert.throws(() => parseSysctl(text), Error, text);
});

// The readings of a macOS machine with 10 GiB of memory, a 1 GiB reserve, room for the given number of 1 GiB workers and no cswap.
const VM = (gib, swapouts) => `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: ${gib * 65536}.\nPages inactive: 0.\nPages purgeable: 0.\nSwapouts: ${swapouts}.\n`;
const reader = ({ room = 1, swapouts = 100, vmStat, cswap = () => null } = {}) => () => ({
  platform: 'darwin', ps: () => '1 0 1000 /sbin/launchd\n', vmStat: () => vmStat ?? VM(room + 1, swapouts), sysctl: () => '1\n6\n', procVmstat: () => '', cswap, total: 10 * GiB, free: 0, load: 1, parallelism: 6, diskFree: 50 * GiB,
});
const folder = (files = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-host-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), typeof text === 'string' ? text : JSON.stringify(text));
  return dir;
};
// Ten sampled sessions of 1 GiB each: a measured estimate of 1 GiB.
const SAMPLED = { swapouts: 100, admitted: [], samples: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((pid) => ({ pid, bytes: GiB, at: 1 })) };
const check = (dir, read, working = 0) => capacity({ folder: dir, working, diskFloor: GiB, model: null }, measure(dir, read));

test('host capacity: an empty or corrupt memory samples file measures with the seed', () => {
  // Room for two 1 GiB workers is less than the 3 GiB seed needs; room for three is enough.
  for (const text of ['', '{corrupt', '{"swapouts":null,"admitted":[],"samples":[{"pid":1,"bytes":-5,"at":1}]}']) {
    assert.equal(check(folder({ 'worker-memory.json': text }), reader({ room: 2 })).fits, false, text);
    assert.equal(check(folder({ 'worker-memory.json': text }), reader({ room: 3 })).fits, true, text);
  }
});

test('host capacity: a reserved start is charged to memory, a start that only fit is not', () => {
  const dir = folder({ 'worker-memory.json': SAMPLED });
  assert.equal(check(dir, reader({ room: 1 })).fits, true);
  // A recount or a count without a reservation leaves the room free.
  assert.equal(check(dir, reader({ room: 1 })).fits, true);
  reserved(dir, Date.now());
  assert.equal(check(dir, reader({ room: 1 })).fits, false);
  assert.equal(check(dir, reader({ room: 2 })).fits, true);
});

test('host capacity: the next precheck holds every start while swap grows', () => {
  const dir = folder({ 'worker-memory.json': SAMPLED });
  assert.equal(check(dir, reader({ room: 5, swapouts: 150 })).fits, false);
  assert.equal(check(dir, reader({ room: 5, swapouts: 150 })).fits, true);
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
