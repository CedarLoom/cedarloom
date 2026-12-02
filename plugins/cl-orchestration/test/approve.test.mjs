import assert from 'node:assert/strict';
import { test } from 'node:test';
import { post, recordsOf } from '../skills/coordinate/approve.mjs';

const REPO = 'owner/project';
const BRANCH = 'feat/5-tokens';
const [MERGE_BASE, APPROVED_HEAD, UNAPPROVED, FIRST, HEAD, MOVED, TREE, STAGED] = ['a', 'b', 'c', 'd', 'e', 'f', '1', '2'].map((c) => c.repeat(40));
const URL = { url: 'https://github.com/owner/project/pull/5#pullrequestreview-9' };
// A review as the GraphQL query gives it, submitted at minute `at`.
const review = (login, state, commit, body, at, lastEditedAt = null) => ({ author: { __typename: 'User', login }, state, commit: { oid: commit }, body, submittedAt: `2026-11-30T10:${String(at).padStart(2, '0')}:00Z`, lastEditedAt, url: `https://github.com/owner/project/pull/5#pullrequestreview-${at}` });
const pass = (head, blocking = 0, important = 0) => ({ head, blocking, important, minor: 1 });
// A pass of an automatic worker, which stages and never commits: the tree of the staged change it read.
const staged = (tree, blocking = 0, important = 0) => ({ tree, blocking, important, minor: 1 });
const record = (fields = {}) => ({ branch: BRANCH, base: MERGE_BASE, risk: 'elevated', level: 'high', security: false, passes: [pass(FIRST, 0, 1), pass(HEAD)], settled: [], ...fields });
const line = (r) => `Review record: ${JSON.stringify(r)}`;

// The project bot's world: its gh login cl-project, pull request 5 on BRANCH at `head`, its reviews, the merge base of HEAD with main in the scratch clone, HEAD's tree TREE, and the commits that are ancestors of HEAD.
function world({ reviews = [], ancestors = [MERGE_BASE, APPROVED_HEAD, UNAPPROVED, FIRST], author = 'acme', head = HEAD } = {}) {
  const posts = [];
  const gh = (...args) => {
    if (args[0] === 'api' && args[1] === `repos/${REPO}/pulls/5` && args[2] === '--jq') return JSON.stringify({ author, head, branch: BRANCH, defaultBranch: 'main' });
    if (args[0] === 'api' && args[1] === 'user') return 'cl-project\n';
    if (args[0] === 'api' && args[1] === 'graphql' && args.includes('owner=owner') && args.includes('name=project') && args.includes('n=5')) {
      return JSON.stringify([{ data: { repository: { pullRequest: { reviews: { nodes: reviews } } } } }]);
    }
    if (args[0] === 'api' && args[1] === '--method' && args[2] === 'POST') {
      posts.push(args);
      return `${URL.url}\n`;
    }
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  const exit1 = () => Object.assign(new Error('exit 1'), { status: 1 });
  const git = (...args) => {
    if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2] === '--quiet') return `${args[3]}\n`;
    if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2] === `${HEAD}^{tree}`) return `${TREE}\n`;
    if (args[0] === 'merge-base' && args[1] === '--is-ancestor') {
      if (args[3] === HEAD && (args[2] === HEAD || ancestors.includes(args[2]))) return '';
      throw exit1();
    }
    if (args[0] === 'merge-base' && args[1] === 'refs/remotes/origin/main' && args[2] === HEAD) return `${MERGE_BASE}\n`;
    throw new Error(`unexpected git ${args.join(' ')}`);
  };
  return { gh, git, posts };
}

const approve = (w, ...records) => post({ gh: w.gh, git: w.git, repo: REPO, n: '5', head: HEAD, records });
const posted = (event) => [['api', '--method', 'POST', `repos/${REPO}/pulls/5/reviews`, '-f', `commit_id=${HEAD}`, '-f', `event=${event}`, '-f', `body=CedarLoom review: approved at ${HEAD}`, '--jq', '.html_url']];

