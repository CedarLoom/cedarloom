import { describe, expect, it } from 'vitest';
import { changedLineCoverage } from './changed-coverage.ts';

const lcov = ['SF:packages/core/src/a.ts', 'DA:1,3', 'DA:2,0', 'DA:5,1', 'end_of_record', ''].join('\n');

describe('changedLineCoverage', () => {
  it('counts only the changed lines that lcov measures, and takes an added "++" line for no file name', () => {
    const diff = [
      'diff --git a/packages/core/src/a.ts b/packages/core/src/a.ts',
      '--- a/packages/core/src/a.ts',
      '+++ b/packages/core/src/a.ts',
      '@@ -1,0 +1,3 @@',
      '+++ b/README.md',
      '@@ -9 +5 @@',
      'diff --git a/README.md b/README.md',
      '+++ b/README.md',
      '@@ -1 +1,4 @@',
    ].join('\n');
    expect(changedLineCoverage(lcov, diff)).toEqual({ covered: 2, total: 3 });
  });

  it('reads a name with a space, which git ends with a tab, and drops the hunks of a header it cannot read', () => {
    const diff = [
      'diff --git a/packages/core/src/a b.ts b/packages/core/src/a b.ts',
      '+++ b/packages/core/src/a b.ts\t',
      '@@ -0,0 +1 @@',
      'diff --git "a/x" "b/x"',
      '+++ "b/x"',
      '@@ -0,0 +2 @@',
    ].join('\n');
    expect(changedLineCoverage(lcov.replace('a.ts', 'a b.ts'), diff)).toEqual({ covered: 1, total: 1 });
  });

  it('skips a deletion, whose hunk has no new lines', () => {
    expect(
      changedLineCoverage(
        lcov,
        'diff --git a/packages/core/src/a.ts b/packages/core/src/a.ts\n+++ b/packages/core/src/a.ts\n@@ -1,2 +0,0 @@',
      ),
    ).toEqual({
      covered: 0,
      total: 0,
    });
  });
});
