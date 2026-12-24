// What keeps a job's worktree from the built-in session providers' cleanup, and its salvage (docs/providers/session.md#cleanup):
// with --salvage <folder> cleanup saves that work to the folder, checks the copy byte for byte and only then removes the worktree.
import { closeSync, constants, copyFileSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { hookFreeGit } from '@cedarloom/shared/git';
import type { Kept } from '@cedarloom/contracts/session';

// The files of an unfinished rebase, merge, cherry-pick, revert or bisect: a worktree remove deletes them, an autostash with them. A
// squash merge writes no MERGE_HEAD, only its MERGE_AUTOSTASH.
const OPERATIONS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'MERGE_AUTOSTASH', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', 'BISECT_LOG'];

type Git = (...args: string[]) => string;

// A job's worktree and the git folder its start recorded (job.json gitDir). Cleanup's git runs through that folder as GIT_DIR and
// GIT_WORK_TREE, never through the worktree's .git file or a core.worktree, which a command in the worktree's dev container can rewrite.
export type Checkout = { worktree: string; gitDir: string };
const gitOf = ({ worktree, gitDir }: Checkout, env: Record<string, string> = {}) => hookFreeGit(worktree, undefined, undefined, { GIT_DIR: gitDir, GIT_WORK_TREE: worktree, ...env });

// The operations in progress in worktree, by OPERATIONS.
export function operations(worktree: string, git: Git): string[] {
  const paths = git('rev-parse', ...OPERATIONS.flatMap((name) => ['--git-path', name])).split('\n');
  return OPERATIONS.filter((_, i) => existsSync(resolve(worktree, paths[i] ?? '')));
}

// The tracked files marked assume-unchanged (a lowercase tag) or skip-worktree (S): git status and add -A see no edit of such a file,
// and a worktree remove deletes it.
export const hiddenFiles = (git: Git) => git('ls-files', '-v', '-z').split('\0').filter((entry) => /^[a-zS] /.test(entry)).length;

// The changed and untracked paths of worktree, one per path; a nested repository's ends in a slash.
const changes = (git: Git) => git('status', '--porcelain', '-z', '--untracked-files=all', '--no-renames').split('\0').filter(Boolean).map((entry) => entry.slice(3));

// How many of paths a filter rewrites on add, read in parts so that no argument list grows past the system's limit.
function filtered(git: Git, paths: string[]) {
  let count = 0;
  for (let i = 0; i < paths.length; i += 1000) {
    const part = paths.slice(i, i + 1000);
    // check-attr -z: path, attribute, value, each ended by a NUL.
    const attrs = git('check-attr', '-z', 'filter', '--', ...part).split('\0');
    count += part.filter((_, j) => !['unspecified', 'unset'].includes(attrs[j * 3 + 2] ?? 'unspecified')).length;
  }
  return count;
}

// Why salvage refuses worktree, or null, read without writing to it or its repository: an unfinished operation, a submodule or nested
// repository, a hidden edit (hiddenFiles), a changed file a filter rewrites on add, an origin without a default branch.
function refusal(worktree: string, git: Git): string | null {
  const unfinished = operations(worktree, git);
  if (unfinished.length) return `an unfinished git operation: ${unfinished.join(', ')}`;
  if (git('ls-files', '--stage', '-z').split('\0').some((entry) => entry.startsWith('160000 '))) return 'it holds a submodule';
  const paths = changes(git);
  if (paths.some((path) => path.endsWith('/'))) return 'it holds a nested repository';
  const hidden = hiddenFiles(git);
  if (hidden) return `${hidden} tracked files marked assume-unchanged or skip-worktree, whose edits git status hides`;
  const rewritten = filtered(git, paths);
  if (rewritten) return `a filter rewrites ${rewritten} changed files on add, so the copy would not hold them as they are`;
  try { git('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/HEAD'); } catch { return 'origin/HEAD is not set (git remote set-head origin --auto sets it)'; }
  return null;
}

// Whether the checkout is a clone of the job's own: its .git is the git folder itself, and no link to it, as one in a linked worktree could be.
const ownClone = ({ worktree, gitDir }: Checkout) => lstatSync(join(worktree, '.git'), { throwIfNoEntry: false })?.isDirectory() === true && real(gitDir) === real(join(worktree, '.git'));
// The refs besides HEAD, as "<object> <ref>", that go with a clone of the job's own and whose commits origin's default branch does not
// hold; none for a linked worktree, whose clone keeps them. origin's own branches are left out.
const ownRefs = (at: Checkout, git: Git) => (ownClone(at)
  ? git('for-each-ref', '--no-merged=refs/remotes/origin/HEAD', '--format=%(objectname) %(refname)').split('\n').filter((line) => line && !line.includes(' refs/remotes/origin/')) : []);

// Why cleanup keeps worktree, or null: an unfinished operation or, in a clone of the job's own, a stash or a linked worktree, which no
// salvage takes (salvageable false), uncommitted or untracked paths, or commits of HEAD, or in such a clone of any ref, that no origin branch holds, as
// this clone last saw origin. A folder that is gone holds nothing.
function held(at: Checkout): { reason: string; salvageable: boolean } | null {
  if (!existsSync(at.worktree)) return null;
  const git = gitOf(at);
  const unfinished = operations(at.worktree, git);
  if (unfinished.length) return { reason: `an unfinished git operation: ${unfinished.join(', ')}`, salvageable: false };
  const own = ownClone(at);
  if (own && existsSync(join(at.gitDir, 'worktrees')) && readdirSync(join(at.gitDir, 'worktrees')).length) return { reason: 'its own clone has linked worktrees, which a salvage does not save; remove them', salvageable: false };
  if (own && git('for-each-ref', 'refs/stash')) return { reason: 'a git stash in its own clone, which a salvage does not save; apply or drop it', salvageable: false };
  const changed = changes(git);
  if (changed.length) return { reason: `uncommitted changes in ${changed.length} paths`, salvageable: true };
  const unpushed = Number(git('rev-list', '--count', 'HEAD', ...(own ? ['--all'] : []), '--not', '--remotes=origin').trim());
  if (unpushed) return { reason: `${unpushed} commits that no origin branch holds`, salvageable: true };
  return null;
}

// HEAD and the tree of every file of worktree as git add -A sees it, in an index of its own in dir (a copy of the worktree's, for its
// stat cache): the worktree's index stays as it is.
function snapshot(at: Checkout, dir: string) {
  const index = join(dir, 'index');
  const own = resolve(at.worktree, gitOf(at)('rev-parse', '--git-path', 'index').trim());
  const git = gitOf(at, { GIT_INDEX_FILE: index });
  // A worktree without an index yet starts from HEAD.
  try { copyFileSync(own, index); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; git('read-tree', 'HEAD'); }
  git('add', '-A');
  return { git, head: git('rev-parse', 'HEAD').trim(), tree: git('write-tree').trim() };
}

// The state of worktree that salvage saved, to compare right before the removal: an edit in between keeps the worktree.
function state(at: Checkout): string {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-salvage-'));
  try { const { git, head, tree } = snapshot(at, dir); return [`${head} ${tree}`, ...ownRefs(at, git)].join('\n'); } finally { rmSync(dir, { recursive: true, force: true }); }
}

// The clone and branch of a job's worktree, which README.txt names.
export type Origin = { repo: string; branch: string };

const restore = (job: string, from: Origin, head: string, bundle: boolean, diff: boolean, refs: string[]) => `The work of CedarLoom job ${job}, branch ${from.branch} of the clone ${from.repo}, saved before its worktree was removed, at HEAD ${head}.
Restore it in that clone or another checkout of the same repository:
${bundle ? `  git fetch <this folder>/commits.bundle HEAD && git checkout --detach FETCH_HEAD\n` : `  git checkout --detach ${head}\n`}${diff ? '  git apply --binary --whitespace=nowarn <this folder>/changes.diff\n' : ''}${refs.length ? `The other branches and tags of its own clone, each below refs/salvage/:
  git fetch --no-tags <this folder>/refs.bundle 'refs/*:refs/salvage/*'\n` : ''}`;

// Saves the work of worktree to folder, absolute and outside the worktree: commits.bundle, the commits from origin's default branch
// (origin/HEAD) to HEAD, which keeps merge commits; refs.bundle, the same for the other refs of a clone of its own (ownRefs); changes.diff, every changed and untracked file against HEAD, binary ones too;
// README.txt, how to restore them; state.txt, the state it saved (state()). It refuses, saving nothing, what refusal() names and a copy
// that does not give back the same tree. It writes into a folder beside folder and renames it at the end. A folder there already, or a
// folder-<n>, that holds this state is the salvage of an earlier cleanup whose removal did not follow, and it stays; one that holds
// another state is never overwritten: the work goes to the first free folder-<n>. Returns the folder and the state.
export function salvage(at: Checkout, folder: string, job: string, from: Origin): { folder: string; state: string } {
  const { worktree } = at;
  if (!isAbsolute(folder) || resolve(folder) === resolve(worktree) || resolve(folder).startsWith(resolve(worktree) + sep)) throw new Error(`--salvage takes an absolute folder outside the worktree: ${folder}`);
  const git = gitOf(at);
  const refused = refusal(worktree, git);
  if (refused) throw new Error(`not salvaged: ${refused}`);
  mkdirSync(dirname(folder), { recursive: true, mode: 0o700 });
  const tmp = `${folder}.tmp-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { mode: 0o700 });
  try {
    const { git: indexed, head, tree } = snapshot(at, tmp);
    const refs = ownRefs(at, git);
    const saved = [`${head} ${tree}`, ...refs].join('\n');
    for (let n = 2, first = folder; existsSync(folder); folder = `${first}-${n++}`) {
      let before = '';
      try { before = readFileSync(join(folder, 'state.txt'), 'utf8'); } catch { /* a folder without state.txt holds another state */ }
      if (before === saved) { rmSync(tmp, { recursive: true, force: true }); return { folder, state: saved }; }
    }
    // A nested repository or filtered file made since refusal() read the worktree.
    if (indexed('ls-files', '--stage', '-z').split('\0').some((entry) => entry.startsWith('160000 '))) throw new Error('not salvaged: it holds a nested repository or submodule');
    const paths = indexed('diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD').split('\0').filter(Boolean);
    if (filtered(git, paths)) throw new Error('not salvaged: a filter rewrites changed files on add, so the copy would not hold them as they are');
    let bundle = false;
    try { git('merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/HEAD'); } catch {
      const file = join(tmp, 'commits.bundle');
      git('bundle', 'create', file, 'HEAD', '--not', 'refs/remotes/origin/HEAD');
      git('bundle', 'verify', file);
      if (!git('bundle', 'list-heads', file).split('\n').includes(`${head} HEAD`)) throw new Error('not salvaged: the bundle does not name HEAD');
      bundle = true;
    }
    if (refs.length) {
      const file = join(tmp, 'refs.bundle');
      git('bundle', 'create', file, ...refs.map((line) => line.slice(line.indexOf(' ') + 1)), '--not', 'refs/remotes/origin/HEAD');
      git('bundle', 'verify', file);
      const heads = git('bundle', 'list-heads', file).split('\n');
      const lost = refs.filter((line) => !heads.includes(line));
      if (lost.length) throw new Error(`not salvaged: the bundle does not name ${lost.length} branches or tags`);
    }
    const diff = paths.length > 0;
    if (diff) {
      // --output writes the bytes as git makes them: no Node string, whatever their encoding, and no size limit.
      indexed('diff', '--cached', '--binary', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', `--output=${join(tmp, 'changes.diff')}`, 'HEAD');
      const check = join(tmp, 'check');
      const apply = gitOf(at, { GIT_INDEX_FILE: check });
      apply('read-tree', 'HEAD');
      apply('apply', '--cached', '--binary', '--whitespace=nowarn', join(tmp, 'changes.diff'));
      if (apply('write-tree').trim() !== tree) throw new Error('not salvaged: changes.diff does not give back the files as they are');
      rmSync(check);
    }
    rmSync(join(tmp, 'index'));
    writeFileSync(join(tmp, 'README.txt'), restore(job, from, head, bundle, diff, refs), { mode: 0o600 });
    writeFileSync(join(tmp, 'state.txt'), saved, { mode: 0o600 });
    renameSync(tmp, folder);
    return { folder, state: saved };
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}

// The cleanup command's mode after its job id: none, --dry-run, or --salvage <folder>.
export type Mode = { dryRun?: true; salvage?: string };
export function cleanupMode(args: string[]): Mode {
  const usage = new Error('usage: cleanup <job> [--dry-run | --salvage <absolute folder>]');
  let values;
  try { ({ values } = parseArgs({ args, options: { 'dry-run': { type: 'boolean' }, salvage: { type: 'string' } } })); } catch { throw usage; }
  if (values['dry-run'] && values.salvage !== undefined) throw usage;
  if (values['dry-run']) return { dryRun: true };
  if (values.salvage === '') throw usage;
  return values.salvage === undefined ? {} : { salvage: values.salvage };
}

// The cleanup of a job's worktree that held() and mode decide, before the provider removes it: a refusal, a dry run's answer, or go,
// salvaged (salvage()) when it holds work. A dry run with work runs only the checks of the salvage that write nothing. A go has
// proved the worktree clean, or its work saved, through the recorded git folder, so the provider removes it with --force: git's own
// clean check would run git status through the worktree's .git file.
// A worktree without a known git folder (job.json's gitDir, else gitFolder of worktree.mts) is kept: no git call may fall back to the
// worktree's own .git file. So is a worktree whose .git is a folder other than its git folder, a repository made in it, which no check
// here reads. Before a go, a linked worktree's .git file points at its git folder again (repoint), as git worktree remove refuses one
// that does not point back.
// check: only answers out where the folder stays, from git alone, changing nothing.
export function decide(id: string, job: Origin & Checkout, mode: Mode, check = false): { out: Kept } | { salvaged?: string } {
  const keep = (reason: string) => ({ out: { job: id, removed: false as const, reason, ...(mode.dryRun ? { dryRun: true as const } : {}) } });
  if (existsSync(job.worktree)) {
    if (typeof job.gitDir !== 'string' || !isAbsolute(job.gitDir)) return keep(`its job.json names no git folder (gitDir), and ${job.repo} has no worktree at ${job.worktree}; remove that folder by hand`);
    if (lstatSync(join(job.worktree, '.git'), { throwIfNoEntry: false })?.isDirectory() && real(join(job.worktree, '.git')) !== real(job.gitDir)) return keep('its .git is a repository of its own, not the git folder its start recorded');
  }
  const kept = held(job);
  if (check) return kept && (!mode.salvage || !kept.salvageable) ? keep(kept.reason) : {};
  if (mode.dryRun) {
    if (!kept) return { out: { job: id, removed: false, dryRun: true, wouldRemove: true } };
    const refused = kept.salvageable ? refusal(job.worktree, gitOf(job)) : kept.reason;
    return { out: { job: id, removed: false, dryRun: true, reason: kept.reason, salvage: refused ? `not salvaged: ${refused}` : true } };
  }
  if (!kept) return repoint(job, {});
  if (!mode.salvage || !kept.salvageable) return { out: { job: id, removed: false, reason: kept.reason } };
  const saved = salvage(job, mode.salvage, id, job);
  if (state(job) !== saved.state) return { out: { job: id, removed: false, reason: `it changed during its salvage, kept; the salvage is in ${saved.folder}` } };
  return repoint(job, { salvaged: saved.folder });
}
const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };

// Writes the .git file git makes for a linked worktree, pointing at gitDir, in place of whatever is at worktree/.git. unlink takes a
// file or a link, never what a link names; a .git folder, which decide() let through only as a clone's own git folder, refuses it
// (EISDIR, or EPERM on macOS) and stays. A worktree that is gone has no .git to write.
function repoint<T>({ worktree, gitDir }: Checkout, go: T): T {
  const file = join(worktree, '.git'), text = `gitdir: ${gitDir}\n`;
  if (readSmall(file) === text) return go;
  try { unlinkSync(file); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EISDIR' || code === 'EPERM') return go;
    if (code !== 'ENOENT') throw e;
  }
  try { writeFileSync(file, text, { flag: 'wx' }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || existsSync(worktree)) throw e; }
  return go;
}
// A small file a worker or its container can write: a link or a FIFO in its place is not followed or waited on. null when there is
// no regular file.
export function readSmall(path: string): string | null {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); } catch { return null; }
  try { return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : null; } finally { closeSync(fd); }
}
