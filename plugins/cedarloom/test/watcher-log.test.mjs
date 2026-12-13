import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { logger } from '../watcher/log.mts';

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
    log('info', 'o/r#2: not picked: #4 changes hot file a.md');
    log('info', 'o/r#2: build worker w1 started on feat/2-x');
    log('info', 'o/r#2: not picked: blocked by #3');
    log('debug', 'poll done: 1 repositories');
    return out;
  };
  const info = [
    'error poll failed: x',
    'warn o/r#1 runs: not read: y',
    'info o/r#2: not picked: blocked by #1',
    'info o/r#2: not picked: #4 changes hot file a.md',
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
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { logLevel: 'off' } }));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), PATH: `${bin}:/usr/bin:/bin` };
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
