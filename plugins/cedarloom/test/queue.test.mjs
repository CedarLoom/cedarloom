import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from '../watcher/queue.mts';

// Issues by owner/repo#number: open or not, labels, and open blockers.
const issues = {
  'o/r#5': { open: true, labels: [], blockers: ['o/r#3', 'o/r#12'] },
  'o/r#3': { open: true, labels: [], blockers: ['o/lib#2', 'o/r#4'] },
  'o/lib#2': { open: true, labels: [], blockers: [] },
  'o/r#4': { open: true, labels: [], blockers: [] },
  'o/r#6': { open: false, labels: [], blockers: [] },
  'o/r#7': { open: true, labels: ['needs-owner'], blockers: [] },
  'o/r#8': { open: true, labels: [], blockers: ['x/y#1'] },
  'o/r#9': { open: true, labels: [], blockers: ['o/r#10'] },
  'o/r#10': { open: true, labels: [], blockers: ['o/r#9'] },
  'o/r#11': { open: true, labels: [], blockers: [] },
  'o/r#12': { open: true, labels: [], pulled: true, blockers: [] },
  'o/r#13': { open: true, labels: [], pulled: true, blockers: [] },
  'o/r#14': { open: true, labels: [], blockers: ['o/r#6'] },
};
const read = (ref) => ({ pulled: false, ...issues[ref], blockers: () => issues[ref].blockers });
const watched = (repo) => ['o/r', 'o/lib'].includes(repo);

test('queue: a blocked queue head starts its open blockers first, depth first in their listed order, before the next entry; one with an open pull request waits for it', () => {
  const { start, held, closed } = resolve(['o/r#5', 'o/r#11'], read, watched);
  assert.deepEqual(start, [{ ref: 'o/lib#2', position: 0 }, { ref: 'o/r#4', position: 1 }, { ref: 'o/r#11', position: 2 }]);
  assert.deepEqual([held, closed], [[], []]);
});

test('queue: a closed entry leaves; needs-owner, an open pull request that closes it, a blocker outside the watched repositories, a cycle and an unwatched entry hold', () => {
  const { start, held, closed } = resolve(['o/r#6', 'o/r#7', 'o/r#13', 'o/r#8', 'o/r#9', 'x/y#1'], read, watched);
  assert.deepEqual(start, []);
  assert.deepEqual(closed, ['o/r#6']);
  assert.deepEqual(held, [
    { entry: 'o/r#7', reason: 'it has needs-owner' },
    { entry: 'o/r#13', reason: 'an open pull request closes it' },
    { entry: 'o/r#8', reason: 'blocker x/y#1 is outside the watched repositories' },
    { entry: 'o/r#9', reason: 'its blockers form a cycle: o/r#9 -> o/r#10 -> o/r#9' },
    { entry: 'x/y#1', reason: 'x/y is not watched' },
  ]);
});

test('queue: a blocker closed since its issue read it starts nothing', () => {
  assert.deepEqual(resolve(['o/r#14'], read, watched), { start: [], held: [], closed: [] });
});
