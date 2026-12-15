import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { logger } from '../watcher/log.mts';
import { conflictedFiles, startedLine } from '../watcher/watch.mts';
import { initRepo } from './git-repo.mjs';

const WATCHER = fileURLToPath(new URL('../watcher/cedarloom.mts', import.meta.url));
const until = async (done) => { for (const end = Date.now() + 30_000; !done() && Date.now() < end;) await sleep(20); };

test('log level: each level writes its lines and those above it, off none; a held start that repeats its class goes at debug', () => {
  const written = (threshold) => {
    const out = [];
    const log = logger(threshold, (line) => out.push(line.replace(/^\S+Z /, '')));
    log('error', 'poll failed: x');
    log('warn', 'o/r#1 runs: not read: y');
    log('info', 'o/r#2: not picked: blocked by #1');
    log('info', 'o/r#2: not picked: blocked by #3');
    log('info', 'o/r#2: not picked: #4 changes a.md');
    log('info', 'o/r#2: build worker w1 started on feat/2-x');
    log('info', 'o/r#2: not picked: blocked by #3');
    log('debug', 'poll done: 1 repositories');
    return out;
  };
  const info = [
    'error poll failed: x',
    'warn o/r#1 runs: not read: y',
    'info o/r#2: not picked: blocked by #1',
    'info o/r#2: not picked: #4 changes a.md',
    'info o/r#2: build worker w1 started on feat/2-x',
    'info o/r#2: not picked: blocked by #3',
  ];
  assert.deepEqual(written('off'), []);
  assert.deepEqual(written('error'), ['error poll failed: x']);
  assert.deepEqual(written('warn'), ['error poll failed: x', 'warn o/r#1 runs: not read: y']);
  assert.deepEqual(written('info'), info);
  assert.deepEqual(written('debug'), [...info.slice(0, 3), 'debug o/r#2: not picked: blocked by #3', ...info.slice(3), 'debug poll done: 1 repositories']);
});

test('log level: watch.logLevel off writes no line, and start --debug runs the watcher at debug whatever the config says', async () => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-log-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(bin, 'gh'), 0o755);
  // No service manager answers, so start runs the supervisor itself; HOME and XDG_CONFIG_HOME keep stop off the user's service files.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { logLevel: 'off' } }));
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), PATH: `${bin}:/usr/bin:/bin` };
  const run = (...args) => JSON.parse(spawnSync(process.execPath, [WATCHER, ...args], { env, encoding: 'utf8' }).stdout);
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  const lines = () => (existsSync(join(dir, 'watcher.log')) ? readFileSync(join(dir, 'watcher.log'), 'utf8') : '').split('\n').filter((l) => /^\S+Z \w+ /.test(l));
  const polled = () => existsSync(join(dir, 'watcher.json')) && JSON.parse(readFileSync(join(dir, 'watcher.json'), 'utf8')).polled !== undefined;
  const pids = [];
  try {
    pids.push(run('start').pid);
    await until(polled);
    assert.equal(polled(), true);
    assert.equal(run('stop').watcher, 'stopped');
    assert.deepEqual(lines(), []);
    pids.push(run('start', '--debug').pid);
    await until(() => lines().some((l) => / debug poll done: /.test(l)));
    assert.equal(run('stop').watcher, 'stopped');
    assert.match(lines()[0], /^\S+Z error started$/);
    assert.ok(lines().some((l) => /^\S+Z debug poll done: 0 repositories$/.test(l)), lines().join('\n'));
  } finally {
    for (const pid of pids) try { process.kill(pid, 'SIGTERM'); } catch { /* ended */ }
  }
});

