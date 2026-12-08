import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hookFreeGit } from '../skills/coordinate/delete-branch.mjs';
import { cleanAgentWorktrees, cleanBranches, retire } from '../watcher/cleanup.mts';
import { initRepo } from './git-repo.mjs';

test('watcher cleanup: deletes a branch only when its tip is in a merged head and no worktree holds it', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-cleanup-')));
  const dir = join(root, 'clone');
  mkdirSync(dir);
  const git = initRepo(dir);
  const commit = (name) => {
    writeFileSync(join(dir, name), `${name}\n`);
    git('add', name);
    git('commit', '-qm', name);
    return git('rev-parse', 'HEAD').toString().trim();
  };
  const branch = (name, from = 'main') => git('switch', '-qc', name, from);
  // Squash-merged, its remote branch gone: the merged pull request's head is its tip.
  branch('squashed');
  const squashed = commit('s.txt');
  // Behind its merged head: the head has one commit more.
  branch('behind');
  commit('b1.txt');
  branch('behind-head', 'behind');
  const behindHead = commit('b2.txt');
  // One commit past its merged head.
  branch('extra');
  const extraHead = commit('e1.txt');
  commit('e2.txt');
  // A long-lived branch merged once, then moved on; origin holds all of it.
  branch('develop');
  const developHead = commit('d1.txt');
  git('update-ref', 'refs/remotes/origin/develop', commit('d2.txt'));
  // Its merged head is not in this clone.
  branch('unknown');
  commit('u.txt');
  // In its merged head, but checked out in a worktree.
  branch('held');
  const held = commit('h.txt');
  // No merged pull request.
  branch('open');
  commit('o.txt');
  git('switch', '-q', 'main');
  git('worktree', 'add', '-q', join(root, 'wt'), 'held');

  const merged = (number, headRefOid) => [{ number, headRefOid }];
  const prs = { squashed: merged(1, squashed), behind: merged(2, behindHead), extra: merged(3, extraHead), develop: merged(4, developHead), unknown: merged(5, 'f'.repeat(40)), held: merged(6, held), main: merged(7, squashed) };
  const result = cleanBranches(hookFreeGit(dir), 'main', (name) => prs[name] ?? []);
  assert.deepEqual(result.deleted.sort(), ['behind', 'squashed']);
  assert.deepEqual(result.kept.map((k) => k.branch).sort(), ['develop', 'extra', 'held', 'unknown']);
  assert.deepEqual(git('for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').toString().trim().split('\n').sort(), ['behind-head', 'develop', 'extra', 'held', 'main', 'open', 'unknown']);
});

test('watcher cleanup: removes a clean agent worktree whose HEAD a merged head holds, then its branch goes', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-agents-')));
  const dir = join(root, 'clone');
  mkdirSync(dir);
  const git = initRepo(dir);
  const agents = join(dir, '.claude', 'worktrees');
  const add = (name, path = join(agents, name)) => {
    git('worktree', 'add', '-q', '-b', name, path);
    writeFileSync(join(path, `${name}.txt`), `${name}\n`);
    git('-C', path, 'add', `${name}.txt`);
    git('-C', path, 'commit', '-qm', name);
    return { path, head: git('-C', path, 'rev-parse', 'HEAD').toString().trim() };
  };
  const merged = add('agent-merged');
  const untracked = add('agent-untracked');
  writeFileSync(join(untracked.path, 'new.txt'), 'new\n');
  const unmerged = add('agent-unmerged');
  const busy = add('agent-busy');
  // A local file that a self-ignoring .gitignore hides from the untracked files.
  const ignored = add('agent-ignored');
  writeFileSync(join(ignored.path, '.gitignore'), '.gitignore\nlocal.env\n');
  writeFileSync(join(ignored.path, 'local.env'), 'KEY=1\n');
  const outside = add('orca-merged', join(root, 'orca'));
  // Outside, but its gitdir file names it through .claude/worktrees/ and `..`.
  const escape = add('escape-merged', join(root, 'escape'));
  writeFileSync(join(dir, '.git', 'worktrees', 'escape', 'gitdir'), `${agents}/../../../escape/.git\n`);
  // Detached: one at a commit an origin branch holds, one with a commit no origin branch holds.
  git('update-ref', 'refs/remotes/origin/main', 'main');
  const pushed = join(agents, 'agent-pushed'), local = join(agents, 'agent-local');
  git('worktree', 'add', '-q', '--detach', pushed, 'main');
  git('worktree', 'add', '-q', '--detach', local, 'main');
  git('-C', local, 'commit', '-q', '--allow-empty', '-m', 'local');
  const prs = { 'agent-merged': merged, 'agent-untracked': untracked, 'agent-busy': busy, 'agent-ignored': ignored, 'orca-merged': outside, 'escape-merged': escape };
  const mergedOf = (name) => (prs[name] ? [{ number: 1, headRefOid: prs[name].head }] : []);

  const result = cleanAgentWorktrees(hookFreeGit, dir, mergedOf, () => [join(busy.path, 'src')]);
  assert.deepEqual(result.removed.sort(), [merged.path, pushed].sort());
  assert.deepEqual(result.kept.map((k) => k.worktree).sort(), [busy.path, ignored.path, local, untracked.path, unmerged.path].sort());
  for (const path of [merged.path, pushed]) assert.equal(existsSync(path), false, path);
  for (const path of [untracked.path, unmerged.path, busy.path, ignored.path, local, outside.path, escape.path]) assert.equal(existsSync(path), true, path);
  assert.deepEqual(cleanBranches(hookFreeGit(dir), 'main', mergedOf).deleted, ['agent-merged']);
});

test('watcher cleanup: only an ended, handled worker goes, once its pull request closed or daysKept days after its start', () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const job = (over = {}) => ({ started: '2026-12-01T00:00:00Z', handled: true, ...over });
  for (const [over, status, state, days] of [
    [{}, 'done', 'MERGED', 30],
    [{}, 'failed', 'CLOSED', 30],
    [{}, 'done', 'OPEN', 9],
    [{}, 'stopped', null, 9],
  ]) assert.notEqual(retire(job(over), status, state, now, days), null, JSON.stringify({ over, status, state, days }));
  for (const [over, status, state, days] of [
    [{}, 'done', 'OPEN', 10],
    [{}, 'running', 'MERGED', 0],
    [{}, 'needs-you', 'MERGED', 0],
    [{ handled: false }, 'done', 'MERGED', 0],
    [{ count: 'CedarLoom follow-up 1 of 2: x' }, 'done', 'MERGED', 0],
  ]) assert.equal(retire(job(over), status, state, now, days), null, JSON.stringify({ over, status, state, days }));
});
