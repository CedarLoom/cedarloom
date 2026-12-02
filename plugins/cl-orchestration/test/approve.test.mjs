import assert from 'node:assert/strict';
import { test } from 'node:test';
import { earlier, post } from '../skills/coordinate/approve.mjs';

const REPO = 'owner/project';
const [MERGE_BASE, OWN, OTHERS, UNREVIEWED, PARTED, HEAD, NEWER, REWRITTEN] = ['a', 'b', 'c', 'd', 'f', 'e', '1', '2'].map((c) => c.repeat(40));
const BLOCKING = 'Blocking src/x.mjs:12 the token reaches the log';
// A review as the GraphQL query gives it, submitted at minute `at`.
const review = (login, commit, body, at, lastEditedAt = null) => ({ author: { __typename: 'User', login }, commit: { oid: commit }, body, submittedAt: `2026-11-30T10:${String(at).padStart(2, '0')}:00Z`, lastEditedAt, url: `https://github.com/owner/project/pull/5#pullrequestreview-${at}` });
const REVIEWS = [
  review('cl-cedarloom', OWN, `CedarLoom review: approved at ${OWN}`, 1),
  review('cl-project', OTHERS, `CedarLoom review: approved at ${OTHERS}`, 2),
  review('cl-cedarloom', PARTED, `CedarLoom review: part at ${PARTED}`, 3),
];

// The project bot's world: its gh login, the reviews on pull request 5, the merge base of HEAD with main in its clone, the commits that are ancestors of HEAD and those the clone lacks.
function world({ reviews = REVIEWS, ancestors = [MERGE_BASE, OWN, OTHERS, UNREVIEWED, PARTED], lacking = [], author = 'acme' } = {}) {
  const posts = [];
  const gh = (...args) => {
    if (args[0] === 'repo' && args[1] === 'view') return JSON.stringify({ defaultBranchRef: { name: 'main' } });
    if (args[0] === 'api' && args[1] === 'user') return 'cl-cedarloom\n';
    if (args[0] === 'api' && args[1] === `repos/${REPO}/pulls/5` && args[3] === '.user.login') return `${author}\n`;
    if (args[0] === 'api' && args[1] === 'graphql' && args.includes('owner=owner') && args.includes('name=project') && args.includes('n=5')) {
      return JSON.stringify([{ data: { repository: { pullRequest: { reviews: { nodes: reviews } } } } }]);
    }
    if (args[0] === 'api' && args[1] === '--method' && args[2] === 'POST') {
      posts.push(args);
      return 'https://github.com/owner/project/pull/5#pullrequestreview-9\n';
    }
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  const exit1 = () => Object.assign(new Error('exit 1'), { status: 1 });
  const git = (...args) => {
    if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2] === '--quiet') {
      if (lacking.includes(args[3].replace(/\^\{commit\}$/, ''))) throw exit1();
      return `${args[3]}\n`;
    }
    if (args[0] === 'merge-base' && args[1] === '--is-ancestor') {
      if (args[3] === HEAD && ancestors.includes(args[2])) return '';
      throw exit1();
    }
    if (args[0] === 'merge-base' && args[1] === 'refs/remotes/origin/main' && args[2] === HEAD) return `${MERGE_BASE}\n`;
    throw new Error(`unexpected git ${args.join(' ')}`);
  };
  return { gh, git, posts };
}

const approve = (w, base, { findings = [], fixed = [], part = false } = {}) => post({ gh: w.gh, git: w.git, repo: REPO, n: '5', base, head: HEAD, findings, fixed, part });
const URL = { url: 'https://github.com/owner/project/pull/5#pullrequestreview-9' };
const posted = (event, body) => [['api', '--method', 'POST', `repos/${REPO}/pulls/5/reviews`, '-f', `commit_id=${HEAD}`, '-f', `event=${event}`, '-f', `body=${body}`, '--jq', '.html_url']];
const notNewest = (base, newest) => ({ refused: `the base ${base} is not ${newest}, the head of the newest review of the whole range by cl-cedarloom` });

test('approve: a base other than the head of the newest review of the whole range by this login posts nothing: unreviewed, another login\'s or only a part\'s', () => {
  for (const base of [UNREVIEWED, OTHERS, PARTED]) {
    const w = world();
    assert.deepEqual(approve(w, base), notNewest(base, OWN), base);
    assert.deepEqual(w.posts, []);
  }
});

test('approve: a base that is not an ancestor of the head posts nothing, even one this login reviewed', () => {
  const w = world({ ancestors: [MERGE_BASE] });
  assert.deepEqual(approve(w, OWN), { refused: `the base ${OWN} is not an ancestor of the head ${HEAD}` });
  assert.deepEqual(w.posts, []);
});

test('approve: a re-review from a head this login reviewed with nothing open approves the head, pinned by commit_id', () => {
  const w = world();
  assert.deepEqual(approve(w, OWN), URL);
  assert.deepEqual(w.posts, posted('APPROVE', `CedarLoom review: approved at ${HEAD}`));
});

