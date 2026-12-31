// Kaizen by itself (kaizen-auto.mts): what it does within the week's tokens, with a fake claude.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../shared/test/git-repo.mts';

const AUTO = fileURLToPath(new URL('../src/kaizen-auto.mts', import.meta.url));

// Two finished jobs with a transcript and two failed ones without, all of acme/widget, and a fake claude whose calls take 30,000 tokens each: it grades a run and groups failures.
function setup(auto?: object, answer = '{"label":"concise","reason":"short"}') {
  const home = mkdtempSync(join(tmpdir(), 'kaizen-auto-'));
  const clone = join(home, 'widget'), bin = join(home, 'bin'), state = join(home, 'state', 'cedarloom'), projects = join(home, 'claude', 'projects', '-w');
  for (const dir of [clone, bin, projects, join(state, 'watcher'), join(home, 'config', 'cedarloom')]) mkdirSync(dir, { recursive: true });
  const git = initRepo(clone);
  git('remote', 'add', 'origin', 'https://github.com/acme/widget.git');
  writeFileSync(join(clone, 'AGENTS.md'), 'A rule.\n');
  git('add', '-A');
  git('commit', '-qm', 'rules');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const models = [{ agent: 'claude', model: 'sonnet', effort: 'medium' }];
  const configure = (kaizen?: object, more: object = {}) => writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { kaizen: true, judge: true }, scoring: { scorers: ['short'] }, models: { improve: models, judge: models }, repos: { 'acme/widget': { path: clone } }, ...(kaizen ? { kaizen: { auto: kaizen } } : {}), ...more }));
  configure(auto);
  mkdirSync(join(home, 'config', 'cedarloom', 'scorers', 'short'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'scorers', 'short', 'scorer.md'), '---\nschemaVersion: 1\nname: short\nscopeMode: task\nlabels:\n  - value: concise\n    score: 1\n  - value: bloated\n    score: 0\npassingScore: 0.5\n---\nGrade it.\n');
  const ended = (issue: number, outcome: string, sessions: string[]) => ({ event: 'ended', at: new Date(Date.now() - 3_600_000 + issue).toISOString(), repo: 'acme/widget', issue, pr: null, job: `job-${issue}`, kind: 'build', start: new Date(Date.now() - 7_200_000).toISOString(), exitAt: null, outcome, reason: null, agent: 'claude', model: 'sonnet', effort: null, sessions });
  writeFileSync(join(state, 'watcher', 'tasks.jsonl'), [ended(1, 'done', ['s-1']), ended(2, 'done', ['s-2']), ended(3, 'failed', []), ended(4, 'failed', [])].map((e) => `${JSON.stringify(e)}\n`).join(''));
  for (const s of ['s-1', 's-2']) writeFileSync(join(projects, `${s}.jsonl`), `${JSON.stringify({ type: 'user', message: { content: 'Fix the page.' } })}\n`);
  const calls = join(home, 'calls');
  const causes = JSON.stringify([{ cause: 'tests left out', surface: 'AGENTS.md', runs: ['acme/widget#3', 'acme/widget#4'], rule: null, step: null, moment: { session: null, quote: 'failed' }, change: 'say that a fix runs its test' }]);
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const grades = require('node:fs').readFileSync(0, 'utf8').startsWith('You grade');
require('node:fs').appendFileSync(${JSON.stringify(calls)}, grades ? 'grade\\n' : 'group\\n');
console.log(JSON.stringify({ type: 'result', result: grades ? ${JSON.stringify(answer)} : ${JSON.stringify(causes)}, usage: { input_tokens: 29000, output_tokens: 1000, cache_creation_input_tokens: 0 } }));
`, { mode: 0o755 });
  const env = { ...process.env, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data'), CLAUDE_CONFIG_DIR: join(home, 'claude'), PATH: `${bin}:${process.env['PATH']}` };
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, [AUTO, ...args], { env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  return { clone, run, configure, state: () => { const { spent, limited, waits } = JSON.parse(run('state')); return { spent, limited, waits }; }, calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []), proposals: () => readFileSync(join(state, 'watcher', 'proposals.jsonl'), 'utf8').trim().split('\n').length };
}

test('kaizen by itself: off, a run calls no model and the state says what waits', () => {
  const { run, state, calls } = setup();
  assert.equal(run('run'), 'kaizen.auto is not set, nothing to do\n');
  assert.deepEqual(calls(), []);
  assert.deepEqual(state(), { spent: 0, limited: false, waits: { score: 2, causes: 2 } });
});

test('kaizen by itself: on, it scores each finished task and finds a project\'s causes as local proposals, each once in 7 days', () => {
  const { run, state, calls, proposals } = setup({ tokensPerWeek: 1_000_000 });
  run('run');
  assert.deepEqual(calls(), ['grade', 'grade', 'group']);
  assert.equal(proposals(), 1);
  assert.deepEqual(state(), { spent: 90_000, limited: false, waits: null });
  run('run');
  assert.equal(calls().length, 3);
});

test('kaizen by itself: it does only the actions and repositories its rules name', () => {
  const causes = setup({ tokensPerWeek: 1_000_000, actions: ['causes'] });
  causes.run('run');
  assert.deepEqual(causes.calls(), ['group']);
  const elsewhere = setup({ tokensPerWeek: 1_000_000, repos: ['acme/other'] });
  elsewhere.run('run');
  assert.deepEqual(elsewhere.calls(), []);
});

test('kaizen by itself: at the week\'s limit it stops and says so, and goes on once the limit is higher', () => {
  const { run, configure, state, calls } = setup({ tokensPerWeek: 35_000 });
  assert.match(run('run'), /stopped at the limit of 35000 tokens in 7 days: 30000 spent/);
  assert.deepEqual(calls(), ['grade']);
  assert.deepEqual([state().spent, state().limited], [30_000, true]);
  run('run');
  assert.equal(calls().length, 1);
  configure({ tokensPerWeek: 1_000_000 });
  assert.equal(state().limited, false);
  run('run');
  assert.equal(calls().length, 3);
});

test('kaizen by itself: a judge call that gives no grade counts its tokens and is not tried again', () => {
  const { run, state, calls } = setup({ tokensPerWeek: 1_000_000, actions: ['score'] }, 'no label');
  run('run');
  assert.ok(state().spent > 0);
  run('run');
  assert.equal(calls().length, 2);
});

test('kaizen by itself: a call goes only to a model with room, by the models of the project it is for', () => {
  const { clone, run, configure, calls } = setup();
  const rules = { tokensPerWeek: 1_000_000 };
  configure(rules, { repos: { 'acme/widget': { path: clone, models: { improve: [{ agent: 'claude', model: 'opus', effort: 'medium' }] } } } });
  run('run', '--model', 'claude:haiku');
  assert.deepEqual(calls(), []);
  run('run', '--model', 'claude:sonnet');
  assert.deepEqual(calls(), ['grade', 'grade']);
  run('run', '--model', 'claude:opus');
  assert.deepEqual(calls(), ['grade', 'grade', 'group']);
});
