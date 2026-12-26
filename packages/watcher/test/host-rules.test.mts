import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { type BranchRules, noRules, type RepositorySettings, type Ruleset } from '@cedarloom/contracts/tracker';
import { compared, identityGaps, offersOf } from '../src/host-rules.mts';
import { signingGap } from '../src/signing.mts';

const ruleset = (target: string, include: string, rules: string[], over: Partial<Ruleset> = {}): Ruleset => ({ target, active: true, bypassed: false, include: [include], exclude: [], rules, ...over });
const github = (rulesets: Ruleset[], rules: Partial<BranchRules> = {}, tag: string | null = 'v2', settings: RepositorySettings = {}) => { const { optional: _, checked: _checked, refs: _refs, unbound: _unbound, noPlan: _noPlan, lacks: _lacks, ...rest } = compared('github', { repo: 'o/r', branch: 'main', rules: { ...noRules(), ...rules }, rulesets, tag, stable: false, settings }); return rest; };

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

test('host rules: a required check of GitHub that is bound to no app is named, and one bound to an app is not', () => {
  const at = (host: string) => compared(host, { repo: 'o/r', branch: 'main', rules: { ...noRules(), requiredChecks: ['test', 'lint', 'build'], bound: [{ check: 'lint', app: 15368 }] }, rulesets: [], tag: null, stable: false, settings: {} }).unbound;
  assert.deepEqual(at('github'), ['test', 'build']);
  // Another host binds no check to an app.
  assert.deepEqual(at('gitea'), []);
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
  assert.deepEqual(at('forgejo', { noForcePush: true, noDeletion: true }), [['main: Disable push', 'main: Enable status check', 'the release tag v2: a protected tag'], ['the repositories the token is limited to']]);
  // A protected tag counts where it covers the release's; protected tags the login may not read are neither missing nor there.
  const sets = [ruleset('branch', 'refs/heads/main', ['pull_request'], { barred: true }), ruleset('branch', 'refs/heads/dev', ['pull_request'], { unread: ['the allowlist of dev'] })], rules = { requiredChecks: ['ci'], noForcePush: true, noDeletion: true };
  assert.deepEqual(at('gitea', rules, [...sets, ruleset('tag', 'refs/tags/v2', ['update', 'deletion'])]), [['main: this login on the merge allowlist'], []]);
  assert.deepEqual(at('gitea', rules, [ruleset('branch', 'refs/heads/main', ['pull_request']), { target: 'tag', active: false, bypassed: false, include: [], exclude: [], rules: [], unread: ['the protected tags'] }]), [[], ['the protected tags']]);
  assert.deepEqual(at('azure', { requiredChecks: ['ci'] }, [ruleset('branch', 'refs/heads/main', ['required_status_checks'])]), [['main: Require a minimum number of reviewers'], ['the permissions Force push, Create tag, Bypass policies and Edit policies', 'whether authors may approve their own changes']]);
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

test('host rules: a person on a bypass list is named, an app on the one of a release tag is not, and a list the login may not read is unread', () => {
  const rules = { requiredChecks: ['test'], noForcePush: true, noDeletion: true };
  const sets = (branch: Ruleset['bypass'], tag: Ruleset['bypass']) => [ruleset('branch', '~ALL', ['pull_request'], { bypass: branch ?? null }), ruleset('tag', '~ALL', ['update', 'deletion', 'creation'], { bypass: tag ?? null })];
  const app = { kind: 'Integration', id: 7 }, person = { kind: 'User', id: 5 };
  const found = github(sets([app], [app, person]), rules);
  assert.deepEqual([found.missing, found.unread], [['main: an empty bypass list (now Integration 7)', 'the release tag v2: no person on the bypass list (now User 5)'], []]);
  assert.deepEqual(github(sets([], [app]), rules).missing, []);
  const hidden = github(sets(null, []), rules);
  assert.deepEqual([hidden.missing, hidden.unread], [[], ['the bypass lists of the rulesets']]);
});

test('host rules: each missing rule has one offer, a request that sets several is offered once, and each reported check is a choice', () => {
  const { lacks } = compared('github', { repo: 'o/r', branch: 'main', rules: noRules(), rulesets: [], tag: 'v2', stable: false, settings: { autoMerge: false, secretScanning: 'plan' } });
  assert.deepEqual(lacks.map(({ rule }) => rule), ['pull', 'checks', 'force', 'deletion', 'tagUpdate', 'tagDeletion', 'tagCreation', 'autoMerge']);
  // A rule a source this login may not read could hold is not offered.
  assert.deepEqual(compared('github', { repo: 'o/r', branch: 'main', rules: { ...noRules(), unread: ['classic branch protection'] }, rulesets: [], tag: null, stable: false, settings: {} }).lacks, []);
  const check = (name: string, conclusion: string, appId?: number) => ({ name, workflow: 'ci', state: 'completed' as const, conclusion, runId: 1, startedAt: '', completedAt: '', url: '', by: null, ...(appId ? { appId } : {}) });
  const same = { method: 'POST' as const, path: 'p', body: { name: 'main' } };
  const offers = offersOf({
    recentPullRequestChecks: () => [check('test', 'SUCCESS', 9), check('test', 'SUCCESS', 9), check('red', 'FAILURE', 9), check('lint', 'SUCCESS')],
    ruleOffer: (_repo, rule, { check: asked }) => (rule === 'checks' ? { change: { ...same, body: { ...asked } } } : rule === 'tagCreation' ? { why: 'no app' } : { change: same }),
  }, 'o/r', [{ rule: 'pull', name: 'a' }, { rule: 'checks', name: 'b' }, { rule: 'force', name: 'c' }, { rule: 'tagCreation', name: 'd' }], { branch: 'main', tag: 'v2' });
  assert.deepEqual(offers, [
    { names: ['a', 'c'], change: same },
    { names: ['b'], check: 'test', change: { ...same, body: { name: 'test', app: 9 } } },
    { names: ['b'], check: 'lint', change: { ...same, body: { name: 'lint', app: null } } },
    { names: ['d'], why: 'no app' },
  ]);
  // A host that lists the checks itself gives a choice for each, whatever recent pull requests ended with.
  const picked = offersOf({ recentPullRequestChecks: () => [check('test', 'SUCCESS')], ruleOffer: () => ({ pick: [{ check: 'CI', change: same }] }) }, 'o/r', [{ rule: 'checks', name: 'b' }], { branch: 'main', tag: null });
  assert.deepEqual(picked, [{ names: ['b'], check: 'CI', change: same }]);
});

test('host rules: a login that cannot push or sign is named, an app and a fine-grained token by what each can do', () => {
  const git = (values: Record<string, string>) => (key: string) => values[key] ?? '';
  const ssh = 'ssh-ed25519 AAAAkey', signs = git({ 'commit.gpgsign': 'true', 'gpg.format': 'ssh', 'user.signingkey': `key::${ssh} me@host` });
  const me = (keys: { ssh: string[]; gpg: string[] } | null, push: boolean | null = true) => ({ login: 'me', push, keys });
  assert.equal(signingGap(me({ ssh: [ssh], gpg: [] }), signs), null);
  assert.match(signingGap(me({ ssh: ['ssh-ed25519 AAAAother'], gpg: [] }), signs) ?? '', /has not added to the host as a signing key/);
  assert.match(signingGap(me({ ssh: [ssh], gpg: [] }), git({ 'gpg.format': 'ssh' })) ?? '', /signs no commit here/);
  const gpg = git({ 'commit.gpgsign': 'true', 'user.signingkey': '0xAAAABBBBCCCCDDDDEEEEFFFF0011223344556677' });
  assert.equal(signingGap(me({ ssh: [], gpg: ['EEEEFFFF00112233', '0011223344556677'] }), gpg), null);
  assert.match(signingGap(me({ ssh: [], gpg: ['EEEEFFFF00112233'] }), gpg) ?? '', /GPG key that me has not added/);
  // An app's installation token has no user, and its pushed commits no signature of the host.
  assert.match(signingGap({ login: null, push: null, keys: null }, signs) ?? '', /through its API alone/);
  assert.deepEqual(identityGaps(me(null, null), false), { missing: [], unread: ['whether the token has Contents write'] });
  assert.deepEqual(identityGaps(me(null, false), true, () => 'x'), { missing: ['it may not push here: its token needs Contents write', 'signed commits are required, and x'], unread: [] });
});

test('host rules: one run reads several repositories, a line each, and a failed read is its own repository\'s alone', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-rules-'));
  // o/a has one ruleset on its default branch; GitHub does not find o/gone.
  writeFileSync(join(home, 'gh'), `#!/bin/sh
case "$*" in
  *repos/o/gone*) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
  'api user '*) echo me ;;
  *'repos/o/a/rulesets --jq'*) echo 1 ;;
  *'repos/o/a/rulesets/1 --jq'*) echo '{"target":"branch","active":true,"bypassed":false,"include":["~DEFAULT_BRANCH"],"exclude":[],"rules":["pull_request"]}' ;;
  *repos/o/a/rules/branches/main*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n1\\n{"type":"deletion","ruleset_id":1}\\n' ;;
  *repos/o/a/rulesets/1*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n2\\n{"name":"main","bypass":"never"}\\n' ;;
  *repos/o/a/branches/main*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n2\\n{"protected":false,"checks":{}}\\n' ;;
  *releases/latest*) echo v2 ;;
  *matching-refs*) echo '[]' ;;
  *defaultBranch*) echo '{"admin":true,"defaultBranch":"main"}' ;;
  *autoMerge*) echo '{"admin":true,"org":null,"autoMerge":false,"deletes":true,"security":null}' ;;
  *immutable-releases*) echo '[true]' ;;
  *) echo '[]' ;;
esac
`, { mode: 0o755 });
  const out = spawnSync(process.execPath, [fileURLToPath(new URL('../src/host-rules.mts', import.meta.url)), 'o/gone', 'o/a'], { encoding: 'utf8', env: { ...process.env, PATH: `${home}:${process.env['PATH']}`, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home, CEDARLOOM_STATE_DIR: home } });
  assert.equal(out.status, 0, out.stderr);
  const [gone, a] = out.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(gone, { repo: 'o/gone', why: 'gh: Not Found (HTTP 404)' });
  assert.deepEqual([a.repo, a.why, a.branch, a.guarded], ['o/a', undefined, 'main', true]);
  assert.deepEqual(a.missing, ['main: Require status checks to pass', 'main: Block force pushes', 'the release tag v2: Restrict creations (first put the app that releases on the bypass list)', 'the settings: Allow auto-merge']);
  // The rules themselves, for cedarloom project --branch-rules.
  assert.deepEqual([a.rules.noDeletion, a.rules.requiredChecks, a.learned], [true, [], {}]);
});