test('logs json: each line with and without a level as an object with the task or repository it names and a held start\'s reason class; --level warn keeps warnings and errors', () => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-logs-'));
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  // An older watcher's lines without a level, a crash's output without a time, then lines of each level.
  const log = [
    '2026-12-01T10:00:00.000Z started',
    '2026-12-01T10:00:01.000Z o/r#2: not picked: blocked by #1',
    'TypeError: x',
    '    at y (file:1:1)',
    '2026-12-02T10:00:00.000Z error started',
    '2026-12-02T10:00:01.000Z warn o/r#1 runs: not read: y',
    '2026-12-02T10:00:02.000Z info queue o/s#3: held: rate limit',
    '2026-12-02T10:00:03.000Z debug o/r#2: not picked: blocked by #1',
    '2026-12-02T10:00:04.000Z info o/s main: merged #5',
    '',
  ].join('\n');
  writeFileSync(join(dir, 'watcher.log'), log);
  writeFileSync(join(dir, 'watcher.json'), JSON.stringify({ level: 'debug' }));
  const logs = (...args) => spawnSync(process.execPath, [WATCHER, 'logs', ...args], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state') }, encoding: 'utf8' });
  const lines = (...args) => {
    const out = logs(...args);
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout).lines;
  };
  const all = [
    { time: '2026-12-01T10:00:00.000Z', level: 'info', ref: null, text: 'started' },
    { time: '2026-12-01T10:00:01.000Z', level: 'info', ref: 'o/r#2', text: 'o/r#2: not picked: blocked by #1', reason: 'blocked' },
    { time: '2026-12-02T10:00:00.000Z', level: 'error', ref: null, text: 'started' },
    { time: '2026-12-02T10:00:01.000Z', level: 'warn', ref: 'o/r#1', text: 'o/r#1 runs: not read: y' },
    { time: '2026-12-02T10:00:02.000Z', level: 'info', ref: 'o/s#3', text: 'queue o/s#3: held: rate limit', reason: 'rate limit' },
    { time: '2026-12-02T10:00:03.000Z', level: 'debug', ref: 'o/r#2', text: 'o/r#2: not picked: blocked by #1', reason: 'blocked' },
    { time: '2026-12-02T10:00:04.000Z', level: 'info', ref: 'o/s', text: 'o/s main: merged #5' },
  ];
  const out = logs();
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { file: join(dir, 'watcher.log'), bytes: 391, level: 'debug', lines: all });
  assert.deepEqual(lines('--level', 'warn'), [all[2], all[3]]);
  assert.deepEqual(lines('--since', '2026-12-02', '--level', 'info', '-n', '2'), [all[4], all[6]]);
  assert.equal(logs('--level', 'off').status, 2);
});

test('watcher log: conflict log names the files: a conflict follow-up\'s started line names each file git merge-tree left conflicted', () => {
  const repo = mkdtempSync(join(tmpdir(), 'conflict-log-'));
  const git = initRepo(repo);
  for (const f of ['a.txt', 'b.txt', 'c.txt']) writeFileSync(join(repo, f), '1\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feature');
  for (const f of ['a.txt', 'c.txt']) writeFileSync(join(repo, f), 'feature\n');
  git('commit', '-qam', 'feature');
  git('checkout', '-q', 'main');
  for (const f of ['a.txt', 'b.txt', 'c.txt']) writeFileSync(join(repo, f), 'main\n');
  git('commit', '-qam', 'main');
  const merged = spawnSync('git', ['-C', repo, 'merge-tree', '--write-tree', '--name-only', '--no-messages', 'feature', 'main'], { encoding: 'utf8' });
  assert.equal(merged.status, 1, merged.stderr);
  const files = conflictedFiles(merged.stdout);
  assert.deepEqual(files, ['a.txt', 'c.txt']);
  assert.equal(startedLine({ conflict: 'main abc', reasons: ['a merge conflict with main'], failed: [], texts: [] }, files), 'conflict follow-up started: a merge conflict with main; conflicted files: a.txt, c.txt');
  assert.equal(startedLine({ n: 1, head: 'abc', reasons: ['CI red: lint'], failed: ['lint'], texts: [] }, []), 'follow-up 1 started: CI red: lint');
});