test('approve: a record whose last pass cleared the head approves it, pinned by commit_id', () => {
  const w = world();
  assert.deepEqual(approve(w, record()), URL);
  assert.deepEqual(w.posts, posted('APPROVE'));
});

test('approve: on a pull request this login opened, which GitHub lets no author approve, the approval goes out as a COMMENT', () => {
  const w = world({ author: 'cl-project' });
  assert.deepEqual(approve(w, record()), URL);
  assert.deepEqual(w.posts, posted('COMMENT'));
});

test('approve: a record that did not clear the head at that exact head posts nothing', () => {
  for (const [r, refused] of [
    [record({ passes: [pass(FIRST), pass(HEAD, 0, 1)] }), 'the last pass left 0 Blocking and 1 Important finding(s)'],
    [record({ passes: [pass(HEAD, 1)] }), 'the last pass left 1 Blocking and 0 Important finding(s)'],
    [record({ passes: [pass(FIRST)] }), `the last pass read ${FIRST}, not the head ${HEAD}`],
    [record({ passes: [pass(FIRST, 1), pass(FIRST, 1), pass(HEAD)] }), 'the record holds 3 passes, not 1 to 2'],
    [record({ passes: [] }), 'the record holds 0 passes, not 1 to 2'],
    [record({ passes: [pass(MOVED), pass(HEAD)] }), `the pass head ${MOVED} is not an ancestor of the head ${HEAD}`],
    [record({ risk: 'critical' }), 'a critical head gets a re-check and is the owner\'s to land'],
  ]) {
    const w = world();
    assert.deepEqual(approve(w, r), { refused }, refused);
    assert.deepEqual(w.posts, []);
  }
});

test('approve: a record of staged passes clears the head whose tree its last pass read, and no other', () => {
  const w = world();
  assert.deepEqual(approve(w, record({ passes: [staged(STAGED, 1), staged(TREE)] })), URL);
  assert.deepEqual(w.posts, posted('APPROVE'));
  // A review-only run reads the committed head, then stages its fix.
  assert.deepEqual(approve(world(), record({ passes: [pass(FIRST, 0, 1), staged(TREE)] })), URL);
  for (const [r, refused] of [
    [record({ passes: [staged(TREE), staged(STAGED)] }), `the last pass read the tree ${STAGED}, not the head's tree ${TREE}`],
    [record({ passes: [staged(TREE, 0, 1)] }), 'the last pass left 0 Blocking and 1 Important finding(s)'],
  ]) {
    const refusedWorld = world();
    assert.deepEqual(approve(refusedWorld, r), { refused }, refused);
    assert.deepEqual(refusedWorld.posts, []);
  }
});

test('approve: only the last record of the pull request\'s branch counts, and a head that moved posts nothing', () => {
  const other = world();
  assert.deepEqual(approve(other, record({ branch: 'feat/6-other' })), { refused: `the result file holds no review record of the branch ${BRANCH}` });
  assert.deepEqual(other.posts, []);
  const later = world();
  assert.deepEqual(approve(later, record(), record({ passes: [pass(HEAD, 0, 1)] }), record({ branch: 'feat/6-other', passes: [pass(HEAD)] })), { refused: 'the last pass left 0 Blocking and 1 Important finding(s)' });
  const moved = world({ head: MOVED });
  assert.deepEqual(approve(moved, record()), { refused: `the pull request's head is ${MOVED}, not ${HEAD}` });
  assert.deepEqual(moved.posts, []);
});

