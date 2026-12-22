// The worktrees of a clone and the sessions that work in them.
import { realpathSync } from 'node:fs';
import { hookFreeGit } from '@cedarloom/shared/git';
import { cloneOf } from '../common.mts';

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
