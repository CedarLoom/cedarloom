import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { supervise } from '../watcher/supervisor.mts';

test('supervisor: a child killed with SIGKILL is restarted once and logged; one ended by stop is not restarted', async () => {
  const pids = join(mkdtempSync(join(tmpdir(), 'supervisor-')), 'pids');
  // Each start of the child appends its process id.
  const child = `require('node:fs').appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n'); setInterval(() => {}, 1e6);`;
  const started = () => (existsSync(pids) ? readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number) : []);
  const until = async (done) => { for (const end = Date.now() + 20_000; !done() && Date.now() < end;) await sleep(20); };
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
