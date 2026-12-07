import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../adapter/runtime.mts', import.meta.url));

test('a runtime name that ships no adapter fails and names the ones that do', () => {
  const run = spawnSync(process.execPath, [SCRIPT, 'cswap', 'status', 'job-1'], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /none of plain, terminal, orca, t3code, herdr, paseo/);
});
