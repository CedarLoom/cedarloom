import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stopAfter } from '../../packages/shared/test/leftovers.mts';
import { fakeHost, type HostData, hostAnswer, openPr, PLUGINS, setup, updatingClaude } from './fixtures.mts';

test('cli: status with a stopped watcher prints the last counts with their age, the jobs and the watcher step as they are now, and --refresh asks the host', () => {
  const { home, cli } = setup(JSON.stringify({ repos: { 'o/r': { path: '/tmp/o-r' } } }));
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
  const { home, file, cli } = setup(JSON.stringify({ repos: { 'o/r': { path: '/tmp/o-r' } } }));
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

test('cli: status names autonomy full while the user config sets it, and config set writes autonomy at the top level and in an entry', () => {
  const { home, file, cli } = setup(JSON.stringify({ repos: { 'o/r': { path: '/tmp/o-r' } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const counts = join(home, 'state', 'cedarloom', 'watcher', 'status-line.json');
  mkdirSync(dirname(counts), { recursive: true });
  writeFileSync(counts, JSON.stringify({ at: new Date().toISOString(), running: 0, steps: 0, next: null, red: [] }));
  const status = () => cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status').stdout.split('\n');
  assert.ok(!status().includes('autonomy: full'));
  const set = cli('config', 'set', 'autonomy.level', 'full');
  assert.equal(set.status, 0, set.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).autonomy, { level: 'full' });
  assert.ok(status().includes('autonomy: full'));
  // An entry's autonomy is one of its keys, not part of the repository's name, and so is each key below it.
  for (const [key, value] of [['level', 'low'], ['actions.removals', 'ask']] as const) {
    const own = cli('config', 'set', `repos.o/r.autonomy.${key}`, value);
    assert.equal(own.status, 0, own.stderr);
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).repos, { 'o/r': { path: '/tmp/o-r', autonomy: { level: 'low', actions: { removals: 'ask' } } } });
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

test('cli: status and todo name a missing and an archived repository once each, keep the other\'s steps, and add no owner step for them', () => {
  const { home, cli } = setup(JSON.stringify({ repos: { 'o/gone': { path: '/tmp/o-gone' }, 'o/old': { path: '/tmp/o-old' }, 'o/r': { path: '/tmp/o-r' } } }));
  const pr = (repo: string) => [openPr(repo, 1, 'CLEAN', { headRefName: 'release-please--branches--main', checks: [] })];
  const host = fakeHost<HostData>(home, hostAnswer, { gone: ['o/gone'], archived: ['o/old'], open: { 'o/old': pr('o/old'), 'o/r': pr('o/r') } });
  const run = cli.env({ PATH: '/usr/bin:/bin' });
  const named = (text: string, repo: string) => text.split('\n').filter((l) => l.includes(`cedarloom watch remove ${repo}`)).length;
  const todo = run('todo', '--json');
  assert.equal(todo.status, 0, todo.stderr);
  assert.deepEqual(JSON.parse(todo.stdout).steps.filter((s: { target: string }) => s.target).map((s: { target: string }) => s.target), ['o/r#1']);
  assert.deepEqual([named(todo.stderr, 'o/gone'), named(todo.stderr, 'o/old'), todo.stderr.split('\n').filter((l) => l.startsWith('warning:')).length], [1, 1, 2], todo.stderr);
  assert.ok(!host.calls().some(([, operation, repo]) => operation === 'list' && repo !== 'o/r'));
  // Counted anew, then from the stored counts.
  for (const args of [['--refresh'], []]) {
    const out = run('status', ...args);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual([named(out.stdout, 'o/gone'), named(out.stdout, 'o/old'), out.stderr.includes('o/gone')], [1, 1, false], out.stdout + out.stderr);
  }
});

test('cli: status names each repository that asks before a build, and none where all say never', () => {
  const { cli } = setup(JSON.stringify({ autonomy: { approvePlans: 'critical' }, repos: { 'acme/shop': { path: '/tmp/acme-shop' }, 'acme/docs': { path: '/tmp/acme-docs', autonomy: { approvePlans: 'never' } } } }));
  const run = cli.env({ PATH: '/usr/bin:/bin' });
  const lines = () => run('status', '--local').stdout.split('\n').filter((l) => l.startsWith('approve plans'));
  const json = () => JSON.parse(run('status', '--local', '--json').stdout).approvePlans;
  assert.deepEqual(lines(), ['approve plans: from critical risk in acme/shop']);
  assert.deepEqual(json(), [{ repo: 'acme/shop', from: 'critical' }]);
  const set = cli('config', 'set', 'autonomy.approvePlans', 'never');
  assert.equal(set.status, 0, set.stderr);
  assert.deepEqual([lines(), json()], [[], []]);
});

test('cli: status reads the cedarloom.json kept under the spelling the watcher polled, and warns of one not read whole', () => {
  const { home, cli } = setup(JSON.stringify({ owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/shop': { stacks: true } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher'), at = new Date().toISOString();
  mkdirSync(state, { recursive: true });
  const polled = (repo: string, file: string | false) => ({ polled: at, answers: { [`repository defaultBranch ["${repo}",["cedarloom.json"]]`]: { at, value: { files: [file] } } } });
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({ owners: {}, pulls: {}, repos: { 'Acme/Shop': polled('Acme/Shop', '{"autonomy":{"approvePlans":"high"}}'), 'Acme/Cut': polled('Acme/Cut', false) } }));
  const status = cli.env({ PATH: '/usr/bin:/bin' })('status', '--local', '--json');
  assert.deepEqual(JSON.parse(status.stdout).approvePlans, [{ repo: 'Acme/Shop', from: 'high' }]);
  assert.match(status.stderr, /approve plans: Acme\/Cut: cedarloom\.json not read/);
});
