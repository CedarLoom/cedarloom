import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hookFreeGit } from '../skills/coordinate/delete-branch.mjs';
import { cleanBranches, retire } from '../watcher/cleanup.mts';
import { initRepo } from './git-repo.mjs';

test('watcher cleanup: deletes a merged branch only when no worktree holds it and nothing of it is only local', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-cleanup-')));
  const dir = join(root, 'clone');
  mkdirSync(dir);
  const git = initRepo(dir);
  const commit = (branch, name) => {
    git('switch', '-qc', branch, 'main');
    writeFileSync(join(dir, name), `${name}\n`);
    git('add', name);
    git('commit', '-qm', name);
    return git('rev-parse', 'HEAD').toString().trim();
  };
  // Squash-merged, its remote branch deleted: only the merged pull request's head holds the commit.
  const squashed = commit('squashed', 's.txt');
  // Pushed: origin holds it; its pull request's head is a commit this clone never saw.
  git('update-ref', 'refs/remotes/origin/pushed', commit('pushed', 'p.txt'));
  // A commit on top of the merged head that no remote holds.
  const merged = commit('extra', 'e.txt');
  writeFileSync(join(dir, 'e2.txt'), 'x\n');
  git('add', 'e2.txt');
  git('commit', '-qm', 'local only');
  // Merged and clean, but checked out in a worktree.
  const held = commit('held', 'h.txt');
  // No merged pull request.
  commit('open', 'o.txt');
  git('switch', '-q', 'main');
  git('worktree', 'add', '-q', join(root, 'wt'), 'held');

  const prs = { squashed: [{ number: 1, headRefOid: squashed }], pushed: [{ number: 2, headRefOid: 'f'.repeat(40) }], extra: [{ number: 3, headRefOid: merged }], held: [{ number: 4, headRefOid: held }], main: [{ number: 5, headRefOid: squashed }] };
  const result = cleanBranches(hookFreeGit(dir), 'main', (branch) => prs[branch] ?? []);
  assert.deepEqual(result.deleted.sort(), ['pushed', 'squashed']);
  assert.deepEqual(result.kept.sort((a, b) => a.branch.localeCompare(b.branch)), [
    { branch: 'extra', why: '1 commits that neither origin nor its merged pull request holds' },
    { branch: 'held', why: 'a worktree has it checked out' },
  ]);
  assert.deepEqual(git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').toString().trim().split('\n').sort(), ['extra', 'held', 'main', 'open']);
});

test('watcher cleanup: only an ended, handled worker goes, once its pull request closed or daysKept days after its start', () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const job = (over = {}) => ({ started: '2026-12-01T00:00:00Z', handled: true, ...over });
  assert.equal(retire(job(), 'done', 'MERGED', now, 30), 'its pull request is merged');
  assert.equal(retire(job(), 'failed', 'CLOSED', now, 30), 'its pull request is closed');
  assert.equal(retire(job(), 'done', 'OPEN', now, 9), 'ended, started 9 days ago');
  assert.equal(retire(job(), 'stopped', null, now, 9), 'ended, started 9 days ago');
  for (const [over, status, state, days] of [
    [{}, 'done', 'OPEN', 10],
    [{}, 'running', 'MERGED', 0],
    [{}, 'needs-you', 'MERGED', 0],
    [{ handled: false }, 'done', 'MERGED', 0],
    [{ count: 'CedarLoom follow-up 1 of 2: x' }, 'done', 'MERGED', 0],
    [{ started: undefined }, 'done', 'OPEN', 0],
  ]) assert.equal(retire(job(over), status, state, now, days), null, JSON.stringify({ over, status, state, days }));
});
