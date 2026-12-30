import { expect, it } from 'vitest';
import { fieldChange, switchedOn } from './guard-write.ts';

it('a rule that lets its calls pass goes on without that action, and one that is off by its switch alone', () => {
  expect(switchedOn({ action: 'allow' })).toEqual({ value: null });
  expect(switchedOn({ enabled: false, action: 'allow', reason: 'Mine.' })).toEqual({ value: { reason: 'Mine.' } });
  expect(switchedOn({ '//': 'For the release.', action: 'allow' })).toEqual({ value: { '//': 'For the release.' } });
  expect(switchedOn({ enabled: false, action: 'ask' })).toEqual({ field: 'enabled', value: true });
});

it('a rule is turned off by its switch alone, beside what its entry holds', () => {
  expect(fieldChange(undefined, 'enabled', false)).toEqual({ value: { enabled: false } });
  expect(fieldChange({ reason: 'Mine.' }, 'enabled', false)).toEqual({ field: 'enabled', value: false });
});

it('a field taken out takes the entry with it only where it was the last', () => {
  expect(fieldChange({ reason: 'Mine.' }, 'reason', null)).toEqual({ value: null });
  expect(fieldChange({ reason: 'Mine.', action: 'ask' }, 'reason', null)).toEqual({ field: 'reason', value: null });
  expect(fieldChange(undefined, 'action', 'ask')).toEqual({ value: { action: 'ask' } });
});
