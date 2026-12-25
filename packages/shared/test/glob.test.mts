import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANY_NAME, ANY_TEXT, globMatcher } from '../src/glob.mts';

test('glob: the marks of a filled part stand for any text only for a reader that asks for it, and are characters in the name of a file', () => {
  const docs = globMatcher('docs/**'), reads = (path: string) => [docs(path), docs(path, () => {})];
  assert.deepEqual(reads(ANY_TEXT), [false, true]);
  assert.deepEqual(reads(`${ANY_NAME}/a.md`), [false, true]);
  assert.deepEqual(reads(`src/${ANY_TEXT}`), [false, false]);
  assert.deepEqual(reads(`docs/${ANY_TEXT}`), [true, true]);
  assert.deepEqual(reads(`${ANY_NAME}a.md`), [false, false]);
});
