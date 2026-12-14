// What keeps a job's worktree from the built-in session providers' cleanup, and its salvage (docs/providers/session.md#cleanup):
// with --salvage <folder> cleanup saves that work to the folder, checks the copy byte for byte and only then removes the worktree.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { hookFreeGit } from '../../core/git.mts';

// The files of an unfinished rebase, merge, cherry-pick, revert or bisect: a worktree remove deletes them, an autostash with them. A
// squash merge writes no MERGE_HEAD, only its MERGE_AUTOSTASH.
export const OPERATIONS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'MERGE_AUTOSTASH', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', 'BISECT_LOG'];

type Git = (...args: string[]) => string;

// The operations in progress in worktree, by OPERATIONS.
export function operations(worktree: string, git: Git): string[] {
  const paths = git('rev-parse', ...OPERATIONS.flatMap((name) => ['--git-path', name])).split('\n');
  return OPERATIONS.filter((_, i) => existsSync(resolve(worktree, paths[i] ?? '')));
}

// The changed and untracked paths of worktree, one per path; a nested repository's ends in a slash.
const changes = (git: Git) => git('status', '--porcelain', '-z', '--untracked-files=all', '--no-renames').split('\0').filter(Boolean).map((entry) => entry.slice(3));

// Why cleanup keeps worktree, or null: an unfinished operation, which no salvage takes (salvageable false), uncommitted or untracked
// paths, or commits that no origin branch holds, as this clone last saw origin. A folder that is gone holds nothing.
export function held(worktree: string): { reason: string; salvageable: boolean } | null {
  if (!existsSync(worktree)) return null;
  const git = hookFreeGit(worktree);
  const unfinished = operations(worktree, git);
  if (unfinished.length) return { reason: `an unfinished git operation: ${unfinished.join(', ')}`, salvageable: false };
  const changed = changes(git);
  if (changed.length) return { reason: `uncommitted changes in ${changed.length} paths`, salvageable: true };
  const unpushed = Number(git('rev-list', '--count', 'HEAD', '--not', '--remotes=origin').trim());
  if (unpushed) return { reason: `${unpushed} commits that no origin branch holds`, salvageable: true };
  return null;
}

// HEAD and the tree of every file of worktree as git add -A sees it, in an index of its own in dir (a copy of the worktree's, for its
// stat cache): the worktree's index stays as it is.
function snapshot(worktree: string, dir: string) {
  const index = join(dir, 'index');
  const own = resolve(worktree, hookFreeGit(worktree)('rev-parse', '--git-path', 'index').trim());
  const git = hookFreeGit(worktree, undefined, undefined, { GIT_INDEX_FILE: index });
  if (existsSync(own)) copyFileSync(own, index);
  else git('read-tree', 'HEAD');
  git('add', '-A');
  return { git, head: git('rev-parse', 'HEAD').trim(), tree: git('write-tree').trim() };
}

// The state of worktree that salvage saved, to compare right before the removal: an edit in between keeps the worktree.
export function state(worktree: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-salvage-'));
  try { const { head, tree } = snapshot(worktree, dir); return `${head} ${tree}`; } finally { rmSync(dir, { recursive: true, force: true }); }
}

const restore = (job: string, head: string, bundle: boolean, diff: boolean) => `The work of CedarLoom job ${job}, saved before its worktree was removed, at HEAD ${head}.
Restore it in a checkout of the same repository:
${bundle ? `  git fetch <this folder>/commits.bundle HEAD && git checkout --detach FETCH_HEAD\n` : `  git checkout --detach ${head}\n`}${diff ? '  git apply --binary --whitespace=nowarn <this folder>/changes.diff\n' : ''}`;

