// The conflicts of a merge of the base, as git's test merge names them.
import { LOCKFILES } from '@cedarloom/providers/sandbox/registry';
import { globMatcher } from '@cedarloom/shared/glob';
import type { Pr } from '../records/pull-request.mts';

// A file a merge left conflicted: its path, the kinds of its conflicts as git names them (contents, modify/delete, rename/rename, ...)
// and its conflict hunks, each by its first line in the file, with the markers' labels left out; hunks is null for a file too large
// to read.
export type Conflict = { file: string; kinds: string[]; hunks: { line: number; lines: string[] }[] | null };
export type Hunk = { line: number; lines: string[] };
// The hunk lines a conflict brief shows at most; the files of the hunks past it are named only.
export const CONFLICT_LINES = 200;
// A file larger than this is not read for its hunks.
export const CONFLICT_BYTES = 1 << 20;

// The conflict hunks of text, a file as a merge left it: each block from a <<<<<<< line to its >>>>>>> line.
function hunksOf(text: string): Hunk[] {
  const hunks: Hunk[] = [];
  let open: Hunk | null = null;
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    const marker = /^(<{7}|\|{7}|={7}|>{7})(?: |$)/.exec(line)?.[1];
    if (marker?.startsWith('<')) open = { line: i + 1, lines: [] };
    if (!open) continue;
    open.lines.push(marker ?? line);
    if (marker?.startsWith('>')) { hunks.push(open); open = null; }
  }
  return hunks;
}

// The files that merging base into head leaves conflicted, read with git merge-tree in the repository git runs in, without a working
// tree; none for a clean merge. git: a runner that returns stdout and throws on an exit other than 0, with status and stdout set.
export function mergeConflicts(git: (...args: string[]) => string, head: string, base: string): Conflict[] {
  let out: string;
  // Exit 1: the merge conflicts; any other failure throws.
  try { out = git('merge-tree', '--write-tree', '-z', '--name-only', head, base); } catch (e) {
    if ((e as { status?: number }).status !== 1) throw e;
    out = String((e as { stdout?: unknown }).stdout);
  }
  // The tree, the conflicted files up to an empty field, then each message as its path count, its paths, its kind and its text.
  const fields = out.split('\0');
  const tree = fields[0] ?? '';
  const end = fields.indexOf('', 1);
  if (end < 0) return [];
  const files = [...new Set(fields.slice(1, end))];
  const kinds = new Map<string, string[]>();
  for (let i = end + 1; i < fields.length && fields[i] !== '';) {
    const n = Number(fields[i]);
    const paths = fields.slice(i + 1, i + 1 + n);
    const kind = /^CONFLICT \((.+)\)$/.exec(fields[i + 1 + n] ?? '')?.[1];
    if (kind) for (const path of paths) kinds.set(path, [...new Set([...(kinds.get(path) ?? []), kind])]);
    i += n + 3;
  }
  return files.map((file) => {
    // ls-tree -l: "<mode> blob <object> <size>\t<path>"; nothing for a file the merge deleted, which shows no hunk, as one that is no file.
    const blob = /^\d+ blob ([0-9a-f]+) +(\d+)\t/.exec(git('ls-tree', '-z', '-l', tree, '--', file));
    const hunks = !blob?.[1] ? [] : Number(blob[2]) > CONFLICT_BYTES ? null : hunksOf(git('cat-file', 'blob', blob[1]));
    return { file, kinds: kinds.get(file) ?? [], hunks };
  });
}

// Whether name is *.generated.*: text before its first dot and after .generated., and no line end from that dot to .generated.
const namedGenerated = (name: string) => {
  const dot = name.indexOf('.'), at = name.indexOf('.generated.');
  return dot > 0 && at >= dot && at + '.generated.'.length < name.length && !/[\r\n\u2028\u2029]/.test(name.slice(dot, at));
};

// Tells whether a path is a generated file's: a lockfile (LOCKFILES), a *.generated.* file, one in a __screenshots__ or screenshots
// folder, or one that matches the config's generated globs.
export function generatedFile(globs: string[]): (path: string) => boolean {
  const matchers = globs.map(globMatcher);
  return (path) => {
    const parts = path.split('/');
    const name = parts.at(-1) ?? '';
    return LOCKFILES.includes(name) || namedGenerated(name) || parts.slice(0, -1).some((p) => p === '__screenshots__' || p === 'screenshots') || matchers.some((m) => m(path));
  };
}

// Whether a merge's conflicts are all in generated files (generatedFile), which a regenerate job takes from the base and regenerates: each
// conflicts in its contents alone (a binary file's too), with no rename, delete or mode conflict. False for none.
export function generatedOnly(conflicts: Conflict[], globs: string[]): boolean {
  const generated = generatedFile(globs);
  const contents = (kinds: string[]) => kinds.includes('contents') && kinds.every((k) => k === 'contents' || k === 'binary');
  return conflicts.length > 0 && conflicts.every((c) => contents(c.kinds) && generated(c.file));
}

// Why the conflict follow-up of pull request n of repo waits: one runs (merging) on a pull request that changes a file n changes too, so two
// do not solve the same conflict; null for none. Generated files do not count. prs: the open pull requests with their files; where a list
// is missing or cut (a host lists 100 files), the two may share any file.
export function conflictHeld(repo: string, n: number, prs: Pick<Pr, 'number' | 'files' | 'changedFiles'>[], merging: Set<string>, globs: string[]): string | null {
  const generated = generatedFile(globs);
  // As common.mts key writes it, whose import would close a cycle.
  const at = `${repo}#${n}`.toLowerCase();
  const changed = (k: string) => {
    const { files, changedFiles = Infinity } = prs.find((pr) => `${repo}#${pr.number}`.toLowerCase() === k) ?? {};
    return { paths: (files ?? []).map((f) => f.path).filter((path) => !generated(path)), cut: (files?.length ?? 0) < changedFiles };
  };
  const own = changed(at);
  let unknown: string | null = null;
  for (const k of merging) {
    if (k === at || !k.startsWith(`${repo.toLowerCase()}#`)) continue;
    const other = changed(k), number = k.slice(k.lastIndexOf('#'));
    const shared = own.paths.find((path) => other.paths.includes(path));
    if (shared !== undefined) return `a conflict follow-up runs on ${repo}${number}, which also changes ${shared}`;
    if (own.cut || other.cut) unknown ??= `a conflict follow-up runs on ${repo}${number}, and not every file ${own.cut ? `#${n}` : number} changes is known`;
  }
  return unknown;
}
