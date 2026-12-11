import { describe, expect, it } from 'vitest';
import { filtered, type Task } from './task-measures.ts';
import { timelineOf } from './task-timeline.ts';

// A time `hours` after midnight of 1 December 2026.
const at = (hours: number): string => new Date(Date.UTC(2026, 11, 1) + hours * 3_600_000).toISOString();
const span = (from: number, to: number) => ({ start: at(from), end: at(to) });

const task: Task = {
  repo: 'acme/app',
  issue: 1,
  pr: 2,
  outcome: 'merged',
  start: at(0),
  end: at(10),
  phases: {
    queued: null,
    claimed: null,
    build: span(0, 2),
    push: span(3, 3.5),
    ci: [
      { ...span(2, 2.5), result: 'red' },
      { ...span(7, 7.5), result: 'green' },
    ],
    review: [span(2, 3)],
    fix: [span(6, 7)],
    owner: [span(7.5, 9)],
    merge: { start: at(7.5), end: null },
  },
  counts: { followUps: 1, conflicts: 0 },
  jobs: [],
  score: 90,
  shares: { time: {}, tokens: null },
};

describe('task timeline', () => {
  it('draws a bar per phase in its role lane, and the gap of two and a half hours in no phase as idle', () => {
    expect(timelineOf(task, 0)).toEqual({
      lanes: [
        { lane: 'build', bars: [{ from: 0, to: 0.2, ms: 7_200_000 }] },
        { lane: 'review', bars: [{ from: 0.2, to: 0.3, ms: 3_600_000 }] },
        { lane: 'fix', bars: [{ from: 0.6, to: 0.7, ms: 3_600_000 }] },
        {
          lane: 'ci',
          bars: [
            { from: 0.2, to: 0.25, ms: 1_800_000 },
            { from: 0.7, to: 0.75, ms: 1_800_000 },
          ],
        },
        { lane: 'owner', bars: [{ from: 0.75, to: 0.9, ms: 5_400_000 }] },
        { lane: 'merge', bars: [{ from: 0.75, to: 1, ms: 9_000_000 }] },
      ],
      idle: [{ from: 0.35, to: 0.6, ms: 9_000_000 }],
    });
  });
});

describe('task status filter', () => {
  const running = { ...task, repo: 'acme/running', outcome: null, end: null };
  const tasks: Task[] = [
    task,
    { ...task, repo: 'acme/failed', outcome: 'failed' },
    { ...task, repo: 'acme/stopped', outcome: 'stopped' },
    { ...task, repo: 'acme/closed', outcome: 'closed' },
    running,
    { ...running, repo: 'acme/owner', phases: { ...task.phases, owner: [span(1, 2), { start: at(3), end: null }] } },
  ];
  const listed = (status: Parameters<typeof filtered>[1]['status']): string[] =>
    filtered(tasks, { repo: '', model: '', status, period: 'all' }, 0).map(({ repo }) => repo);

  it('lists the tasks of each status, and all of them without one', () => {
    expect(listed('running')).toEqual(['acme/running']);
    expect(listed('owner')).toEqual(['acme/owner']);
    expect(listed('merged')).toEqual(['acme/app']);
    expect(listed('failed')).toEqual(['acme/failed']);
    expect(listed('stopped')).toEqual(['acme/stopped']);
    expect(listed('')).toHaveLength(6);
  });
});