// Saves the work of worktree to folder, absolute, outside the worktree, not there yet: commits.bundle, the commits from origin's default
// branch (origin/HEAD) to HEAD, which keeps merge commits; changes.diff, every changed and untracked file against HEAD, binary ones
// too; README.txt, how to restore them. It refuses, saving nothing, an unfinished operation, a nested repository or submodule, a file
// marked assume-unchanged or skip-worktree, a file a filter rewrites on add, an origin without a default branch, and a copy that does not give back the same tree. It writes into a
// folder beside folder and renames it at the end. Returns the state it saved (state()).
export function salvage(worktree: string, folder: string, job: string): string {
  if (!isAbsolute(folder) || resolve(folder) === resolve(worktree) || resolve(folder).startsWith(resolve(worktree) + sep)) throw new Error(`--salvage takes an absolute folder outside the worktree: ${folder}`);
  if (existsSync(folder)) throw new Error(`${folder} exists: a salvage is never overwritten`);
  const git = hookFreeGit(worktree);
  const unfinished = operations(worktree, git);
  if (unfinished.length) throw new Error(`not salvaged: an unfinished git operation: ${unfinished.join(', ')}`);
  if (changes(git).some((path) => path.endsWith('/'))) throw new Error('not salvaged: it holds a nested repository');
  // A lowercase tag is assume-unchanged, S skip-worktree: add -A does not see an edit of such a file, so the copy would miss it.
  const hidden = git('ls-files', '-v', '-z').split('\0').filter((entry) => /^[a-zS] /.test(entry)).length;
  if (hidden) throw new Error(`not salvaged: ${hidden} tracked files marked assume-unchanged or skip-worktree, whose edits git status hides`);
  try { git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/HEAD'); } catch { throw new Error('not salvaged: origin/HEAD is not set (git remote set-head origin --auto sets it)'); }
  mkdirSync(dirname(folder), { recursive: true, mode: 0o700 });
  const tmp = `${folder}.tmp-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { mode: 0o700 });
  try {
    const { git: indexed, head, tree } = snapshot(worktree, tmp);
    if (indexed('ls-files', '--stage', '-z').split('\0').some((entry) => entry.startsWith('160000 '))) throw new Error('not salvaged: it holds a nested repository or submodule');
    const paths = indexed('diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD').split('\0').filter(Boolean);
    // check-attr -z: path, attribute, value, each ended by a NUL.
    const attrs = paths.length ? git('check-attr', '-z', 'filter', '--', ...paths).split('\0') : [];
    const filtered = paths.filter((_, i) => !['unspecified', 'unset'].includes(attrs[i * 3 + 2] ?? 'unspecified'));
    if (filtered.length) throw new Error(`not salvaged: a filter rewrites ${filtered.length} changed files on add, so the copy would not hold them as they are`);
    let bundle = false;
    try { git('merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/HEAD'); } catch {
      const file = join(tmp, 'commits.bundle');
      git('bundle', 'create', file, 'HEAD', '--not', 'refs/remotes/origin/HEAD');
      git('bundle', 'verify', file);
      if (!git('bundle', 'list-heads', file).split('\n').includes(`${head} HEAD`)) throw new Error('not salvaged: the bundle does not name HEAD');
      bundle = true;
    }
    const diff = paths.length > 0;
    if (diff) {
      // --output writes the bytes as git makes them: no Node string, whatever their encoding, and no size limit.
      indexed('diff', '--cached', '--binary', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', `--output=${join(tmp, 'changes.diff')}`, 'HEAD');
      const check = join(tmp, 'check');
      const apply = hookFreeGit(worktree, undefined, undefined, { GIT_INDEX_FILE: check });
      apply('read-tree', 'HEAD');
      apply('apply', '--cached', '--binary', '--whitespace=nowarn', join(tmp, 'changes.diff'));
      if (apply('write-tree').trim() !== tree) throw new Error('not salvaged: changes.diff does not give back the files as they are');
      rmSync(check);
    }
    rmSync(join(tmp, 'index'));
    writeFileSync(join(tmp, 'README.txt'), restore(job, head, bundle, diff), { mode: 0o600 });
    renameSync(tmp, folder);
    return `${head} ${tree}`;
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}

// The cleanup command's mode after its job id: none, --dry-run, or --salvage <folder>.
export type Mode = { dryRun?: true; salvage?: string };
export function cleanupMode(args: string[]): Mode {
  if (!args.length) return {};
  if (args.length === 1 && args[0] === '--dry-run') return { dryRun: true };
  if (args.length === 2 && args[0] === '--salvage' && args[1]) return { salvage: args[1] };
  throw new Error('usage: cleanup <job> [--dry-run | --salvage <absolute folder>]');
}

// The cleanup of a job's worktree that held() and mode decide, before the provider removes it: a refusal, a dry run's answer, or go,
// forced and salvaged into mode.salvage when it holds work. A dry run with work tries the salvage into a temporary folder.
// A cleanup that removes nothing: its reason, or for a dry run whether it would remove the worktree, and whether a salvage would take it.
export type Kept = { job: string; removed: false; reason?: string; dryRun?: true; wouldRemove?: true; salvage?: true | string };
export function decide(id: string, worktree: string, mode: Mode): { out: Kept } | { force: boolean; salvaged?: string } {
  const kept = held(worktree);
  if (mode.dryRun) {
    if (!kept) return { out: { job: id, removed: false, dryRun: true, wouldRemove: true } };
    let answer: true | string = kept.salvageable ? true : 'not salvaged: an unfinished git operation';
    if (kept.salvageable) {
      const dir = mkdtempSync(join(tmpdir(), 'cedarloom-salvage-'));
      try { salvage(worktree, join(dir, id), id); } catch (e) { answer = String((e as Error).message).split('\n')[0] ?? ''; } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    return { out: { job: id, removed: false, dryRun: true, reason: kept.reason, salvage: answer } };
  }
  if (!kept) return { force: false };
  if (!mode.salvage || !kept.salvageable) return { out: { job: id, removed: false, reason: kept.reason } };
  const saved = salvage(worktree, mode.salvage, id);
  if (state(worktree) !== saved) return { out: { job: id, removed: false, reason: `it changed during its salvage, kept; the salvage is in ${mode.salvage}` } };
  return { force: true, salvaged: mode.salvage };
}
