// The approval body comes from text.mts of cl-workflow and is read by approval.mjs of cl-orchestration: one plugin may not import the other, so the contract between them is tested here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missing } from '../../plugins/cl-orchestration/skills/coordinate/approval.mjs';
import { fill } from '../../plugins/cl-workflow/skills/workflow/text.mts';

const FIELDS = {
  gate: 'merge', subject: 'acme/app#31', head: 'a'.repeat(40), issues: ['acme/app#12'], decision: 'Merge the fix.', context: 'CI is green.',
  options: [{ option: 'Merge', impact: 'It lands.', tradeoff: 'None known.' }, { option: 'Close', impact: 'It stays out.', tradeoff: 'The bug stays.' }],
  waiting: 'The bug fix.', reason: 'it is green', source: 'a.mjs:1', confidence: 'high', whyNow: 'Users wait.',
  work: '1 PR', runsOn: 'opus high', review: 'one reviewer', merges: 'the owner', ownerSteps: 'none', cost: 'one session, unverified', undo: 'revert',
};

test('an approval that text.mts writes passes approval.mjs, for both answer forms', () => {
  for (const answer of [{ answer: 'repository' }, { answer: 'queue', folder: '/work/app' }]) {
    const { text, problems } = fill('approval', { ...FIELDS, ...answer });
    assert.deepEqual(problems, []);
    assert.deepEqual(missing(text), []);
    assert.match(text, /^Issue: acme\/app#12$/m);
  }
});
