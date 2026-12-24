import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { withLock } from '../../packages/shared/src/lock.mts';
import { CLI, setup } from './fixtures.mts';

// A machine where acme/app#7 has two ended build jobs with Claude Code transcripts, b1 (of pull request #8) and b2, a follow-up job f1
// that names only pull request #8, and other/x#7 one build job, o1; the judge
// switch is on and the one scorer is the user's tiny; a fake claude judge answers good and counts its calls. Returns the setup.
function scoring(config: object = { features: { judge: true }, scoring: { scorers: ['tiny'] }, models: { judge: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } }) {
  const ctx = setup(JSON.stringify(config));
  const { home } = ctx;
  const watcher = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const ended = (repo: string, issue: number | null, job: string, session: string, pr: number | null = null, kind = 'build') => ({ event: 'ended', at: '2026-01-05T10:00:00.000Z', repo, issue, pr, job, kind, start: '2026-01-05T09:00:00.000Z', exitAt: null, outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: null, tokens: [], sessions: [session], calls: null });
  writeFileSync(join(watcher, 'tasks.jsonl'), [ended('acme/app', 7, 'b1', 's1', 8), ended('acme/app', 7, 'b2', 's2'), ended('acme/app', null, 'f1', 's4', 8, 'follow-up'), ended('other/x', 7, 'o1', 's3')].map((e) => `\n${JSON.stringify(e)}`).join(''));
  const projects = join(home, 'claude', 'projects', 'p');
  mkdirSync(projects, { recursive: true });
  for (const id of ['s1', 's2', 's3', 's4']) writeFileSync(join(projects, `${id}.jsonl`), `${JSON.stringify({ type: 'user', message: { role: 'user', content: `Rename the greeting, ${id}.` } })}\n`);
  mkdirSync(join(home, 'config', 'cedarloom', 'scorers', 'tiny'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'scorers', 'tiny', 'scorer.md'), '---\nname: tiny\ndescription: "Judges tiny."\nscopeMode: task\nlabels:\n  - value: good\n    score: 1\n  - value: bad\n    score: 0\npassingScore: 0.5\n---\nGrade it.\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(join(home, 'judged'))}, 'call\\n');
console.log(JSON.stringify({ result: '{"label": "good", "reason": "Fine."}', usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0 } }));
`, { mode: 0o755 });
  return { ...ctx, run: ctx.cli.env({ PATH: `${bin}:${process.env['PATH']}` }), calls: () => (existsSync(join(home, 'judged')) ? readFileSync(join(home, 'judged'), 'utf8').split('\n').filter(Boolean).length : 0) };
}

test('cli: score one task dry run prints the task\'s jobs, their scorers and the estimated tokens, and calls no judge', () => {
  const { run, calls } = scoring();
  const out = run('score', 'acme/app#7', '--dry-run', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { task: 'acme/app#7', jobs: [{ job: 'b1', scorers: ['tiny'], tokens: 125 }, { job: 'b2', scorers: ['tiny'], tokens: 125 }, { job: 'f1', scorers: ['tiny'], tokens: 125 }], unreadable: [], tokens: 375 });
  assert.equal(calls(), 0);
});

test('cli: score one task grades its jobs once each, and refuses while features.judge is off', () => {
  const { home, run, calls } = scoring();
  const first = run('score', 'acme/app#7', '--json');
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(first.stdout).rows.map((r: { job: unknown; scorer: unknown; label: unknown }) => [r.job, r.scorer, r.label]), [['b1', 'tiny', 'good'], ['b2', 'tiny', 'good'], ['f1', 'tiny', 'good']]);
  const rows = readFileSync(join(home, 'state', 'cedarloom', 'scores.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).job);
  assert.deepEqual(rows, ['b1', 'b2', 'f1']);
  // Graded already: no judge call, no row.
  assert.deepEqual(JSON.parse(run('score', 'acme/app#7', '--json').stdout).rows, []);
  assert.equal(calls(), 3);
  const off = scoring({ scoring: { scorers: ['tiny'] }, models: { judge: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } });
  // A task with no ended job is refused too.
  const refused = off.run('score', 'acme/app#9');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /features\.judge is off/);
  assert.equal(off.calls(), 0);
});

test('cli: score --mine keeps the owner\'s score without a judge, and refuses it beside the judge\'s flags', () => {
  const { home, run, calls } = scoring({});
  const out = run('score', 'acme/app#8', '--mine', 'bad', '--reason', 'too-much-code', '--note', '-- two helpers', '--json');
  assert.equal(out.status, 0, out.stderr);
  const { at: _at, ...row } = JSON.parse(readFileSync(join(home, 'state', 'cedarloom', 'owner-scores.jsonl'), 'utf8'));
  assert.deepEqual(row, { verdict: 'bad', reasons: ['too-much-code'], note: '-- two helpers', task: 'acme/app#7' });
  assert.match(run('score', 'acme/app#7', '--mine', 'great').stderr, /--mine takes good, usable, bad/);
  for (const args of [['acme/app#7', '--mine', 'good', '--dry-run'], ['acme/app#7', '--reason', 'wrong-scope'], ['--wrong', 'tiny']]) assert.equal(run('score', ...args).status, 2, args.join(' '));
  assert.equal(calls(), 0);
});

test('cli: score --jsonl prints each task\'s result as it ends, a refused one too, before the next one is graded', () => {
  const ctx = scoring({ features: { judge: true }, repos: { 'other/x': { features: { judge: false } } }, scoring: { scorers: ['tiny'] }, models: { judge: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } });
  const file = join(ctx.home, 'out.jsonl'), seen = join(ctx.home, 'seen');
  // The judge of the last task reads what was printed before it.
  writeFileSync(join(ctx.home, 'bin', 'claude'), `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(seen)}, require('node:fs').readFileSync(${JSON.stringify(file)}, 'utf8'));
