import { expect, test } from 'vitest';
import { templateRows } from './template-stats.ts';

const run = (template: string): Parameters<typeof templateRows>[0][number] => ({
  runId: template,
  repo: 'acme/app',
  tracker: null,
  issue: 1,
  pr: null,
  template,
  risk: 'medium',
  step: null,
  outcome: 'done',
  startedAt: '2026-12-16T10:00:00.000Z',
  endedAt: '2026-12-16T11:00:00.000Z',
  gates: {},
});

test('a run of no flow is in the numbers of none', () => {
  const rows = templateRows([run('builtin/implement-review'), run('watcher.job')]);
  expect(rows.map(({ template, runs }) => [template, runs])).toEqual([['builtin/implement-review', 1]]);
});
