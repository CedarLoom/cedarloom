import assert from 'node:assert/strict';
import { test } from 'node:test';
import { warnings } from '../skills/setup/warnings.mts';

const ruleset = (target, include, types, extra = {}) => ({ target, enforcement: 'active', conditions: { ref_name: { include, exclude: [] } }, rules: types.map((type) => ({ type })), ...extra });
const base = { repo: 'acme/app', admin: false, defaultBranch: 'main', rulesets: [], stable: true, tag: 'app-v1.2.0' };
const kinds = (lines) => lines.map((l) => (l.startsWith('Your gh login') ? 'admin' : l.includes('release tag') ? 'tag' : l.includes('branch stable') ? 'stable' : l));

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

test('setup warnings: a ruleset that is not active, excludes the ref, has the wrong target or a pattern that misses still warns', () => {
  const rulesets = [
    ruleset('tag', ['refs/tags/**'], ['deletion', 'update'], { enforcement: 'evaluate' }),
    ruleset('tag', ['refs/tags/*'], ['deletion', 'non_fast_forward'], { conditions: { ref_name: { include: ['~ALL'], exclude: ['refs/tags/app-*'] } } }),
    ruleset('branch', ['refs/tags/app-v1.2.0', 'refs/heads/stable'], ['deletion']),
    ruleset('branch', ['refs/heads/stab?e/*', '~DEFAULT_BRANCH'], ['non_fast_forward']),
  ];
  assert.deepEqual(kinds(warnings({ ...base, rulesets })), ['tag', 'stable']);
});

test('setup warnings: no release tag and no branch stable check neither', () => {
  assert.deepEqual(warnings({ ...base, stable: false, tag: undefined }), []);
});
