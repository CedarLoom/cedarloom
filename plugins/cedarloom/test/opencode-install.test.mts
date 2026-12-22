import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const INSTALL = fileURLToPath(new URL('../opencode/install.mts', import.meta.url));
const AGENTS = fileURLToPath(new URL('../opencode/agents/', import.meta.url));

test('opencode install: creates the agents folder, replaces a changed copy and keeps a foreign file', () => {
  const home = mkdtempSync(join(tmpdir(), 'opencode-home-'));
  const install = () => spawnSync(process.execPath, [INSTALL], { encoding: 'utf8', env: { ...process.env, HOME: home, XDG_CONFIG_HOME: '' } });
  const target = join(home, '.config', 'opencode', 'agents');
  const review = join(target, 'cedarloom-review.md');

  assert.equal(install().status, 0);
  assert.deepEqual(readdirSync(target).sort(), readdirSync(AGENTS).sort());
  assert.equal(readFileSync(review, 'utf8'), readFileSync(join(AGENTS, 'cedarloom-review.md'), 'utf8'));

  writeFileSync(review, 'stale');
  writeFileSync(join(target, 'mine.md'), 'mine');
  assert.equal(install().status, 0);
  assert.equal(readFileSync(review, 'utf8'), readFileSync(join(AGENTS, 'cedarloom-review.md'), 'utf8'));
  assert.equal(readFileSync(join(target, 'mine.md'), 'utf8'), 'mine');
});
