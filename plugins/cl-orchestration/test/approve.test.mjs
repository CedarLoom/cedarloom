import assert from 'node:assert/strict';
import { test } from 'node:test';
import { post } from '../skills/coordinate/approve.mjs';

const REPO = 'owner/project';
const [MERGE_BASE, OWN, OTHERS, UNREVIEWED, HEAD] = ['a', 'b', 'c', 'd', 'e'].map((c) => c.repeat(40));

// A reviewer bot's world: its gh login, the reviews on pull request 5, the merge base of HEAD with main in its clone, and the commits that are ancestors of HEAD.
function world({ reviews = [{ login: 'cl-reviewer', commit: OWN }, { login: 'cl-project', commit: OTHERS }], ancestors = [MERGE_BASE, OWN, OTHERS, UNREVIEWED] } = {}) {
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

const approve = (w, base, findings = false) => post({ gh: w.gh, git: w.git, repo: REPO, n: '5', base, head: HEAD, findings });

test('approve: a base that no review names and that is not the merge base posts nothing', () => {
  const w = world();
  assert.deepEqual(approve(w, UNREVIEWED), { refused: `the base ${UNREVIEWED} is neither the merge base with main nor a head that a review by cl-reviewer names` });
  assert.deepEqual(w.posts, []);
});

test('approve: a base that only another login\'s review names posts nothing', () => {
  const w = world();
  assert.deepEqual(approve(w, OTHERS), { refused: `the base ${OTHERS} is neither the merge base with main nor a head that a review by cl-reviewer names` });
  assert.deepEqual(w.posts, []);
});

test('approve: a base that is not an ancestor of the head posts nothing, even one this login reviewed', () => {
  const w = world({ ancestors: [MERGE_BASE] });
  assert.deepEqual(approve(w, OWN), { refused: `the base ${OWN} is not an ancestor of the head ${HEAD}` });
  assert.deepEqual(w.posts, []);
});

test('approve: a re-review from a head this login reviewed approves the head, pinned by commit_id', () => {
  const w = world();
  assert.deepEqual(approve(w, OWN), { url: 'https://github.com/owner/project/pull/5#pullrequestreview-9' });
  assert.deepEqual(w.posts, [['api', '--method', 'POST', `repos/${REPO}/pulls/5/reviews`, '-f', `commit_id=${HEAD}`, '-f', 'event=APPROVE', '-f', `body=CedarLoom review: approved at ${HEAD}`, '--jq', '.html_url']]);
});

test('approve: a first review from the merge base with the default branch posts, a COMMENT with findings', () => {
  const w = world({ reviews: [] });
  assert.deepEqual(approve(w, MERGE_BASE, true), { url: 'https://github.com/owner/project/pull/5#pullrequestreview-9' });
  assert.deepEqual(w.posts, [['api', '--method', 'POST', `repos/${REPO}/pulls/5/reviews`, '-f', `commit_id=${HEAD}`, '-f', 'event=COMMENT', '-f', `body=CedarLoom review: findings at ${HEAD}`, '--jq', '.html_url']]);
});
