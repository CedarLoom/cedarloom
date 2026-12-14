import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ChangeDiff } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { apply } from './apply.ts';
import { changeDiff } from './change-diff.ts';
import { openChangeView, type ChangeStore } from './store.ts';
import { begin, create, project, remove, replace, request, store } from './test-fixtures.ts';

const diffOf = (state: string, root: string, change: string): ChangeDiff | undefined => {
  const view = openChangeView(state);
  if (!view.ok) throw new Error(view.refusal.code);
  try {
    const diff = changeDiff(view.value, { root, change });
    if (!diff.ok) throw new Error(diff.refusal.code);
    return diff.value;
  } finally {
    view.value.close();
  }
};

// A done change r1 whose one step created `path` with "a\n", recorded in the journal alone.
const recorded = (held: ChangeStore, path: string): void => {
  begin(held, '', path);
  held.finish('r1', 'done', [0, 'done']);
};

const lines = (prefix: string): string => Array.from({ length: 1001 }, (_, line) => `${prefix}${line}\n`).join('');

describe('changeDiff texts', () => {
  it('shows a replace from its backup to the written text, and a create and a delete in full', () => {
    const { root, state } = project({ '.claude/b.md': 'one\ntwo\n', '.claude/c.md': 'gone\n' });
    apply(
      store(state, 'r1'),
      request(root, [
        replace('.claude/b.md', 'one\ntwo\n', 'one\nthree\n'),
        create('.claude/a.md', 'a\nb\n'),
        remove('.claude/c.md', 'gone\n'),
      ]),
    );
    expect(diffOf(state, root, 'r1')).toEqual({
      steps: [
        { path: '.claude/b.md', diff: '--- a/.claude/b.md\n+++ b/.claude/b.md\n@@ -1,2 +1,2 @@\n one\n-two\n+three\n' },
        { path: '.claude/a.md', diff: '--- /dev/null\n+++ b/.claude/a.md\n@@ -0,0 +1,2 @@\n+a\n+b\n' },
        { path: '.claude/c.md', diff: '--- a/.claude/c.md\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-gone\n' },
      ],
    });
  });

  it('reads the text a step wrote from the backup of a later change that replaced it', () => {
    const { root, state } = project();
    const held = store(state, 'r1', 'r2');
    apply(held, request(root, [create('.claude/a.md', 'first\n'), replace('.claude/a.md', 'first\n', 'second\n')]));
    apply(held, request(root, [replace('.claude/a.md', 'second\n', 'third\n')]));
    expect(diffOf(state, root, 'r1')).toEqual({
      steps: [
        { path: '.claude/a.md', diff: '--- /dev/null\n+++ b/.claude/a.md\n@@ -0,0 +1,1 @@\n+first\n' },
        { path: '.claude/a.md', diff: '--- a/.claude/a.md\n+++ b/.claude/a.md\n@@ -1,1 +1,1 @@\n-first\n+second\n' },
      ],
    });
  });
  it('shows the first pending step of a change still marked running, as it may have written', () => {
    const { root, state } = project();
    begin(store(state, 'r1'), root, '.claude/a.md');
    writeFileSync(join(root, '.claude/a.md'), 'a\n');
    expect(diffOf(state, root, 'r1')).toEqual({
      steps: [{ path: '.claude/a.md', diff: '--- /dev/null\n+++ b/.claude/a.md\n@@ -0,0 +1,1 @@\n+a\n' }],
    });
  });
});

describe('changeDiff bounds', () => {
  it('withholds a create larger than it diffs', () => {
    const { root, state } = project();
    apply(store(state, 'r1'), request(root, [create('.claude/a.md', 'a'.repeat(1024 * 1024 + 1))]));
    expect(diffOf(state, root, 'r1')).toEqual({ steps: [{ path: '.claude/a.md', withheld: 'oversized' }] });
  });

  it('withholds a replace that changes more lines than it diffs', () => {
    const { root, state } = project({ '.claude/a.md': lines('x') });
    apply(store(state, 'r1'), request(root, [replace('.claude/a.md', lines('x'), lines('y'))]));
    expect(diffOf(state, root, 'r1')).toEqual({ steps: [{ path: '.claude/a.md', withheld: 'oversized' }] });
  });
});

describe('changeDiff withholds', () => {
  it('withholds a text neither the project nor the store holds, and a step that wrote nothing', () => {
    const { root, state } = project({ '.claude/a.md': 'old\n' });
    const held = store(state, 'r1', 'r2');
    apply(held, request(root, [replace('.claude/a.md', 'old\n', 'new\n')]));
    writeFileSync(join(root, '.claude/a.md'), 'edited\n');
    begin(held, root, '.claude/b.md');
    held.finish('r2', 'failed', [0, 'untouched']);
    expect(diffOf(state, root, 'r1')).toEqual({ steps: [{ path: '.claude/a.md', withheld: 'missing' }] });
    expect(diffOf(state, root, 'r2')).toEqual({ steps: [{ path: '.claude/b.md', withheld: 'unwritten' }] });
  });

  it.each([
    '.claude/.credentials.json',
    '.claude/s/.Credentials.JSON',
    '.claude/.credentials.json. ',
    '.claude/CREDEN~1.JSO',
  ])('withholds a credentials file at %s, and its text shows nowhere', (path) => {
    const { root, state } = project();
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), 'a\n');
    const held = store(state, 'r1');
    recorded(held, path);
    expect(diffOf(state, root, 'r1')).toEqual({ steps: [{ path, withheld: 'credentials' }] });
  });

  it("never reads a credentials file's backup as another step's text", () => {
    const { root, state } = project({ '.claude/.credentials.json': 'secret\n' });
    const held = store(state, 'r1', 'r2');
    apply(held, request(root, [replace('.claude/.credentials.json', 'secret\n', 'rotated\n')]));
    // A step that wrote the same text to a file that is gone since: only the credentials backup still holds it.
    apply(held, request(root, [create('.claude/a.md', 'secret\n')]));
    writeFileSync(join(root, '.claude/a.md'), 'edited\n');
    expect(diffOf(state, root, 'r2')).toEqual({ steps: [{ path: '.claude/a.md', withheld: 'missing' }] });
  });

  it('gives undefined for a change the store does not have', () => {
    const { root, state } = project();
    store(state, 'r1');
    expect(diffOf(state, root, 'r9')).toBeUndefined();
  });
});
