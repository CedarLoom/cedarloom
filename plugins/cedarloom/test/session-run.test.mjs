import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../providers/session/run.mts', import.meta.url));

test('a session provider name that ships no provider file fails', () => {
  const run = spawnSync(process.execPath, [SCRIPT, 'cswap', 'status', 'job-1'], { encoding: 'utf8' });
  assert.equal(run.status, 2);
});
