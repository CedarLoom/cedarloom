import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limits, paths, pick } from '../watcher/ready.mts';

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
  const { picked, skipped } = pick(issues, { trusted, waits: 'room', room: 2, hot: [], open: [] });
  assert.deepEqual(picked, [3, 8]);
  assert.deepEqual(skipped.map((s) => s.number), [4, 5, 6, 7, 9]);
  assert.deepEqual(pick(issues, { trusted, waits: 'room', room: 0, hot: [], open: [] }).picked, []);
  // A login without write access never counts, whatever else trusts it (a trustedAuthors bot, say).
  assert.deepEqual(pick([issue(1, 'rabbit[bot]')], { trusted, waits: 'room', room: 5, hot: [], open: [] }).picked, []);
});

test('ready: cl:p1 issues start first, then cl:p2 and unlabelled ones, then cl:p3, each oldest first; the rest wait for what the room names', () => {
  const issues = [issue(2, 'owner'), issue(3, 'owner', ['cl:p3']), issue(5, 'owner', ['CL:P1']), issue(4, 'owner', ['cl:p2']), issue(1, 'owner', ['cl:p3'])];
  const { picked, skipped } = pick(issues, { trusted, room: 3, waits: 'the next batch', hot: [], open: [] });
  assert.deepEqual(picked, [5, 2, 4]);
  assert.deepEqual(skipped.map((s) => s.number), [1, 3]);
});

test('ready: any cl:p<number> ranks by its number, so a cl:p4 issue starts after a cl:p3 one, and the lowest of several labels wins', () => {
  const issues = [issue(1, 'owner', ['cl:p4']), issue(2, 'owner', ['cl:p3']), issue(3, 'owner', ['cl:p10', 'cl:p1'])];
  assert.deepEqual(pick(issues, { trusted, room: 3, waits: 'room', hot: [], open: [] }).picked, [3, 2, 1]);
});

test('ready: an issue with an open blocking issue waits, in this repository or another, and one without is picked', () => {
  const { picked, skipped } = pick([issue(3, 'owner', [], ['#2', 'acme/lib#7']), issue(4, 'owner')], { trusted, waits: 'room', room: 5, hot: [], open: [] });
  assert.deepEqual(picked, [4]);
  assert.deepEqual(skipped, [{ number: 3, reason: 'blocked by #2, acme/lib#7' }]);
});

test('ready: a repository starts at most batch issues, none while maxOpenPullRequests of the watcher\'s pull requests without needs-owner are open', () => {
  const pr = (login, labels = []) => ({ author: login === null ? null : { login }, labels: labels.map((name) => ({ name })) });
  const others = [pr('stranger'), pr(null), pr('me', ['Needs-Owner'])];
  const batch = limits({ workers: 6, batch: 2, max: 5, prs: [pr('me'), ...others], self: 'me' });
  assert.equal(batch.room, 2);
  assert.match(batch.waits, /readyIssues\.batch 2/);
  assert.equal(limits({ workers: 1, batch: 2, max: 5, prs: [], self: 'me' }).room, 1);
  assert.equal(limits({ workers: 6, batch: 2, max: 5, prs: [pr('me'), pr('me'), pr('me'), pr('me')], self: 'me' }).room, 1);
  const full = limits({ workers: 6, batch: 2, max: 2, prs: [pr('me'), pr('me'), pr('me'), ...others], self: 'me' });
  assert.equal(full.room, 0);
  assert.match(full.waits, /3 .*readyIssues\.maxOpenPullRequests 2/);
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
  const { picked, skipped } = pick(issues, { trusted, waits: 'room', room: 5, hot, open });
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

test('ready: a queued issue needs no ready label and starts before a labelled cl:p1 issue', () => {
  const queued = { ...issue(9, null), queued: 0 };
  const { picked, skipped } = pick([issue(1, 'owner', ['cl:p1']), queued], { trusted, room: 1, waits: 'room', hot: [], open: [] });
  assert.deepEqual(picked, [9]);
  assert.deepEqual(skipped, [{ number: 1, reason: 'it waits for room' }]);
});
