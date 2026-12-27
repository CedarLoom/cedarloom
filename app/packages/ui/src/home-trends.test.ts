import { NO_WAITS, QUIET_COUNTS, UNREAD } from '@cedarloom/core/task-samples';
import { describe, expect, it } from 'vitest';
import { trendsOf } from './home-trends.ts';
import type { FullTask } from './task-measures.ts';

const NOW = Date.parse('2026-12-14T12:00:00.000Z');
const HOUR = 3_600_000;

const task: FullTask = {
  repo: 'acme/app',
  issue: 1,
  pr: 2,
  outcome: null,
  start: '2026-11-01T00:00:00.000Z',
  end: null,
  phases: {
    queued: null,
    claimed: null,
    build: null,
    push: null,
    ci: [],
    review: [],
    fix: [],
    owner: [],
    merge: null,
  },
  shares: { time: {}, tokens: null },
  waits: NO_WAITS,
  ...UNREAD,
  jobs: [],
  score: null,
  counts: QUIET_COUNTS,
};

// A task of `outcome` whose pull request ended `hours` before NOW.
const ended = (outcome: string, hours: number): FullTask => ({
  ...task,
  phases: { ...task.phases, push: { start: task.start, end: task.start } },
  outcome,
  end: new Date(NOW - hours * HOUR).toISOString(),
});

describe('home tiles', () => {
  it('count the merges of the last 24 hours and the failures of 7 days against the 7 before, per day and outcome', () => {
    const tasks = [
      // Closed while it waited in the queue: it counts nowhere.
      { ...ended('closed', 1), phases: task.phases },
      ended('merged', 2),
      ended('merged', 23),
      // Ended after the clock's last reading, which runs up to a minute late.
      ended('merged', -0.01),
      ended('merged', 25),
      ended('failed', 3),
      ended('failed', 50),
      ended('failed', 156),
      ended('failed', 192),
      ended('failed', 333),
      ended('failed', 360),
      ended('stopped', 30),
      task,
    ];
    expect(trendsOf(tasks, NOW)).toEqual({
      days: ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'],
      merged: { count: 3, days: [0, 0, 0, 0, 0, 1, 3] },
      failed: { count: 3, days: [1, 0, 0, 0, 1, 0, 1], before: 2 },
      outcomes: [
        { outcome: 'failed', days: [1, 0, 0, 0, 1, 0, 1] },
        { outcome: 'merged', days: [0, 0, 0, 0, 0, 1, 3] },
        { outcome: 'stopped', days: [0, 0, 0, 0, 0, 1, 0] },
      ],
    });
  });
});
