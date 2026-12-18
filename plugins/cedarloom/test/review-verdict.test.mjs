import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from './git-repo.mjs';

test('review verdict raised: --raised records what the reviewers raised beside what was taken, never fewer in total', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-verdict-'));
  const worktree = mkdtempSync(join(root, 'wt-'));
  const git = initRepo(worktree);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(worktree, 'README.md'), '# P\nchanged\n');
  git('commit', '-qam', 'change');
  const review = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
  const verdict = (...args) => spawnSync(process.execPath, [review, 'verdict', 'main', '--risk', 'elevated', '--reviewer', 'opus', ...args], { cwd: worktree, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root } });
  // A review.findings step raised a taken Minor finding to Important: the totals compare, not each severity.
  const taken = verdict('--findings', '0,2,0', '--raised', '1,0,3');
  assert.equal(taken.status, 0, taken.stderr);
  assert.deepEqual([JSON.parse(taken.stdout).findings, JSON.parse(taken.stdout).raised], [{ blocking: 0, important: 2, minor: 0 }, { blocking: 1, important: 0, minor: 3 }]);
  const fewer = verdict('--findings', '1,1,0', '--raised', '1,0,0');
  assert.equal(fewer.status, 2);
  assert.match(fewer.stderr, /fewer findings than --findings/);
  assert.equal(verdict('--void', '--raised', '1,0,0').status, 2);
  assert.equal(verdict('--findings', '0,0,0', '--raised', 'bad').status, 2);
  const lines = readFileSync(join(worktree, '.cedarloom', 'verdicts.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
});
