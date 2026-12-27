import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { logger } from '@cedarloom/shared/log';
import { conflictedFiles, startedLine } from '../src/watch.mts';
import { picturesOnly } from '../src/starts/failed-runs.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { stopAfter } from '../../shared/test/leftovers.mts';

const WATCHER = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const until = async (done: () => boolean) => { for (const end = Date.now() + 30_000; !done() && Date.now() < end;) await sleep(20); };

test('log level: each level writes its lines and those above it, off none; a held start that repeats its class goes at debug', () => {
  const written = (threshold: Parameters<typeof logger>[0]) => {
    const out: string[] = [];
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

test('log level: watch.logLevel off writes no line, and start --debug runs the watcher at debug whatever the config says', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-log-'));
  stopAfter(t, root);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(bin, 'gh'), 0o755);
  // No service manager answers, so start runs the supervisor itself; HOME and XDG_CONFIG_HOME keep stop off the user's service files.
  for (const name of ['launchctl', 'systemctl']) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { logLevel: 'off' } }));
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), PATH: `${bin}:/usr/bin:/bin` };
  const run = (...args: string[]) => JSON.parse(spawnSync(process.execPath, [WATCHER, ...args], { env, encoding: 'utf8' }).stdout);
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  const lines = () => (existsSync(join(dir, 'watcher.log')) ? readFileSync(join(dir, 'watcher.log'), 'utf8') : '').split('\n').filter((l) => /^\S+Z \w+ /.test(l));
  const polled = () => existsSync(join(dir, 'watcher.json')) && JSON.parse(readFileSync(join(dir, 'watcher.json'), 'utf8')).polled !== undefined;
  run('start');
  await until(polled);
  assert.equal(polled(), true);
  assert.equal(run('stop').watcher, 'stopped');
  assert.deepEqual(lines(), []);
  run('start', '--debug');
  await until(() => lines().some((l) => / debug poll done: /.test(l)));
  assert.equal(run('stop').watcher, 'stopped');
  assert.match(lines()[0]!, /^\S+Z error started$/);
  assert.ok(lines().some((l) => /^\S+Z debug poll done: 0 repositories$/.test(l)), lines().join('\n'));
});

test('logs json: each line as an object with the task or repository it names and a held start\'s reason class; --level warn keeps warnings and errors', () => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-logs-'));
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  // A crash's output without a time or a level, then lines of each level.
  const log = [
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
  const logs = (...args: string[]) => spawnSync(process.execPath, [WATCHER, 'logs', ...args], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state') }, encoding: 'utf8' });
  const lines = (...args: string[]) => {
    const out = logs(...args);
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout).lines;
  };
  const all = [
    { time: '2026-12-02T10:00:00.000Z', level: 'error', ref: null, text: 'started' },
    { time: '2026-12-02T10:00:01.000Z', level: 'warn', ref: 'o/r#1', text: 'o/r#1 runs: not read: y' },
    { time: '2026-12-02T10:00:02.000Z', level: 'info', ref: 'o/s#3', text: 'queue o/s#3: held: rate limit', reason: 'rate limit' },
    { time: '2026-12-02T10:00:03.000Z', level: 'debug', ref: 'o/r#2', text: 'o/r#2: not picked: blocked by #1', reason: 'blocked' },
    { time: '2026-12-02T10:00:04.000Z', level: 'info', ref: 'o/s', text: 'o/s main: merged #5' },
  ];
  const out = logs();
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { file: join(dir, 'watcher.log'), bytes: 300, level: 'debug', lines: all });
  assert.deepEqual(lines('--level', 'warn'), [all[0], all[1]]);
  assert.deepEqual(lines('--since', '2026-12-02', '--level', 'info', '-n', '2'), [all[2], all[4]]);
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
  assert.equal(startedLine({ n: 1, of: 3, head: 'abc', reasons: ['CI red: lint'], failed: ['lint'], texts: [] }, []), 'follow-up 1 started: CI red: lint');
});

test('pictures only: a job whose failed tests all failed on a picture comparison is named as such on the follow-up line', () => {
  const head = (n: number, test: string) => `2026-12-27T10:00:00.0000000Z   ${n}) [chromium] › e2e/${test}.spec.ts:1:1 › a view ───`;
  const error = (text: string) => `2026-12-27T10:00:00.0000000Z     \x1b[31mError: \x1b[39m${text}`;
  const picture = [head(1, 'a'), error('expect(page).toHaveScreenshot(expected) failed'), '1 failed', '2026-12-27T10:00:00.0000000Z Error: ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL'].join('\n');
  const job = (name: string, log: string) => ({ id: 1, name, conclusion: 'failure', startedAt: null, completedAt: null, steps: [], log });
  const jobs = [job('e2e (1)', picture), job('e2e (2)', `${picture}\n${head(2, 'b')}\n${error('expect(locator).toHaveAttribute(expected) failed')}`), job('lint', 'Error: 2 problems')];
  const only = picturesOnly([{ id: 1, name: 'ci', conclusion: 'failure', attempt: 1, jobs }]);
  assert.deepEqual(only, ['e2e (1)']);
  assert.equal(startedLine({ n: 1, of: 3, head: 'abc', reasons: ['CI red: e2e (1), e2e (2)'], failed: ['e2e (1)', 'e2e (2)'], texts: [] }, [], only), 'follow-up 1 started: CI red: e2e (1), e2e (2); pictures only: e2e (1)');
});