test('approve: the base is the merge base or the newest head this login approved, nothing else', () => {
  const approvedBefore = [review('cl-project', 'COMMENTED', APPROVED_HEAD, `CedarLoom review: approved at ${APPROVED_HEAD}`, 1)];
  const fromApproval = world({ reviews: approvedBefore, author: 'cl-project' });
  assert.deepEqual(approve(fromApproval, record({ base: APPROVED_HEAD })), URL);
  const fromMergeBase = world({ reviews: approvedBefore, author: 'cl-project' });
  assert.deepEqual(approve(fromMergeBase, record()), URL);
  for (const [reviews, why] of [
    [approvedBefore, `${APPROVED_HEAD}, the newest head cl-project approved`],
    // Another login's approval and this login's findings comment vouch for no base.
    [[review('acme', 'APPROVED', UNAPPROVED, '', 1), review('cl-project', 'COMMENTED', UNAPPROVED, `CedarLoom review: findings at ${UNAPPROVED}`, 2)], 'an approved head, as cl-project approved no ancestor of the head'],
  ]) {
    const w = world({ reviews, author: 'cl-project' });
    assert.deepEqual(approve(w, record({ base: UNAPPROVED })), { refused: `the base ${UNAPPROVED} is neither the merge base ${MERGE_BASE} with main nor ${why}` });
    assert.deepEqual(w.posts, []);
  }
  // On a pull request another login opened, as merge.mjs reads it, only an APPROVED review is an approval, never the comment.
  const otherAuthor = world({ reviews: approvedBefore });
  assert.deepEqual(approve(otherAuthor, record({ base: APPROVED_HEAD })), { refused: `the base ${APPROVED_HEAD} is neither the merge base ${MERGE_BASE} with main nor an approved head, as cl-project approved no ancestor of the head` });
  const older = world({ reviews: [review('cl-project', 'APPROVED', UNAPPROVED, '', 0), ...approvedBefore], author: 'cl-project' });
  assert.deepEqual(approve(older, record({ base: UNAPPROVED })), { refused: `the base ${UNAPPROVED} is neither the merge base ${MERGE_BASE} with main nor ${APPROVED_HEAD}, the newest head cl-project approved` });
  const notAncestor = world({ ancestors: [FIRST] });
  assert.deepEqual(approve(notAncestor, record()), { refused: `the base ${MERGE_BASE} is not an ancestor of the head ${HEAD}` });
  assert.deepEqual(notAncestor.posts, []);
});

test('approve: an edited approval of this login posts nothing', () => {
  const EDITED = '2026-11-30T11:00:00Z';
  const edited = review('cl-project', 'COMMENTED', APPROVED_HEAD, `CedarLoom review: approved at ${APPROVED_HEAD}`, 1, EDITED);
  const w = world({ reviews: [edited], author: 'cl-project' });
  assert.deepEqual(approve(w, record()), { refused: `the approval ${edited.url} by cl-project was edited at ${EDITED}` });
  assert.deepEqual(w.posts, []);
});

test('approve: a review record line that is no record is refused before any read of GitHub', () => {
  const r = record({ settled: ['PRRT_1'] });
  assert.deepEqual(recordsOf(`Head: x\n${line(r)}\r\nChat: y\n`), [r]);
  // A batch report may hold a blocked issue's `none` line beside another issue's record.
  assert.deepEqual(recordsOf(`Review record: none (blocked)\n${line(r)}\n`), [r]);
  for (const text of [
    'Review record: none',
    'Review record: nonsense',
    line(record({ settled: 'PRRT_1' })),
    line(record({ settled: [''] })),
    line(record({ base: 'main' })),
    line(record({ risk: 'high' })),
    line(record({ level: 'max' })),
    line(record({ security: 'no' })),
    line(record({ passes: [{ head: HEAD, blocking: -1, important: 0, minor: 0 }] })),
    line(record({ passes: [{ head: HEAD, blocking: 0, important: 0 }] })),
    line(record({ passes: [{ head: HEAD, tree: TREE, blocking: 0, important: 0, minor: 0 }] })),
    line(record({ passes: [{ blocking: 0, important: 0, minor: 0 }] })),
    line({ ...record(), branch: undefined }),
  ]) assert.throws(() => recordsOf(text), text);
});
