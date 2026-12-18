// Runtime writeAccess of a flow step (docs/decisions/0013-flow-templates-and-run-journal.md): a read-only step may leave its worktree only
// as it found it. snapshotWorktree records the worktree's state before the step, through hookFreeGit; verifyWriteAccess compares the
// state after a read-only step with it and throws FlowAccessError naming what changed, or when git fails.
//
// A snapshot holds HEAD's commit and the ref it is on, the staged blobs (git diff --cached --raw), and each path whose working-tree copy
// differs from the index or is untracked and not ignored, by the hash of its bytes, its mode or its link target. Ignored files, such
// as .cedarloom/verdicts.jsonl, which .git/info/exclude holds, are the step's scratch space. The bytes are read here, not from git's
// diff output, which hookFreeGit gives as UTF-8 text: two different edits of a file that is not UTF-8 would read the same there.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readlinkSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { FlowAccessError, type WriteAccess } from '../core/flow.mts';
import { hookFreeGit } from '../core/git.mts';

export type WorktreeSnapshot = { head: string; ref: string; staged: string; paths: Record<string, string> };

// What a path holds now: its file's bytes and mode, its link's target, or nothing.
function pathState(worktree: string, path: string): string {
  const file = join(worktree, path);
  let st;
  try { st = lstatSync(file); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw e;
  }
  if (st.isSymbolicLink()) return `link ${readlinkSync(file)}`;
  if (st.isFile()) return `file ${st.mode.toString(8)} ${fileHash(file)}`;
  return `other ${st.mode.toString(8)}`;
}

// The SHA-256 of a file's bytes, read in chunks, opened without following a link or waiting for a writer.
function fileHash(file: string): string {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  try {
    if (!fstatSync(fd).isFile()) return 'replaced';
    const hash = createHash('sha256');
    const buf = Buffer.alloc(1 << 20);
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n));
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

const split = (out: string) => out.split('\0').filter(Boolean);

export function snapshotWorktree(worktree: string): WorktreeSnapshot {
  const git = hookFreeGit(worktree);
  const head = git('rev-parse', '--verify', 'HEAD').trim();
  const ref = git('rev-parse', '--symbolic-full-name', 'HEAD').trim();
  const staged = git('diff', '--cached', '--raw', '-z', '--no-abbrev', '--no-renames', '--no-ext-diff', 'HEAD');
  const changed = split(git('diff', '--name-only', '-z', '--no-renames', '--no-ext-diff'));
  const untracked = split(git('status', '--porcelain=v1', '-z', '-uall', '--no-renames')).filter((e) => e.startsWith('?? ')).map((e) => e.slice(3));
  return { head, ref, staged, paths: Object.fromEntries([...changed, ...untracked].sort().map((p) => [p, pathState(worktree, p)])) };
}

// What differs between two snapshots, each item a line.
function differences(before: WorktreeSnapshot, after: WorktreeSnapshot): string[] {
  const found: string[] = [];
  if (after.head !== before.head) found.push(`HEAD moved from ${before.head} to ${after.head}`);
  if (after.ref !== before.ref) found.push(`HEAD moved from ${before.ref} to ${after.ref}`);
  if (after.staged !== before.staged) found.push('the staged changes changed');
  for (const path of [...new Set([...Object.keys(before.paths), ...Object.keys(after.paths)])].sort()) {
    if (before.paths[path] !== after.paths[path]) found.push(`${path} changed`);
  }
  return found;
}

// Throws FlowAccessError when a read-only step left the worktree other than before had it, or its state cannot be read; a workspace
// step may change it.
export function verifyWriteAccess(worktree: string, writeAccess: WriteAccess, before: WorktreeSnapshot): void {
  if (writeAccess !== 'read-only') return;
  let after: WorktreeSnapshot;
  try { after = snapshotWorktree(worktree); } catch (e) {
    throw new FlowAccessError(`read-only step: the worktree ${worktree} cannot be read, so it counts as changed: ${(e as Error).message.split('\n')[0]}`);
  }
  const found = differences(before, after);
  if (found.length) throw new FlowAccessError(`read-only step changed the worktree ${worktree}: ${found.join('; ')}`);
}
