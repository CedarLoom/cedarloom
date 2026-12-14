import { expect, it } from 'vitest';
import { ticks } from './chart-ticks.ts';

it('chart ticks: 3 to 5 round values from 0 to the first at or above the top', () => {
  expect(ticks(1)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  expect(ticks(100)).toEqual([0, 25, 50, 75, 100]);
  expect(ticks(1_900_000)).toEqual([0, 500_000, 1_000_000, 1_500_000, 2_000_000]);
  expect(ticks(757_143)).toEqual([0, 200_000, 400_000, 600_000, 800_000]);
  expect(ticks(0.3)).toEqual([0, 0.1, 0.2, 0.3]);
  expect(ticks(0)).toEqual([0, 0.25, 0.5, 0.75, 1]);
});

it('chart ticks: counts step by whole numbers', () => {
  expect(ticks(1, true)).toEqual([0, 1, 2]);
  expect(ticks(3, true)).toEqual([0, 1, 2, 3]);
  expect(ticks(5, true)).toEqual([0, 2, 4, 6]);
  expect(ticks(9, true)).toEqual([0, 5, 10]);
  expect(ticks(0, true)).toEqual([0, 1, 2]);
  expect(ticks(0.2, true)).toEqual([0, 1, 2]);
});
