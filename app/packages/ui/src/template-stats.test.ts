import { expect, test } from 'vitest';
import { templateRows } from './template-stats.ts';

const run = (template: string) =>
  ({ template, startedAt: '2026-12-16T10:00:00.000Z', endedAt: '2026-12-16T11:00:00.000Z', outcome: 'done' }) as Parameters<
    typeof templateRows
  >[0][number];

test('a run of no flow is in the numbers of none', () => {
  const rows = templateRows([run('builtin/implement-review'), run('watcher.job')]);
  expect(rows.map(({ template, runs }) => [template, runs])).toEqual([['builtin/implement-review', 1]]);
});
