#!/usr/bin/env node
// The maintain pass's local knowledge base in .cedarloom/knowledge/ (knowledge.md): `read` sorts the stored entries into reuse and re-check, `write` stores new ones and drops those whose proof file or folder is gone.
// Usage, from the repository: node knowledge.mts read | node knowledge.mts write < entries.json
// read prints { reuse, recheck, ignored }; write takes { <kind>: [entry, ...] } on stdin and prints { written, dropped, removed, excluded }. Exit 0 ok, 1 refused (a link in the base's path, a tracked base, a base git does not ignore), 2 bad input, 3 any other failure (git, the file system).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GIT, NO_FSMONITOR, gitOptions } from '../audit/token-budget.mts';

const KINDS = ['verdicts', 'tests', 'architecture', 'tools', 'questions', 'coverage', 'baseline'];
const VERDICTS: unknown[] = ['open', 'approved', 'fixed', 'kept', 'rejected', 'issue'];
// Categories inspected over the whole tree, so no folder or file can prove their coverage.
const REPO_WIDE = ['cleanup', 'architecture', 'dependencies'];
const BASE = '.cedarloom/knowledge';
const MAX_BYTES = 1024 * 1024;
const MAX_ENTRIES = 500;
const REJECTED_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const OBJECT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class Refused extends Error {}
export class BadInput extends Error {}

// An entry as stored, read from a kind's file unchecked: storedProblem checks it. The checked fields stay unknown.
type Stored = { id: string; commit?: string; date?: string; tree?: string; files?: Record<string, string>; dirs?: Record<string, string>; verdict?: unknown; part?: unknown; file?: unknown; name?: unknown; reason?: unknown; revisit?: unknown; issue?: unknown; categories?: unknown };
// An entry of the write input, unchecked: stored() checks it.
type Input = { id?: unknown; files?: string[]; dirs?: string[]; tree?: unknown };
type Context = { commit: string; tree: string; isClean: boolean; date: string };

