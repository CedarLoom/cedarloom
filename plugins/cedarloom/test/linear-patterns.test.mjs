// Patterns that read text others write (paths of a pull request, CODEOWNERS, log lines): what each matches, and that a long hostile
// text takes time linear in its length. The expected values are those of the patterns before they were made linear.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEST_FILE } from '../core/test-files.mts';
import { holds } from '../shared/log.mts';
import { changedOwners, codeOwners } from '../watcher/watch.mts';

// What read returns, within 2 seconds: a quadratic pattern takes far longer on these texts.
function quick(read) {
  const start = performance.now();
  const result = read();
  const ms = performance.now() - start;
  assert.ok(ms < 2000, `took ${Math.round(ms)} ms`);
  return result;
}

test('test files: named *.test.* or *.spec.*, or under a test folder, and quick on a long path', () => {
  const tests = ['a.test.ts', 'src/a.spec.jsx', 'src/a.test.d.mts', 'x.test.browser.tsx', 'test/a.js', 'pkg/tests/deep/a.cjs', '__tests__/b.tsx', 'a/test/.ts', 'new\nline/test/a.ts'];
  const others = ['a.ts', 'latest/a.ts', 'src/test.ts', 'a.test.json', 'test/readme.md', 'a.test.mtsx', 'a.test.x/b.ts', 'contest/a.js', 'a.test', 'test/new\nline.ts'];
  assert.deepEqual([...tests, ...others].filter((f) => TEST_FILE.test(f)), tests);
  assert.equal(quick(() => TEST_FILE.test(`${'.spec.'.repeat(60_000)}/x`)), false);
  assert.equal(quick(() => TEST_FILE.test(`${'/test/'.repeat(60_000)}x`)), false);
});

test('CODEOWNERS: a comment names no owner, and a long line of comment signs is quick', () => {
  const text = '# @nobody\r\n* @Acme/core @ann # @bob\n/docs/ @cy\t#@dan\n/a#b @eve\n/c @fay#x @gus\n  # @hal\n/d #\n/e @ivy # one\r@joe';
  assert.deepEqual(codeOwners(text), { logins: ['ann', 'cy', 'eve', 'gus', 'ivy', 'joe'], teams: [['Acme', 'core']] });
  assert.deepEqual(changedOwners(text, ['docs/x.md']), { logins: ['cy'], teams: [] });
  const hostile = `* @ann${'\t#'.repeat(100_000)}\r@bob`;
  assert.deepEqual(quick(() => codeOwners(hostile)), { logins: ['ann', 'bob'], teams: [] });
  assert.deepEqual(quick(() => changedOwners(hostile, ['x'])), { logins: ['ann', 'bob'], teams: [] });
});

test('held starts: the reason after each lead, and quick on a line that repeats a lead', () => {
  const said = [
    ['held: load: load 27.0 at or above 18 cores', 'load: load 27.0 at or above 18 cores'],
    ['follow-up held: ceiling: ceiling 2, behind acme/tool#3', 'ceiling: ceiling 2'],
    ['due, held: paused', 'paused'],
    ['not picked: blocked by #4, behind acme/tool#3', 'blocked by #4'],
    ['not picked: blocked by #4, #5', 'blocked by #4, #5'],
    ['wait: no valid verdicts at abc1234: a recheck of a.ts, b.ts, review follow-up held: ceiling: ceiling 2', 'ceiling: ceiling 2'],
    ['red at abc1234 (ci (linux)), merges held, the fix waits: worker cap', 'worker cap'],
    ['red at abc1234, merges held, the fix waits for the fix of def5678', 'waits for the fix of def5678'],
    ['build worker 12 started', null],
    ['held: ', null],
  ];
  const lines = (texts) => texts.map((t, i) => `2026-11-02T09:00:00.000Z info acme/tool#${i}: ${t}`).join('\n');
  assert.deepEqual(holds(lines(said.map(([t]) => t))).map((h) => h.reason), said.flatMap(([, reason]) => reason ?? []));
  const again = 'a, review follow-up held: a'.repeat(40_000);
  assert.equal(quick(() => holds(lines([`wait: no valid verdicts at abc1234: ${again}`])))[0].reason, again.slice('a, review follow-up held: '.length));
});
