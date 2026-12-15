import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../skills/workflow/scripts/gate.mts', import.meta.url));

// --help after `--` belongs to the gate command: gate.mts goes on to run it, here in a folder outside git, where it stops with exit 2.
test('--help prints the usage before --, and passes after it to the command', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'help-'));
  const run = (...args) => spawnSync(process.execPath, [gate, ...args], { cwd, encoding: 'utf8' });
  try {
    const own = run('--help');
    assert.equal(own.status, 0);
    assert.match(own.stdout, /^Usage: node gate\.mts \[--changed <base>\] -- <gate command>$/m);
    const passed = run('--', 'no-such-gate-command', '--help');
    assert.doesNotMatch(passed.stdout, /^Usage: node gate\.mts/m);
    assert.equal(passed.status, 2);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
