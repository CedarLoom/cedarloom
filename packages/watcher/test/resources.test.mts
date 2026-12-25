import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Readings } from '../src/capacity.mts';
import { keepReading, pastReadings } from '../src/day-readings.mts';
import { attribute, keepPoll, parseCwds, parseProcesses, type Reading, readResources } from '../src/resources.mts';

const KiB = 1024, MiB = 2 ** 20;
// pid ppid rss(KiB) %cpu command
const PS = `
  1     0     1000  0.0 /sbin/launchd
100     1     5000  0.1 /usr/bin/node /p/watcher/cedarloom.mts supervise info
101   100    40000  0.2 /usr/bin/node /p/watcher/cedarloom.mts run info
102   101    30000  1.0 /usr/bin/gh api graphql
103   101     7000  0.0 /usr/bin/node /p/providers/session/plain.mts run /s/session/plain/job-b/job.json
200     1    40000  0.0 /usr/bin/node /p/providers/session/plain.mts run /s/session/plain/job-a/job.json
201   200   300000  5.0 /opt/bin/claude --model opus
202   201   100000 20.0 /usr/bin/node node_modules/.bin/vitest
250     1     2000  0.0 /bin/zsh -l
251   250   200000  3.0 /opt/bin/codex exec --model gpt
260     1    60000  1.0 /opt/bin/agy --model gemini
300     1    12000  0.0 /opt/homebrew/libexec/podman/vfkit --cpus 6 --memory 12288
301     1    40000  0.5 /opt/homebrew/libexec/podman/gvproxy -mtu 1500
302     1  9000000 80.0 /System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine
310     1     3000  0.0 /usr/bin/conmon --api-version 1 -c aaa111 -u aaa111
311   310    50000  2.0 /usr/bin/node server.js
320     1     3000  0.0 /usr/bin/conmon --api-version 1 -c bbb222 -u bbb222
330     1    15000  0.0 /usr/local/bin/vfkit --memory 4096 --bootloader minikube
400     1    80000  1.0 node /usr/lib/node_modules/@cedarloom/app/dist/cli.js
500     1    20000  0.0 /usr/bin/node --import ./env.mjs /p/monitor/scan.mts --json
600     1     9000  0.0 /bin/zsh -c grep cedarloom-app /p/watcher/cedarloom.mts
700   650     1000  0.0 /usr/bin/node /p/watcher/cedarloom.mts resources
650     1     4000  0.0 /usr/bin/node /usr/lib/node_modules/@cedarloom/cli/dist/cedarloom.mjs resources
`;
const JOBS: Parameters<typeof attribute>[1]['jobs'] = [
  { job: 'job-a', repo: 'o/r', number: 7, agent: 'claude', model: 'opus', started: '2026-12-15T08:00:00Z', worktree: '/s/session/plain/job-a/worktree' },
  { job: 'job-b', repo: 'o/r', number: 8, agent: null, model: null, started: '2026-12-15T09:00:00Z', worktree: null },
  { job: 'job-c', repo: 'o/r', number: 9, agent: 'codex', model: 'gpt', started: '2026-12-15T09:30:00Z', worktree: '/w/job-c' },
  { job: 'job-d', repo: 'o/r', number: 10, agent: null, model: null, started: '2026-12-15T10:00:00Z', worktree: '/w/job-d' },
  { job: 'job-e', repo: 'o/r', number: 11, agent: 'antigravity', model: null, started: '2026-12-15T10:30:00Z', worktree: '/tmp/w/job-e', real: '/private/tmp/w/job-e' },
];
const CONTEXT = { jobs: JOBS, supervisor: 100, run: 101, plugin: '/p/' };
// The codex agent of a terminal or Orca worker names neither its job nor its worktree: its working folder does.
const CWD = new Map([[251, '/w/job-c/packages'], [250, '/home/me'], [260, '/private/tmp/w/job-e']]);

test('resources: each process counts once, in the most specific component, a worker with all its descendants', () => {
  const [workers, watcher, app, sandbox, other] = attribute(parseProcesses(PS), { ...CONTEXT, self: [700, 650], cwd: CWD, containers: { ids: ['aaa111'], shared: true } });
  // A worker's grandchild counts under that worker, a worker the watcher started there and not under the watcher, an agent by its working
  // folder, also under the worktree's real path; a job with no process has no row.
  assert.ok(workers?.id === 'workers' && watcher?.id === 'watcher' && app && sandbox?.id === 'sandbox' && other);
  assert.deepEqual(workers.children.map((w) => [w.job, w.rssBytes, w.processes]), [['job-a', 440000 * KiB, 3], ['job-b', 7000 * KiB, 1], ['job-c', 200000 * KiB, 1], ['job-e', 60000 * KiB, 1]]);
  assert.deepEqual(watcher.children.map((c) => [c.id, c.rssBytes, c.processes]), [['supervisor', 5000 * KiB, 1], ['run', 40000 * KiB, 1], ['children', 30000 * KiB, 1]]);
  assert.deepEqual([app.rssBytes, app.processes], [80000 * KiB, 1]);
  // Podman's VM with the one Virtualization service, and a job container's monitor with its process; another tool's VM and container are not CedarLoom's.
  assert.deepEqual([sandbox.rssBytes, sandbox.processes, sandbox.vmBytes, sandbox.shared], [(12000 + 40000 + 9000000 + 3000 + 50000) * KiB, 5, 12288 * MiB, true]);
  // A shell command that only names a CedarLoom path, the reading process and the cedarloom command that started it count nowhere.
  assert.deepEqual([other.rssBytes, other.processes], [20000 * KiB, 1]);
});

