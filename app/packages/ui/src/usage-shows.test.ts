import { describe, expect, it } from 'vitest';
import { usageText } from './usage-shows.tsx';

describe('usageText', () => {
  it('usage text: says which part it gives, whole in both directions, and unknown for a missing value', () => {
    expect([0, 0.9985625743865967, 62, 100, 104, null].map((used) => usageText(used, 'used'))).toEqual([
      '0% used',
      '1% used',
      '62% used',
      '100% used',
      '104% used',
      'unknown',
    ]);
    expect([0, 0.9985625743865967, 62, 100, 104, null].map((used) => usageText(used, 'left'))).toEqual([
      '100% left',
      '99% left',
      '38% left',
      '0% left',
      '0% left',
      'unknown',
    ]);
    expect(usageText(99.9, 'left', 1)).toBe('0.1% left');
  });
});
