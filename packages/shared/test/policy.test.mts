import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { settings, sh } from '../src/child.mts';

test('policy: sh kills a command that outlives its timeout, also one that ignores SIGTERM', () => {
  const ignoring = 'process.on("SIGTERM", () => {}); setTimeout(() => {}, 4000);';
  assert.throws(() => sh(tmpdir(), process.execPath, ['-e', ignoring], 1000), { code: 'ETIMEDOUT', signal: 'SIGKILL' });
});

test('policy: sh with group ends a child that holds the output open after its command exited', { skip: process.platform === 'win32' }, () => {
  let pid = 0;
  // Node, not a shell: code scanning takes a shell here for one that each caller of sh starts.
  const leaves = "const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30_000)'], { stdio: 'inherit' }); console.log(child.pid); process.exit();";
  assert.throws(() => sh(tmpdir(), process.execPath, ['-e', leaves], 3000, {}, 'utf8', undefined, true), (e: Error & { code: string; stdout: string }) => { pid = Number(e.stdout); return e.code === 'ETIMEDOUT'; });
  assert.ok(pid > 0);
  // The kill lands before sh returns; the reaping may take a moment.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('settings: each git -z setting keeps the shape flow-run start states store on disk', () => {
  assert.deepEqual(settings('local\0core.bare\nfalse\0global\0include.path\0'), [['local', 'core.bare', 'false', ''], ['global', 'include.path']]);
});
