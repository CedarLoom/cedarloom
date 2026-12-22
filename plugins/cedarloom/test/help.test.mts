import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../skills/workflow/scripts/gate.mts', import.meta.url));

// Only a first --help prints the usage: as an option's value or after `--` it reaches gate.mts, which runs on and stops here, in a
// folder outside git, with exit 2.
test('--help prints the usage only as the first argument', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'help-'));
  const run = (...args: string[]) => spawnSync(process.execPath, [gate, ...args], { cwd, encoding: 'utf8' });
  try {
    const own = run('--help');
    assert.equal(own.status, 0);
    assert.match(own.stdout, /Usage: node gate\.mts/);
    for (const args of [['--changed', '--help', '--', 'true'], ['--', 'no-such-gate-command', '--help']]) {
      const r = run(...args);
      assert.doesNotMatch(r.stdout, /Usage: node gate\.mts/, args.join(' '));
      assert.equal(r.status, 2, args.join(' '));
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
