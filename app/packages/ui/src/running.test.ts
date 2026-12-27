import { expect, it } from 'vitest';
import { linesOf, openingOrder } from './running.ts';

const job = (name: string, status = 'running') => ({
  kind: 'build',
  repo: 'acme/app',
  numbers: [],
  titles: [],
  sessionProvider: 'plain',
  started: '2026-12-27T00:00:00.000Z',
  status,
  job: name,
  metrics: {},
  lastOutput: null,
});

it('opens with the stuck jobs first, then moves no line and holds new jobs back', () => {
  const opened = openingOrder([job('a'), job('b'), job('c')], ({ job: name }) => name === 'b');
  const { lines, started } = linesOf(opened, [job('d'), job('c', 'needs-you'), job('a')]);
  expect(lines.map(({ job: { job: name, status }, ended }) => [name, status, ended])).toEqual([
    ['b', 'running', true],
    ['a', 'running', false],
    ['c', 'needs-you', false],
  ]);
  expect(started.map(({ job: name }) => name)).toEqual(['d']);
});
