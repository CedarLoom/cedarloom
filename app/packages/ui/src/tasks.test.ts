import { typicalTimes } from '@cedarloom/core';
import { NO_WAITS, QUIET_COUNTS, UNREAD } from '@cedarloom/core/task-samples';
import { describe, expect, it } from 'vitest';
import { filtered, outliersOf, scoreCosts, type FullTask, tasksTiles, weekly } from './task-measures.ts';
import { timelineOf } from './task-timeline.ts';
import { tasksSearch } from './view-search.ts';

// A time `hours` after midnight of 1 December 2026.
const at = (hours: number): string => new Date(Date.UTC(2026, 11, 1) + hours * 3_600_000).toISOString();
const span = (from: number, to: number) => ({ start: at(from), end: at(to) });

const task: FullTask = {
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
  counts: { ...QUIET_COUNTS, followUps: 1 },
  jobs: [],
  score: 90,
  shares: { time: {}, tokens: null },
  waits: NO_WAITS,
  ...UNREAD,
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

describe('task filters', () => {
  const byRita: FullTask = {
    ...task,
    repo: 'acme/rita',
    author: 'rita',
    authorGroup: 'outside',
    end: '2026-12-09T10:00:00.000Z',
  };
  const running: FullTask = { ...byRita, repo: 'acme/running', end: null };
  const now = Date.parse('2026-12-10T00:00:00.000Z');

  const listed = (picks: Parameters<typeof filtered>[1], period: Parameters<typeof filtered>[2]): string[] =>
    filtered([task, byRita, running], picks, period, now).map(({ repo }) => repo);

  it('combines the filters with the period, in which a running task counts', () => {
    expect(listed({}, 'week')).toEqual(['acme/rita', 'acme/running']);
    expect(listed({ 'created-by': 'outside' }, 'all')).toEqual(['acme/rita', 'acme/running']);
    expect(listed({ 'created-by': 'unknown' }, 'all')).toEqual(['acme/app']);
    expect(listed({ 'created-by': 'unknown' }, 'week')).toEqual([]);
  });

  it('keeps the row of a week whose tasks a filter leaves out, so the page under the trends does not move', () => {
    expect(weekly([byRita, running], [task, byRita, running])).toEqual([
      { week: '2026-11-30', score: null, green: null, tokens: null },
      { week: '2026-12-07', score: 90, green: 0, tokens: null },
    ]);
  });

  it('address: keeps each filter, a search of digits too, and drops an unknown period', () => {
    const { search, period, ...rest } = tasksSearch({
      search: 12,
      'created-by': '@rita',
      problem: 'reverted',
      period: 'x',
    });
    expect([search, period, rest['created-by'], rest.problem, rest.flow]).toEqual([
      '12',
      undefined,
      '@rita',
      'reverted',
      undefined,
    ]);
  });
});

// A task of eight hours with its time shares; `shares` exact in binary, so the times are whole hours.
const timed = (repo: string, time: FullTask['shares']['time'], ended = true): FullTask => ({
  ...task,
  repo,
  outcome: ended ? 'merged' : null,
  start: at(0),
  end: ended ? at(8) : null,
  shares: { time, tokens: null },
});

describe('task phase times', () => {
  const a = timed('acme/app', { build: 0.25, review: 0.125, owner: 0.5, wait: 0.125 });
  const b = timed('acme/app', { build: 0.5, review: 0.125, owner: 0.125, wait: 0.25 });
  const c = timed('acme/app', { build: 0.125, review: 0.375, wait: 0.5 });
  const running = timed('acme/app', { build: 0.75, owner: 0.25 }, false);
  const other = timed('acme/site', { build: 1 });
  const typical = typicalTimes([a, b, c, running, other], 'acme/app');

  it('typical: the median time of each phase over the finished tasks of the repository that spent time in it', () => {
    expect(typical).toEqual({ build: 7_200_000, review: 3_600_000, owner: 9_000_000, wait: 7_200_000 });
  });

  it('typical: a phase over twice its typical time is an outlier, one at twice it is not', () => {
    const now = Date.parse(at(8));
    expect(outliersOf(a, typical, now)).toEqual([]);
    expect(outliersOf(b, typical, now)).toEqual([]);
    expect(outliersOf(c, typical, now)).toEqual(['review']);
    expect(outliersOf(running, typical, now)).toEqual(['build']);
  });
});

// A merged task of eight hours, its CI rounds an hour and its needs-owner span half an hour of it, with its owner waits in hours.
const waited = (owner: number): FullTask => ({
  ...timed('acme/app', { build: 0.25, review: 0.125, ci: 0.125, owner: 0.375, wait: 0.125 }),
  waits: { queue: 0, owner, ci: 1, limit: 0 },
});

describe('task score costs', () => {
  it('cost the score: the counted phases of a merged task over its free hour, longest first, without the owner and CI', () => {
    expect(scoreCosts(waited(3))).toEqual(['build', 'review', 'wait']);
  });

  it('cost the score: a needs-owner span during a CI round counts once', () => {
    const phases = { ...task.phases, ci: [{ ...span(1, 7), result: 'green' as const }], owner: [span(1, 7)] };
    expect(scoreCosts({ ...waited(6), phases, waits: { queue: 0, owner: 6, ci: 6, limit: 0 } })).toEqual([
      'build',
      'review',
      'wait',
    ]);
  });

  it('cost the score: none within the free hour, or for a task that did not merge', () => {
    expect(scoreCosts(waited(6))).toEqual([]);
    expect(scoreCosts({ ...waited(3), outcome: 'failed' })).toEqual([]);
  });
});

const spent = (tokens: number): FullTask['jobs'] => [
  {
    kind: 'build',
    step: 'build',
    start: '2026-12-08T08:00:00.000Z',
    agent: 'claude-code',
    outcome: null,
    tokens: [{ model: 'm', account: null, input_tokens: tokens, output_tokens: 0, cache_creation_input_tokens: 0 }],
    calls: null,
    reason: null,
    ownerWaits: [],
  },
];
const ran = (
  outcome: string | null,
  score: number | null,
  ci: FullTask['phases']['ci'],
  jobs: FullTask['jobs'],
): FullTask => ({
  ...task,
  outcome,
  score,
  phases: { ...task.phases, ci },
  jobs,
});

describe('Tasks tiles', () => {
  const red = { ...span(1, 2), result: 'red' as const };
  const green = { ...span(1, 2), result: 'green' as const };

  it('tiles: the count with merged and failed, the median score, the first-time green rate and median tokens per merged change', () => {
    expect(
      tasksTiles([
        ran('merged', 90, [red, green], spent(100)),
        ran('merged', 80, [green], spent(300)),
        ran('failed', 30, [], spent(50)),
        ran(null, null, [green], spent(10)),
        ran(
          'merged',
          70,
          [green],
          [
            {
              kind: 'build',
              step: 'build',
              start: '2026-12-08T08:00:00.000Z',
              agent: null,
              outcome: null,
              tokens: null,
              calls: null,
              reason: null,
              ownerWaits: [],
            },
          ],
        ),
      ]),
    ).toEqual({ count: 5, merged: 3, failed: 1, score: 75, green: 0.75, tokens: 200 });
  });

  it('tiles: no task leaves each median and the rate without a value', () => {
    expect(tasksTiles([])).toEqual({ count: 0, merged: 0, failed: 0, score: null, green: null, tokens: null });
  });
});
