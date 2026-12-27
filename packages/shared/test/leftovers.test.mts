import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { reap } from '../src/leftovers.mts';

const alive = (pid: number | undefined) => { try { process.kill(pid!, 0); return true; } catch { return false; } };

test('reap: kills a detached process that holds the sandbox folder in its environment, and none that does not, nor a program other than node', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'leftovers-'));
  const sleeper = (env: NodeJS.ProcessEnv) => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore', env });
  const inside = sleeper({ HOME: folder });
  const outside = sleeper({ HOME: '/nonexistent' });
  const daemon = spawn('/bin/sleep', ['60'], { detached: true, stdio: 'ignore', env: { HOME: folder } });
  try {
    await Promise.all([inside, outside, daemon].map((child) => once(child, 'spawn')));
    assert.deepEqual(reap(folder).map(({ pid }) => pid), [inside.pid]);
    await new Promise((resolve) => inside.once('exit', resolve));
    assert.equal(alive(inside.pid), false);
    assert.equal(alive(outside.pid), true);
    assert.equal(alive(daemon.pid), true);
  } finally {
    outside.kill('SIGKILL');
    daemon.kill('SIGKILL');
  }
});
