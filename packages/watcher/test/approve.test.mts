import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type BranchRules, noRules } from '@cedarloom/contracts/tracker';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'approve-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const bin = join(root, 'bin'), calls = join(root, 'calls'), HEAD = 'b'.repeat(40), MOVED = 'c'.repeat(40);
mkdirSync(bin);
// #7 has no review at its head, #8 one of the watcher's login. #9's checks are red, and #10's head moves once it is approved.
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
view() { echo '{"number":'"$1"',"state":"OPEN","title":"x","author":{"login":"app/loom"},"body":"","headRefName":"feat/x","headRefOid":"${HEAD}","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"BLOCKED","reviewDecision":"REVIEW_REQUIRED","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}'; }
case "$*" in
  *"-X POST repos/o/r/pulls/"*"/reviews"*) echo 55 ;;
  *"/dismissals"*) ;;
  *pulls/8/reviews*) echo me ;;
  *pulls/*/reviews*) ;;
  "pr view "*) view "$3"; echo "$3" > '${root}/n' ;;
  *"-f oid="*) read -r n < '${root}/n'; [ "$n" = 9 ] && c=FAILURE || c=SUCCESS; echo '{"name":"checks","status":"COMPLETED","conclusion":"'"$c"'","checkSuite":null}' ;;
  "api repos/o/r/pulls/10 "*) echo ${MOVED} ;;
  "api repos/o/r/pulls/"*) echo ${HEAD} ;;
  "api user "*) echo me ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH'] ?? ''}`;

const { approvable } = await import('../src/merge/approve.mts');
const { merge } = await import('../src/poll.mts');

type Pull = Parameters<typeof approvable>[0];
const asks: BranchRules = { ...noRules(), approvals: 1, staleApprovals: true };
const pr = { number: 7, author: { login: 'app/loom' }, headRefName: 'feat/x', headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' };
const may = (over: object = {}, host: Partial<BranchRules> = {}, approve = true) => approvable({
  r: { repo: 'o/r', poll: { self: 'me', seen: new Map() }, repoBot: 'loom[bot]', rulesOf: () => ({ ...asks, ...host }), ownOf: () => ({ off: [], add: {} }), cfg: { providers: { repository: 'github' }, workers: { tokens: { github: { app: { client: 'Iv1', key: { file: '/k' }, ...(approve ? { approve } : {}) } } } } } },
  pr: { ...pr, ...over },
} as unknown as Pull) !== null;

test('watcher approval: only a pull request of the owner\'s App, where the config says so and the base asks for one approval a push drops', () => {
  assert.equal(may(), true);
  assert.equal(may({}, {}, false), false);
  for (const over of [{ author: { login: 'me' } }, { author: { login: 'other[bot]' } }, { isCrossRepository: true }, { isDraft: true }, { reviewDecision: 'CHANGES_REQUESTED' }, { reviewDecision: '', mergeStateStatus: 'CLEAN' }, { number: 8 }]) assert.equal(may(over), false, JSON.stringify(over));
  for (const host of [{ approvals: 0 }, { approvals: 2 }, { staleApprovals: false }, { requiredReviewers: [{ patterns: ['*'], team: 1 }] }]) assert.equal(may({}, host), false, JSON.stringify(host));
});

test('watcher approval: it approves the judged head in place of the merge, not one with red checks, and takes back one whose head moved', () => {
  const run = (n: number, approves = true) => {
    writeFileSync(calls, '');
    const result = merge('o/r', n, HEAD, { body: '', labels: [] }, 'main', false, () => false, undefined, undefined, false, undefined, approves);
    const gh = readFileSync(calls, 'utf8').split('\n');
    return [result, gh.some((c) => c.includes('-X POST') && c.includes(`pulls/${n}/reviews`)), gh.some((c) => c.includes('/reviews/55/dismissals')), gh.some((c) => c.startsWith('pr merge'))];
  };
  assert.deepEqual(run(7), [`approved ${HEAD}, merges on a later poll`, true, false, false]);
  assert.deepEqual(run(7, false), ['not merged: the checks changed', false, false, false]);
  assert.deepEqual(run(9), ['not merged: the checks changed', false, false, false]);
  assert.deepEqual(run(10), [`not approved: the head moved from ${HEAD}`, true, true, false]);
});