test('resources: in a checkout, a script of its packages counts as another CedarLoom process', () => {
  const scan = fileURLToPath(new URL('../../monitor/src/scan.mts', import.meta.url));
  const other = attribute(parseProcesses(`500 1 20000 0.0 /usr/bin/node ${scan} --json`), { ...CONTEXT, self: [], cwd: new Map(), containers: null }).at(-1)!;
  assert.deepEqual([other.id, other.processes], ['other', 1]);
});

test('resources: status JSON carries the machine, the total as the sum of the components, and each component with its use', () => {
  const vmStat = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:  1000.\nPages inactive:  1000.\nPages purgeable:  0.\nPages occupied by compressor:  2048.\nSwapins:  0.\nSwapouts:  0.\n';
  const read = (): Readings => ({ platform: 'darwin', ps: () => '', vmStat: () => vmStat, sysctl: () => '1', procVmstat: () => '', usage: () => [], total: 64 * 2 ** 30, free: 0, cpu: null, load: 3.5, parallelism: 12, diskFree: 0, diskTotal: 100 * 2 ** 30 });
  const r = readResources(CONTEXT, read, () => PS, () => CWD, () => null);
  assert.deepEqual(r.machine, { totalBytes: 64 * 2 ** 30, usedBytes: 64 * 2 ** 30 - 2000 * 16384, compressedBytes: 2048 * 16384, freeBytes: 1000 * 16384, pressure: 'normal', load: 3.5, cores: 12, diskFreeBytes: 0, diskTotalBytes: 100 * 2 ** 30 });
  assert.deepEqual(r.holds, { compressedBytes: 16 * 2 ** 30, freeBytes: 64 * MiB });
  // This test's own pid is not in the table, so the cedarloom command and the script it started count as other; without the
  // containers read, no container monitor counts and shared is unknown.
  assert.deepEqual(r.total, { rssBytes: (5000 + 40000 + 30000 + 7000 + 440000 + 200000 + 12000 + 40000 + 9000000 + 80000 + 20000 + 1000 + 4000) * KiB, cpuPercent: 110.8, processes: 15 });
  assert.deepEqual(r.components.map((c) => [c.id, c.processes]), [['workers', 5], ['watcher', 3], ['app', 1], ['sandbox', 3], ['other', 3]]);
  const sandbox = r.components.find((c) => c.id === 'sandbox');
  assert.equal(sandbox?.id === 'sandbox' && sandbox.shared, null);
});

test('resources: a working folder lsof escapes outside ASCII reads as the folder', () => {
  assert.deepEqual(parseCwds('p42\nfcwd\nn/Users/j\\xc3\\xbcrgen/w\np43\nfcwd\nn/tmp\n'), new Map([[42, '/Users/jürgen/w'], [43, '/tmp']]));
});

test('resources: history: each kept reading drops the lines older than 24 hours before its time, and the file stays under 1 MiB', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'resources-')), 'resources.jsonl');
  const reading = (at: string, pressure = 'normal'): Reading => ({ at, machine: { usedBytes: 8 * 2 ** 30, pressure }, components: { workers: { rssBytes: 1, cpuPercent: 2 }, watcher: { rssBytes: 3, cpuPercent: 0.5 } } });
  keepReading(file, reading('2026-12-14T09:00:00.000Z'));
  keepReading(file, reading('2026-12-14T11:00:00.000Z'));
  keepReading(file, reading('2026-12-15T10:00:00.000Z'));
  const ats = () => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line).at);
  assert.deepEqual(ats(), ['2026-12-14T11:00:00.000Z', '2026-12-15T10:00:00.000Z']);
  // 300 readings of 4 KiB within the day would be 1.2 MiB: the oldest go first.
  for (let m = 0; m < 300; m++) keepReading(file, reading(new Date(Date.parse('2026-12-16T00:00:00.000Z') + m * 60_000).toISOString(), 'x'.repeat(4096)));
  assert.ok(statSync(file).size < 2 ** 20, String(statSync(file).size));
  assert.equal(ats().at(-1), '2026-12-16T04:59:00.000Z');
});

