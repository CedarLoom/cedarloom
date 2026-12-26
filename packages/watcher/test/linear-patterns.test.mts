// Patterns that read text others write (paths, CODEOWNERS, log lines, URLs, comments, headers): what each matches, and that a long hostile
// text takes time linear in its length. The expected values are those of the patterns before they were made linear.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { githubOrigin, gitlabOrigin } from '@cedarloom/contracts/origins';
import { ID } from '@cedarloom/shared/question';
import { TEST_FILE } from '@cedarloom/shared/test-files';
import { nextLink } from '@cedarloom/providers/tracker/http';
import { holds } from '@cedarloom/shared/log';
import { uncommented } from '@cedarloom/shared/prose';
import { changedOwners, codeOwners, generatedOnly } from '../src/watch.mts';
import { quick } from '../../shared/test/quick.mts';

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
  const said: [string, string | null][] = [
    ['held: load: load 27.0 at or above 18 cores', 'load: load 27.0 at or above 18 cores'],
    ['held: cpu: cpu 90% busy, above 85%', 'cpu: cpu 90% busy, above 85%'],
    ['follow-up held: ceiling: ceiling 2, behind acme/tool#3', 'ceiling: ceiling 2'],
    ['due, held: a ready issue of the repository waits', 'a ready issue of the repository waits'],
    ['not picked: blocked by #4, behind acme/tool#3', 'blocked by #4'],
    ['not picked: blocked by #4, #5', 'blocked by #4, #5'],
    ['wait: no valid verdicts at abc1234: a recheck of a.ts, b.ts, review follow-up held: ceiling: ceiling 2', 'ceiling: ceiling 2'],
    ['red at abc1234 (ci (linux)), merges held, the fix waits: worker cap', 'worker cap'],
    ['red at abc1234, merges held, the fix waits for the fix of def5678', 'waits for the fix of def5678'],
    ['build worker 12 started', null],
    ['held: ', null],
  ];
  const lines = (texts: string[]) => texts.map((t, i) => `2026-11-02T09:00:00.000Z info acme/tool#${i}: ${t}`).join('\n');
  assert.deepEqual(holds(lines(said.map(([t]) => t))).map((h) => h.reason), said.flatMap(([, reason]) => reason ?? []));
  const again = 'a, review follow-up held: a'.repeat(40_000);
  assert.equal(quick(() => holds(lines([`wait: no valid verdicts at abc1234: ${again}`])))[0]!.reason, again.slice('a, review follow-up held: '.length));
});

test('origins: the slashes around a path are dropped, and a long run of them is quick', () => {
  assert.equal(githubOrigin('https://github.com//acme/tool.git//'), 'acme/tool');
  assert.equal(githubOrigin('git@github.com:/acme/tool/'), 'acme/tool');
  assert.equal(githubOrigin('https://github.com/acme//tool'), undefined);
  assert.equal(githubOrigin('https://github.com///'), undefined);
  assert.equal(gitlabOrigin('https://gitlab.com//acme/tool/'), 'acme/tool');
  const slashes = '/'.repeat(200_000);
  assert.equal(quick(() => githubOrigin(`https://github.com/a${slashes}a`)), undefined);
  assert.equal(quick(() => gitlabOrigin(`https://gitlab.com/a${slashes}a`)), undefined);
});

test('HTML comments: each is a blank, an open one stays, and many open ones are quick', () => {
  assert.equal(uncommented('a<!-- x -->b<!---->c'), 'a b c');
  assert.equal(uncommented('<!-<!-- -->- x -->'), '<!- - x -->');
  assert.equal(uncommented('a <!-- x\n--> b <!-- c'), 'a   b <!-- c');
  assert.equal(uncommented('<!-->'), '<!-->');
  const open = '<!--'.repeat(100_000);
  assert.equal(quick(() => uncommented(open)), open);
});

test('IDs: numbers, commits and task IDs, and quick on a long word', () => {
  const ids = ['#12', 'acme/tool#12', 'see abc1234.', 'task_a1', 'ctx_0'];
  const words = ['# 12', 'abc123', 'task_', 'acme/tool', 'mytask_a1', 'the 2 options'];
  assert.deepEqual([...ids, ...words].filter((s) => ID.test(s)), ids);
  assert.equal(quick(() => ID.test('-'.repeat(200_000))), false);
});

test('Link header: the next page, and quick on a long blank value', () => {
  const next = (link: string) => nextLink(link, 'https://host/a?page=1', 'https://host/api');
  assert.equal(next('<https://host/a?page=3>; rel="last", </a?page=2>;  rel="prev next"'), 'https://host/a?page=2');
  assert.equal(next('</a?page=2>; title=x'), null);
  assert.equal(next('</a?page=2>;\nrel=next'), null);
  assert.equal(quick(() => next(`<a>${'\t'.repeat(200_000)}x\nx`)), null);
});

test('generated files: *.generated.*, and quick on a long name', () => {
  const generated = (file: string) => generatedOnly([{ file, kinds: ['contents'], hunks: [] }], []);
  const files = ['src/api.generated.ts', 'a.b.generated.d.ts', 'a.generated.generated.', 'x.generated.generated.ts', 'a\n.generated.ts'];
  const others = ['.generated.ts', 'src/.a.generated.ts', 'api.generated.', 'api.generated', 'generated.ts', 'a.b\n.generated.ts'];
  assert.deepEqual([...files, ...others].filter(generated), files);
  assert.equal(quick(() => generated('-'.repeat(200_000))), false);
  assert.equal(quick(() => generated(`a.\n${'.generated.'.repeat(50_000)}`)), false);
});
