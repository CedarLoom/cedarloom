import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startTime } from '@cedarloom/shared/lock';
import { stopAfter } from '../../packages/shared/test/leftovers.mts';
import { parses, PLUGINS, setup, updatingClaude } from './fixtures.mts';

test('status: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['status', '--json'], { name: 'status', json: true, refresh: false, local: false }],
    [['status', '--refresh'], { name: 'status', json: false, refresh: true, local: false }],
  ], [
    ['status', '--json=1'], ['status', '--refresh', '--local']
  ]);
});

test('cli: status and status --json print the stored counts while they are fresh, with a gh that fails every call', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const counts = join(home, 'state', 'cedarloom', 'watcher', 'status-line.json');
  mkdirSync(dirname(counts), { recursive: true });
  const stored = { at: new Date().toISOString(), running: 2, steps: 7, next: 'o/r#5', red: [] };
  writeFileSync(counts, JSON.stringify(stored));
  const status = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status');
  assert.equal(status.status, 0, status.stderr);
  assert.equal(status.stdout.split('\n')[0], 'cedarloom: 0 running, 7 owner steps, next o/r#5');
  const json = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).counts, { ...stored, running: 0 });
});

test('cli: status with a stopped watcher prints the last counts with their age, the jobs and the watcher step as they are now, and --refresh asks the host', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const counts = join(home, 'state', 'cedarloom', 'watcher', 'status-line.json');
  mkdirSync(dirname(counts), { recursive: true });
  const at = new Date(Date.now() - 60 * 60_000).toISOString();
  writeFileSync(counts, JSON.stringify({ at, running: 2, steps: 7, next: 'o/r#5', red: [], watcher: true }));
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const status = run('status');
  assert.equal(status.status, 0, status.stderr);
  assert.equal(status.stdout.split('\n')[0], 'cedarloom: 0 running, 8 owner steps, next o/r#5 (60m ago)');
  const json = run('status', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).counts, { at, running: 0, steps: 8, next: 'o/r#5', red: [] });
  const refresh = run('status', '--json', '--refresh');
  assert.equal(refresh.status, 1, refresh.stderr);
  assert.equal(JSON.parse(refresh.stdout).counts, null);
});

test('cli: status --json exits 1 after a warning with its document whole, the part not read null, and prints the error document on an error', () => {
  const { home, file, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // No stored counts: the live read fails at gh and warns.
  const warned = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status', '--json');
  assert.equal(warned.status, 1, warned.stderr);
  assert.match(warned.stderr, /^warning: /m);
  assert.equal(JSON.parse(warned.stdout).counts, null);
  // --local asks no host, so the missing counts are no failed read.
  const local = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status', '--json', '--local');
  assert.equal(local.status, 0, local.stderr);
  const { counts, resources, memory } = JSON.parse(local.stdout);
  assert.deepEqual([counts, resources, memory], [null, null, null]);
  writeFileSync(file, '{');
  const broken = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status', '--json');
  assert.notEqual(broken.status, 0);
  assert.deepEqual(JSON.parse(broken.stdout), { error: { code: 'failed', params: {} } });
});

test('cli: status names autonomy full while the user config sets it, and config set writes autonomy at the top level and in a watch entry and refuses the keys it took the place of', () => {
  const { home, file, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const counts = join(home, 'state', 'cedarloom', 'watcher', 'status-line.json');
  mkdirSync(dirname(counts), { recursive: true });
  writeFileSync(counts, JSON.stringify({ at: new Date().toISOString(), running: 0, steps: 0, next: null, red: [] }));
  const status = () => cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status').stdout.split('\n');
  assert.ok(!status().includes('autonomy: full'));
  assert.match(cli('config', 'set', 'needsHuman', 'never').stderr, /needsHuman: autonomy\.level, autonomy\.levels and autonomy\.actions take the place of/);
  const set = cli('config', 'set', 'autonomy.level', 'full');
  assert.equal(set.status, 0, set.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).autonomy, { level: 'full' });
  assert.ok(status().includes('autonomy: full'));
  // A watch entry's autonomy is one of its keys, not part of the repository's name, and so is each key below it.
  for (const [key, value] of [['level', 'low'], ['actions.removals', 'ask']] as const) {
    const own = cli('config', 'set', `watch.repos.o/r.autonomy.${key}`, value);
    assert.equal(own.status, 0, own.stderr);
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).watch.repos, { 'o/r': { path: '/tmp/o-r', autonomy: { level: 'low', actions: { removals: 'ask' } } } });
});

