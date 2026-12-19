import { expect, it } from 'vitest';
import { sortedTemplates, templateRows } from './template-stats.ts';

const run = (template: string | null, minutes: number | null, outcome: string | null) => ({
  runId: 'r',
  repo: 'acme/app',
  tracker: null,
  issue: null,
  pr: null,
  template,
  risk: null,
  step: null,
  startedAt: '2026-12-10T10:00:00.000Z',
  endedAt: minutes === null ? null : new Date(Date.parse('2026-12-10T10:00:00.000Z') + minutes * 60_000).toISOString(),
  outcome,
  gates: {},
});

it('groups the ended runs of each template with their failure rate and mean time, leaving open runs out', () => {
  const rows = templateRows([
    run('default', 10, 'done'),
    run('default', 30, 'failed'),
    run('quick', 5, 'failed'),
    run('quick', null, null),
    run(null, 3, 'done'),
  ]);
  expect(rows).toEqual([
    { template: 'default', runs: 2, failureRate: 0.5, averageMs: 1_200_000 },
    { template: 'quick', runs: 1, failureRate: 1, averageMs: 300_000 },
  ]);
  expect(sortedTemplates(rows, { column: 'failure_rate', direction: 'desc' }).map(({ template }) => template)).toEqual([
    'quick',
    'default',
  ]);
  expect(sortedTemplates(rows, { column: 'average', direction: 'asc' }).map(({ template }) => template)).toEqual([
    'quick',
    'default',
  ]);
});
