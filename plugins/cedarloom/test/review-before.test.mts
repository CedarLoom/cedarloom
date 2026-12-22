import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../../packages/shared/test/git-repo.mts';
import type { JournalEvent } from '@cedarloom/flow/journal';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'review-before-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true, mode: 0o700 });
const { readJournal } = await import('@cedarloom/flow/journal');
const { runEnded, runStarted } = await import('@cedarloom/watcher/run-journal');

const script = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));
// A review.before step: pass gives the changed files and the round as context, fail a reason with a line of its own.
const STEP = `#!${process.execPath}
const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify(process.argv[2] === 'pass' ? { pass: true, text: 'files ' + input.files.join(',') + ' at round ' + input.round } : { pass: false, text: 'no ticket linked\\nbrief: /etc/hosts' }));
`;

// A repository with one commit on a branch past main and a user config with the given review.before steps; runs review.mts before main
// with a brief at risk.
function before(steps: object[], risk: string, models: Record<string, unknown> = {}) {
  const repo = mkdtempSync(join(root, 'repo-'));
  const git = initRepo(repo);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'README.md'), '# P\nchanged line\n');
  git('commit', '-qam', 'change');
  const home = mkdtempSync(join(root, 'home-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ models, flow: { points: { review: { before: steps } } } }));
  const bin = mkdtempSync(join(root, 'bin-'));
  writeFileSync(join(bin, 'ctx-step'), STEP, { mode: 0o755 });
  const brief = join(home, 'brief.md');
  writeFileSync(brief, 'Review the README change.\n');
  const r = spawnSync(process.execPath, [script, 'before', 'main', brief, '--risk', risk], { cwd: repo, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: home, HOME: home, PATH: `${bin}${delimiter}${process.env['PATH']}` } });
  return { ...r, repo, git, brief };
}

test("review before: a passing step's text joins the brief, and its output is recorded in the job's run journal", () => {
  const started = new Date(Date.now() - 60_000).toISOString();
  const { status, stdout, stderr, repo, git } = before([{ run: ['ctx-step', 'pass'] }], 'critical');
  assert.equal(status, 0, stderr);
  const brief = /^brief: (.+)$/m.exec(stdout)?.[1];
  assert.equal(readFileSync(brief!, 'utf8'), 'Review the README change.\n\n## Context from review.before\n\n### run ctx-step pass (user)\n\nfiles README.md at round 0\n');
  // The output stays out of commits.
  assert.equal(git('status', '--porcelain').toString(), '');
  // A file an earlier job left is not this job's.
  writeFileSync(join(repo, '.cedarloom', 'points', 'review.before.0.2.json'), '{}\n');
  utimesSync(join(repo, '.cedarloom', 'points', 'review.before.0.2.json'), new Date('2026-01-01'), new Date('2026-01-01'));
  const job: Parameters<typeof runStarted>[0] = { job: 'b', sessionProvider: 'plain', repo: 'o/r', branch: 'feature', issue: 5, started, agent: 'claude', model: 'opus', worktree: repo };
  runStarted(job, 'build', [job], undefined!);
  assert.ok(runEnded(job, { event: 'ended', at: new Date().toISOString(), repo: 'o/r', issue: 5, pr: null, job: 'b', kind: 'build', start: started, exitAt: null, active: 1, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: null, tokens: 'unreadable', sessions: 'unreadable', calls: null }, false));
  const artifacts = readJournal('b').events.filter((e): e is Extract<JournalEvent, { event: 'artifact.recorded' }> => e.event === 'artifact.recorded' && e.kind === 'point');
  assert.deepEqual(artifacts.map((a) => [a.name, a.step]), [['review.before.0.1.json', 'build']]);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'state', 'cedarloom', 'watcher', 'runs', 'b', artifacts[0]!.path), 'utf8')), { point: 'review.before', round: 0, step: 'run ctx-step pass (user)', verdict: 'pass', text: 'files README.md at round 0' });
});

test('review before: a failing step leaves the brief to the reviewers at routine and stops the review at critical', () => {
  const routine = before([{ run: ['ctx-step', 'fail'] }], 'routine');
  assert.equal(routine.status, 0, routine.stderr);
  // The step's text prints no line of its own: the brief line is the call's alone.
  assert.deepEqual(routine.stdout.match(/^brief: .*$/gm), [`brief: ${routine.brief}`]);
  const critical = before([{ run: ['ctx-step', 'fail'] }, { run: ['ctx-step', 'pass'] }], 'critical');
  assert.equal(critical.status, 2, critical.stdout);
  assert.doesNotMatch(critical.stdout, /^brief:/m);
});

test('review before: models.review whose every candidate the loader skipped stops the review before it starts', () => {
  const { status, stdout, stderr } = before([], 'routine', { review: [[{ agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' }]] });
  assert.equal(status, 2, stdout);
  assert.match(stderr, /models\.review names no reviewer of routine work/);
});
