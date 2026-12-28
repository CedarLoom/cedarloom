// Patterns that read text others write (paths, CODEOWNERS, log lines, URLs, comments, headers): what each matches, and that a long hostile
// text takes time linear in its length. The expected values are those of the patterns before they were made linear.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { githubOrigin, gitlabOrigin } from '@cedarloom/contracts/origins';
import { ID } from '@cedarloom/shared/question';
import { addedSkips, isTestFile } from '@cedarloom/shared/test-files';
import { nextLink } from '@cedarloom/providers/tracker/http';
import { uncommented } from '@cedarloom/shared/prose';
import { changedOwners, codeOwners, generatedOnly } from '../src/watch.mts';
import { quick } from '../../shared/test/quick.mts';

test('test files: named *.test.* or *.spec.*, or under a test folder, and quick on a long path', () => {
  const tests = ['a.test.ts', 'src/a.spec.jsx', 'src/a.test.d.mts', 'x.test.browser.tsx', 'test/a.js', 'pkg/tests/deep/a.cjs', '__tests__/b.tsx', 'a/test/.ts', 'new\nline/test/a.ts'];
  const others = ['a.ts', 'latest/a.ts', 'src/test.ts', 'a.test.json', 'test/readme.md', 'a.test.mtsx', 'a.test.x/b.ts', 'contest/a.js', 'a.test', 'test/new\nline.ts'];
  assert.deepEqual([...tests, ...others].filter(isTestFile), tests);
  assert.equal(quick(() => isTestFile(`${'.spec.'.repeat(60_000)}/x`)), false);
  assert.equal(quick(() => isTestFile(`${'/test/'.repeat(60_000)}x`)), false);
  for (const ext of ['py', 'go', 'rs', 'rb', 'java', 'kt', 'cs', 'php']) for (const part of ['/Test', '/Tests.', '/test_', '/src/a', '_test.', 'a/'])
    assert.equal(typeof quick(() => isTestFile(`${part.repeat(60_000)}\n.${ext}`)), 'boolean');
});

test('added skips: a long hostile line is quick in every language', () => {
  const parts = [' ', '\r', 'if ', 'if (', '} else ', '.skip(', '@a.', '@Test(', '.config(enabled ', 'cfg_attr(', 'cfg_attr(a, ', '#[', '{ ', ', ', 'it , ', 'skip "', "skip '' ", 'raise ', 'raise a', 'mark.skipif( ', '[ ', 'Fact(', 'Fact(Skip ', 'Data', 'Skip.If( ', '->skip( ', 'not '];
  for (const path of ['a.test.ts', 'test_a.py', 'a_test.go', 'tests/a.rs', 'a_spec.rb', 'ATest.kt', 'ATests.cs', 'ATest.php']) for (const part of parts) {
    const text = part.repeat(30_000);
    quick(() => addedSkips(path, `@@ -0,0 +1,2 @@\n+${text}\n+${text}`));
    quick(() => addedSkips(path, `@@ -0,0 +1 @@\n+if ${' '.repeat(30_000)}${part}`));
  }
});

test('CODEOWNERS: a comment names no owner, and a long line of comment signs is quick', () => {
  const text = '# @nobody\r\n* @Acme/core @ann # @bob\n/docs/ @cy\t#@dan\n/a#b @eve\n/c @fay#x @gus\n  # @hal\n/d #\n/e @ivy # one\r@joe';
  assert.deepEqual(codeOwners(text), { logins: ['ann', 'cy', 'eve', 'gus', 'ivy', 'joe'], teams: [['Acme', 'core']] });
  assert.deepEqual(changedOwners(text, ['docs/x.md']), { logins: ['cy'], teams: [] });
  const hostile = `* @ann${'\t#'.repeat(100_000)}\r@bob`;
  assert.deepEqual(quick(() => codeOwners(hostile)), { logins: ['ann', 'bob'], teams: [] });
  assert.deepEqual(quick(() => changedOwners(hostile, ['x'])), { logins: ['ann', 'bob'], teams: [] });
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
