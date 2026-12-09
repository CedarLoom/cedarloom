import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { supervise } from '../watcher/supervisor.mts';

const WATCHER = fileURLToPath(new URL('../watcher/cedarloom.mts', import.meta.url));
const until = async (done) => { for (const end = Date.now() + 30_000; !done() && Date.now() < end;) await sleep(20); };

test('supervisor: a child killed with SIGKILL is restarted once and logged; one ended by stop is not restarted', async () => {
  const pids = join(mkdtempSync(join(tmpdir(), 'supervisor-')), 'pids');
  // Each start of the child appends its process id.
  const child = `require('node:fs').appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n'); setInterval(() => {}, 1e6);`;
  const started = () => (existsSync(pids) ? readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number) : []);
  const lines = [];
  const { stop, done } = supervise(process.execPath, ['-e', child], (line) => lines.push(line), 50);
  try {
    await until(() => started().length === 1);
    process.kill(started()[0], 'SIGKILL');
    await until(() => started().length === 2);
    assert.equal(started().length, 2);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^watcher ended: signal SIGKILL after \d+ s, restart in 0 s$/);
  } finally {
    stop();
  }
  assert.equal(await done, null);
  await sleep(200);
  assert.equal(started().length, 2);
  assert.equal(lines.length, 1);
});

test('supervisor: after 5 restarts within an hour it gives up with one line naming the owner\'s step', async () => {
  const lines = [];
  const { done } = supervise(process.execPath, ['-e', 'process.exit(3)'], (line) => lines.push(line), 1);
  const gaveUp = 'watcher not restarted: it ended 6 times within an hour; find the cause in the end lines above, then run cedarloom start';
  assert.equal(await done, gaveUp);
  assert.deepEqual(lines.map((l) => l.replace(/after \d+ s/, 'after N s')), [
    'watcher ended: exit code 3 after N s, restart in 0 s',
    'watcher ended: exit code 3 after N s, restart in 0 s',
    'watcher ended: exit code 3 after N s, restart in 0 s',
    'watcher ended: exit code 3 after N s, restart in 0 s',
    'watcher ended: exit code 3 after N s, restart in 0 s',
    'watcher ended: exit code 3 after N s',
    gaveUp,
  ]);
});

test('watcher: start runs it under a supervisor that logs a SIGKILL, and stop during the wait restarts nothing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'supervised-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(bin, 'gh'), 0o755);
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), PATH: `${bin}:/usr/bin:/bin` };
  const run = (command) => JSON.parse(spawnSync(process.execPath, [WATCHER, command], { env, encoding: 'utf8' }).stdout);
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  const log = () => (existsSync(join(dir, 'watcher.log')) ? readFileSync(join(dir, 'watcher.log'), 'utf8') : '');
  const record = () => JSON.parse(readFileSync(join(dir, 'watcher.json'), 'utf8'));
  const { pid } = run('start');
  try {
    // Its signal handlers are set before it logs its start.
    await until(() => log().includes(' started\n'));
    assert.equal(record().supervisor.pid, pid);
    process.kill(record().pid, 'SIGKILL');
    await until(() => log().includes('watcher ended: '));
    assert.match(log(), /Z watcher ended: signal SIGKILL after \d+ s, restart in 10 s\n/);
    assert.deepEqual(run('stop'), { watcher: 'stopped', workers: [], notStopped: [] });
    assert.equal(run('status').running, false);
    assert.equal(log().match(/ started\n/g).length, 1);
  } finally {
    try { process.kill(pid, 'SIGTERM'); } catch { /* ended */ }
  }
});
