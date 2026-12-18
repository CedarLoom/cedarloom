import { describe, expect, it } from 'vitest';
import { revertRates } from './revert-rates.ts';

const day = (date: string, merged: number, reverted: number) => ({ day: date, merged, reverted });

describe('flow revert rate', () => {
  it('per day: the reverted share of the merged changes', () => {
    expect(revertRates([day('2026-12-01', 4, 1), day('2026-12-02', 2, 2)], false)).toEqual([
      { period: '2026-12-01', rate: 0.25 },
      { period: '2026-12-02', rate: 1 },
    ]);
  });

  it('per week: the merged and reverted changes of its days summed, by its Monday', () => {
    const days = [day('2026-11-29', 2, 0), day('2026-11-30', 1, 1), day('2026-12-01', 3, 0)];
    expect(revertRates(days, true)).toEqual([
      { period: '2026-11-23', rate: 0 },
      { period: '2026-11-30', rate: 0.25 },
    ]);
  });

  it('flow revert rate empty: none in a period without a merged change, not zero', () => {
    expect(revertRates([day('2026-12-01', 0, 0), day('2026-12-02', 1, 0)], false)).toEqual([
      { period: '2026-12-01', rate: null },
      { period: '2026-12-02', rate: 0 },
    ]);
  });
});
