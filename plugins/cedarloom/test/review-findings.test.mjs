import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from './git-repo.mjs';

const script = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
// A review.findings step: raise raises claude-1 to Blocking with the reviews as its why and tries to lower claude-2 to Minor; fail fails.
const STEP = `#!${process.execPath}
const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify(process.argv[2] === 'raise' ? { pass: true, raise: [{ id: 'claude-1', severity: 'Blocking', why: input.reviews.trim() }, { id: 'claude-2', severity: 'Minor' }] } : { pass: false, text: 'hazard list unreadable' }));
`;

// A repository with one commit on a branch past main and a user config with the given review.findings steps; runs review.mts findings
// main on a reviews file at risk.
function findings(steps, risk) {
  const root = mkdtempSync(join(tmpdir(), 'review-findings-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const git = initRepo(repo);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'README.md'), '# P\nchanged line\n');
  git('commit', '-qam', 'change');
  mkdirSync(join(root, 'cedarloom'));
  writeFileSync(join(root, 'cedarloom', 'cedarloom.json'), JSON.stringify({ flow: { points: { review: { findings: steps } } } }));
  writeFileSync(join(root, 'ctx-step'), STEP, { mode: 0o755 });
  writeFileSync(join(root, 'reviews.md'), 'claude-1 README.md:2 Important: touches the auth list\n');
  const r = spawnSync(process.execPath, [script, 'findings', 'main', join(root, 'reviews.md'), '--risk', risk], { cwd: repo, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root, PATH: `${root}${delimiter}${process.env.PATH}` } });
  return { ...r, repo, git };
}

test('review findings: a step raises a finding upward only, and its raise is kept out of commits for the run journal', () => {
  const { status, stdout, stderr, repo, git } = findings([{ run: ['ctx-step', 'raise'] }], 'critical');
  assert.equal(status, 0, stderr);
  assert.equal(stdout, 'raise claude-1 to at least Blocking (run ctx-step raise (user)): claude-1 README.md:2 Important: touches the auth list\nreview.findings: run ctx-step raise (user): raise of claude-2 to Minor refused: a raise takes a finding to Important or Blocking, never lower\n');
  assert.deepEqual(JSON.parse(readFileSync(join(repo, '.cedarloom', 'points', 'review.findings.0.1.json'), 'utf8')).raise, [{ id: 'claude-1', severity: 'Blocking', why: 'claude-1 README.md:2 Important: touches the auth list' }, { id: 'claude-2', severity: 'Minor' }]);
  assert.equal(git('status', '--porcelain').toString(), '');
});

test('review findings: a failing step is a warning at routine and fails the call at critical', () => {
  const routine = findings([{ run: ['ctx-step', 'fail'] }], 'routine');
  assert.equal(routine.status, 0, routine.stderr);
  assert.equal(routine.stdout, 'review.findings: run ctx-step fail (user): failed: hazard list unreadable\n');
  const critical = findings([{ run: ['ctx-step', 'fail'] }], 'critical');
  assert.equal(critical.status, 1, critical.stderr);
  assert.match(critical.stdout, /^review\.findings: 1 of 1 steps did not pass, which fails a critical change's review$/m);
});