const gitArgs = (root: string, args: string[]): [string, string[]] => {
  if (!GIT) throw new Error('git is not in the macOS developer tools, /usr/bin, /usr/local/bin, /opt/homebrew/bin or Program Files');
  return [GIT, [...NO_FSMONITOR, '-C', root, ...args]];
};
const git = (root: string, ...args: string[]) => execFileSync(...gitArgs(root, args), { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// Reads a regular file without following a link (which could lead out of the repository) or waiting on a FIFO, checked on the open file: { bytes }, or missing, other (no regular file) or large.
function readRegular(path: string, maxBytes = Infinity) {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { missing: true };
    if (code === 'ELOOP') return { other: true };
    throw e;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { other: true };
    if (stat.size > maxBytes) return { large: true };
    return { bytes: readFileSync(fd) };
  } finally {
    closeSync(fd);
  }
}

// The path of a proof file of the repository, or null when its folder is missing or resolves outside the repository, as through a linked folder.
function proofPath(root: string, p: string) {
  const path = join(root, p);
  let folder: string;
  try { folder = realpathSync(dirname(path)); } catch (e) { const { code } = e as NodeJS.ErrnoException; if (code === 'ENOENT' || code === 'ENOTDIR') return null; throw e; }
  const top = realpathSync(root);
  return folder === top || folder.startsWith(top + sep) ? path : null;
}

// A proof file: readRegular, or missing when proofPath finds none.
function readProof(root: string, p: string) {
  const path = proofPath(root, p);
  return path ? readRegular(path) : { missing: true };
}

// The tree object at HEAD of each folder in dirs that HEAD holds, by path; --literal-pathspecs keeps a stored path from acting as pathspec magic, and -t keeps a folder git descends into for a path inside it.
function headTrees(root: string, dirs: string[]) {
  if (!dirs.length) return new Map<string, string>();
  const out = git(root, '--literal-pathspecs', 'ls-tree', '-d', '-t', '-z', 'HEAD', '--', ...dirs);
  // Each record: <mode> tree <object>, a tab, the path.
  return new Map(out.split('\0').filter(Boolean).map((line) => [line.slice(line.indexOf('\t') + 1), line.split(' ')[2]!.split('\t')[0]!]));
}

// HEAD^{tree} stands for the files only while nothing outside the base differs from HEAD; --no-optional-locks leaves the index unlocked for a git the user runs meanwhile.
const clean = (root: string) => git(root, '--no-optional-locks', 'status', '--porcelain', '--untracked-files=all', '--', '.', `:(exclude)${BASE}`) === '';
const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

// A stored path names a file or folder inside the repository: relative, with / separators, no .. segment, no trailing / and not . (the whole repository is tree).
const insidePath = (p: unknown) => nonEmpty(p) && p !== '.' && !p.startsWith('/') && !p.endsWith('/') && !p.includes('\\') && !p.split('/').includes('..') && posix.normalize(p) === p;

// A link in the base's path would let a write or a later delete of the folder leave the repository; a tracked base, or a submodule at .cedarloom, holds entries the repository chose, not this machine's passes.
function refuseShared(root: string) {
  for (const rel of ['.cedarloom', BASE, ...KINDS.map((k) => `${BASE}/${k}.json`)]) {
    let link = false;
    try { link = lstatSync(join(root, rel)).isSymbolicLink(); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    if (link) throw new Refused(`${rel} is a link`);
  }
  // A path as written and as stored on disk: a case-insensitive or HFS+ file system opens .CedarLoom or a name with an ignored character at it.
  const real = realpathSync.native(root);
  const names = (rel: string) => {
    try { return [rel, relative(real, realpathSync.native(join(root, rel))).split(sep).join('/')]; } catch (e) { const { code } = e as NodeJS.ErrnoException; if (code === 'ENOENT' || code === 'ENOTDIR') return [rel]; throw e; }
  };
  const folders = names('.cedarloom').map((p) => p.toLowerCase());
  const bases = names(BASE).map((p) => p.toLowerCase());
  // --no-literal-pathspecs: GIT_LITERAL_PATHSPECS in the environment makes git refuse --icase-pathspecs.
  const tracked = git(root, '--no-literal-pathspecs', '--icase-pathspecs', 'ls-files', '-z', '--', ...new Set([...folders, ...bases])).split('\0');
  const hit = tracked.find((p) => folders.includes(p.toLowerCase()) || bases.some((b) => p.toLowerCase() === b || p.toLowerCase().startsWith(`${b}/`)));
  if (hit) throw new Refused(`${hit} is tracked`);
}

// The reason a verdict cannot stand, or '' when its fields are complete.
function verdictProblem(e: Stored) {
  if (!nonEmpty(e.part) || !nonEmpty(e.file) || !nonEmpty(e.name)) return 'a verdict needs part, file and name';
  if (!VERDICTS.includes(e.verdict)) return `verdict must be one of ${VERDICTS.join(', ')}`;
  if (e.verdict === 'kept' && (!nonEmpty(e.reason) || !nonEmpty(e.revisit))) return 'a kept verdict needs reason and revisit';
  if (e.verdict === 'issue' && !(Number.isInteger(e.issue) && (e.issue as number) > 0)) return 'an issue verdict needs the issue number';
  return '';
}

// The reason a stored entry is not usable, or '' when its shape holds.
function storedProblem(kind: string, e: Stored) {
  if (!isPlainObject(e) || !nonEmpty(e.id)) return 'no id';
  if (!OBJECT.test(e.commit ?? '') || !DATE.test(e.date ?? '')) return 'no commit or date';
  if (e.tree === undefined && !(isPlainObject(e.files) && Object.keys(e.files).length) && !(isPlainObject(e.dirs) && Object.keys(e.dirs).length)) return 'neither files, dirs nor tree';
  if (e.files !== undefined && !(isPlainObject(e.files) && Object.entries(e.files).every(([p, h]) => insidePath(p) && SHA256.test(h)))) return 'files is not path to sha256';
  if (e.dirs !== undefined && !(isPlainObject(e.dirs) && Object.entries(e.dirs).every(([p, t]) => insidePath(p) && OBJECT.test(t)))) return 'dirs is not path to tree object';
  if (e.tree !== undefined && !OBJECT.test(e.tree)) return 'tree is no object name';
  if (kind === 'coverage' && e.tree === undefined && Array.isArray(e.categories) && e.categories.some((c) => REPO_WIDE.includes(c))) return `${REPO_WIDE.join(', ')} need tree`;
  return kind === 'verdicts' ? verdictProblem(e) : '';
}

// The entries of one kind's file, or the reason the whole file is ignored.
function load(root: string, kind: string): { entries?: Stored[]; ignored?: string } {
  const file = readRegular(join(root, BASE, `${kind}.json`), MAX_BYTES);
  if (file.missing) return { entries: [] };
  if (file.other) return { ignored: `${kind}.json is no regular file` };
  if (file.large) return { ignored: `${kind}.json is larger than 1 MiB` };
  let data: unknown;
  try { data = JSON.parse(file.bytes!.toString('utf8')); } catch { return { ignored: `${kind}.json does not parse` }; }
  if (!isPlainObject(data) || !Array.isArray(data['entries'])) return { ignored: `${kind}.json has no entries list` };
  return { entries: data['entries'] };
}

// Why a stored entry must be re-checked against the repository now, or '' when it can be reused. A baseline records its commit, so a later commit leaves it reusable.
function staleness(root: string, kind: string, e: Stored, tree: string, isClean: boolean, now: Date) {
  const problem = storedProblem(kind, e);
  if (problem) return `invalid: ${problem}`;
  if (kind === 'baseline') return '';
  if (e.verdict === 'rejected' && now.getTime() - Date.parse(e.date!) > REJECTED_DAYS * DAY_MS) return `rejected more than ${REJECTED_DAYS} days ago`;
  if (e.tree !== undefined && e.tree !== tree) return 'the tree changed';
  if (e.tree !== undefined && !isClean) return 'the working tree differs from HEAD';
  for (const [p, hash] of Object.entries(e.files ?? {})) {
    const { bytes } = readProof(root, p);
    if (!bytes) return `${p} is missing or no regular file`;
    if (sha256(bytes) !== hash) return `${p} changed`;
  }
  if (e.dirs !== undefined) {
    if (!isClean) return 'the working tree differs from HEAD';
    const trees = headTrees(root, Object.keys(e.dirs));
    for (const [p, object] of Object.entries(e.dirs)) {
      if (!trees.has(p)) return `${p} is no folder at HEAD`;
      if (trees.get(p) !== object) return `${p} changed`;
    }
  }
  return '';
}

export function readBase(root: string, now: Date) {
  refuseShared(root);
  const tree = git(root, 'rev-parse', 'HEAD^{tree}');
  const isClean = clean(root);
  const out: { reuse: Record<string, Stored[]>; recheck: Record<string, { id: string | null; why: string }[]>; ignored: string[] } = { reuse: {}, recheck: {}, ignored: [] };
  for (const kind of KINDS) {
    const { entries, ignored } = load(root, kind);
    if (ignored) { out.ignored.push(ignored); continue; }
    out.reuse[kind] = [];
    out.recheck[kind] = [];
    for (const e of entries!) {
      const why = staleness(root, kind, e, tree, isClean, now);
      if (why) out.recheck[kind].push({ id: isPlainObject(e) && nonEmpty(e.id) ? e.id : null, why });
      else out.reuse[kind].push(e);
    }
  }
  return out;
}

// A stored entry whose proof file or folder is gone: the finding went with it, and no write can prove the entry again. A folder is gone when trees (HEAD, which its proof reads) lacks it, even if ignored files keep it on disk; for a file, lstat reads no contents and keeps a link there.
const proofGone = (root: string, e: Stored, trees: Map<string, string>) => (isPlainObject(e.dirs) && Object.keys(e.dirs).some((p) => insidePath(p) && !trees.has(p)))
  || (isPlainObject(e.files) && Object.keys(e.files).some((p) => {
    if (!insidePath(p)) return false;
    const path = proofPath(root, p);
    if (!path) return true;
    // ENOTDIR: a folder in the path is a file now.
    try { lstatSync(path); return false; } catch (err) { const { code } = err as NodeJS.ErrnoException; if (code === 'ENOENT' || code === 'ENOTDIR') return true; throw err; }
  }));

// One input entry as stored: files hashed now, tree recorded when asked for, commit and date of this pass.
function stored(root: string, kind: string, e: Input, context: Context) {
  if (!isPlainObject(e) || !nonEmpty(e.id)) throw new BadInput(`${kind}: an entry has no id`);
  const where = `${kind} ${e.id}`;
  if (e.files !== undefined && !(Array.isArray(e.files) && e.files.every(insidePath))) throw new BadInput(`${where}: files must list paths inside the repository`);
  if (e.dirs !== undefined && !(Array.isArray(e.dirs) && e.dirs.every(insidePath))) throw new BadInput(`${where}: dirs must list folders inside the repository, without a trailing /; the whole repository is tree`);
  if (e.tree !== undefined && e.tree !== true) throw new BadInput(`${where}: tree must be true or left out`);
  if (!e.files?.length && !e.dirs?.length && e.tree !== true) throw new BadInput(`${where}: needs files, dirs or tree, else nothing shows it is still current`);
  if ((e.tree === true || e.dirs?.length) && !context.isClean) throw new BadInput(`${where}: tree and dirs need a working tree that matches HEAD; commit or stash the changes, or give files`);
  if (kind === 'baseline' && e.tree !== true) throw new BadInput(`${where}: a baseline needs tree, the state it measured`);
  const files = e.files?.length ? Object.fromEntries(e.files.map((p) => {
    const { bytes } = readProof(root, p);
    if (!bytes) throw new BadInput(`${where}: ${p} is no regular file`);
    return [p, sha256(bytes)];
  })) : undefined;
  const trees = headTrees(root, e.dirs ?? []);
  const dirs = e.dirs?.length ? Object.fromEntries(e.dirs.map((p) => {
    if (!trees.has(p)) throw new BadInput(`${where}: ${p} is no folder at HEAD`);
    return [p, trees.get(p)!];
  })) : undefined;
  // files, dirs and tree are replaced below by their stored form.
  const entry = { ...e, commit: context.commit, date: context.date } as unknown as Stored;
  delete entry.files;
  delete entry.dirs;
  delete entry.tree;
  if (files) entry.files = files;
  if (dirs) entry.dirs = dirs;
  if (e.tree === true) entry.tree = context.tree;
  const problem = storedProblem(kind, entry);
  if (problem) throw new BadInput(`${where}: ${problem}`);
  // capped() would drop every stored entry and then this one.
  if (FRAME + entryBytes(entry) > MAX_BYTES) throw new BadInput(`${where}: larger than the 1 MiB a file may hold`);
  return entry;
}

const serialized = (entries: unknown[]) => `${JSON.stringify({ entries }, null, 2)}\n`;
// An entry's bytes in serialized(): its lines indented by four spaces, plus the separating comma and newline.
const entryBytes = (e: unknown) => Buffer.byteLength(JSON.stringify(e, null, 2).replace(/^/gm, '    ')) + 2;
// The bytes of serialized() beyond its entries.
const FRAME = Buffer.byteLength(serialized([0])) - entryBytes(0);

// Drops the oldest entries by date (among equal dates the earlier written) until at most MAX_ENTRIES remain and the file stays within MAX_BYTES, which load() reads.
function capped(entries: Stored[]) {
  const oldestFirst = entries.map((e, i): [string, number] => [String(e.date), i]).sort(([a, i], [b, j]) => (a < b ? -1 : a > b ? 1 : i - j)).map(([, i]) => i);
  const sizes = entries.map(entryBytes);
  let bytes = FRAME + sizes.reduce((sum, n) => sum + n, 0);
  const drop = new Set<number>();
  for (const i of oldestFirst) {
    if (entries.length - drop.size <= MAX_ENTRIES && bytes <= MAX_BYTES) break;
    drop.add(i);
    bytes -= sizes[i]!;
  }
  return { entries: entries.filter((_, i) => !drop.has(i)), dropped: drop.size };
}

// The file a write fills before it renames it over the kind's file.
const tempOf = (path: string) => `${path}.${process.pid}.tmp`;

// Whether git ignores the file of every kind and its temporary file; check-ignore prints each ignored path and exits 0 when it printed one, 1 when none.
function allIgnored(root: string) {
  const paths = KINDS.flatMap((k) => [`${BASE}/${k}.json`, tempOf(`${BASE}/${k}.json`)]);
  const check = spawnSync(...gitArgs(root, ['check-ignore', '--', ...paths]), { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (check.status !== 0 && check.status !== 1) throw new Error(`git check-ignore failed: ${check.error?.message ?? check.stderr.trim()}`);
  return check.stdout.split('\n').filter(Boolean).length === paths.length;
}

// Adds .cedarloom/knowledge/ to the repository's info/exclude unless git already ignores every file of the base; returns whether it added the line.
function keepLocal(root: string) {
  if (allIgnored(root)) return false;
  // --git-path answers relative to the repository root, or absolute in a linked worktree.
  const exclude = resolve(root, git(root, 'rev-parse', '--git-path', 'info/exclude'));
  mkdirSync(dirname(exclude), { recursive: true });
  let text = '';
  try { text = readFileSync(exclude, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const added = !text.split(/\r?\n/).includes(`${BASE}/`);
  if (added) appendFileSync(exclude, `${text && !text.endsWith('\n') ? '\n' : ''}${BASE}/\n`);
  // A negation in .gitignore outranks info/exclude.
  if (!allIgnored(root)) throw new Refused(`git does not ignore ${BASE}/ even with the line in info/exclude: a .gitignore rule keeps it`);
  return added;
}

export function writeBase(root: string, input: unknown, now: Date) {
  if (!isPlainObject(input)) throw new BadInput('input must be an object of kind to entries');
  for (const [kind, list] of Object.entries(input)) {
    if (!KINDS.includes(kind)) throw new BadInput(`unknown kind ${kind}; kinds: ${KINDS.join(', ')}`);
    if (!Array.isArray(list)) throw new BadInput(`${kind} must be a list of entries`);
  }
  refuseShared(root);
  const context = { commit: git(root, 'rev-parse', 'HEAD'), tree: git(root, 'rev-parse', 'HEAD^{tree}'), isClean: clean(root), date: now.toISOString().slice(0, 10) };
  // Every entry is checked before the first write, so bad input changes nothing.
  const incoming = Object.fromEntries(Object.entries(input).map(([kind, list]) => [kind, (list as Input[]).map((e) => stored(root, kind, e, context))]));
  const excluded = keepLocal(root);
  const dir = join(root, BASE);
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o700);
  const out: { written: Record<string, number>; dropped: Record<string, number>; removed: Record<string, number>; excluded: boolean } = { written: {}, dropped: {}, removed: {}, excluded };
  // Every kind, so an entry whose proof file is gone leaves also when the pass writes nothing of its kind.
  for (const kind of KINDS) {
    const list = incoming[kind];
    const all = (load(root, kind).entries ?? []).filter((e) => isPlainObject(e) && nonEmpty(e.id));
    const trees = headTrees(root, [...new Set(all.flatMap((e) => (isPlainObject(e.dirs) ? Object.keys(e.dirs).filter(insidePath) : [])))]);
    const current = all.filter((e) => !proofGone(root, e, trees));
    if (!list && current.length === all.length) continue;
    const byId = new Map(current.map((e) => [e.id, e]));
    for (const e of list ?? []) { byId.delete(e.id); byId.set(e.id, e); }
    const { entries, dropped } = capped([...byId.values()]);
    // A new file renamed over the old one replaces a link there instead of writing through it.
    // A temporary file left by a killed run of the same process ID goes first; rmSync removes a link there without following it.
    const path = join(dir, `${kind}.json`);
    const temp = tempOf(path);
    rmSync(temp, { force: true });
    try {
      writeFileSync(temp, serialized(entries), { mode: 0o600, flag: 'wx' });
      renameSync(temp, path);
    } catch (e) {
      rmSync(temp, { force: true });
      throw e;
    }
    chmodSync(path, 0o600);
    out.written[kind] = entries.length;
    out.dropped[kind] = dropped;
    out.removed[kind] = all.length - current.length;
  }
  return out;
}

function run(argv: string[], { cwd, stdin, now, print }: { cwd: string; stdin: () => string; now: Date; print: (text: string) => void }) {
  const [command, ...rest] = argv;
  if (rest.length || !['read', 'write'].includes(command!)) throw new BadInput('usage: node knowledge.mts read | node knowledge.mts write < entries.json');
  const root = git(cwd, 'rev-parse', '--show-toplevel');
  if (command === 'read') return print(JSON.stringify(readBase(root, now), null, 2));
  let input: unknown;
  try { input = JSON.parse(stdin()); } catch (e) { throw new BadInput(`stdin is no JSON: ${(e as Error).message}`); }
  return print(JSON.stringify(writeBase(root, input, now), null, 2));
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    run(process.argv.slice(2), { cwd: process.cwd(), stdin: () => readFileSync(0, 'utf8'), now: new Date(), print: console.log });
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = e instanceof Refused ? 1 : e instanceof BadInput ? 2 : 3;
  }
}
