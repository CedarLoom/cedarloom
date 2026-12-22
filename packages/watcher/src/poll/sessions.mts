// The worktrees of a clone and the sessions that work in them.
import { realpathSync } from 'node:fs';
import { sep } from 'node:path';
import type { Labels } from '@cedarloom/config/config';
import { hookFreeGit } from '@cedarloom/shared/git';
import { cloneOf, cwds, key, message, note, type Poll } from '../common.mts';
import { hasLabel, type Pr } from '../records/pull-request.mts';
import { WORKTREE_MINUTES } from '../watch.mts';

// The worktrees of repo's clone on this machine, each folder in the case on disk, as lsof and /proc report it, with its branch or null
// when detached; none without a clone. A folder gone (prunable) is left out. MATCHABLE: a folder the process check can match, as in
// cleanAgentWorktrees.
export type Worktree = { dir: string; branch: string | null };
export const MATCHABLE = /^[\x20-\x5b\x5d-\x7e]+$/;
export function worktreesOf(repo: string, path: string | undefined): Worktree[] {
  const clone = cloneOf(repo, path, false);
  if (clone === undefined) return [];
  return hookFreeGit(clone)('worktree', 'list', '--porcelain', '-z').split('\0\0').map((record) => record.split('\0')).flatMap((lines) => {
    const listed = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    if (!listed || lines.some((l) => l.startsWith('prunable'))) return [];
    const branch = lines.find((l) => l.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length) ?? null;
    try { return [{ dir: realpathSync.native(listed), branch }]; } catch { return []; }
  });
}
// The worktree a lead or session pushes to a pull request's branch from, and when a process last worked in the worktree of a cl:session one.
export type SessionReads = { leadAt: (pr: Pr) => string | null; seenAt: (pr: Pr) => number | undefined };
export function sessionReads(repo: string, path: string | undefined, names: Labels, poll: Poll): SessionReads {
  // The clone's worktrees and the working folders of this machine's processes, read once a cl:session pull request needs them.
  let worktrees: Worktree[] | undefined;
  let folders: string[] | undefined;
  let unread = false;
  // A folder belongs to the innermost worktree that holds it, as an agent worktree inside the clone's own.
  const owner = (all: Worktree[], f: string) => all.filter((w) => f === w.dir || f.startsWith(w.dir + sep)).reduce((a, w) => w.dir.length > a.length ? w.dir : a, '');
  // The worktree of an unlabelled pull request's branch, other than a watcher worker's, where a process worked within WORKTREE_MINUTES:
  // a lead or session pushes there, so a follow-up would race its pushes. A failed read holds nothing; seenAt logs it.
  const leadAt = (pr: Pr): string | null => {
    const k = `lead ${key(repo, pr.number)}`;
    if (hasLabel(pr, names.session) || pr.isCrossRepository || unread) return null;
    try {
      const all = (worktrees ??= worktreesOf(repo, path));
      const workers = new Set(poll.jobs.flatMap((j) => (j.worktree ? [j.worktree] : [])));
      const dir = all.find((w) => w.branch === pr.headRefName && MATCHABLE.test(w.dir) && !workers.has(w.dir))?.dir;
      if (dir === undefined) { poll.sessionSeen.delete(k); return null; }
      folders ??= cwds();
      if (folders.some((f) => owner(all, f) === dir)) poll.sessionSeen.set(k, Date.now());
      return Date.now() - (poll.sessionSeen.get(k) ?? 0) < WORKTREE_MINUTES * 60_000 ? dir : null;
    } catch (e) {
      unread = true;
      note(poll, `${repo} session worktrees`, `not read: ${message(e)}`, 'warn');
      return null;
    }
  };
  const seenAt = (pr: Pr): number | undefined => {
    const k = key(repo, pr.number);
    if (!hasLabel(pr, names.session) || pr.isCrossRepository) { poll.sessionSeen.delete(k); return undefined; }
    // A failed read holds a label whose worktree the watcher has seen, and leaves the others to the sessionHours rule.
    if (unread) return poll.sessionSeen.has(k) ? Date.now() : undefined;
    try {
      const all = (worktrees ??= worktreesOf(repo, path));
      const dir = all.find((w) => w.branch === pr.headRefName && MATCHABLE.test(w.dir))?.dir;
      if (dir === undefined) { poll.sessionSeen.delete(k); return undefined; }
      folders ??= cwds();
      if (!poll.sessionSeen.has(k) || folders.some((f) => owner(all, f) === dir)) poll.sessionSeen.set(k, Date.now());
      poll.seen.delete(`${repo} session worktrees`);
      return poll.sessionSeen.get(k);
    } catch (e) {
      unread = true;
      note(poll, `${repo} session worktrees`, `not read: ${message(e)}`, 'warn');
      return poll.sessionSeen.has(k) ? Date.now() : undefined;
    }
  };
  return { leadAt, seenAt };
}
