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
  /** When the line was last changed, in seconds since the epoch, as git blame reads it; null where the clone lacks the file's history. */
  readonly time: number | null;
}

/** A clone's shortcut ledger at one commit: every marker, the oldest first and those without a date last. */
export interface Debt {
  readonly commit: string;
  readonly entries: readonly DebtEntry[];
  /** The files at commit whose content a partial clone lacks, so their markers are not in entries. */
  readonly unread: readonly string[];
}

// git in clone. It reads committed trees only, never the working tree, so no clean or smudge filter runs, and blame takes
// --no-textconv: a repository's config names no program this runs. No fsmonitor, and no colour, which a user's config may force.
// It never uses the network: a partial clone fetches no missing object, and as git before 2.45 ignores GIT_NO_LAZY_FETCH, no protocol is allowed.
// It is ended once left, the milliseconds left to read, runs out.
function git(clone: string, args: readonly string[], left: () => number = () => Infinity): string {
  const ms = left();
  return execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'color.ui=never', '-C', clone, ...args], {
    encoding: 'utf8',
    timeout: Number.isFinite(ms) ? Math.max(1, ms) : undefined,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
  });
}

/** True for the error of a git call ended because its time ran out. */
export const isLate = (error: unknown) => error !== null && typeof error === 'object' && 'code' in error && error.code === 'ETIMEDOUT';

// The status a failed git call exited with.
const statusOf = (error: unknown) => (error !== null && typeof error === 'object' && 'status' in error ? error.status : undefined);

// git in one clone, given its arguments.
type Git = (args: readonly string[]) => string;

// The commit of the first of REFS the clone has; a clone without a commit has no ledger.
function commitOf(run: Git): string {
  for (const ref of REFS) {
    try {
      return run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
    } catch (error) {
      // rev-parse --verify --quiet exits 1 for a ref the clone lacks.
      if (statusOf(error) !== 1) throw error;
    }
  }
  throw new Error('no commit to read: neither the default branch nor HEAD');
}

// A marker line from its comment marker on, cut to TEXT_LIMIT characters.
function textOf(comment: string): string {
  const text = comment.slice(comment.search(/(shortcut|ponytail):/)).replace(/\s*\*\/\s*$/, '').trim();
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT - 3)}...` : text;
}

// The files at commit whose content the clone lacks, as a partial one does (unread), and the others by the blob that holds their content
// (held); null for a clone that lacks none.
function partial(run: Git, commit: string): { unread: string[]; held: Map<string, string[]> } | null {
  let rows: string[];
  let lacking: Set<string | undefined>;
  try {
    lacking = new Set([...run(['rev-list', '--objects', '--missing=print', `${commit}^{tree}`]).matchAll(/^\?([0-9a-f]+)/gm)].map(([, oid]) => oid));
    if (lacking.size === 0) return null;
    rows = run(['ls-tree', '-r', '-z', commit]).split('\0');
  } catch (error) {
    // git dies at a folder it lacks, with 128.
    if (statusOf(error) !== 128) throw error;
    throw new Error('the clone lacks folders of the commit, as a partial one can, and the page fetches nothing', { cause: error });
  }
  const unread: string[] = [];
  const held = new Map<string, string[]>();
  // Each record is <mode> <type> <object> TAB <file>.
  for (const [, type, oid = '', file = ''] of rows.flatMap((row) => [/^\d+ (\w+) ([0-9a-f]+)\t([^]*)$/.exec(row) ?? []])) {
    if (lacking.has(oid)) unread.push(file);
    else if (type === 'blob') held.set(oid, [...(held.get(oid) ?? []), file]);
  }
  return { unread, held };
}

// The records git grep prints for a marker in objects, each <object>:<file> NUL <line> NUL <text>, without the file for a blob.
function grep(run: Git, objects: readonly string[]): string {
  try {
    return run(['grep', '--no-color', '-z', '-n', '-I', '-E', MARKER, ...objects]);
  } catch (error) {
    // git grep exits 1 when nothing matches.
    if (statusOf(error) === 1) return '';
    throw error;
  }
}

// The blobs one git grep takes, so its arguments stay below the system's limit.
const BLOBS = 2000;

// Each file's marker lines at commit, by file. In a partial clone it reads the blobs held alone: git grep of a commit fetches those the
// clone lacks first, and since 2.56 dies where it may not.
function markers(run: Git, commit: string, held: ReadonlyMap<string, readonly string[]> | undefined): Map<string, { line: number; text: string }[]> {
  const byFile = new Map<string, { line: number; text: string }[]>();
  const objects = held === undefined ? [commit] : [...held.keys()];
  // A file name may hold a line break.
  const record = new RegExp(`^(?:${commit}:)?([^\\0]*)\\0(\\d+)\\0(.*)$`, 'gm');
  for (let at = 0; at < objects.length; at += BLOBS) {
    for (const [, name = '', line, comment = ''] of grep(run, objects.slice(at, at + BLOBS)).matchAll(record)) {
      const hit = { line: Number(line), text: textOf(comment) };
      for (const file of held === undefined ? [name] : held.get(name) ?? []) byFile.set(file, [...(byFile.get(file) ?? []), hit]);
    }
  }
  return byFile;
}

// The author time of each of lines in file at commit, by line number, from one blame of those lines; none where the clone lacks the file's history.
function blameTimes(run: Git, commit: string, file: string, lines: readonly number[]): Map<number, number> {
  const blame = (...flags: string[]) => run(['blame', '--no-textconv', '--line-porcelain', ...flags, ...lines.flatMap((line) => ['-L', `${line},+1`]), commit, '--', file]);
  const times = new Map<number, number>();
  let out: string;
  try {
    out = blame();
  } catch {
    // blame.ignoreRevsFile may name a file the clone lacks, which ends git blame.
    try {
      out = blame('--no-ignore-revs-file');
    } catch (error) {
      if (isLate(error)) throw error;
      return times;
    }
  }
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
 * It never uses the network: what a partial clone lacks is in unread, or has no date.
 * A git call still running when left, the milliseconds left to read, runs out is ended, and this throws.
 */
export function debtOf(clone: string, left: () => number = () => Infinity): Debt {
  const run: Git = (args) => git(clone, args, left);
  const commit = commitOf(run);
  const lacks = partial(run, commit);
  const entries: DebtEntry[] = [];
  for (const [file, hits] of markers(run, commit, lacks?.held)) {
    const times = blameTimes(run, commit, file, hits.map(({ line }) => line));
    for (const { line, text } of hits) entries.push({ file, line, text, time: times.get(line) ?? null });
  }
  const age = ({ time }: DebtEntry) => time ?? Number.MAX_SAFE_INTEGER;
  return { commit, unread: lacks?.unread ?? [], entries: entries.toSorted((a, b) => age(a) - age(b) || a.file.localeCompare(b.file) || a.line - b.line) };
}

/** The https address of the GitHub repository clone's origin names, or null for an origin elsewhere or none. */
export function githubOf(clone: string, left: () => number = () => Infinity): string | null {
  let origin: string;
  try {
    origin = git(clone, ['config', '--get', 'remote.origin.url'], left).trim();
  } catch (error) {
    // git config --get exits 1 for a key the config lacks.
    if (statusOf(error) === 1) return null;
    throw error;
  }
  const slug = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(origin)?.[1];
  return slug === undefined ? null : `https://github.com/${slug}`;
}
