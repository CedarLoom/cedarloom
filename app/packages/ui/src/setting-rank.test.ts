import { describe, expect, it } from 'vitest';
import { isLooser, turnedOffBy } from './setting-rank.ts';

describe('the order of a setting', () => {
  it('calls a value looser only where it lets more happen unasked', () => {
    expect(isLooser('autonomy.level', 'medium', 'full')).toBe(true);
    expect(isLooser('autonomy.level', 'full', 'medium')).toBe(false);
    expect(isLooser('flow.gates.high.review', 1, 0)).toBe(true);
    expect(isLooser('flow.gates.high.spec', false, true)).toBe(false);
    expect(isLooser('features.guard', true, false)).toBe(true);
    expect(isLooser('daysKept', 7, 30)).toBe(false);
  });

  it('names the setting that turns another off', () => {
    expect(turnedOffBy('sandboxDomains', () => 'none')).toBe('sandbox');
    expect(turnedOffBy('sandboxDomains', () => 'srt')).toBeNull();
    expect(turnedOffBy('flow.gates.low.fixRounds', () => 0)).toBe('flow.gates.low.review');
    expect(turnedOffBy('flow.batch.enabled', () => false)).toBeNull();
  });
});
