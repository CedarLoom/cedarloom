import { expect, it } from 'vitest';
import { keyOf } from './guard-rule.tsx';
import { fixedBy } from './guard-switch.tsx';

it('two own rules of one id stay apart by the layer each is written in, also where a third makes both stricter', () => {
  const stricter = { id: 'custom-live', provider: 'own', layer: 'local', state: 'on' as const };
  const guard = { lock: [], warnings: [] };
  const mine = { ...stricter, origin: 'user' };
  const section = { ...stricter, origin: 'owner' };
  expect([mine, section].map(keyOf)).toEqual(['custom-live user', 'custom-live owner']);
  // Only the one at the top level of the user config is changed or deleted here.
  expect([mine, section].map((rule) => fixedBy(guard, rule))).toEqual([null, 'section']);
});
