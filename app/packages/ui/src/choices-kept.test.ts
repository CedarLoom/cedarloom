import { expect, it } from 'vitest';
import { nextTime } from './choices-kept.ts';

const merged = { choice: 'merge', risk: 'critical', asks: 'high' } as const;
const at = (level: string, merge?: string | Record<string, string>) => ({
  autonomy: { level, ...(merge !== undefined && { actions: { merge } }) },
});

it('a decision to merge is asked about as the merge row of the autonomy table says, not as the level alone', () => {
  expect(nextTime(at('high'), merged)).toBe('asks');
  expect(nextTime(at('full'), merged)).toBe('level');
  expect(nextTime(at('high', 'notify'), merged)).toBe('row');
  expect(nextTime(at('full', { critical: 'ask' }), merged)).toBe('asks');
  expect(nextTime({ autonomy: { level: 'mine', levels: { mine: { merge: 'notify' } } } }, merged)).toBe('level');
});

it('any other decision is asked about as the level says', () => {
  const retried = { choice: 'one more build worker', risk: 'medium', asks: 'low' } as const;
  expect(nextTime(at('low', 'notify'), retried)).toBe('asks');
  expect(nextTime(at('medium', 'ask'), retried)).toBe('level');
});
