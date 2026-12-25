// Keeps a skill's local folder out of git: refuses symlinks and tracked files, ensures info/exclude ignores it,
// and creates the folder with owner-only permissions.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { GIT, gitArgs, gitOptions, openNoFollow, trackedAt } from './git.mts';

export class Refused extends Error {}

interface LocalFolderOptions {
  readonly paths?: readonly string[] | undefined;
  readonly gitBin?: string | null | undefined;
}

interface LocalFolderResult {
  readonly dir: string;
  readonly excluded: boolean;
}

function baseParts(base: string): string[] {
  if (!base || base.startsWith('/') || base.endsWith('/') || base.includes('\\')) {
    throw new Error(`invalid local folder path: ${base}`);
  }
  const parts = base.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) {
    throw new Error(`invalid local folder path: ${base}`);
  }
  return parts;
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

function listDir(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

function refusePathLinks(root: string, base: string): void {
  const parts = baseParts(base);
  for (let i = 1; i <= parts.length; i++) {
    const rel = parts.slice(0, i).join('/');
    if (isLink(join(root, rel))) throw new Refused(`${rel} is a link`);
  }
}

function git(root: string, args: readonly string[], gitBin: string | null | undefined): string {
  return execFileSync(...gitArgs(root, args, gitBin), {
    ...gitOptions(),
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

// Check all target paths in one call; --no-literal-pathspecs keeps working under GIT_LITERAL_PATHSPECS=1,
// and --stdin -z avoids quoting or newline splitting differences across platforms.
function allIgnored(root: string, paths: readonly string[], gitBin: string | null | undefined): boolean {
  const unique = [...new Set(paths)];
  if (!unique.length) return false;
  if (unique.some((p) => !p || p.includes('\0'))) throw new Error('invalid ignore check path');
  const check = spawnSync(
    ...gitArgs(root, ['--no-literal-pathspecs', 'check-ignore', '--stdin', '-z'], gitBin),
    { ...gitOptions(), input: `${unique.join('\0')}\0`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
  );
  if (check.status !== 0 && check.status !== 1) {
    const detail = check.error?.message ?? (check.stderr.trim() || `exit ${String(check.status ?? check.signal)}`);
    throw new Error(`git check-ignore failed: ${detail}`);
  }
  return check.stdout.split('\0').filter(Boolean).length === unique.length;
}

// Refuse a symlink on the folder's path or directly inside it, or any tracked file at or above it.
export function refuseSharedFolder(root: string, base: string, gitBin: string | null | undefined = GIT): void {
  refusePathLinks(root, base);
  const dir = join(root, base);
  for (const name of listDir(dir)) {
    if (isLink(join(dir, name))) throw new Refused(`${base}/${name} is a link`);
  }
  const hit = trackedAt(root, base, gitBin);
  if (hit) throw new Refused(`${hit} is tracked`);
}

// Add `${base}/` to git's info/exclude unless git already ignores every target path; returns whether the line was added.
export function excludeLocalFolder(
  root: string,
  base: string,
  paths: readonly string[] = [base],
  gitBin: string | null | undefined = GIT,
): boolean {
  baseParts(base);
  const targets = paths.length ? paths : [base];
  if (allIgnored(root, targets, gitBin)) return false;
  // --git-path answers relative to the repository root, or absolute in a linked worktree.
  const exclude = resolve(root, git(root, ['rev-parse', '--git-path', 'info/exclude'], gitBin));
  mkdirSync(dirname(exclude), { recursive: true });
  // One descriptor for the type check, read and append: no path race, no symlink follow and no wait on a FIFO.
  const fd = openNoFollow(exclude, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT, 0o644);
  let added = false;
  try {
    if (!fstatSync(fd).isFile()) throw new Refused(`${exclude} is no regular file`);
    const text = readFileSync(fd, 'utf8');
    added = !text.split(/\r?\n/).includes(`${base}/`);
    if (added) appendFileSync(fd, `${text && !text.endsWith('\n') ? '\n' : ''}${base}/\n`);
  } finally {
    closeSync(fd);
  }
  // A negation in .gitignore outranks info/exclude.
  if (!allIgnored(root, targets, gitBin)) {
    throw new Refused(`git does not ignore ${base}/ even with the line in info/exclude: a .gitignore rule keeps it`);
  }
  return added;
}

// Prepare a local-only folder: refuse symlinks and tracked files, ensure info/exclude covers it, and create it with mode 0o700.
// Without `paths`, git is checked on the folder itself after creation (a `dir/` rule does not match a missing path);
// with `paths`, git is checked on those paths before creation so a negating .gitignore rule creates nothing.
export function prepareLocalFolder(root: string, base: string, options: LocalFolderOptions = {}): LocalFolderResult {
  const { paths, gitBin = GIT } = options;
  refuseSharedFolder(root, base, gitBin);
  const dir = join(root, base);
  if (!paths?.length) {
    // mode applies to a new folder only; no chmod of an existing one, since a swapped parent link would redirect it.
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    refusePathLinks(root, base);
    const excluded = excludeLocalFolder(root, base, [base], gitBin);
    return { dir, excluded };
  }
  const excluded = excludeLocalFolder(root, base, paths, gitBin);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  refusePathLinks(root, base);
  return { dir, excluded };
}
