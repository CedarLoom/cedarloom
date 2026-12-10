import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineStop } from './lib.mts';

const at = (pct) => ({ pct, resetsAt: null });

test('a campaign goes on below the account\'s usage lines and stops at either', () => {
  const lines = { fiveHour: 90, weekly: 95 };
  assert.equal(lineStop('1', at(89), at(94), lines), null);
  assert.notEqual(lineStop('1', at(90), at(94), lines), null);
  assert.notEqual(lineStop('1', at(89), at(95), lines), null);
});
