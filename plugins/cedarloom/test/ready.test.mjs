import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paths, pick } from '../watcher/ready.mts';

const issue = (number, labeler, labels = [], blockers = [], named = []) => ({ number, labeler, blockers, named, labels: labels.map((name) => ({ name })) });
const trusted = (login) => login === 'owner' || login === 'collab';

test('ready: a coordinator takes only issues a person with write access marked ready, unclaimed, oldest first, within the room', () => {
  const issues = [
    issue(9, 'collab'),
    issue(3, 'owner'),
    issue(4, 'stranger'),
    issue(5, null),
    issue(6, 'owner', ['CL:Session']),
    issue(7, 'owner', ['needs-owner']),
    issue(8, 'owner'),
  ];
  const { picked, skipped } = pick(issues, { trusted, room: 2, hot: [], open: [] });
  assert.deepEqual(picked, [3, 8]);
  assert.deepEqual(skipped.map((s) => s.number), [4, 5, 6, 7, 9]);
  assert.deepEqual(pick(issues, { trusted, room: 0, hot: [], open: [] }).picked, []);
  // A login without write access never counts, whatever else trusts it (a trustedAuthors bot, say).
  assert.deepEqual(pick([issue(1, 'rabbit[bot]')], { trusted, room: 5, hot: [], open: [] }).picked, []);
});

test('ready: an issue with an open blocking issue waits, in this repository or another, and one without is picked', () => {
  const { picked, skipped } = pick([issue(3, 'owner', [], ['#2', 'acme/lib#7']), issue(4, 'owner')], { trusted, room: 5, hot: [], open: [] });
  assert.deepEqual(picked, [4]);
  assert.deepEqual(skipped, [{ number: 3, reason: 'blocked by #2, acme/lib#7' }]);
});

test('ready: an issue naming a hot file that an open pull request or an earlier pick changes waits, and issues overlapping no open pull request go first', () => {
  const hot = ['plugins/cedarloom/watcher/cedarloom.mts', 'docs/watcher.md'];
  const open = [{ by: '#20', files: ['plugins/cedarloom/watcher/cedarloom.mts', 'src/a.ts'] }];
  const issues = [
    issue(3, 'owner', [], [], ['watcher/cedarloom.mts']),
    issue(4, 'owner', [], [], ['src/a.ts']),
    issue(5, 'owner', [], [], ['docs/watcher.md']),
    issue(6, 'owner', [], [], ['docs/watcher.md']),
    issue(7, 'owner'),
  ];
  const { picked, skipped } = pick(issues, { trusted, room: 5, hot, open });
  assert.deepEqual(picked, [5, 7, 4]);
  assert.deepEqual(skipped, [
    { number: 6, reason: '#5 changes hot file docs/watcher.md' },
    { number: 3, reason: '#20 changes hot file plugins/cedarloom/watcher/cedarloom.mts' },
  ]);
});

test('ready: the paths an issue body names', () => {
  assert.deepEqual(paths('Change `watcher/cedarloom.mts` and ./docs/watcher.md, as CedarLoom/cedarloom#821 says, and README.md.'), ['watcher/cedarloom.mts', 'docs/watcher.md', 'CedarLoom/cedarloom', 'README.md']);
  assert.deepEqual(paths('See https://github.com/o/r/blob/main/docs/plugins.md.'), ['docs/plugins.md']);
});
