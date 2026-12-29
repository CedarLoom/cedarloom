import { NO_PHASES, QUIET_COUNTS, UNREAD } from '@cedarloom/core/task-samples';
import { createElement } from 'react';
import { expect, it } from 'vitest';
import { spentText, trendsOf } from './home-trends.ts';
import { renderView } from './render-view.ts';
import { filtered, type Task, tasksTiles } from './task-measures.ts';
import { Answer } from './task-verdict.tsx';

const NOW = Date.parse('2026-11-19T12:00:00.000Z');
const ended = (outcome: string): Task => ({
  ...UNREAD,
  repo: 'acme/app',
  issue: 1,
  pr: 2,
  outcome,
  start: '2026-11-19T09:00:00.000Z',
  end: '2026-11-19T10:00:00.000Z',
  phases: { ...NO_PHASES, push: { start: '2026-11-19T09:00:00.000Z', end: '2026-11-19T09:30:00.000Z' } },
  counts: QUIET_COUNTS,
  jobs: [],
  score: null,
});

const row = (costUsd: number | null) => ({ repo: 'acme/app', day: '2026-11-19', model: 'opus', tokens: 1, costUsd });

it('counts the same tasks as failed on Home, in the tile and in the filter', () => {
  const tasks = ['failed', 'refused', 'timed out', 'stalled', 'question', 'limit', 'capped', 'stopped', 'taken'].map(
    ended,
  );
  expect(trendsOf(tasks, NOW).failed.count).toBe(4);
  expect(tasksTiles(tasks).failed).toBe(4);
  expect(filtered(tasks, { status: 'failed' }, 'all', NOW).map(({ outcome }) => outcome)).toEqual([
    'failed',
    'refused',
    'timed out',
    'stalled',
  ]);
});

it.each([
  ['timed out', true],
  ['question', false],
  ['limit', false],
  ['taken', false],
])('marks a task that ended %s as bad: %s', async (outcome, bad) => {
  const page = await renderView('/', () => createElement(Answer, { task: ended(outcome), state: null }), []);
  expect(page.includes('data-tone="bad"')).toBe(bad);
});

it('says that a sum leaves out a cost nobody knows', () => {
  expect(spentText([row(1.5), row(null)])).toBe('$1.50 and an unknown part');
  expect(spentText([])).toBe('$0.00');
});