test('cli: status shows the compressor, free memory and load from the machine-wide readings', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'status-line.json'), JSON.stringify({ at: new Date().toISOString(), running: 1, steps: 0, next: null, red: [] }));
  const GiB = 2 ** 30;
  const machine = { free: 0, available: 2 * GiB, compressor: 16.4 * GiB, total: 36 * GiB, pressure: 4, swapped: 0, load: 87.8, cores: 18, diskFree: 50 * GiB };
  writeFileSync(join(state, 'watcher.json'), JSON.stringify({ machine }));
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^machine: free 0\.0 GiB of 36\.0 GiB, available 2\.0 GiB, compressor 16\.4 GiB, load 87\.8 of 18 cores, pressure critical, disk 50\.0 GiB free$/m);
  const json = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).machine, machine);
});

test('cli: status says how many more agents fit and what limits them, and nothing without a recent check', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'status-line.json'), JSON.stringify({ at: new Date().toISOString(), running: 1, steps: 0, next: null, red: [] }));
  // Only a running watcher's room counts: this test's own process stands for it.
  const host = { name: 'host', workers: 2, open: 0, starting: 0, maxOpenPullRequests: 20 };
  const lines = (room: unknown) => {
    writeFileSync(join(state, 'watcher.json'), JSON.stringify({ pid: process.pid, started: startTime(process.pid), scopes: [{ ...host, room }] }));
    const out = cli.env({ PATH: '/usr/bin:/bin' })('status');
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.split('\n').filter((l) => l.includes('room for'));
  };
  assert.deepEqual(lines({ limit: 5, limitedBy: 'memory', reason: 'memory: x', other: null }), ['2 working, room for 3 more']);
  assert.deepEqual(lines({ limit: 0, limitedBy: 'fault', reason: 'ponytail is damaged', other: null }), ['2 working, room for 0 more. Limit: ponytail is damaged']);
  assert.deepEqual(lines({ limit: 2, limitedBy: 'memory', reason: 'memory: x', other: null }), ['2 working, room for 0 more. Limit: memory']);
  assert.deepEqual(lines(null), []);
});

test('cli: a watcher an update ended and did not start again shows in status and as a todo step, until it is started', (t) => {
  const { home, env, cli } = setup('{}\n');
  stopAfter(t, home);
  const { bin } = updatingClaude(home, join(PLUGINS, 'cedarloom'));
  const path = { PATH: `${bin}:/usr/bin:/bin` };
  const run = cli.env(path);
  const step = () => JSON.parse(run('todo', '--json').stdout).steps.find((s: { kind: string }) => s.kind === 'watcher');
  assert.equal(run('start').status, 0);
  const log = join(home, 'state', 'cedarloom', 'watcher', 'watcher.log');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const end = Date.now() + 30_000; Date.now() < end && !(existsSync(log) && readFileSync(log, 'utf8').includes(' started\n'));) Atomics.wait(pause, 0, 0, 100);
  const ended = spawnSync(process.execPath, [fileURLToPath(new URL('../../packages/watcher/src/cedarloom.mts', import.meta.url)), 'end'], { env: { ...env, ...path, CEDARLOOM_END_REASON: 'update' }, encoding: 'utf8' });
  assert.equal(ended.status, 0, ended.stderr);
  assert.match(run('status').stdout, /^an update ended the watcher and did not start it again: cedarloom start$/m);
  assert.equal(step().reason, 'the watcher is not running: an update ended it and did not start it again');
  assert.equal(run('start').status, 0);
  assert.ok(!run('status').stdout.includes('an update ended the watcher'));
  assert.equal(step(), undefined);
});
