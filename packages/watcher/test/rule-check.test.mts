import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type BranchRules, noRules, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import type { OwnBranchRules } from '@cedarloom/contracts/tracker-rules';
import { answersAt } from './answers.mts';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'rule-check-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const bin = join(root, 'bin'), HEAD = 'b'.repeat(40);
mkdirSync(bin);
// #7 has one unsigned commit, its head, with the message `two`; no other read has an answer.
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "api user "*) echo me ;;
  *pulls/7/commits*verification*) echo false ;;
  *pulls/7/commits*) echo ${HEAD} ;;
  *pulls/7/files*) printf 'big.bin\\nsmall.txt\\n' ;;
  *commits/${HEAD}*) echo '{"message":"two","date":"2026-12-01T10:00:00Z"}' ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH'] ?? ''}`;

const { keptBranchRules } = await import('../src/branch-rules.mts');
const { notes } = await import('../src/common.mts');
const { ruleCheck } = await import('../src/merge/rule-check.mts');
const { branchReads } = await import('../src/poll/repo.mts');

type Pull = Parameters<typeof ruleCheck>[0];
const none: OwnBranchRules = { off: [], add: {} };
const pr = { number: 7, headRefName: 'feat/x', headRefOid: HEAD, baseRefName: 'main', isCrossRepository: false, reviewDecision: '' };
const starts = (pattern: string): Partial<BranchRules> => ({ commitPattern: [{ operator: 'starts_with', pattern, negate: false }] });
// A pull request with the parts of its poll that the check reads.
const pull = (r: object, of: object = pr) => ({ r: { repo: 'o/r', cfg: { branchRules: none }, ownOf: () => none, ...r }, pr: of }) as unknown as Pull;
const check = (host: Partial<BranchRules>, { own = none, clean = true, of = pr, poll = {} } = {}) => ruleCheck(pull({ poll, rulesOf: () => ({ ...noRules(), ...host }), ownOf: () => own }, of), 'commits', clean).violations.map((v) => v.rule);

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
  assert.throws(() => check(starts('two'), { of: { ...pr, headRefOid: 'c'.repeat(40) } }), /wait: the head moved from c{40}/);
});

test('rule check: rules that cannot be read are a gap, and hide each rule nothing else names', () => {
  const failed = () => { throw new Error('HTTP 502'); }, poll = { seen: new Map() };
  const found = ruleCheck(pull({ poll, rulesOf: failed }), 'commits', true);
  assert.deepEqual([found.violations, found.unchecked], [[], ['the branch rules of main: not readable']]);
  const hidden = (r: object) => ruleCheck(pull({ poll, ...r }), 'commits', false).hidden.filter((name) => ['approvals', 'signedCommits'].includes(name)).sort();
  assert.deepEqual(hidden({ rulesOf: failed }), ['approvals', 'signedCommits']);
  // One source alone unread: a rule another source names is judged.
  assert.deepEqual(hidden({ rulesOf: () => ({ ...noRules(), signedCommits: true, unread: ['classic branch protection'] }) }), ['approvals']);
  assert.deepEqual(hidden({ rulesOf: noRules }), []);
});

test('rule check: without the rules a refused merge named, those of the setting still count', () => {
  const own: OwnBranchRules = { off: [], add: { signedCommits: true } };
  const found = ruleCheck(pull({ poll: { seen: new Map() }, cfg: { branchRules: own }, rulesOf: noRules, ownOf: () => { throw new Error('not JSON'); } }), 'commits', true);
  assert.deepEqual([found.violations.map((v) => v.rule), found.unchecked], [['signedCommits'], ['the rules a refused merge named of main: not readable']]);
});

