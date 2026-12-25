// Safe git and executable lookup helpers shared by skill scripts.
// Zero external dependencies; follows strict child-process hygiene (absolute binary paths, no shell,
// GIT_* hook variable filtering, core.fsmonitor=false, windowsHide, timeout and SIGKILL).
import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// Find an executable regular file in absolute directories of PATH. Never searches relative PATH entries
// or the current working directory. Where the system starts programs by extension it lists them in PATHEXT, and a file
// without one, such as the shell script npm puts beside a .cmd file, is no program.
export function executable(name: string, pathEnv: string | undefined = process.env['PATH']): string | undefined {
  if (!name || name.includes('/') || name.includes('\\')) return undefined;
  const extensions = process.env['PATHEXT']?.split(delimiter).filter(Boolean) ?? [''];
  for (const folder of (pathEnv ?? '').split(delimiter)) {
    if (!folder || !isAbsolute(folder)) continue;
    for (const extension of extensions) {
      const file = join(folder, `${name}${extension}`);
      try {
        if (!statSync(file).isFile()) continue;
        accessSync(file, constants.X_OK);
        return file;
      } catch {
        // Missing or not executable; keep searching.
      }
    }
  }
  return undefined;
}

// Opens `path` for reading or appending without following a link at its last part, and without waiting on a FIFO; a link
// fails with ELOOP. The checks before and after opening cover a system without O_NOFOLLOW: the first keeps O_CREAT from
// making the file a link names, the second finds a link put there since.
export function openNoFollow(path: string, flags: number, mode?: number): number {
  const refuseLink = () => {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw Object.assign(new Error(`ELOOP: ${path} is a link`), { code: 'ELOOP' });
  };
  refuseLink();
  const fd = openSync(path, flags | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), mode);
  try {
    refuseLink();
  } catch (e) {
    closeSync(fd);
    throw e;
  }
  return fd;
}

// System git binary from fixed absolute locations, avoiding PATH shadowing. On macOS, CommandLineTools
// and Xcode come before /usr/bin/git, which is an xcrun shim that can fail inside sandboxes.
const SYSTEM_GIT_PATHS = [
  '/Library/Developer/CommandLineTools/usr/bin/git',
  '/Applications/Xcode.app/Contents/Developer/usr/bin/git',
  '/usr/bin/git',
  '/usr/local/bin/git',
  '/opt/homebrew/bin/git',
  join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe'),
  join(process.env['LOCALAPPDATA'] ?? '', 'Programs', 'Git', 'cmd', 'git.exe'),
];

// Only a path that is complete on this system counts: another system's path would name a file in the current folder or drive.
export const GIT: string | undefined = SYSTEM_GIT_PATHS.find((p) => resolve(p) === p && Boolean(statSync(p, { throwIfNoEntry: false })?.isFile()));

// Variables set by git hooks or `git rebase --exec` that redirect git to another repo or index.
// When any repo variable is present, GIT_CONFIG_* variables from that hook are dropped too.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/i;

export function gitEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string | undefined> {
  const fromHook = Object.keys(env).some((k) => REPO_VARS.test(k));
  const filtered: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) {
    if (REPO_VARS.test(k)) continue;
    if (fromHook && CONFIG_VARS.test(k)) continue;
    filtered[k] = v;
  }
  filtered['GIT_TERMINAL_PROMPT'] = '0';
  return filtered;
}

// Disable repository-configured fsmonitor daemons; kill hung git calls with SIGKILL after timeout.
export const NO_FSMONITOR = ['-c', 'core.fsmonitor=false'] as const;

interface GitOptions {
  readonly env: Record<string, string | undefined>;
  readonly windowsHide: true;
  readonly timeout: number;
  readonly killSignal: 'SIGKILL';
}

export function gitOptions(env: NodeJS.ProcessEnv = process.env, timeout = 60_000): GitOptions {
  return { env: gitEnv(env), windowsHide: true, timeout, killSignal: 'SIGKILL' };
}

export function gitArgs(root: string, args: readonly string[], gitBin: string | null | undefined = GIT): readonly [string, string[]] {
  if (!gitBin) throw new Error('git is not in the macOS developer tools, /usr/bin, /usr/local/bin, /opt/homebrew/bin, Program Files or the Programs folder of %LOCALAPPDATA%');
  return [gitBin, [...NO_FSMONITOR, '-C', root, ...args]];
}

// Whether `dir` or an ancestor directory contains a `.git` file or directory.
export function gitAtOrAbove(dir: string): boolean {
  let current = resolve(dir);
  for (;;) {
    if (lstatSync(join(current, '.git'), { throwIfNoEntry: false }) !== undefined) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

// First file tracked by git at an ancestor of `base` or at/under `base` (a relative POSIX path), or undefined.
// Matches case-insensitively and by both written and on-disk names for case-insensitive file systems.
export function trackedAt(root: string, base: string, gitBin: string | null | undefined = GIT): string | undefined {
  const [bin, prefixArgs] = gitArgs(root, [], gitBin);
  const real = realpathSync.native(root);
  const names = (rel: string): string[] => {
    try {
      return [rel, relative(real, realpathSync.native(join(root, rel))).split(sep).join('/')];
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      if (code === 'ENOENT' || code === 'ENOTDIR') return [rel];
      throw e;
    }
  };
  const parts = base.split('/').filter(Boolean);
  if (!parts.length) return undefined;
  const above = parts.slice(0, -1).flatMap((_, i) => names(parts.slice(0, i + 1).join('/'))).map((p) => p.toLowerCase());
  const bases = names(parts.join('/')).map((p) => p.toLowerCase());
  // --no-literal-pathspecs prevents GIT_LITERAL_PATHSPECS from rejecting --icase-pathspecs.
  const tracked = execFileSync(
    bin,
    [...prefixArgs, '--no-literal-pathspecs', '--icase-pathspecs', 'ls-files', '-z', '--', ...new Set([...above, ...bases])],
    { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 },
  ).split('\0');
  return tracked.find((p) => {
    if (!p) return false;
    const lower = p.toLowerCase();
    return above.includes(lower) || bases.some((b) => lower === b || lower.startsWith(`${b}/`));
  });
}

function walkTree(root: string, dir = ''): string[] {
  const full = dir ? join(root, dir) : root;
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.git' || entry.name === 'node_modules') return [];
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walkTree(root, rel) : [rel];
  });
}

// Tracked and untracked non-ignored files in `root`. Falls back to walking the directory outside a git
// repository or when git is unavailable; throws on real git failures inside a repository.
export function repoFiles(root: string, gitBin: string | null | undefined = GIT): string[] {
  if (!gitBin) return walkTree(root);
  const r = spawnSync(gitBin, [...NO_FSMONITOR, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    ...gitOptions(),
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status === 0) return r.stdout.split('\0').filter(Boolean);
  if (r.status === 128 && !gitAtOrAbove(root)) return walkTree(root);
  throw new Error(`git ls-files failed in ${root}: ${r.error?.message ?? r.stderr.trim().split('\n')[0] ?? `exit ${String(r.status ?? r.signal)}`}`);
}

// Whether git ignores `path` in `root`. Returns false outside a git repository or without git.
export function isIgnored(root: string, path: string, gitBin: string | null | undefined = GIT): boolean {
  if (!gitBin) return false;
  const r = spawnSync(gitBin, [...NO_FSMONITOR, 'check-ignore', '-q', '--', path], {
    ...gitOptions(),
    cwd: root,
    stdio: 'ignore',
  });
  return r.status === 0;
}
