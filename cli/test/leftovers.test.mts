// What the command line says of the disk CedarLoom's leftovers use.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLeftovers, keptLines, leftoverCheck } from '../src/leftovers.mts';

const GIB = 2 ** 30;
const kept = (what: string, why: string, bytes: number | null, person = false) => ({ kind: 'job folders', what, why, bytes, person });
const use = (bytes: number, ...list: ReturnType<typeof kept>[]) => ({ at: '2026-12-23T03:00:00.000Z', sizes: { 'job folders': bytes, scratch: null }, kept: list });

test('leftovers: a warning once more than 10 GiB were kept or once a folder needs a person, not for one that goes later', () => {
  assert.deepEqual([use(90 * GIB, kept('a', 'later', 10 * GIB)), use(90 * GIB, kept('a', 'later', 10 * GIB), kept('b', 'later', 1)), use(GIB, kept('a', 'later', GIB)), use(GIB, kept('a', 'later', GIB), kept('b', 'by hand', 1, true))].map((u) => leftoverCheck(u).warn), [false, true, false, true]);
  assert.match(leftoverCheck(use(GIB, kept('a', 'later', GIB), kept('b', 'by hand', 1, true))).text, /1 folder needs you, as b: by hand; .*cedarloom clean/);
});

test('leftovers: what was kept is one line per reason, numbers aside, the largest first', () => {
  const lines = keptLines(use(9 * GIB, kept('a', 'changes in 2 paths', GIB), kept('b', '1 commits', 3 * GIB), kept('c', 'changes in 14 paths', 4 * GIB)));
  assert.deepEqual(lines.map((line) => /kept (\S+) GiB in job folders: (\w)/.exec(line)?.slice(1)), [['5.0', 'a'], ['3.0', 'b']]);
});

test('leftovers: a file of another form is none', () => {
  assert.deepEqual([null, {}, { at: 1, sizes: {}, kept: [] }, { at: 'x', sizes: {}, kept: {} }, { at: 'x', sizes: {}, kept: [{}] }, use(1, kept('a', 'later', null))].map(isLeftovers), [false, false, false, false, false, true]);
});
