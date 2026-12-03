// The approval body and the owner's item ask come from text.mts of cl-workflow and are read by approval.mjs of cl-orchestration: one plugin may not import the other, so the contract between them is tested here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askMatches, missing, ownerAsk } from '../../plugins/cl-orchestration/skills/coordinate/approval.mjs';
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

test('an owner ask that text.mts writes from the fields of ownerAsk, as Orca stores it, passes askMatches, for a critical head too', () => {
  const head = 'b'.repeat(40);
  const state = { repo: 'acme/app', pr: 31, reviewedHead: head, reviewUrl: 'https://github.com/acme/app/pull/31#pullrequestreview-7', handled: { head, action: 'owner' } };
  for (const risk of ['elevated', 'critical']) {
    const verdict = { next: 'owner', ownerReasons: ['owner-only'], afterOwner: 'merge', ownerOnly: ['.github/workflows/ci.yml', '.release-please-manifest.json'], risk };
    const fields = ownerAsk(state, verdict);

    const { text, problems } = fill('question', fields);
    // The item form as Orca stores it from --comment-file, --ask and each --option '<label> | <hint>'.
    const { item } = JSON.parse(text ?? '{}');
    const stored = { context: item.comment, questions: [{ prompt: item.ask, options: item.options.map((option) => ({ label: option.split(' | ')[0] })), recommended: item.recommended - 1 }] };

    assert.deepEqual(problems, []);
    assert.equal(askMatches(stored, fields), true);
  }
});
