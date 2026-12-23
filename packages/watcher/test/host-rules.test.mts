import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';
import { compared } from '../src/host-rules.mts';

const ruleset = (target, include, rules, over = {}) => ({ target, active: true, bypassed: false, include: [include], exclude: [], rules, ...over });
const github = (rulesets, rules = {}, tag = 'v2') => compared('github', { branch: 'main', rules: { ...noRules(), ...rules }, rulesets, tag });

test('host rules: each rule a repository lacks is named as its host names it, for the default branch and the release tag', () => {
  assert.deepEqual(github([]), {
    branch: 'main', guarded: false, unread: [], uncertain: [], bypassed: [],
    missing: ['main: Require a pull request before merging (in a ruleset)', 'main: Require status checks to pass', 'main: Block force pushes', 'main: Restrict deletions',
      'the release tag v2: Restrict updates', 'the release tag v2: Restrict deletions', 'the release tag v2: Restrict creations (first put the app that releases on the bypass list)'],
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
  assert.deepEqual(missing.map((m) => m.split(' (')[0]), ['main: Require a pull request before merging', 'the release tag v2: Restrict updates', 'the release tag v2: Restrict deletions', 'the release tag v2: Restrict creations']);
  // A branch rule the login may bypass is there, and its source is named.
  assert.deepEqual(github([ruleset('branch', '~ALL', ['pull_request'], { bypassed: true })], { ...rules, bypassed: ['main'] }, null), { branch: 'main', guarded: true, missing: [], unread: [], uncertain: [], bypassed: ['main'] });
});

test('host rules: what a host\'s read cannot show is unread, neither missing nor there', () => {
  const at = (host, rules = {}, rulesets = []) => { const c = compared(host, { branch: 'main', rules: { ...noRules(), ...rules }, rulesets, tag: 'v2' }); return [c.missing, c.unread]; };
  assert.deepEqual(at('gitlab', { unread: ['push rule'], approvals: 1 }), [['main: Allowed to push and merge: No one', 'main: Allowed to force push: off', 'main: a protected branch', 'the release tag v2: a protected tag'], ['push rule', 'Pipelines must succeed']]);
  assert.deepEqual(at('forgejo', { noForcePush: true, noDeletion: true }), [['main: Disable push', 'main: Enable status check'], ['the protected tags']]);
  assert.deepEqual(at('azure', { requiredChecks: ['ci'] }, [ruleset('branch', 'refs/heads/main', ['required_status_checks'])]), [[], ['the permissions Force push, Create tag, Bypass policies and Edit policies']]);
});
