import assert from 'node:assert/strict';
import { test } from 'node:test';
import { earlier, post } from '../skills/coordinate/approve.mjs';

const REPO = 'owner/project';
const [MERGE_BASE, OWN, OTHERS, UNREVIEWED, PARTED, HEAD] = ['a', 'b', 'c', 'd', 'f', 'e'].map((c) => c.repeat(40));
const BLOCKING = 'Blocking src/x.mjs:12 the token reaches the log';
const REVIEWS = [
  { login: 'cl-reviewer', commit: OWN, body: `CedarLoom review: approved at ${OWN}` },
  { login: 'cl-project', commit: OTHERS, body: `CedarLoom review: approved at ${OTHERS}` },
  { login: 'cl-reviewer', commit: PARTED, body: `CedarLoom review: part at ${PARTED}` },
];

// A reviewer bot's world: its gh login, the reviews on pull request 5, the merge base of HEAD with main in its clone, and the commits that are ancestors of HEAD.
function world({ reviews = REVIEWS, ancestors = [MERGE_BASE, OWN, OTHERS, UNREVIEWED, PARTED] } = {}) {
  const posts = [];
  const gh = (...args) => {
    if (args[0] === 'repo' && args[1] === 'view') return JSON.stringify({ defaultBranchRef: { name: 'main' } });
    if (args[0] === 'api' && args[1] === 'user') return 'cl-reviewer\n';
    if (args[0] === 'api' && args[1] === `repos/${REPO}/pulls/5/reviews?per_page=100`) return reviews.map((r) => `${JSON.stringify(r)}\n`).join('');
    if (args[0] === 'api' && args[1] === '--method' && args[2] === 'POST') {
      posts.push(args);
      return 'https://github.com/owner/project/pull/5#pullrequestreview-9\n';
    }
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  const git = (...args) => {
    if (args[0] === 'merge-base' && args[1] === '--is-ancestor') {
      if (args[3] === HEAD && ancestors.includes(args[2])) return '';
      throw Object.assign(new Error('exit 1'), { status: 1 });
    }
    if (args[0] === 'merge-base' && args[1] === 'refs/remotes/origin/main' && args[2] === HEAD) return `${MERGE_BASE}\n`;
    throw new Error(`unexpected git ${args.join(' ')}`);
  };
  return { gh, git, posts };
}

const approve = (w, base, { findings = [], fixed = [], part = false } = {}) => post({ gh: w.gh, git: w.git, repo: REPO, n: '5', base, head: HEAD, findings, fixed, part });
const URL = { url: 'https://github.com/owner/project/pull/5#pullrequestreview-9' };
const posted = (event, body) => [['api', '--method', 'POST', `repos/${REPO}/pulls/5/reviews`, '-f', `commit_id=${HEAD}`, '-f', `event=${event}`, '-f', `body=${body}`, '--jq', '.html_url']];
const unvouched = (base) => ({ refused: `the base ${base} is neither the merge base with main nor a head that a review of the whole range by cl-reviewer names` });

test('approve: a base that no review of the whole range by this login names posts nothing: unreviewed, another login\'s or only a part\'s', () => {
  for (const base of [UNREVIEWED, OTHERS, PARTED]) {
    const w = world();
    assert.deepEqual(approve(w, base), unvouched(base), base);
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

test('approve: a first review from the merge base with a finding posts a COMMENT that lists it', () => {
  const w = world({ reviews: [] });
  assert.deepEqual(approve(w, MERGE_BASE, { findings: [BLOCKING] }), URL);
  assert.deepEqual(w.posts, posted('COMMENT', `CedarLoom review: findings at ${HEAD}\n\n- ${BLOCKING}`));
});

test('approve: a re-review approves only when it marks each finding of this login\'s reviews of the base fixed, whatever the prompt said', () => {
  const reviews = [{ login: 'cl-reviewer', commit: OWN, body: `CedarLoom review: findings at ${OWN}\n\n- ${BLOCKING}` }];
  assert.deepEqual(earlier({ ...world({ reviews }), repo: REPO, n: '5', base: OWN, head: HEAD }), { earlier: [BLOCKING] });
  const open = world({ reviews });
  assert.deepEqual(approve(open, OWN), URL);
  assert.deepEqual(open.posts, posted('COMMENT', `CedarLoom review: findings at ${HEAD}\n\n- ${BLOCKING}`));
  const fixed = world({ reviews });
  assert.deepEqual(approve(fixed, OWN, { fixed: [BLOCKING] }), URL);
  assert.deepEqual(fixed.posts, posted('APPROVE', `CedarLoom review: approved at ${HEAD}`));
});

test('approve: a part of a split review posts a COMMENT, never an approval', () => {
  const w = world({ reviews: [] });
  assert.deepEqual(approve(w, MERGE_BASE, { part: true }), URL);
  assert.deepEqual(w.posts, posted('COMMENT', `CedarLoom review: part at ${HEAD}`));
});
