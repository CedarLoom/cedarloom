import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

test('cli: scores of a scope count only the rows of the named repositories or owners, and a local session only without a flag', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'state', 'cedarloom'), { recursive: true });
  const row = (repo: string | null, passed: boolean, job: string) => ({ at: '2026-11-01T10:00:00.000Z', scorer: 'efficiency', label: passed ? 'good' : 'poor', score: passed ? 1 : 0, passed, reason: `reason ${job}`, repo, issue: 1, pr: null, job });
  const rows = [row('acme/widget', true, 'a1'), row('acme/widget', false, 'a2'), row('acme/site', true, 's1'), row('other/app', false, 'o1'), row(null, true, 'local')];
  writeFileSync(join(home, 'state', 'cedarloom', 'scores.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const scores = (...flags: string[]) => {
    const out = cli('scores', '--json', '--since', '2026-11-01', ...flags);
    assert.equal(out.status, 0, out.stderr);
    const report = JSON.parse(out.stdout);
    return [report.scorers.flatMap((s: { days: { graded: unknown; passed: unknown }[] }) => s.days.map((d: { graded: unknown; passed: unknown }) => [d.graded, d.passed])), report.failed.map((f: { job: unknown }) => f.job).sort()];
  };
  assert.deepEqual(scores('--repo', 'Acme/Widget'), [[[2, 1]], ['a2']]);
  assert.deepEqual(scores('--owner', 'acme'), [[[3, 2]], ['a2']]);
  assert.deepEqual(scores('--repo', 'other/app', '--owner', 'acme'), [[[4, 2]], ['a2', 'o1']]);
  assert.deepEqual(scores(), [[[5, 3]], ['a2', 'o1']]);
  assert.equal(cli('scores', '--repo', 'not-a-repo').status, 1);
});

test('cli: scores tokens sums the judge and kaizen group tokens of the window and counts runs without them', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, 'state', 'cedarloom'), { recursive: true });
  const row = (at: string, tokens: object | null) => ({ at, scorer: 'efficiency', label: 'good', score: 1, passed: true, reason: 'Fine.', repo: 'acme/widget', issue: 1, pr: null, job: 'a1', tokens });
  const rows = [row('2026-11-01T10:00:00.000Z', { input: 1200, output: 80, cacheWrite: 300 }), row('2026-11-01T11:00:00.000Z', { input: 900, output: 40, cacheWrite: 0 }), row('2026-11-01T12:00:00.000Z', null), row('2026-10-01T10:00:00.000Z', { input: 5, output: 5, cacheWrite: 5 })];
  writeFileSync(join(home, 'state', 'cedarloom', 'scores.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const group = (at: string, tokens: object | null) => ({ at, kind: 'group', window: null, improve: { agent: 'claude', model: 'sonnet', effort: 'medium' }, tokens });
  const improved = [
    group('2026-11-01T10:30:00.000Z', { input: 2500, output: 150, cacheWrite: 400 }),
    group('2026-11-02T10:30:00.000Z', { input: 1000, output: 80, cacheWrite: 300 }),
    group('2026-11-03T10:30:00.000Z', null),
    group('2026-10-01T10:30:00.000Z', { input: 7, output: 7, cacheWrite: 7 }),
    // Ranked cause rows in improvements.jsonl do not count as group runs.
    { at: '2026-11-01T10:31:00.000Z', cause: 'retries', surface: 'skills/workflow/SKILL.md', runs: 2, severity: 3, score: 6, proposal: true, reason: 'seen in 2 runs', change: 'x', title: 'improve: retries in skills/workflow/SKILL.md' },
  ];
  writeFileSync(join(home, 'state', 'cedarloom', 'improvements.jsonl'), improved.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const out = cli('scores', '--json', '--since', '2026-11-01');
  assert.equal(out.status, 0, out.stderr);
  const { tokens } = JSON.parse(out.stdout);
  assert.deepEqual(tokens, {
    judge: { input: 2100, output: 120, cacheWrite: 300, unread: 1 },
    kaizen: { input: 3500, output: 230, cacheWrite: 700, unread: 1 },
  });
  const text = cli('scores', '--since', '2026-11-01');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /kaizen tokens: input 3500, output 230, cache write 700, 1 runs unread/);
});
