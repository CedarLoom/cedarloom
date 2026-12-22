import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../../packages/shared/test/git-repo.mts';

// The watcher reads XDG_STATE_HOME once, on import; the user config is the test environment's (plugin-test-env.mjs).
const root = mkdtempSync(join(process.env['TMPDIR']!, 'pr-before-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true, mode: 0o700 });
const { readJournal } = await import('@cedarloom/flow/journal');
const { runEnded, runStarted } = await import('@cedarloom/watcher/run-journal');

const gate = fileURLToPath(new URL('../skills/workflow/scripts/gate.mts', import.meta.url));
// A pr.before step: pass passes where the input lists the branch's change, fail fails.
const STEP = `#!${process.execPath}
const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify(process.argv[2] === 'pass' ? { pass: input.files.includes('README.md') } : { pass: false, text: 'no changelog line' }));
`;
const config = (steps: object[]) => {
  mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ flow: { points: { pr: { before: steps } } } }));
};

// A repository with one commit on a branch past main; runs gate.mts with a gate that passes.
function run() {
  const repo = mkdtempSync(join(root, 'repo-'));
  const git = initRepo(repo);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'README.md'), '# P\nchanged line\n');
  git('commit', '-qam', 'change');
  const bin = mkdtempSync(join(root, 'bin-'));
  writeFileSync(join(bin, 'pr-step'), STEP, { mode: 0o755 });
  const r = () => spawnSync(process.execPath, [gate, '--risk', 'routine', '--changed', 'main', '--', process.execPath, '-e', '0'], { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}` } });
  return { r, repo, git };
}

test("pr before: a failing step fails the gate, and its verdict, bound to the head's tree, is recorded in the job's run journal", () => {
  config([{ run: ['pr-step', 'pass'] }, { run: ['pr-step', 'fail'] }]);
  const started = new Date(Date.now() - 60_000).toISOString();
  const { r, repo, git } = run();
  const { status, stdout } = r();
  assert.equal(status, 1, stdout);
  const tree = git('rev-parse', 'HEAD^{tree}').toString().trim();
  assert.equal(git('status', '--porcelain').toString(), '');
  const job: Parameters<typeof runStarted>[0] = { job: 'p', sessionProvider: 'plain', repo: 'o/r', branch: 'feature', issue: 5, started, agent: 'claude', model: 'opus', worktree: repo };
  runStarted(job, 'build', [job], undefined!);
  assert.ok(runEnded(job, { event: 'ended', at: new Date().toISOString(), repo: 'o/r', issue: 5, pr: null, job: 'p', kind: 'build', start: started, exitAt: null, active: 1, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: null, tokens: 'unreadable', sessions: 'unreadable', calls: null }, false));
  const verdicts = readJournal('p').events.filter((e) => e.event === 'verdict.recorded');
  assert.deepEqual(verdicts.map((v) => [v.step, v.reviewer, v.verdict, v.treeSha]), [['pr.before', '1. run pr-step pass (user)', 'pass', tree], ['pr.before', '2. run pr-step fail (user)', 'fail', tree]]);
});

test('pr before: steps that pass leave the gate passing; changes not committed fail it before any step runs', () => {
  config([{ run: ['pr-step', 'pass'] }]);
  const { r, repo } = run();
  assert.equal(r().status, 0);
  const again = run();
  writeFileSync(join(again.repo, 'notes.txt'), 'not committed\n');
  assert.equal(again.r().status, 1);
  assert.equal(existsSync(join(again.repo, '.cedarloom', 'points', 'pr.before.1.json')), false);
  assert.equal(JSON.parse(readFileSync(join(repo, '.cedarloom', 'points', 'pr.before.1.json'), 'utf8')).verdict, 'pass');
});
