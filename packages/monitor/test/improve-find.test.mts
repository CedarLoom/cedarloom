import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../shared/test/git-repo.mts';

const IMPROVE = fileURLToPath(new URL('../src/improve.mts', import.meta.url));
const CAUSE = { cause: 'tests left out', surface: 'docs/AGENTS.md', runs: ['acme/widget#1', 'acme/widget#2'], rule: null, change: 'say that a fix runs its test' };

// Two failed jobs of acme/widget and one of other/x, a clone of acme/widget whose docs/AGENTS.md is committed and then changed in the
// working tree, and a fake claude that keeps its prompt and answers causes.
function setup(causes: object[] = [CAUSE]) {
  const home = mkdtempSync(join(tmpdir(), 'improve-find-'));
  const clone = join(home, 'widget'), bin = join(home, 'bin'), state = join(home, 'state', 'cedarloom');
  for (const dir of [clone, bin, join(state, 'watcher'), join(home, 'config', 'cedarloom')]) mkdirSync(dir, { recursive: true });
  const git = initRepo(clone);
  git('remote', 'add', 'origin', 'https://github.com/acme/widget.git');
  mkdirSync(join(clone, 'docs'));
  writeFileSync(join(clone, 'docs', 'AGENTS.md'), 'Committed rule.\n');
  git('add', '-A');
  git('commit', '-qm', 'rules');
  git('update-ref', 'refs/remotes/origin/develop', 'HEAD');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop');
  writeFileSync(join(clone, 'docs', 'AGENTS.md'), 'Uncommitted rule.\n');
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { kaizen: true }, models: { improve: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] }, watch: { repos: { 'acme/widget': { path: clone } } } }));
  const ended = (repo: string, issue: number) => ({ event: 'ended', at: new Date(Date.now() - 3_600_000).toISOString(), repo, issue, pr: null, job: `${repo}-${issue}`, kind: 'build', start: new Date(Date.now() - 7_200_000).toISOString(), exitAt: null, outcome: 'failed', reason: null, agent: 'claude', model: 'sonnet', effort: null, sessions: [], tokens: null });
  writeFileSync(join(state, 'watcher', 'tasks.jsonl'), [ended('acme/widget', 1), ended('acme/widget', 2), ended('other/x', 1)].map((e) => `${JSON.stringify(e)}\n`).join(''));
  const prompt = join(home, 'prompt');
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(prompt)}, require('node:fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify({ type: 'result', result: ${JSON.stringify(JSON.stringify(causes))}, usage: { input_tokens: 1000, output_tokens: 50, cache_creation_input_tokens: 0 } }));
`, { mode: 0o755 });
  const env = { ...process.env, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data'), CLAUDE_CONFIG_DIR: join(home, 'claude'), PATH: `${bin}:${process.env['PATH']}` };
  const run = (...args: string[]) => spawnSync(process.execPath, [IMPROVE, ...args], { env, encoding: 'utf8' });
  const lines = (text: string) => text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { git, run, lines, prompt, rows: (file: string) => lines(readFileSync(join(state, file), 'utf8')) };
}

test('kaizen find: the causes of a project\'s failures come from its committed instruction files and become local proposals, each once', () => {
  const { run, lines, prompt, rows } = setup();
  const first = run('find', '--repo', 'ACME/widget');
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(lines(first.stdout), [
    { step: 'read' },
    { step: 'group', failures: 2 },
    { step: 'done', causes: 1, proposals: 1, notes: [] },
  ]);
  const sent = readFileSync(prompt, 'utf8');
  assert.match(sent, /=== docs\/AGENTS\.md ===\nCommitted rule\./);
  assert.doesNotMatch(sent, /Uncommitted rule|skills\/workflow|other\/x/);
  const [proposal] = rows('watcher/proposals.jsonl');
  assert.deepEqual([proposal.origin, proposal.repo, proposal.title], ['kaizen', 'acme/widget', 'improve: tests-left-out in docs/AGENTS.md']);
  assert.match(proposal.body, /\*\*Surface:\*\* `docs\/AGENTS\.md`/);
  const report = JSON.parse(run('report').stdout);
  assert.deepEqual(report.causes.map((c: { repo: unknown; cause: unknown; runs: unknown; issue: unknown }) => [c.repo, c.cause, c.runs, c.issue]), [['acme/widget', 'tests left out', 2, null]]);
  assert.deepEqual(lines(run('find', '--repo', 'acme/widget').stdout).at(-1), { step: 'done', causes: 1, proposals: 0, notes: [] });
});

test('kaizen find --dry-run: each project with its failures, those since its last find, the tokens or why it cannot run, and no model call', () => {
  const { run, prompt } = setup([]);
  const plan = () => JSON.parse(run('find', '--dry-run').stdout).projects;
  const [widget, other] = plan();
  assert.deepEqual([widget.repo, widget.failures, widget.waiting, widget.error], ['acme/widget', 2, 2, undefined]);
  assert.ok(widget.tokens > 100, String(widget.tokens));
  assert.deepEqual([other.repo, other.failures, other.waiting, other.tokens], ['other/x', 1, 1, undefined]);
  assert.match(other.error, /no clone/);
  assert.equal(existsSync(prompt), false);
  assert.equal(run('find', '--repo', 'acme/widget').status, 0);
  assert.deepEqual(plan().map((p: { failures: number; waiting: number }) => [p.failures, p.waiting]), [[1, 1], [2, 0]]);
});

test('kaizen find refuses a clone that does not name its default branch, and proposes no cause that names another project', () => {
  const { git, run } = setup();
  git('symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  const unset = run('find', '--repo', 'acme/widget');
  assert.equal(unset.status, 1);
  assert.match(unset.stderr, /does not name its default branch: run git remote set-head origin --auto/);
  const named = setup([{ ...CAUSE, cause: 'the gate of other/x is copied' }]);
  const last = named.lines(named.run('find', '--repo', 'acme/widget').stdout).at(-1);
  assert.deepEqual([last.causes, last.proposals], [1, 0]);
  assert.match(last.notes.join('\n'), /not proposed: it names other\/x/);
});

test('kaizen find refuses a project without a clone, and a cause on a file that is no instruction file of the project', () => {
  const none = setup().run('find', '--repo', 'other/x');
  assert.equal(none.status, 1);
  assert.match(none.stderr, /other\/x: no clone/);
  const { run, prompt } = setup([{ ...CAUSE, surface: 'README.md' }]);
  const wrong = run('find', '--repo', 'acme/widget');
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /surface must be an instruction file of acme\/widget, not "README\.md"/);
  assert.doesNotMatch(readFileSync(prompt, 'utf8'), /=== README/);
});
