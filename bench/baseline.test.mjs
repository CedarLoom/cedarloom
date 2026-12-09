import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tally } from './baseline.mts';

const LOG = `2026-11-30T23:00:00.000Z o/r ready issues: coordinator plain-0 started for #9
2026-12-01T10:00:00.000Z o/r ready issues: coordinator plain-1 started for #1, #2
2026-12-01T11:00:00.000Z o/r#11: follow-up 1 started: a merge conflict with main
2026-12-01T12:00:00.000Z o/r#12: follow-up 1 started: CI failed: test
2026-12-02T10:00:00.000Z o/r ready issues: coordinator plain-2 started for #3, #4
`;

const STATES = {
  1: { state: 'CLOSED', labels: [], prs: [{ number: 11, state: 'MERGED', labels: [] }] },
  2: { state: 'CLOSED', labels: [], prs: [{ number: 12, state: 'CLOSED', labels: [] }, { number: 21, state: 'MERGED', labels: [] }] },
  3: { state: 'CLOSED', labels: [], prs: [{ number: 13, state: 'MERGED', labels: [] }] },
  4: { state: 'OPEN', labels: ['needs-owner'], prs: [] },
};

test('the baseline counts the builds a coordinator started in the window', () => {
  const { total } = tally(LOG, '2026-12-01', '2026-12-02', (repo, n) => STATES[n]);
  assert.equal(total.builds, 4);
  assert.equal(total.rates.merged, 0.75);
  assert.equal(total.mergedClean, 2);
  assert.equal(total.rates.followUps, 0.25);
  assert.equal(total.conflictFollowUps, 1);
  assert.equal(total.rates.needsOwner, 0.25);
});
