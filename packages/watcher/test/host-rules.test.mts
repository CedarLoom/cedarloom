import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type BranchRules, noRules, type RepositorySettings, type Ruleset } from '@cedarloom/contracts/tracker';
import { compared } from '../src/host-rules.mts';

const ruleset = (target: string, include: string, rules: string[], over: Partial<Ruleset> = {}): Ruleset => ({ target, active: true, bypassed: false, include: [include], exclude: [], rules, ...over });
const github = (rulesets: Ruleset[], rules: Partial<BranchRules> = {}, tag: string | null = 'v2', settings: RepositorySettings = {}) => { const { optional: _, checked: _checked, refs: _refs, ...rest } = compared('github', { repo: 'o/r', branch: 'main', rules: { ...noRules(), ...rules }, rulesets, tag, stable: false, settings }); return rest; };

test('host rules: each rule a repository lacks is named as its host names it, for the default branch and the release tag', () => {
  assert.deepEqual(github([]), {
    branch: 'main', guarded: false, unread: [], uncertain: [], bypassed: [],
    missing: ['main: Require a pull request before merging (in a ruleset)', 'main: Require status checks to pass', 'main: Block force pushes', 'main: Restrict deletions',
      'the release tag v2: Restrict creations (first put the app that releases on the bypass list)'],
  });
  const whole = [ruleset('branch', '~DEFAULT_BRANCH', ['pull_request']), ruleset('tag', 'refs/tags/v*', ['update', 'deletion', 'creation'])];
  const rules = { requiredChecks: ['test'], noForcePush: true, noDeletion: true };
  assert.deepEqual(github(whole, rules), { branch: 'main', guarded: true, missing: [], unread: [], uncertain: [], bypassed: [] });
  // A source this login may not read may protect the branch.
  const hidden = github([], { unread: ['classic branch protection'], requiredChecks: ['test'] }, null);
  assert.deepEqual([hidden.guarded, hidden.missing, hidden.uncertain], [true, [], ['main: Require a pull request before merging (in a ruleset)', 'main: Block force pushes', 'main: Restrict deletions']]);
  // No release, no tag to protect.
  assert.deepEqual(github(whole.slice(0, 1), rules, null).missing, []);
});

test('host rules: a ruleset of another branch or tag, one that is off and a tag rule the login bypasses count for nothing', () => {
  const rules = { requiredChecks: ['test'], noForcePush: true, noDeletion: true };
  const missing = github([ruleset('branch', 'refs/heads/dev', ['pull_request']), ruleset('tag', '~ALL', ['update', 'deletion', 'creation'], { bypassed: true }), ruleset('tag', '~ALL', ['update'], { active: false }), ruleset('tag', 'refs/tags/w*', ['deletion'])], rules).missing;
  assert.deepEqual(missing.map((m) => m.split(' (')[0]), ['main: Require a pull request before merging', 'the release tag v2: Restrict creations']);
  // A branch rule the login may bypass is there, and its source is named.
  assert.deepEqual(github([ruleset('branch', '~ALL', ['pull_request'], { bypassed: true })], { ...rules, bypassed: ['main'] }, null), { branch: 'main', guarded: true, missing: [], unread: [], uncertain: [], bypassed: ['main'] });
});

test('host rules: what a host\'s read cannot show is unread, neither missing nor there', () => {
  const at = (host: string, rules: Partial<BranchRules> = {}, rulesets: Ruleset[] = []) => { const c = compared(host, { repo: 'o/r', branch: 'main', rules: { ...noRules(), ...rules }, rulesets, tag: 'v2', stable: false, settings: host === 'gitlab' ? { mergeNeedsPipeline: false } : {} }); return [c.missing, c.unread]; };
  assert.deepEqual(at('gitlab', { unread: ['push rule'], approvals: 1 }), [['main: Allowed to push and merge: No one', 'main: Allowed to force push: off', 'main: a protected branch', 'the release tag v2: a protected tag', 'the settings: Pipelines must succeed'], ['push rule']]);
  assert.deepEqual(at('forgejo', { noForcePush: true, noDeletion: true }), [['main: Disable push', 'main: Enable status check'], ['the protected tags']]);
  assert.deepEqual(at('azure', { requiredChecks: ['ci'] }, [ruleset('branch', 'refs/heads/main', ['required_status_checks'])]), [[], ['the permissions Force push, Create tag, Bypass policies and Edit policies']]);
});

test('host rules: a setting that is off is missing, one the login may not read is unread, and one the host leaves out is neither', () => {
  const { missing, unread } = github([ruleset('branch', '~ALL', ['pull_request'])], { requiredChecks: ['test'], noForcePush: true, noDeletion: true }, null, { immutableReleases: false, autoMerge: true, pushProtection: null });
  assert.deepEqual([missing, unread], [['the settings: Enable release immutability'], ['the settings administrators alone see (Push protection)']]);
});

test('host rules: what is the owner\'s choice is named as optional, and not while a rule source is unread', () => {
  const optional = (rules: Partial<BranchRules>) => compared('github', { repo: 'o/r', branch: 'main', rules: { ...noRules(), ...rules }, rulesets: [], tag: null, stable: false, settings: {} }).optional;
  assert.deepEqual(optional({ signedCommits: true }), ['Require conversation resolution before merging', 'Require merge queue']);
  assert.deepEqual(optional({ unread: ['classic branch protection'] }), []);
});