test('approve: on a pull request this login opened, which GitHub lets no author approve, the approval verdict goes out as a COMMENT', () => {
  const w = world({ author: 'cl-cedarloom' });
  assert.deepEqual(approve(w, OWN), URL);
  assert.deepEqual(w.posts, posted('COMMENT', `CedarLoom review: approved at ${HEAD}`));
});

test('approve: a first review from the merge base with a finding posts a COMMENT that lists it', () => {
  const w = world({ reviews: [] });
  assert.deepEqual(approve(w, MERGE_BASE, { findings: [BLOCKING] }), URL);
  assert.deepEqual(w.posts, posted('COMMENT', `CedarLoom review: findings at ${HEAD}\n\n- ${BLOCKING}`));
});

test('approve: a re-review approves only when it marks each finding of this login\'s reviews of the base fixed, whatever the prompt said', () => {
  const reviews = [review('cl-cedarloom', OWN, `CedarLoom review: findings at ${OWN}\n\n- ${BLOCKING}`, 1)];
  assert.deepEqual(earlier({ ...world({ reviews }), repo: REPO, n: '5', base: OWN, head: HEAD }), { login: 'cl-cedarloom', earlier: [BLOCKING] });
  const open = world({ reviews });
  assert.deepEqual(approve(open, OWN), URL);
  assert.deepEqual(open.posts, posted('COMMENT', `CedarLoom review: findings at ${HEAD}\n\n- ${BLOCKING}`));
  const fixed = world({ reviews });
  assert.deepEqual(approve(fixed, OWN, { fixed: [BLOCKING] }), URL);
  assert.deepEqual(fixed.posts, posted('APPROVE', `CedarLoom review: approved at ${HEAD}`));
});

test('approve: after a newer review of the whole range listed a finding, neither an older base nor the merge base posts, and the newer base keeps it open', () => {
  const reviews = [review('cl-cedarloom', OWN, `CedarLoom review: approved at ${OWN}`, 1), review('cl-cedarloom', NEWER, `CedarLoom review: findings at ${NEWER}\n\n- ${BLOCKING}`, 2)];
  const ancestors = [MERGE_BASE, OWN, NEWER];
  for (const base of [OWN, MERGE_BASE]) {
    const w = world({ reviews, ancestors });
    assert.deepEqual(approve(w, base), notNewest(base, NEWER), base);
    assert.deepEqual(w.posts, []);
  }
  const w = world({ reviews, ancestors });
  assert.deepEqual(approve(w, NEWER), URL);
  assert.deepEqual(w.posts, posted('COMMENT', `CedarLoom review: findings at ${HEAD}\n\n- ${BLOCKING}`));
});

test('approve: after history was rewritten, a review from the merge base still carries the findings of the newest review of the whole range', () => {
  const reviews = [review('cl-cedarloom', REWRITTEN, `CedarLoom review: findings at ${REWRITTEN}\n\n- ${BLOCKING}`, 1)];
  const w = world({ reviews, ancestors: [MERGE_BASE], lacking: [REWRITTEN] });
  assert.deepEqual(approve(w, MERGE_BASE), URL);
  assert.deepEqual(w.posts, posted('COMMENT', `CedarLoom review: findings at ${HEAD}\n\n- ${BLOCKING}`));
  const refused = world({ reviews, ancestors: [MERGE_BASE, UNREVIEWED], lacking: [REWRITTEN] });
  assert.deepEqual(approve(refused, UNREVIEWED), { refused: `the base ${UNREVIEWED} is not the merge base ${MERGE_BASE} with main, as the newest review of the whole range by cl-cedarloom is of no ancestor of the head` });
  assert.deepEqual(refused.posts, []);
});

test('approve: an edited review of this login that the carry-forward reads posts nothing, the newest review of the whole range or a part since', () => {
  const EDITED = '2026-11-30T11:00:00Z';
  for (const reviews of [
    [review('cl-cedarloom', OWN, `CedarLoom review: approved at ${OWN}`, 1, EDITED)],
    [review('cl-cedarloom', OWN, `CedarLoom review: approved at ${OWN}`, 1), review('cl-cedarloom', PARTED, `CedarLoom review: part at ${PARTED}`, 3, EDITED)],
  ]) {
    const w = world({ reviews });
    const edited = reviews.at(-1);
    assert.deepEqual(approve(w, OWN), { refused: `the review ${edited.url} by cl-cedarloom was edited at ${EDITED}` });
    assert.deepEqual(w.posts, []);
  }
});

test('approve: a part of a split review posts a COMMENT, never an approval', () => {
  const w = world({ reviews: [] });
  assert.deepEqual(approve(w, MERGE_BASE, { part: true }), URL);
  assert.deepEqual(w.posts, posted('COMMENT', `CedarLoom review: part at ${HEAD}`));
});
