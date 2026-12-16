import { expect, it } from 'vitest';
import { recentDone } from './work-board.ts';

const NOW = Date.parse('2026-11-19T06:00:00Z');
const merged = (repo: string, number: number, mergedAt: string) => ({
  repo,
  number,
  title: `Merge ${String(number)}`,
  url: `https://github.com/${repo}/pull/${String(number)}`,
  mergedAt,
});

it('recent done: keeps the last 24 hours up to the limit and moves older or overflow pulls to rest', () => {
  const recent = Array.from({ length: 12 }, (_, index) =>
    merged('acme/site', 100 + index, new Date(NOW - (index + 1) * 3_600_000).toISOString()),
  );
  const older = [
    merged('acme/docs', 40, new Date(NOW - 24 * 3_600_000 - 60_000).toISOString()),
    merged('acme/docs', 41, new Date(NOW - 72 * 3_600_000).toISOString()),
  ];
  const result = recentDone([...recent, ...older], NOW);
  expect(result.shown.map(({ number }) => number)).toEqual(Array.from({ length: 10 }, (_, index) => 100 + index));
  expect(result.rest).toHaveLength(4);
  // Boundary: exactly 24 hours ago stays in recent; 1 ms older goes to rest.
  const edge = recentDone(
    [
      merged('acme/site', 1, new Date(NOW - 86_400_000).toISOString()),
      merged('acme/site', 2, new Date(NOW - 86_400_001).toISOString()),
    ],
    NOW,
  );
  expect(edge.shown.map(({ number }) => number)).toEqual([1]);
  expect(edge.rest.map(({ number }) => number)).toEqual([2]);
});