test('rule check: a file larger than the setting allows breaks its limit, by its size at the head', () => {
  const origin = join(root, 'origin'), clone = join(root, 'clone');
  const git = (...args: string[]) => execFileSync('git', ['-C', origin, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(origin);
  git('init', '--quiet', '-b', 'main');
  git('commit', '--quiet', '--allow-empty', '-m', 'one');
  execFileSync('git', ['clone', '--quiet', origin, clone]);
  git('switch', '--quiet', '-c', 'feat/x');
  writeFileSync(join(origin, 'big.bin'), 'x'.repeat(11));
  writeFileSync(join(origin, 'small.txt'), 'x'.repeat(10));
  git('add', '.');
  git('commit', '--quiet', '-m', 'two');
  const head = git('rev-parse', 'HEAD');
  writeFileSync(join(bin, 'gh'), readFileSync(join(bin, 'gh'), 'utf8').replaceAll(HEAD, head));
  const own: OwnBranchRules = { off: [], add: { pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: 10 } } };
  const found = ruleCheck(pull({ poll: {}, rulesOf: noRules, ownOf: () => own, clone: () => clone }, { ...pr, headRefOid: head }), 'commits', true);
  assert.deepEqual([found.violations.map((v) => `${v.rule} ${v.at}`), found.unchecked], [['pathLimits big.bin'], []]);
});

test('merge message: the usual one where the rules take it, else the first that fits', () => {
  const message = (branch: string, rules: Partial<BranchRules>, title = 'fix: a title') => {
    keptBranchRules({ cloneUrl: () => 'https://github.com/o/r.git', branchRules: () => ({ ...noRules(), ...rules }) } as unknown as RepositoryProvider, 'me', 'o/r', branch);
    return branchReads('o/r', { logins: new Map() } as unknown as Parameters<typeof branchReads>[1], { cfg: { branchRules: none, answers: answersAt({}) }, base: 'main' }).mergeMessage({ baseRefName: branch, headRefName: 'feat/x', title });
  };
  assert.equal(message('main', starts('Merge branch ')), undefined);
  assert.equal(message('next', starts('chore: ')), 'chore: merge next');
  assert.equal(message('prod', starts('fix: ')), 'fix: a title');
  // In a brief the text stands in a code span, which a backtick would end.
  assert.equal(message('prod', starts('fix: '), 'fix: a` title'), undefined);
});

test('rules left to the owner: a default branch without a required check while the watcher merges by itself, and rules that are not read, with the reason', () => {
  const told = (branch: string, rules: Partial<BranchRules> | null, over: object = {}) => {
    if (rules) keptBranchRules({ cloneUrl: () => 'https://github.com/o/r.git', branchRules: () => ({ ...noRules(), ...rules }) } as unknown as RepositoryProvider, 'me', 'o/r', branch);
    notes.clear();
    const poll = { seen: new Map(), logins: new Map() } as unknown as Parameters<typeof branchReads>[1];
    branchReads('o/r', poll, { cfg: { branchRules: none, answers: answersAt({ merge: 'low' }), ...over }, base: branch }).tellRules();
    return [...notes.values()].map((n) => [n.hold, n.text]);
  };
  const page = 'https://github.com/o/r/settings/rules';
  assert.deepEqual(told('open', {}), [['owner', `no check is required while the watcher merges by itself, so a pull request without checks merges. Require one at ${page}`]]);
  assert.deepEqual(told('closed', { requiredChecks: ['test'] }), []);
  assert.deepEqual(told('open', {}, { answers: answersAt({}) }), []);
  assert.deepEqual(told('open', {}, { branchRules: { off: [], add: { requiredChecks: ['test'] } } }), []);
  assert.deepEqual(told('part', { requiredChecks: ['test'], unread: ['classic branch protection'] }), [['owner', `not all read, and what is not read counts as no rule: classic branch protection. See them at ${page}`]]);
  // No entry is kept, and the host's answer fails.
  assert.deepEqual(told('failed', null), [['owner', `not read, so they count as none: unexpected: api -i repos/o/r/rules/branches/failed?per_page=100 --jq length, (.[]). See them at ${page}`]]);
});
