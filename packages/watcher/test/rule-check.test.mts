import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'rule-check-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const bin = join(root, 'bin'), HEAD = 'b'.repeat(40);
mkdirSync(bin);
// #7 has one unsigned commit, its head, with the message `two`; no other read has an answer.
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "api user "*) echo me ;;
  *pulls/7/commits*verification*) echo false ;;
  *pulls/7/commits*) echo ${HEAD} ;;
  *commits/${HEAD}*) echo '{"message":"two","date":"2026-12-01T10:00:00Z"}' ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const { keptBranchRules } = await import('../src/branch-rules.mts');
const { ruleCheck } = await import('../src/merge/rule-check.mts');
const { branchReads } = await import('../src/poll/repo.mts');

const none = { off: [], add: {} };
const pr = { number: 7, headRefName: 'feat/x', headRefOid: HEAD, baseRefName: 'main', isCrossRepository: false, reviewDecision: '' };
const starts = (pattern) => ({ commitPattern: [{ operator: 'starts_with', pattern, negate: false }] });
const check = (host, { own = none, clean = true, pull = pr, poll = {} } = {}) => ruleCheck({ r: { repo: 'o/r', poll, rulesOf: () => ({ ...noRules(), ...host }), ownOf: () => own }, pr: pull }, 'commits', clean).violations.map((v) => v.rule);

test('rule check: where the host would merge, a rule its state tells is checked only from the setting', () => {
  assert.deepEqual(check({ signedCommits: true }), []);
  assert.deepEqual(check({ signedCommits: true }, { clean: false }), ['signedCommits']);
  assert.deepEqual(check({}, { own: { off: [], add: { signedCommits: true } } }), ['signedCommits']);
  assert.deepEqual(check(starts('feat: ')), ['commitPattern']);
});

test('rule check: a head that met the rules is checked again once they change', () => {
  const poll = {};
  assert.deepEqual(check(starts('two'), { poll }), []);
  assert.deepEqual(check(starts('feat: '), { poll }), ['commitPattern']);
});

test('rule check: a head that moved while its commits were read waits for the next poll', () => {
  assert.throws(() => check(starts('two'), { pull: { ...pr, headRefOid: 'c'.repeat(40) } }), /wait: the head moved from c{40}/);
});

test('rule check: rules that cannot be read are a gap', () => {
  const found = ruleCheck({ r: { repo: 'o/r', poll: { seen: new Map() }, rulesOf: () => { throw new Error('HTTP 502'); }, ownOf: () => none }, pr }, 'commits', true);
  assert.deepEqual([found.violations, found.unread, found.unchecked], [[], true, ['the branch rules of main: not readable']]);
});

test('merge message: the usual one where the rules take it, else the first that fits', () => {
  const message = (branch, rules, title = 'fix: a title') => {
    keptBranchRules({ cloneUrl: () => 'https://github.com/o/r.git', branchRules: () => ({ ...noRules(), ...rules }) }, 'me', 'o/r', branch);
    return branchReads('o/r', {}, { branchRules: none }).mergeMessage({ baseRefName: branch, headRefName: 'feat/x', title });
  };
  assert.equal(message('main', starts('Merge branch ')), undefined);
  assert.equal(message('next', starts('chore: ')), 'chore: merge next');
  assert.equal(message('prod', starts('fix: ')), 'fix: a title');
  // In a brief the text stands in a code span, which a backtick would end.
  assert.equal(message('prod', starts('fix: '), 'fix: a` title'), undefined);
});
