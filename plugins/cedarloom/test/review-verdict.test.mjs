import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
  assert.equal(verdict('--void', '--raised', '1,0,0').status, 2);
  assert.equal(verdict('--findings', '0,0,0', '--raised', 'bad').status, 2);
  const lines = readFileSync(join(worktree, '.cedarloom', 'verdicts.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
});

test('review compares public surface with committed specs and escalates uncovered paths', async () => {
  const { parseVerdict, standing } = await import('../core/verdict.mts');
  const root = mkdtempSync(join(tmpdir(), 'review-specs-'));
  const git = initRepo(root);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(root, 'cedarloom.json'), '{"reviewSpecs":"specs"}');
  mkdirSync(join(root, 'specs'));
  writeFileSync(join(root, 'specs', 'README.md.md'), 'covered behavior');
  writeFileSync(join(root, 'specs', 'other.md'), 'unrelated behavior');
  writeFileSync(join(root, 'README.md'), 'changed');
  git('add', '-A');
  git('commit', '-qm', 'change');
  const review = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [review, ...args, '--risk', 'elevated'], { cwd: root, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root } });
  const before = run('before', 'main', 'README.md');
  assert.equal(before.status, 0, before.stderr);
  const brief = readFileSync(before.stdout.trim().slice(7), 'utf8');
  assert.match(brief, /covered behavior/);
  assert.doesNotMatch(brief, /unrelated behavior/);
  const record = (name, ...args) => {
    const result = run('verdict', 'main', '--reviewer', name, ...args);
    assert.equal(result.status, 0, result.stderr);
    const v = parseVerdict(result.stdout);
    assert.equal(typeof v, 'object');
    return { ...v, recordedAt: v.at };
  };
  const pass = record('a', '--findings', '0,0,0', '--surface', 'README.md');
  const fail = record('b', '--findings', '1,0,0');
  const human = record('c', '--findings', '0,0,0', '--surface', 'cedarloom.json');
  assert.deepEqual([pass.verdict, fail.verdict, human.verdict], ['pass', 'fail', 'needs-human']);
  assert.match(human.reason, /cedarloom\.json/);
  for (const need of [0, 1]) assert.equal(standing([pass, human], pass, need, assert.fail).valid, false);
  assert.equal(run('verdict', 'main', '--reviewer', 'd', '--needs-human', 'two\nlines').status, 2);
});
