import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limits, pick } from '../watcher/ready.mts';

const issue = (number, labeler, labels = [], blockers = []) => ({ number, labeler, blockers, labels: labels.map((name) => ({ name })) });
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
  const { picked, skipped } = pick(issues, { trusted, waits: 'room', room: 2 });
  assert.deepEqual(picked, [3, 8]);
  assert.deepEqual(skipped.map((s) => s.number), [4, 5, 6, 7, 9]);
  assert.deepEqual(pick(issues, { trusted, waits: 'room', room: 0 }).picked, []);
  // A login without write access never counts, whatever else trusts it (a trustedAuthors bot, say).
  assert.deepEqual(pick([issue(1, 'rabbit[bot]')], { trusted, waits: 'room', room: 5 }).picked, []);
});

test('ready: cl:p1 issues start first, then cl:p2, then the rest, each oldest first; the rest wait for what the room names', () => {
  const issues = [issue(2, 'owner'), issue(3, 'owner', ['cl:p2']), issue(5, 'owner', ['CL:P1']), issue(4, 'owner', ['cl:p2']), issue(1, 'owner')];
  const { picked, skipped } = pick(issues, { trusted, room: 3, waits: 'the next batch' });
  assert.deepEqual(picked, [5, 3, 4]);
  assert.deepEqual(skipped, [{ number: 1, reason: 'it waits for the next batch' }, { number: 2, reason: 'it waits for the next batch' }]);
});

test('ready: an issue with an open blocking issue waits, in this repository or another, and one without is picked', () => {
  const { picked, skipped } = pick([issue(3, 'owner', [], ['#2', 'acme/lib#7']), issue(4, 'owner')], { trusted, waits: 'room', room: 5 });
  assert.deepEqual(picked, [4]);
  assert.deepEqual(skipped, [{ number: 3, reason: 'blocked by #2, acme/lib#7' }]);
});

test('ready: a repository starts at most batch issues, none while maxOpenPullRequests of the watcher\'s pull requests without needs-owner are open', () => {
  const pr = (login, labels = []) => ({ author: login === null ? null : { login }, labels: labels.map((name) => ({ name })) });
  const others = [pr('stranger'), pr(null), pr('me', ['Needs-Owner'])];
  assert.deepEqual(limits({ workers: 6, batch: 2, max: 5, prs: [pr('me'), ...others], self: 'me' }), { room: 2, waits: 'the next batch (readyIssues.batch 2)' });
  assert.deepEqual(limits({ workers: 1, batch: 2, max: 5, prs: [], self: 'me' }), { room: 1, waits: 'room under the worker cap' });
  assert.equal(limits({ workers: 6, batch: 2, max: 5, prs: [pr('me'), pr('me'), pr('me'), pr('me')], self: 'me' }).room, 1);
  assert.deepEqual(limits({ workers: 6, batch: 2, max: 2, prs: [pr('me'), pr('me'), pr('me'), ...others], self: 'me' }), { room: 0, waits: 'fewer open pull requests (3 of the watcher\'s open without needs-owner, readyIssues.maxOpenPullRequests 2)' });
});
