import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { settings, sh } from '../src/child.mts';

test('policy: sh kills a command that outlives its timeout, also one that ignores SIGTERM', () => {
  const ignoring = 'process.on("SIGTERM", () => {}); setTimeout(() => {}, 4000);';
  assert.throws(() => sh(tmpdir(), process.execPath, ['-e', ignoring], 1000), { code: 'ETIMEDOUT', signal: 'SIGKILL' });
});

test('settings: each git -z setting keeps the shape flow-run start states store on disk', () => {
  assert.deepEqual(settings('local\0core.bare\nfalse\0global\0include.path\0'), [['local', 'core.bare', 'false', ''], ['global', 'include.path']]);
});
