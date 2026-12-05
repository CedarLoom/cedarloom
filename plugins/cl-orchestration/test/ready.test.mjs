import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pick } from '../watcher/ready.mts';

const issue = (number, labeler, labels = []) => ({ number, labeler, labels: labels.map((name) => ({ name })) });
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
  const { picked, skipped } = pick(issues, { trusted, room: 2 });
  assert.deepEqual(picked, [3, 8]);
  assert.deepEqual(skipped.map((s) => s.number), [4, 5, 6, 7, 9]);
  assert.match(skipped.find((s) => s.number === 4).reason, /stranger, who has no write access/);
  assert.match(skipped.find((s) => s.number === 9).reason, /waits for room/);
  assert.deepEqual(pick(issues, { trusted, room: 0 }).picked, []);
  // A login without write access never counts, whatever else trusts it (a trustedAuthors bot, say).
  assert.deepEqual(pick([issue(1, 'rabbit[bot]')], { trusted, room: 5 }).picked, []);
});
