import { CostReport, JobRows } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { byActivity, costTiles, perKind, perModel, periodsOf, topMerged } from './cost-measures.ts';
import tasks from './fixtures/cost-tasks.json' with { type: 'json' };
import periods from './fixtures/measures-days.json' with { type: 'json' };
import rows from './fixtures/measures-rows.json' with { type: 'json' };

const report = CostReport.parse({ periods, rows, tasks, repos: [] });
const days = periodsOf(report);

it('cost view numbers: tokens per merged change per agent and day, tool calls per day, per model and per job kind', () => {
  expect(
    days.map(({ since, merges, firstTryRate, tokensPerMerge, agents, calls }) => [
      since,
      merges,
      firstTryRate,
      tokensPerMerge,
      agents,
      calls,
    ]),
  ).toEqual([
    [
      '2026-12-07T00:00:00.000Z',
      7,
      0.857,
      757_143,
      [
        ['claude-code', 400_000],
        ['codex', 357_143],
      ],
      { failed: 5, repeated: 10 },
    ],
    [
      '2026-12-08T00:00:00.000Z',
      8,
      0.889,
      1_212_500,
      [
        ['claude-code', 1_150_000],
        ['codex', 62_500],
      ],
      { failed: 4, repeated: 12 },
    ],
    ['2026-12-09T00:00:00.000Z', 7, 1, 1_900_000, [['claude-code', 1_900_000]], { failed: 4, repeated: 11 }],
  ]);
  // The failed task's 500K tokens count toward the cost of the merged changes.
  expect(perModel(report.tasks)).toEqual([
    { model: 'claude-opus-5-5', tokens: 1_150_000 },
    { model: 'gpt-6', tokens: 136_364 },
  ]);
  expect(perKind(report.rows)).toEqual([
    { kind: 'build', jobs: 23, tokens: 25_800_000 },
    { kind: 'follow-up', jobs: 1, tokens: 2_500_000 },
  ]);
});

it('cost view numbers: a day opens its jobs, most tokens first, a job of unread tokens last', () => {
  const unread = JobRows.parse([{ ...rows[0], job: 'unread', tokens: null }]);
  const [first] = periodsOf({ periods: report.periods, rows: [...unread, ...report.rows] });
  expect(first?.jobs.map(({ job, tokens }) => [job, tokens])).toEqual([
    ['follow-up-acme-app-102', 2_500_000],
    ['build-acme-app-107', 700_000],
    ['build-acme-app-106', 600_000],
    ['build-acme-app-105', 500_000],
    ['build-acme-app-104', 400_000],
    ['build-acme-app-103', 300_000],
    ['build-acme-app-102', 200_000],
    ['build-acme-app-101', 100_000],
    ['unread', null],
  ]);
});

it('cost view numbers: a period where no task ended has no first-try rate', () => {
  const quiet = { ...report.periods[0], merges: 0, firstTryRate: 0, runs: { tasks: 0 } };
  const [day] = periodsOf({ periods: CostReport.shape.periods.parse([quiet]), rows: [] });
  expect(day?.firstTryRate).toBeNull();
});

it('cost view top: the 20 merged changes of the window with the most tokens, most first', () => {
  expect(topMerged(report.tasks, 20).map(({ task, tokens }) => [task.issue, tokens])).toEqual([
    [102, 2_700_000],
    [122, 2_200_000],
    [121, 2_100_000],
    [120, 2_000_000],
    [119, 1_900_000],
    [118, 1_800_000],
    [117, 1_700_000],
    [116, 1_600_000],
    [115, 1_500_000],
    [114, 1_400_000],
    [113, 1_300_000],
    [112, 1_200_000],
    [111, 1_100_000],
    [110, 1_000_000],
    [109, 900_000],
    [108, 800_000],
    [107, 700_000],
    [106, 600_000],
    [105, 500_000],
    [104, 400_000],
  ]);
});

it('cost view tiles: the tokens, merged changes, tokens per merged change and first-try rate of the window', () => {
  // Six of 7, 8 of 9 and 7 of 7 tasks merged at the first try.
  expect(costTiles(report)).toEqual({ tokens: 28_300_000, merges: 22, perMerge: 1_286_364, firstTry: 21 / 23 });
});

it('cost view tiles: a window with a job of unread tokens has no tokens and no tokens per merged change', () => {
  const unread = JobRows.parse([{ ...rows[0], job: 'unread', tokens: null }]);
  expect(costTiles({ periods: report.periods, rows: [...unread, ...report.rows] })).toEqual({
    tokens: null,
    merges: 22,
    perMerge: null,
    firstTry: 21 / 23,
  });
});

it('cost view tiles: a window where nothing merged or ended has no tokens per merged change and no first-try rate', () => {
  const quiet = { ...report.periods[0], merges: 0, firstTryRate: 0, runs: { tasks: 0 } };
  expect(costTiles({ periods: CostReport.shape.periods.parse([quiet]), rows: [] })).toEqual({
    tokens: 0,
    merges: 0,
    perMerge: null,
    firstTry: null,
  });
});

it('cost view periods: newest first, the periods without a merge or a job apart', () => {
  const quiet = (since: string, until: string) => ({
    ...report.periods[0],
    merges: 0,
    firstTryRate: 0,
    tokensPerMerge: 0,
    tokensPerMergeByAgent: {},
    runs: { tasks: 0, jobs: 0, tokensUnread: 0, withOwner: 0 },
    window: { since, until },
  });
  const all = periodsOf({
    periods: CostReport.shape.periods.parse([
      quiet('2026-12-06T00:00:00.000Z', '2026-12-07T00:00:00.000Z'),
      ...report.periods,
      quiet('2026-12-10T00:00:00.000Z', '2026-12-11T00:00:00.000Z'),
    ]),
    rows: report.rows,
  });
  const { active, empty } = byActivity(all);
  expect(active.map(({ since }) => since.slice(0, 10))).toEqual(['2026-12-09', '2026-12-08', '2026-12-07']);
  expect(empty.map(({ since }) => since.slice(0, 10))).toEqual(['2026-12-10', '2026-12-06']);
});
