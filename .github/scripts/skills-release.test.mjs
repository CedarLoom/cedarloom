import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge, latestRelease, takes } from './skills-release.mjs';

test('skills release: a tilde range takes its own minor from its patch on, and no other minor or major', () => {
  assert.deepEqual(
    [['~0.6.1', '0.6.1'], ['~0.6.1', '0.6.12'], ['~0.6.1', '0.6.0'], ['~0.5.0', '0.6.1'], ['~1.2.0', '2.2.0'], ['~1.2.0', '1.1.9']].map(([range, version]) => takes(range, version)),
    [true, true, false, false, false, false],
  );
  assert.throws(() => takes('^0.6.1', '0.6.1'), /not ~X\.Y\.Z/);
});

test('skills release: the latest release is the highest vX.Y.Z tag, by number, past other tags', () => {
  const tags = ['v0.5.0', 'v0.10.0', 'v0.6.1', 'v1.0.0-rc.1', 'stable', 'v0.9.9'].map((tag) => `0123abc\trefs/tags/${tag}`).join('\n');
  assert.equal(latestRelease(`${tags}\n`), '0.10.0');
  assert.equal(latestRelease('0123abc\trefs/tags/stable\n'), null);
});

test('skills release: a release outside the pin only warns, and a pin outside its own range fails', () => {
  const pin = (version, constraint) => ({ version, constraint });
  assert.deepEqual([judge(pin('0.6.1', '~0.6.0'), '0.6.2'), judge(pin('0.6.1', '~0.6.0'), '0.7.0'), judge(pin('0.7.0', '~0.6.0'), '0.7.0'), judge(pin('0.6.1', '~0.7.0'), '0.7.0')], ['ok', 'warn', 'fail', 'fail']);
});
