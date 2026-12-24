import { describe, expect, it } from 'vitest';
import { mishapRanking, proposalCounts, scoreTimelines, scoreTokens, withNamesOf } from './kaizen-measures.ts';

const window = { since: '2026-12-07T14:57:24.364Z', until: '2026-12-10T14:57:24.363Z' };
const none = { input: 0, output: 0, cacheWrite: 0, unread: 0 };

describe('kaizen scores', () => {
  it('gives each scorer its passed and failed runs per UTC day of the window, 0 on a day without one, and its totals', () => {
    const scores = {
      window,
      tokens: { judge: none, kaizen: none },
      scorers: [
        {
          scorer: 'efficiency',
          days: [
            { day: '2026-12-08', graded: 4, passed: 3 },
            { day: '2026-12-10', graded: 2, passed: 0 },
          ],
        },
        { scorer: 'verbosity', days: [{ day: '2026-12-07', graded: 1, passed: 1 }] },
      ],
      failed: [],
      mine: [],
      judges: [],
    };
    expect(scoreTimelines(scores)).toEqual({
      days: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'],
      timelines: [
        { scorer: 'efficiency', graded: 6, passed: 3, perDay: { passed: [0, 3, 0, 0], failed: [0, 1, 0, 2] } },
        { scorer: 'verbosity', graded: 1, passed: 1, perDay: { passed: [1, 0, 0, 0], failed: [0, 0, 0, 0] } },
      ],
    });
  });

  it('counts the ranked causes that yield a proposal beside the issues by state', () => {
    const cause = {
      repo: null,
      surface: 'skills/workflow/SKILL.md',
      runs: 2,
      severity: 3,
      score: 6,
      reason: '',
      issue: null,
    };
    const improvements = {
      window,
      causes: [
        { ...cause, cause: 'gate skipped', proposal: true },
        { ...cause, cause: 'failing command', proposal: true },
        { ...cause, cause: 'reread files', proposal: false },
      ],
      counts: { open: 1, closed: 3 },
    };
    expect(proposalCounts(improvements)).toEqual({ proposals: 2, open: 1, closed: 3 });
  });
});

describe('score tokens', () => {
  it('sums scorer and tune run tokens with their breakdown and unread counts', () => {
    expect(
      scoreTokens({
        window,
        scorers: [],
        failed: [],
        mine: [],
        judges: [],
        tokens: {
          judge: { input: 48_200, output: 1_350, cacheWrite: 6_400, unread: 1 },
          kaizen: { input: 19_500, output: 2_100, cacheWrite: 1_800, unread: 0 },
        },
      }),
    ).toEqual({
      scorer: { total: 55_950, input: 48_200, output: 1_350, cacheWrite: 6_400, unread: 1 },
      tune: { total: 23_400, input: 19_500, output: 2_100, cacheWrite: 1_800, unread: 0 },
    });
  });
});

// A cause of the mishap log with a Seen line per [date, repository].
const cause = (slug: string, status: string, statusDate: string | null, seen: [string, string | null][]) => ({
  slug,
  kind: 'failure',
  status,
  status_date: statusDate,
  places: seen.map(([date, repo]) => ({ date, repo })),
});

const causes = [
  cause('flaky-test', 'done', '2026-11-01', [
    ['2026-10-08', 'acme/app'],
    ['2026-10-20', 'acme/site'],
    ['2026-11-01', 'acme/app'],
    ['2026-11-20', 'acme/app'],
    ['2026-12-10', 'acme/app'],
  ]),
  cause('red-ci', 'new', null, [
    ['2026-12-01', 'acme/site'],
    ['2026-12-09', 'acme/app'],
    ['2026-12-13', 'acme/app'],
    ['2026-12-14', null],
  ]),
  cause('slow-review', 'accepted', '2026-12-05', [
    ['2026-11-25', 'acme/site'],
    ['2026-12-09', 'acme/site'],
  ]),
];

// The 14 days to 2026-12-14 with a count on each day named.
const fortnight = (counts: Record<string, number>): number[] =>
  Array.from({ length: 14 }, (_, index) => counts[`2026-12-${String(index + 1).padStart(2, '0')}`] ?? 0);

// The causes ranked with every Seen line kept, on 2026-12-14.
const everyRow = [
  {
    slug: 'red-ci',
    kind: 'failure',
    status: 'new',
    date: null,
    week: 3,
    fortnight: 4,
    total: 4,
    days: fortnight({ '2026-12-01': 1, '2026-12-09': 1, '2026-12-13': 1, '2026-12-14': 1 }),
    before: null,
    after: null,
  },
  {
    slug: 'flaky-test',
    kind: 'failure',
    status: 'done',
    date: '2026-11-01',
    week: 1,
    fortnight: 1,
    total: 5,
    days: fortnight({ '2026-12-10': 1 }),
    before: 0.75,
    after: 0.25,
  },
  {
    slug: 'slow-review',
    kind: 'failure',
    status: 'accepted',
    date: '2026-12-05',
    week: 1,
    fortnight: 1,
    total: 2,
    days: fortnight({ '2026-12-09': 1 }),
    before: 0.25,
    after: null,
  },
];

describe('kaizen mishaps', () => {
  it('ranks the causes by their Seen lines in 14 days, counts 7 and 14 days, and rates an accepted or done cause per week before and after its date', () => {
    expect(mishapRanking(causes, () => true, '2026-12-14')).toEqual({
      week: 5,
      fortnight: 6,
      rows: everyRow,
    });
  });

  it('names the repository of a Seen line, which the log writes in lower case, as the watcher names it', () => {
    const named = withNamesOf(causes, ['Acme/App']);
    expect(named[1]?.places.map(({ repo }) => repo)).toEqual(['acme/site', 'Acme/App', 'Acme/App', null]);
    const kept = mishapRanking(named, (repo) => repo === 'Acme/App', '2026-12-14');
    expect(kept.rows.map(({ slug, total }) => [slug, total])).toEqual([
      ['red-ci', 2],
      ['flaky-test', 4],
    ]);
  });

  it('counts only the Seen lines of the kept repositories, none without a repository, and leaves out a cause without one', () => {
    const kept = mishapRanking(causes, (repo) => repo === 'acme/app', '2026-12-14');
    expect(kept.week).toBe(3);
    expect(kept.fortnight).toBe(3);
    expect(
      kept.rows.map(({ slug, fortnight: days, total, before, after }) => [slug, days, total, before, after]),
    ).toEqual([
      ['red-ci', 2, 2, null, null],
      ['flaky-test', 1, 4, 0.5, 0.25],
    ]);
  });
});
