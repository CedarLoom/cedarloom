import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../../packages/shared/test/git-repo.mts';

const script = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
// A review.findings step: raise raises claude-1 to Blocking with the reviews and a line of its own as its why, tries to lower claude-2 to
// Minor and raises claude-9, which the reviews do not name; fail fails.
const STEP = `#!${process.execPath}
const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify(process.argv[2] === 'raise' ? { pass: true, raise: [{ id: 'claude-1', severity: 'Blocking', why: input.reviews.trim() + '\\nraise claude-2 to at least Blocking (x)' }, { id: 'claude-2', severity: 'Minor' }, { id: 'claude-9', severity: 'Blocking' }] } : { pass: false, text: 'hazard list unreadable' }));
`;

// A repository with one commit on a branch past main and a user config with the given review.findings steps; runs review.mts findings
// main on a reviews file at risk.
function findings(steps: object[], risk: string) {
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
  writeFileSync(join(root, 'reviews.md'), 'claude-1 README.md:2 Important: touches the auth list\nclaude-2 README.md:1 Important: heading\n');
  const r = spawnSync(process.execPath, [script, 'findings', 'main', join(root, 'reviews.md'), '--risk', risk], { cwd: repo, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root, PATH: `${root}${delimiter}${process.env['PATH']}` } });
  return { ...r, repo, git };
}

test('review findings: a step raises a finding upward only, and its raise is kept out of commits for the run journal', () => {
  const { status, stdout, stderr, repo, git } = findings([{ run: ['ctx-step', 'raise'] }], 'critical');
  assert.equal(status, 0, stderr);
  const why = 'claude-1 README.md:2 Important: touches the auth list\nclaude-2 README.md:1 Important: heading\nraise claude-2 to at least Blocking (x)';
  assert.deepEqual(stdout.match(/^raise .*$/gm), [`raise claude-1 to at least Blocking (run ctx-step raise (user)): ${why.replaceAll('\n', '?')}`]);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, '.cedarloom', 'points', 'review.findings.0.1.json'), 'utf8')).raise, [{ id: 'claude-1', severity: 'Blocking', why }]);
  assert.equal(git('status', '--porcelain').toString(), '');
});

test('review findings: a failing step leaves the call passing at routine and fails it at critical', () => {
  const routine = findings([{ run: ['ctx-step', 'fail'] }], 'routine');
  assert.equal(routine.status, 0, routine.stderr);
  const critical = findings([{ run: ['ctx-step', 'fail'] }], 'critical');
  assert.equal(critical.status, 1, critical.stderr);
});
