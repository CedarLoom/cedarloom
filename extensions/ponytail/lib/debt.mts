import { execFileSync } from 'node:child_process';

// The comment marker of a deferred shortcut, as the ponytail-debt skill greps it.
const MARKER = '(#|//|/[*]) ?(shortcut|ponytail):';
const TEXT_LIMIT = 160;
// The commit a ledger reads: the default branch as the last fetch left it, else the checkout.
const REFS = ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master', 'HEAD'] as const;

export interface DebtEntry {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  /** When the line was last changed, in seconds since the epoch, as git blame reads it. */
  readonly time: number;
}

/** A clone's shortcut ledger at one commit: every marker, the oldest first. */
export interface Debt {
  readonly commit: string;
  readonly entries: readonly DebtEntry[];
}

// git in clone. It reads committed trees only, never the working tree, so no clean or smudge filter runs, and blame takes
// --no-textconv: a repository's config names no program this runs. No fsmonitor, and no colour, which a user's config may force.
// It is ended once left, the milliseconds left to read, runs out.
function git(clone: string, args: readonly string[], left: () => number = () => Infinity): string {
  const ms = left();
  return execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'color.ui=never', '-C', clone, ...args], {
    encoding: 'utf8',
    timeout: Number.isFinite(ms) ? Math.max(1, ms) : undefined,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const exitsOne = (error: unknown) => error !== null && typeof error === 'object' && 'status' in error && error.status === 1;

// git in one clone, given its arguments.
type Git = (args: readonly string[]) => string;

// The commit of the first of REFS the clone has; a clone without a commit has no ledger.
function commitOf(run: Git): string {
  for (const ref of REFS) {
    try {
      return run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
    } catch (error) {
      // rev-parse --verify --quiet exits 1 for a ref the clone lacks.
      if (!exitsOne(error)) throw error;
    }
  }
  throw new Error('no commit to read: neither the default branch nor HEAD');
}

// A marker line from its comment marker on, cut to TEXT_LIMIT characters.
function textOf(comment: string): string {
  const text = comment.slice(comment.search(/(shortcut|ponytail):/)).replace(/\s*\*\/\s*$/, '').trim();
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT - 3)}...` : text;
}

// Each file's marker lines at commit, by file.
function markers(run: Git, commit: string): Map<string, { line: number; text: string }[]> {
  let out: string;
  try {
    out = run(['grep', '--no-color', '-z', '-n', '-I', '-E', MARKER, commit]);
  } catch (error) {
    // git grep exits 1 when nothing matches.
    if (exitsOne(error)) return new Map();
    throw error;
  }
  const byFile = new Map<string, { line: number; text: string }[]>();
  // Each record is <commit>:<file> NUL <line> NUL <text>, and a file name may hold a line break.
  for (const [, file = '', line, comment = ''] of out.matchAll(new RegExp(`^${commit}:([^\\0]*)\\0(\\d+)\\0(.*)$`, 'gm'))) {
    const hits = byFile.get(file) ?? [];
    if (hits.length === 0) byFile.set(file, hits);
    hits.push({ line: Number(line), text: textOf(comment) });
  }
  return byFile;
}

// The author time of each of lines in file at commit, by line number, from one blame of those lines.
function blameTimes(run: Git, commit: string, file: string, lines: readonly number[]): Map<number, number> {
  const out = run(['blame', '--no-textconv', '--line-porcelain', ...lines.flatMap((line) => ['-L', `${line},+1`]), commit, '--', file]);
  const times = new Map<number, number>();
  let at = 0;
  for (const row of out.split('\n')) {
    const header = /^[0-9a-f]{40,64} \d+ (\d+)/.exec(row);
    if (header) at = Number(header[1]);
    else if (row.startsWith('author-time ')) times.set(at, Number(row.slice('author-time '.length)));
  }
  return times;
}

/**
 * The shortcut ledger of clone at its default branch: each marker comment with when its line last changed, the oldest first.
 * A git call still running when left, the milliseconds left to read, runs out is ended, and this throws.
 */
export function debtOf(clone: string, left: () => number = () => Infinity): Debt {
  const run: Git = (args) => git(clone, args, left);
  const commit = commitOf(run);
  const entries: DebtEntry[] = [];
  for (const [file, hits] of markers(run, commit)) {
    const times = blameTimes(run, commit, file, hits.map(({ line }) => line));
    for (const { line, text } of hits) entries.push({ file, line, text, time: times.get(line) ?? 0 });
  }
  return { commit, entries: entries.toSorted((a, b) => a.time - b.time || a.file.localeCompare(b.file) || a.line - b.line) };
}

/** The https address of the GitHub repository clone's origin names, or null for an origin elsewhere or none. */
export function githubOf(clone: string, left: () => number = () => Infinity): string | null {
  let origin: string;
  try {
    origin = git(clone, ['config', '--get', 'remote.origin.url'], left).trim();
  } catch (error) {
    // git config --get exits 1 for a key the config lacks.
    if (exitsOne(error)) return null;
    throw error;
  }
  const slug = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin)?.[1];
  return slug === undefined ? null : `https://github.com/${slug}`;
}
