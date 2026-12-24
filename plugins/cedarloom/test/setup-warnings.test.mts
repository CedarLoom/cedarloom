import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noRules } from '../../../packages/contracts/src/tracker.mts';
import { compared } from '../../../packages/watcher/src/host-rules.mts';
import { gather, rosettaWarnings, sandboxWarnings, warnings, type Facts } from '../skills/setup/scripts/warnings.mts';

const ruleset = (target: Facts['rulesets'][number]['target'], include: string[], types: Facts['rulesets'][number]['rules'], extra = {}) => ({ target, active: true, bypassed: false, include, exclude: [], rules: types, ...extra });
const base = { repo: 'acme/app', admin: false, defaultBranch: 'main', rulesets: [], stable: true, tag: 'app-v1.2.0' };
const kinds = (lines: string[]) => lines.map((l) => (l.startsWith('Your gh login') ? 'admin' : l.includes('release tag') ? 'tag' : l.includes('branch stable') ? 'stable' : l));

test('setup warnings: an admin login and missing tag and stable rulesets each warn', () => {
  assert.deepEqual(kinds(warnings({ ...base, admin: true })), ['admin', 'tag', 'stable']);
});

test('setup warnings: rulesets that cover the tag and stable, rules split over two rulesets, warn about nothing', () => {
  const rulesets = [
    ruleset('tag', ['refs/tags/app-v*'], ['deletion']),
    ruleset('tag', ['~ALL'], ['update']),
    ruleset('branch', ['refs/heads/stable'], ['deletion', 'non_fast_forward']),
  ];
  assert.deepEqual(warnings({ ...base, rulesets }), []);
});

test('setup warnings: a ruleset that is not active, the login can always bypass or is exempt from, excludes the ref, has the wrong target or a pattern that misses (a trailing ** stops at /) still warns', () => {
  const rulesets = [
    ruleset('tag', ['refs/tags/**'], ['deletion', 'update'], { active: false }),
    ruleset('tag', ['~ALL'], ['deletion', 'update'], { bypassed: true }),
    ruleset('branch', ['~ALL'], ['deletion', 'non_fast_forward'], { bypassed: true }),
    ruleset('tag', ['refs/**', 'refs/tags/[!a]*', 'refs/tags/[z-a]*'], ['deletion', 'update']),
    ruleset('branch', ['refs/heads/[a-r]table'], ['deletion', 'non_fast_forward']),
    ruleset('tag', ['refs/tags/*'], ['deletion', 'update'], { include: ['~ALL'], exclude: ['refs/tags/app-*'] }),
    ruleset('branch', ['refs/tags/app-v1.2.0', 'refs/heads/stable'], ['deletion']),
    ruleset('branch', ['refs/heads/stab?e/*', '~DEFAULT_BRANCH'], ['non_fast_forward']),
  ];
  assert.deepEqual(kinds(warnings({ ...base, rulesets })), ['tag', 'stable']);
});

test('setup warnings: a **/ that matches no folder and a character class cover the refs', () => {
  const rulesets = [ruleset('tag', ['refs/tags/**/app-v[0-9].*'], ['deletion', 'update']), ruleset('branch', ['refs/heads/**/st[ab]ble'], ['deletion', 'non_fast_forward'])];
  assert.deepEqual(warnings({ ...base, rulesets }), []);
});

test('setup warnings: blocking force pushes does not protect a tag, which a fast-forward still moves', () => {
  assert.deepEqual(kinds(warnings({ ...base, stable: false, rulesets: [ruleset('tag', ['~ALL'], ['deletion', 'non_fast_forward'])] })), ['tag']);
});

test('setup warnings: no release tag and no branch stable check neither', () => {
  assert.deepEqual(warnings({ ...base, stable: false, tag: undefined }), []);
});

test('setup warnings: a repository it cannot read gets one line that says so, and no missing ruleset', () => {
  const refuse = () => { throw new Error('HTTP 404: Not Found'); };
  const { facts, failed } = gather('acme/app', { repository: refuse, rulesets: refuse, branchHead: refuse, latestRelease: refuse } as unknown as Parameters<typeof gather>[1]);
  assert.deepEqual([...failed, ...(facts ? warnings(facts) : [])], ['Could not read the repository of acme/app (HTTP 404: Not Found): check it on GitHub.']);
});

test('setup warnings: a Podman machine without Rosetta names the missing Rosetta and the setting that turns it on', () => {
  const lines = rosettaWarnings([{ Name: 'podman-machine-default', Rosetta: false }, { Name: 'arm', Rosetta: true }]);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /podman-machine-default runs without Rosetta/);
  assert.match(lines[0]!, /rosetta = true under \[machine\]/);
});

test('setup warnings: workers.antigravityToken warns that container Antigravity workers are experimental, and stays quiet when unset', () => {
  assert.deepEqual(sandboxWarnings({ sandbox: 'podman', workers: { antigravityToken: null } }), []);
  const lines = sandboxWarnings({ sandbox: 'podman', workers: { antigravityToken: { file: '/s/gemini' } } });
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /podman sandbox \(workers\.antigravityToken\) are experimental/);
});

test('setup warnings: the same facts give the same tag and stable lines in setup and in doctor\'s comparison', () => {
  const tag = 'No active ruleset of acme/app blocks deleting and moving the release tag app-v1.2.0: add a tag ruleset with "Restrict deletions" and "Restrict updates".';
  const stable = 'No active ruleset of acme/app blocks force pushes to and deletion of the branch stable: add a branch ruleset with "Restrict deletions" and "Block force pushes".';
  const both = (facts: Facts) => [warnings(facts), Object.values(compared('github', { repo: facts.repo, branch: facts.defaultBranch, rules: noRules(), rulesets: facts.rulesets, tag: facts.tag ?? null, stable: facts.stable, settings: {} }).refs)];
  assert.deepEqual(both(base), [[tag, stable], [tag, stable]]);
  assert.deepEqual(both({ ...base, rulesets: [ruleset('tag', ['~ALL'], ['deletion', 'update'])] }), [[stable], [stable]]);
});