test('resources: history: a poll whose reading fails logs one warning and goes on', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'resources-')), 'resources.jsonl');
  const warned: string[] = [];
  keepPoll(file, () => { throw new Error('ps output unreadable'); }, (line) => warned.push(line));
  assert.equal(warned.length, 1);
  assert.match(warned[0]!, /ps output unreadable/);
});

test('resources report the hold thresholds from host.json or defaults alongside machine.freeBytes', () => {
  const vmStat = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:  500.\nPages inactive:  1000.\nPages purgeable:  0.\nPages occupied by compressor:  4096.\nSwapins:  0.\nSwapouts:  0.\n';
  const read = (): Readings => ({ platform: 'darwin', ps: () => '', vmStat: () => vmStat, sysctl: () => '1', procVmstat: () => '', usage: () => [], total: 32 * 2 ** 30, free: 0, cpu: null, load: 1.0, parallelism: 8, diskFree: 0, diskTotal: 100 * 2 ** 30 });
  const folder = mkdtempSync(join(tmpdir(), 'resources-host-'));
  const defaults = readResources({ ...CONTEXT, folder }, read, () => PS, () => CWD, () => null);
  assert.equal(defaults.machine.freeBytes, 500 * 16384);
  assert.equal(defaults.machine.compressedBytes, 4096 * 16384);
  assert.deepEqual(defaults.holds, { compressedBytes: 8 * 2 ** 30, freeBytes: 64 * MiB });

  writeFileSync(join(folder, 'host.json'), JSON.stringify({ memory: { compressorPct: 30, minFreeMiB: 128 } }));
  const custom = readResources({ ...CONTEXT, folder }, read, () => PS, () => CWD, () => null);
  assert.deepEqual(custom.holds, { compressedBytes: Math.round(0.3 * 32 * 2 ** 30), freeBytes: 128 * MiB });

  writeFileSync(join(folder, 'host.json'), '{bad json');
  const invalid = readResources({ ...CONTEXT, folder }, read, () => PS, () => CWD, () => null);
  assert.equal(invalid.holds, null);
});

test('readings keep the compressor and free memory, and lines without them still read', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'resources-past-')), 'resources.jsonl');
  const old = { at: '2026-12-15T10:00:00.000Z', machine: { usedBytes: 8 * 2 ** 30, pressure: 'normal' }, components: { workers: { rssBytes: 1, cpuPercent: 2 } } };
  writeFileSync(file, `${JSON.stringify(old)}\n`);
  const vmStat = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:  750.\nPages inactive:  1000.\nPages purgeable:  0.\nPages occupied by compressor:  3000.\nSwapins:  0.\nSwapouts:  0.\n';
  const read = (): Readings => ({ platform: 'darwin', ps: () => '', vmStat: () => vmStat, sysctl: () => '1', procVmstat: () => '', usage: () => [], total: 32 * 2 ** 30, free: 0, cpu: null, load: 1.0, parallelism: 8, diskFree: 0, diskTotal: 100 * 2 ** 30 });
  const warned: string[] = [];
  keepPoll(file, () => ({ ...readResources(CONTEXT, read, () => PS, () => CWD, () => null), at: '2026-12-15T12:00:00.000Z' }), (line) => warned.push(line));
  assert.deepEqual(warned, []);
  const past = pastReadings<Reading>(file, '2026-12-15T09:00:00.000Z');
  assert.equal(past.length, 2);
  assert.deepEqual(past[0]!.machine, { usedBytes: 8 * 2 ** 30, pressure: 'normal' });
  assert.deepEqual(past[1]!.machine, { usedBytes: 32 * 2 ** 30 - 1750 * 16384, compressedBytes: 3000 * 16384, freeBytes: 750 * 16384, pressure: 'normal' });
});

test('resources: a job whose worktree is slot 1 does not claim a process that names slot 10', () => {
  const ps = `
  1     0  1000  0.0 /sbin/launchd
600     1  2000  0.0 /usr/bin/node /p/providers/session/plain.mts run /s/slots/repo-0123456789ab/10/x
601     1  3000  0.0 /usr/bin/node /p/providers/session/plain.mts run /s/slots/repo-0123456789ab/1/x
`;
  const job = (id: string, n: number) => ({ job: id, repo: 'o/r', number: null, agent: null, model: null, started: '2026-12-15T00:00:00Z', worktree: `/s/slots/repo-0123456789ab/${n}` });
  const a = '00000000-0000-4000-8000-00000000000a', b = '00000000-0000-4000-8000-00000000000b';
  const [workers] = attribute(parseProcesses(ps), { jobs: [job(a, 1), job(b, 10)], supervisor: null, run: null, plugin: '/p', self: [], cwd: new Map(), containers: null });
  assert.ok(workers?.id === 'workers');
  assert.deepEqual(workers.children.map((w) => [w.job, w.rssBytes]), [[a, 3000 * KiB], [b, 2000 * KiB]]);
});
