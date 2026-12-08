import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hookFreeGit } from '../skills/coordinate/delete-branch.mjs';
import { cleanBranches, cleanUnlisted, retire } from '../watcher/cleanup.mts';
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

test('watcher cleanup: an unlisted job folder goes through the adapter once daysKept days old; a dirty, a young and a listed one stay', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-unlisted-')));
  const repo = join(root, 'clone');
  mkdirSync(repo);
  const git = initRepo(repo);
  // HEAD is on an origin branch, as after a push.
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const jobs = join(root, 'state', 'cedarloom', 'plain-adapter');
  const now = Date.now();
  const folder = (job, days, dirty = false) => {
    const worktree = join(jobs, job, 'worktree');
    git('worktree', 'add', '-q', '--detach', worktree, 'main');
    if (dirty) writeFileSync(join(worktree, 'notes.txt'), 'only here\n');
    // A started time no process has: the worker ended.
    writeFileSync(join(jobs, job, 'job.json'), JSON.stringify({ job, pid: process.pid, started: 'ended', repo, worktree, branch: 'main' }));
    const at = (now - days * 86_400_000) / 1000;
    for (const path of [worktree, join(jobs, job, 'job.json'), join(jobs, job)]) utimesSync(path, at, at);
    return job;
  };
  const clean = folder('00000000-0000-4000-8000-000000000001', 8);
  const dirty = folder('00000000-0000-4000-8000-000000000002', 8, true);
  const young = folder('00000000-0000-4000-8000-000000000003', 6);
  const listed = folder('00000000-0000-4000-8000-000000000004', 8);
  const remove = (id) => JSON.parse(spawnSync(process.execPath, [join(import.meta.dirname, '..', 'adapter', 'plain.mts'), 'cleanup', id], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state') }, encoding: 'utf8' }).stdout);
  const result = cleanUnlisted(jobs, new Set([listed]), now, 7, remove);
  assert.deepEqual(result.removed, [clean]);
  assert.deepEqual(result.kept.map((k) => k.job), [dirty]);
  assert.deepEqual([clean, dirty, young, listed].map((job) => existsSync(join(jobs, job))), [false, true, true, true]);
});
