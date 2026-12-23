import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';
import { inForce, rulePattern } from '@cedarloom/contracts/tracker-rules';
import { resolveConfig } from '../src/config.mts';

const root = mkdtempSync(join(tmpdir(), 'branch-rules-config-'));
test.after(() => { rmSync(root, { recursive: true, force: true }); });
let made = 0;
function rules(user: object | undefined, project?: object) {
  const at = join(root, String(++made));
  mkdirSync(join(at, 'home', 'cedarloom'), { recursive: true });
  if (user) writeFileSync(join(at, 'home', 'cedarloom', 'cedarloom.json'), JSON.stringify(user));
  if (project) writeFileSync(join(at, 'cedarloom.json'), JSON.stringify({ branchRules: project }));
  return resolveConfig({ project: at, repo: 'o/r', env: { XDG_CONFIG_HOME: join(at, 'home'), HOME: at } }).branchRules;
}

void test('branchRules: the owner\'s last layer that sets a rule wins, and a project config only adds to it', () => {
  assert.deepEqual(rules(undefined), { off: [], add: {} });
  const user = { branchRules: { signedCommits: false, approvals: 2, linearHistory: true }, owners: { o: { branchRules: { linearHistory: false } } }, repos: { 'o/r': { branchRules: { approvals: 1 } } } };
  assert.deepEqual(rules(user), { off: ['signedCommits', 'linearHistory'], add: { approvals: 1 } });
  assert.deepEqual(rules(user, { signedCommits: true, approvals: 3, mergeMethods: ['squash'] }), { off: ['signedCommits', 'linearHistory'], add: { signedCommits: true, approvals: 3, mergeMethods: ['squash'] } });
  assert.deepEqual(rules({ branchRules: { approvals: 4 } }, { approvals: 2 }).add, { approvals: 4 });
});

void test('branchRules: a project config that turns a rule off is refused, and so is a pattern no check can run', () => {
  assert.throws(() => rules(undefined, { signedCommits: false }), /cedarloom\.json: branchRules\.signedCommits: a project config may only add to the rules/);
  assert.throws(() => rules(undefined, { codeOwners: false }), /branchRules\.codeOwners: a project config may only add/);
  assert.throws(() => rules({ branchRules: { codeOwners: true } }), /branchRules\.codeOwners: must be false/);
  assert.throws(() => rules({ branchRules: { approvals: 0 } }), /branchRules\.approvals: must be false or a whole number from 1 to 10/);
  assert.throws(() => rules({ repos: { 'o/r': { branchRules: { commitPattern: [{ operator: 'regex', pattern: '\\Afeat' }] } } } }), /repos\["o\/r"\]\.branchRules\.commitPattern\[0\]\.pattern: no regular expression/);
});

void test('rules in force: a rule that is off drops the host\'s, one that is added joins it, and the stricter holds', () => {
  const host = { ...noRules(), signedCommits: true, approvals: 1, mergeMethods: ['squash' as const, 'rebase' as const], requiredChecks: ['test'], bound: [{ check: 'test', app: 7 }], unread: ['push rule'] };
  assert.deepEqual(inForce(host, { off: [], add: {} }), host);
  const own = inForce(host, { off: ['signedCommits', 'requiredChecks'], add: { approvals: 2, mergeMethods: ['merge', 'squash'], requiredChecks: ['lint'] } });
  assert.deepEqual(own, { ...host, signedCommits: false, approvals: 2, mergeMethods: ['squash'], requiredChecks: ['lint'], bound: [] });
});

void test('a rule pattern: RE2 flags and escapes run as the host reads them, and what JavaScript reads otherwise is refused', () => {
  assert.equal(rulePattern('(?i)^feat\\-x: \\[a\\]')?.test('FEAT-x: [a]'), true);
  assert.equal(rulePattern('^b$')?.test('a\nb'), false);
  assert.equal(rulePattern('(?m)^b$')?.test('a\nb'), true);
  for (const pattern of ['\\Aa', 'a\\z', '\\pL', '(?P<n>a)', '[[:alpha:]]', '(']) assert.equal(rulePattern(pattern), null, pattern);
});

void test('a host\'s regex runs as RE2 reads it: five spaces, a line that ends at \\n alone, and no part JavaScript reads otherwise', () => {
  const runs = (pattern: string, text: string) => rulePattern(pattern)?.test(text);
  assert.deepEqual([runs('^feat:\\sx', 'feat:\u00a0x'), runs('^feat:\\sx', 'feat: x'), runs('^a[\\s_]b$', 'a\tb'), runs('^\\S+$', 'a\u00a0b')], [false, true, true, true]);
  assert.deepEqual([runs('a.b', 'a\rb'), runs('a.b', 'a\nb'), runs('(?s)a.b', 'a\nb'), runs('[.]', 'x')], [true, false, true, false]);
  assert.deepEqual([runs('(?m)^b$', 'a\nb\nc'), runs('(?m)^b$', 'a\rb'), runs('^b$', 'a\nb'), runs('(?i)^FEAT', 'feat')], [true, false, false, true]);
  assert.deepEqual(['[^\\S]', '[\\s-z]', '(?s:a.b)', '[[:alpha:]]', '[][]', '^[^][]+$'].map(rulePattern), [null, null, null, null, null, null]);
  assert.deepEqual([runs('^[^\\][]+$', 'fix [x]'), runs('^[a[]$', '[')], [false, true]);
});
