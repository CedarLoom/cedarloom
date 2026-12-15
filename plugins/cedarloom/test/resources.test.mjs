import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attribute, parseProcesses, readResources, sharedBy } from '../watcher/resources.mts';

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
300     1    12000  0.0 /opt/homebrew/libexec/podman/vfkit --cpus 6 --memory 12288
301     1    40000  0.5 /opt/homebrew/libexec/podman/gvproxy -mtu 1500
400     1    80000  1.0 node /usr/lib/node_modules/@cedarloom/app/dist/cli.js
500     1    20000  0.0 /usr/bin/node /p/monitor/scan.mts --json
600     1     9000  0.0 /bin/zsh -c grep cedarloom-app /p/watcher/cedarloom.mts
700   600     1000  0.0 /usr/bin/node /p/watcher/cedarloom.mts resources
`;
const JOBS = [
  { job: 'job-a', repo: 'o/r', number: 7, agent: 'claude', model: 'opus', started: '2026-12-15T08:00:00Z', worktree: '/s/session/plain/job-a/worktree' },
  { job: 'job-b', repo: 'o/r', number: 8, agent: null, model: null, started: '2026-12-15T09:00:00Z', worktree: null },
  { job: 'job-c', repo: 'o/r', number: 9, agent: null, model: null, started: '2026-12-15T09:30:00Z', worktree: null },
];
const CONTEXT = { jobs: JOBS, supervisor: 100, run: 101, plugin: '/p/' };

test('resources: each process counts once, in the most specific component, a worker with all its descendants', () => {
  const [workers, watcher, app, sandbox, other] = attribute(parseProcesses(PS), { ...CONTEXT, self: 700 });
  // A worker's grandchild counts under that worker; a worker the watcher started counts there, not under the watcher; a job with no process has no row.
  assert.deepEqual(workers.children.map((w) => [w.job, w.rssBytes, w.processes]), [['job-a', 440000 * KiB, 3], ['job-b', 7000 * KiB, 1]]);
  assert.deepEqual(watcher.children.map((c) => [c.id, c.rssBytes, c.processes]), [['supervisor', 5000 * KiB, 1], ['run', 40000 * KiB, 1], ['children', 30000 * KiB, 1]]);
  assert.deepEqual([app.rssBytes, app.processes], [80000 * KiB, 1]);
  assert.deepEqual([sandbox.rssBytes, sandbox.processes, sandbox.vmBytes], [52000 * KiB, 2, 12288 * MiB]);
  // A shell command that only names a CedarLoom path and the reading process itself count nowhere.
  assert.deepEqual([other.rssBytes, other.processes], [20000 * KiB, 1]);
});

test('resources: status JSON carries the machine, the total as the sum of the components, and each component with its use', () => {
  const vmStat = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:  1000.\nPages inactive:  1000.\nPages purgeable:  0.\nPages occupied by compressor:  2048.\nSwapins:  0.\nSwapouts:  0.\n';
  const read = () => ({ platform: 'darwin', ps: () => '', vmStat: () => vmStat, sysctl: () => '1', procVmstat: () => '', usage: () => [], total: 64 * 2 ** 30, free: 0, load: 3.5, parallelism: 12, diskFree: 0 });
  const r = readResources(CONTEXT, read, () => PS, () => [{ Labels: { 'devcontainer.local_folder': '/s/session/plain/job-a/worktree' } }, { Labels: null }]);
  assert.deepEqual(r.machine, { totalBytes: 64 * 2 ** 30, usedBytes: 64 * 2 ** 30 - 2000 * 16384, compressedBytes: 2048 * 16384, pressure: 'normal', load: 3.5, cores: 12 });
  // 12 processes: all but launchd and the zsh; its child counts as other, since this test's own pid is not in the table.
  assert.deepEqual(r.total, { rssBytes: (5000 + 40000 + 30000 + 7000 + 40000 + 300000 + 100000 + 12000 + 40000 + 80000 + 20000 + 1000) * KiB, cpuPercent: 27.8, processes: 12 });
  assert.deepEqual(r.components.map((c) => c.id), ['workers', 'watcher', 'app', 'sandbox', 'other']);
  assert.equal(r.components.find((c) => c.id === 'sandbox').shared, true);
});

test('resources: the sandbox is shared only while a running container is not a job\'s', () => {
  const ours = { Labels: { 'com.docker.compose.project.working_dir': '/s/session/plain/job-a/worktree/.devcontainer' } };
  assert.equal(sharedBy([ours], ['/s/session/plain/job-a/worktree']), false);
  assert.equal(sharedBy([ours, { Labels: { 'devcontainer.local_folder': '/home/me/site' } }], ['/s/session/plain/job-a/worktree']), true);
});
