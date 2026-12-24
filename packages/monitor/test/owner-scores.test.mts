import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ownerTryScore } from '../src/owner-scores.mts';
import { scoreReport } from '../src/score.mts';

const src = (name: string) => fileURLToPath(new URL(`../src/${name}.mts`, import.meta.url));
const AT = '2026-12-11T09:00:00.000Z';
const REPORT = { since: '2026-12-01T00:00:00.000Z', until: '2099-01-01T00:00:00.000Z' };

// A machine with ten tasks of acme/app, issues 1 to 10, each with one job a judge failed; issue 1 has pull request 101, whose
// follow-up job names no issue, and issue 11 is queued alone. run runs a script of the package there.
function machine() {
  const root = mkdtempSync(join(tmpdir(), 'owner-scores-'));
  const bin = join(root, 'bin'), state = join(root, 'state', 'cedarloom');
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), PATH: `${bin}:${process.env['PATH']}` };
  const lines = (rows: object[]) => rows.map((r) => `\n${JSON.stringify(r)}`).join('');
  for (const folder of [bin, join(root, 'config', 'cedarloom'), join(state, 'watcher')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nconsole.log(process.argv[3] === 'user' ? 'owner' : '[]');\n`, { mode: 0o755 });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { kaizen: true, judge: true } }));
  const ended = (n: number | null, pr: number | null, job: string) => ({ at: AT, repo: 'acme/app', issue: n, pr, event: 'ended', job, kind: n ? 'build' : 'follow-up', start: AT, exitAt: null, outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: null, tokens: [], sessions: [`s-${job}`], calls: null });
  const issues = Array.from({ length: 10 }, (_, i) => i + 1);
  writeFileSync(join(state, 'watcher', 'tasks.jsonl'), lines([...issues.map((n) => ended(n, n === 1 ? 101 : null, `j${n}`)), ended(null, 101, 'f1'), { at: AT, repo: 'acme/app', issue: 11, pr: null, event: 'queued' }]));
  writeFileSync(join(state, 'scores.jsonl'), lines(issues.map((n) => ({ at: AT, scorer: 'verbosity', label: 'wordy', score: 0, passed: false, reason: 'Long.', repo: 'acme/app', issue: n, pr: null, job: `j${n}`, sessions: [`s-j${n}`], judge: { agent: 'claude', model: 'sonnet', effort: 'medium' }, tokens: null }))));
  writeFileSync(join(state, 'bench.jsonl'), lines([{ trial: '20261211090000000-0a1b2c3d' }]));
  const run = (name: string, ...args: string[]) => spawnSync(process.execPath, [src(name), ...args], { env, encoding: 'utf8' });
  const ok = (name: string, ...args: string[]) => {
    const out = run(name, ...args);
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout);
  };
  return { env, run, ok, scores: () => readFileSync(join(state, 'scores.jsonl'), 'utf8') };
}
const score = (m: ReturnType<typeof machine>, of: string, mine: string, ...more: string[]) => m.ok('owner-scores', 'score', '--task', of, '--mine', mine, ...more);

test('owner scores: the newest of a task counts, by issue or pull request, and tells a judge\'s agreement from ten shared tasks on', () => {
  const m = machine(), judged = m.scores();
  score(m, 'acme/app#1', 'good');
  score(m, 'Acme/App#101', 'bad', '--reason', 'wrong-scope', '--note=-1 file');
  for (let n = 2; n <= 9; n++) score(m, `acme/app#${n}`, 'bad');
  const nine = scoreReport({ env: m.env, ...REPORT });
  assert.equal(nine.mine.length, 9);
  const { at: _at, ...first } = nine.mine[0]!;
  assert.deepEqual(first, { verdict: 'bad', reasons: ['wrong-scope'], note: '-1 file', task: 'acme/app#1' });
  assert.deepEqual(nine.judges, [{ judge: 'claude sonnet', tasks: 9, agreement: null }]);
  score(m, 'acme/app#10', 'usable');
  assert.deepEqual(scoreReport({ env: m.env, ...REPORT }).judges, [{ judge: 'claude sonnet', tasks: 10, agreement: 0.9 }]);
  // The owner's verdict of one check counts before their score of its task.
  m.ok('owner-scores', 'wrong', '--job', 'j2', '--scorer', 'verbosity');
  const report = scoreReport({ env: m.env, ...REPORT });
  assert.equal(report.judges[0]!.agreement, 0.8);
  assert.deepEqual(report.failed.filter((f) => f.wrong).map((f) => f.job), ['j2']);
  assert.equal(m.scores(), judged);
  assert.match(m.run('owner-scores', 'score', '--task', 'acme/app#11', '--mine', 'good').stderr, /no finished task/);
});

test('owner scores: a task the owner scored is no longer unscored, also by its pull request alone', () => {
  const m = machine();
  writeFileSync(join(m.env.XDG_STATE_HOME, 'cedarloom', 'scores.jsonl'), '');
  score(m, 'acme/app#1', 'good');
  const { tasks } = m.ok('score', '--unscored', '--since', '2026-12-01', '--dry-run');
  assert.deepEqual(tasks.map((t: { task: string }) => t.task), [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `acme/app#${n}`));
});

test('owner scores: an issue keeps its score where another task\'s merge request has its number', () => {
  const m = machine();
  const file = join(m.env.XDG_STATE_HOME, 'cedarloom', 'watcher', 'tasks.jsonl');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"pr":101', '"pr":5'));
  assert.equal(score(m, 'acme/app#5', 'bad').task, 'acme/app#5');
  assert.deepEqual(scoreReport({ env: m.env, ...REPORT }).mine.map((s) => s.task), ['acme/app#5']);
});

test('owner scores: a try has the owner\'s score from 0 to 1, or none', () => {
  const m = machine(), trial = '20261211090000000-0a1b2c3d';
  assert.equal(ownerTryScore(m.env)(trial), null);
  m.ok('owner-scores', 'score', '--try', trial, '--mine', 'usable');
  assert.equal(ownerTryScore(m.env)(trial), 0.5);
  assert.match(m.run('owner-scores', 'score', '--try', 'other', '--mine', 'good').stderr, /no bench run kept a try/);
});

test('owner scores: improve reads a low score with a reason as a failure, and none of a check the judge got wrong', () => {
  const m = machine();
  score(m, 'acme/app#1', 'bad', '--reason', 'right-result', '--reason', 'too-much-code');
  score(m, 'acme/app#2', 'bad');
  score(m, 'acme/app#3', 'good', '--note', 'Fine.');
  m.ok('owner-scores', 'wrong', '--job', 'j4', '--scorer', 'verbosity');
  const { failures } = m.ok('improve', 'read', '--since', REPORT.since);
  const owner = failures.filter((f: { source: string }) => f.source === 'owner');
  assert.deepEqual(owner, [{ run: 'acme/app#1', at: owner[0]?.at, source: 'owner', repo: 'acme/app', pr: null, verdict: 'bad', reasons: ['too-much-code'], note: null }]);
  assert.deepEqual(failures.filter((f: { source: string }) => f.source === 'score').map((f: { run: string }) => f.run), [1, 2, 3, 5, 6, 7, 8, 9, 10].map((n) => `acme/app#${n}`));
});
