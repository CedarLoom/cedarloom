import { mondayOf } from './task-measures.ts';

/** A day's merged changes and those of them a commit reverted. */
type Counted = { day: string; merged: number; reverted: number };

/** The share of the days' merged changes a commit reverted, null without a merged change. */
export const revertRate = (days: readonly Counted[]): number | null => {
  const merged = days.reduce((sum, day) => sum + day.merged, 0);
  return merged === 0 ? null : days.reduce((sum, day) => sum + day.reverted, 0) / merged;
};

/** The revert rate per day, or per week by its Monday when `weekly`, oldest first. */
export const revertRates = (days: readonly Counted[], weekly: boolean): { period: string; rate: number | null }[] =>
  [...Map.groupBy(days, ({ day }) => (weekly ? mondayOf(day) : day))].map(([period, counted]) => ({
    period,
    rate: revertRate(counted),
  }));