console.log(JSON.stringify({ result: '{"label": "bad", "reason": "No."}', usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0 } }));
`, { mode: 0o755 });
  const out = openSync(file, 'w+');
  const ended = spawnSync(process.execPath, [CLI, 'score', 'other/x#7', 'acme/app#7', '--jsonl'], { env: { ...ctx.env, PATH: `${join(ctx.home, 'bin')}:${process.env['PATH']}` }, encoding: 'utf8', stdio: ['ignore', out, 'pipe'] });
  const all = Buffer.alloc(64 * 1024);
  const printed = all.toString('utf8', 0, readSync(out, all, 0, all.length, 0));
  closeSync(out);
  assert.equal(ended.status, 0, ended.stderr);
  const lines = (text: string) => text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(lines(readFileSync(seen, 'utf8')).map((l) => [l.task, /features\.judge is off/.test(l.error)]), [['other/x#7', true]]);
  assert.deepEqual(lines(printed).map((l) => [l.task, l.rows?.map((r: { passed: boolean }) => r.passed)]), [['other/x#7', undefined], ['acme/app#7', [false, false, false]]]);
  assert.equal(ctx.run('score', 'acme/app#7', '--jsonl', '--dry-run').status, 2);
});

test('cli: score --jsonl names each check that got no grade, and a task that fails leaves the others to be graded', () => {
  const ctx = scoring();
  writeFileSync(join(ctx.home, 'bin', 'claude'), `#!${process.execPath}\nconsole.error('usage limit reached');\nprocess.exit(1);\n`, { mode: 0o755 });
  rmSync(join(ctx.home, 'claude', 'projects', 'p', 's4.jsonl'));
  const [failed] = ctx.run('score', 'acme/app#7', '--jsonl').stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual([failed.task, failed.rows], ['acme/app#7', []]);
  assert.deepEqual(failed.problems.map((p: string) => p.replace(/(not graded): .*/, '$1')).toSorted(), ['b1: tiny not graded', 'b2: tiny not graded', 'f1: a transcript of its sessions cannot be read, not graded']);
  // Another run holds the lock of the scores: each task says so instead of ending the run.
  const lock = join(ctx.home, 'state', 'cedarloom', 'scores.jsonl.lock');
  withLock(lock, () => {
    const held = ctx.run('score', 'acme/app#7', 'other/x#7', '--jsonl');
    assert.equal(held.status, 0, held.stderr);
    assert.deepEqual(held.stdout.split('\n').filter(Boolean).map((l) => { const { task, error } = JSON.parse(l); return [task, typeof error]; }), [['acme/app#7', 'string'], ['other/x#7', 'string']]);
  });
});
