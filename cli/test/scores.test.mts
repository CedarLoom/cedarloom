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
