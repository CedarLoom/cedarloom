// Runtime writeAccess of a flow step (docs/decisions/0013-flow-templates-and-run-journal.md): a read-only step may leave its worktree only
// as it found it. snapshotWorktree records the worktree's state before the step, through hookFreeGit; verifyWriteAccess compares the
// state after a read-only step with it and throws FlowAccessError naming what changed, or when git fails.
//
// A snapshot holds HEAD's commit and the ref it is on, the index (each entry's mode, blob and stage, git ls-files --stage), git's core
// and filter settings and the info/attributes file, which decide what git reports, and the state of each path: for one git status lists
// or ls-files flags assume-unchanged or skip-worktree, the hash of its bytes, its mode, its link target or, for a folder (an untracked
// repository), the hash of all it holds; for any other tracked path its lstat (mode, size, inode, mtime and ctime), as a write or
// chmod moves its ctime even where git's settings hide the change from status. Where the times alone moved, as after a script wrote a
// file again, the file counts as changed unless its bytes are the commit's (filesOffHead). Ignored files, such as .cedarloom/verdicts.jsonl, which
// .git/info/exclude holds, are the step's scratch space: they never enter a commit, and a path listed before that a new ignore rule hides
// counts as changed. The bytes are read here, not from git's diff output, which hookFreeGit gives as UTF-8 text: two different edits of
// a file that is not UTF-8 would read the same there, and a path whose name is not UTF-8 fails the snapshot.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, rmSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FlowAccessError, type WriteAccess } from '@cedarloom/config/flow';
import { hookFreeGit } from '@cedarloom/shared/git';
import { SANDBOXES } from '@cedarloom/contracts/sandbox';
import { sandbox } from '@cedarloom/providers/sandbox/registry';
import { workerTools } from '@cedarloom/providers/session/registry';
import { OWN, settings } from '@cedarloom/shared/child';
const { excluded: EXCLUDED } = workerTools;

export type WorktreeSnapshot = { head: string; ref: string; index: string; rules: string; paths: Record<string, string> };

// What a path holds now: its file's bytes and mode, its link's target, its folder's contents, or nothing.
function pathState(file: string | Buffer): string {
  let st;
  try { st = lstatSync(file); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw e;
  }
  if (st.isSymbolicLink()) return `link ${readlinkSync(file, { encoding: 'buffer' }).toString('hex')}`;
  if (st.isFile()) return `file ${st.mode.toString(8)} ${fileHash(file)}`;
  if (st.isDirectory()) return `folder ${st.mode.toString(8)} ${folderHash(file)}`;
  return `other ${st.mode.toString(8)}`;
}

// What a clean tracked path holds now, by its lstat alone: reading every tracked file would cost a large repository seconds.
function statState(file: string): string {
  try {
    const st = lstatSync(file, { bigint: true });
    return `stat ${st.mode.toString(8)} ${st.size} ${st.ino} ${st.mtimeNs} ${st.ctimeNs}`;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw e;
  }
}

// The SHA-256 of a file's bytes, read in chunks, opened without following a link or waiting for a writer.
function fileHash(file: string | Buffer): string {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  try {
    if (!fstatSync(fd).isFile()) return 'replaced';
    const hash = createHash('sha256');
    const buf = Buffer.alloc(1 << 20);
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n));
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

// The SHA-256 of a folder's entries, each by its name's bytes and its state, so any edit below it changes the hash.
function folderHash(folder: string | Buffer): string {
  const hash = createHash('sha256');
  for (const name of readdirSync(folder, { encoding: 'buffer' }).sort(Buffer.compare)) {
    hash.update(`${name.length}:`).update(name).update(`${pathState(Buffer.concat([Buffer.from(folder), Buffer.from('/'), name]))}\n`);
  }
  return hash.digest('hex');
}

const lines = (out: string) => out.split('\n').filter(Boolean);
const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
// ignoreBOM: an initial U+FEFF is part of a name, not a byte order mark to drop.
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// A path as git prints it under core.quotePath: bare ASCII, or in double quotes with C escapes and each byte past ASCII as \ooo, so
// the text holds the name's bytes exactly. Throws for a name that is not UTF-8, which git's text output could not name exactly.
function unquoted(name: string): string {
  if (!name.startsWith('"')) return name;
  const bytes: number[] = [];
  for (let i = 1; i < name.length - 1; i++) {
    if (name[i] !== '\\') { bytes.push(name.charCodeAt(i)); continue; }
    const next = name[++i] ?? '';
    if (/[0-3]/.test(next)) { bytes.push(parseInt(name.slice(i, i + 3), 8)); i += 2; }
    else if (ESCAPES[next] !== undefined) bytes.push(ESCAPES[next]);
    else throw new Error(`git printed a path this snapshot cannot read: ${JSON.stringify(name)}`);
  }
  try {
    return UTF8.decode(Uint8Array.from(bytes));
  } catch {
    throw new Error('a path in the worktree is not UTF-8, so git cannot name it here exactly');
  }
}

export function snapshotWorktree(worktree: string): WorktreeSnapshot {
  // core.quotePath through the environment: hookFreeGit's gitlink check looks for status as the first argument.
  const git = hookFreeGit(worktree, undefined, undefined, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.quotePath', GIT_CONFIG_VALUE_0: 'true' });
  // status first: hookFreeGit refuses a worktree with a gitlink before git looks inside one, under that repository's own config.
  // Each listing quoted (core.quotePath), not -z: its text is ASCII, so no byte of a name is lost in hookFreeGit's UTF-8 output.
  const listed = lines(git('status', '--porcelain=v1', '-uall', '--no-renames')).map((e) => unquoted(e.slice(3)));
  const head = git('rev-parse', '--verify', 'HEAD').trim();
  const ref = git('rev-parse', '--symbolic-full-name', 'HEAD').trim();
  const index = git('ls-files', '--stage');
  // A lowercase tag is assume-unchanged, S skip-worktree: status shows no edit of such a file.
  const flagged = lines(git('ls-files', '-v')).filter((e) => /^[a-zS] /.test(e)).map((e) => [e[0]!, unquoted(e.slice(2))] as const);
  // Only core.* and filter.* (which hookFreeGit refuses outside the global and system config): workers sharing the git directory write
  // other keys (branch.*, by a push) and info/exclude, which only hides files never listed, as a path listed before counts as changed
  // once hidden.
  const core = settings(git('config', '--list', '--show-scope', '-z')).filter(([, key]) => /^(?:core|filter)\./i.test(key));
  const rules = JSON.stringify([core, pathState(resolve(worktree, git('rev-parse', '--git-path', 'info/attributes').trim()))]);
  const hashed = new Set([...listed, ...flagged.map(([, path]) => path)]);
  const all = [...new Set([...hashed, ...lines(index).map((e) => unquoted(e.slice(e.indexOf('\t') + 1)))])].sort();
  const tags = new Map(flagged.map(([tag, path]) => [path, tag]));
  return { head, ref, index, rules, paths: Object.fromEntries(all.map((p) => [p, `${tags.get(p) ?? ''} ${hashed.has(p) ? pathState(resolve(worktree, p)) : statState(resolve(worktree, p))}`])) };
}

// The git folder of a worktree that is a repository of its own (a sandboxed flow run's, which its workers write), as a worker could set
// it to run a command or fetch elsewhere once the watcher's own scripts run git there, or hide a file it added from git: its own config
// but branch.* (a push sets those), its hooks folder, its info folder, exclude by its lines but those a session provider's start adds
// under sandbox, the run's (excludeLines), and its alternates and commondir files. null where .git is no folder: a linked worktree's git folder is its clone's, which
// only a worker without a sandbox reaches. A config hookFreeGit refuses throws.
export function gitFolderState(worktree: string, sandbox: string | null): string | null {
  const dir = resolve(worktree, '.git');
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return null;
  const own = settings(hookFreeGit(worktree)('config', '--list', '--show-scope', '-z')).filter(([scope, key]) => OWN.includes(scope) && !/^branch\./i.test(key));
  const at = (name: string) => resolve(dir, 'info', name);
  const info = lstatSync(resolve(dir, 'info'), { throwIfNoEntry: false })?.isDirectory() ? readdirSync(resolve(dir, 'info')).sort().map((n) => [n, n === 'exclude' ? excludeLines(at(n), sandbox) : pathState(at(n))]) : pathState(resolve(dir, 'info'));
  return JSON.stringify({ config: own, hooks: pathState(resolve(dir, 'hooks')), info, alternates: pathState(resolve(dir, 'objects', 'info', 'alternates')), commondir: pathState(resolve(dir, 'commondir')) });
}

// The lines of an info/exclude file of at most 1 MiB but empty ones and those a session provider's start adds under sandbox (the job's
// files and the sandbox's, none for a sandbox null names), read without following a link or waiting for a writer; its pathState where
// it is no such file.
function excludeLines(file: string, box: string | null): string[] | string {
  const added = new Set([...EXCLUDED, ...(box !== null && SANDBOXES.includes(box) ? sandbox(box).excluded ?? [] : [])].map((path) => `/${path}`));
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0)); } catch { return pathState(file); }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > 1 << 20) return pathState(file);
    return readFileSync(fd, 'utf8').split(/\r?\n/).filter((line) => line !== '' && !added.has(line));
  } finally { closeSync(fd); }
}

// The tracked paths of the worktree whose files differ from HEAD's: git compares each against an index read from HEAD anew, which holds
// no assume-unchanged or skip-worktree flag, no sparse-checkout bit and no stat data, so none a worker wrote to the real index hides a file
// (git status and diff trust them). Its conversions (ident, eol, working-tree-encoding) come from HEAD's own attributes, not from a
// .gitattributes file the worker left in the worktree (info/attributes and core.autocrlf, in the git folder, gitFolderState guards). Untracked files and gitlinks are no content of HEAD's tree.
// shortcut: git hashes every tracked file, within 10 minutes; a repository too big for it fails the step, as it would a checkout.
// raw: with no conversion of HEAD's attributes or core.autocrlf, so a file counts as differing where its bytes are not those HEAD stores,
// though git would store the same for it (another ident text or line end).
export function filesOffHead(worktree: string, raw = false): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-index-'));
  try {
    const git = hookFreeGit(worktree, undefined, 10 * 60_000, { GIT_INDEX_FILE: join(dir, 'index'), GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.quotePath', GIT_CONFIG_VALUE_0: 'true' });
    git('read-tree', '--no-sparse-checkout', 'HEAD');
    // The empty tree holds no attributes; its ID depends on the repository's hash.
    const attributes = raw ? ['-c', 'core.autocrlf=false', `--attr-source=${git('hash-object', '-t', 'tree', devNull).trim()}`] : ['--attr-source=HEAD'];
    return lines(git(...attributes, '-c', `core.attributesFile=${devNull}`, 'diff', '--name-only', '--ignore-submodules=all', 'HEAD')).map(unquoted);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// A statState without its times, or null for a state of another kind.
const untimed = (state: string | undefined) => /^( stat \S+ \S+ \S+) \S+ \S+$/.exec(state ?? '')?.[1] ?? null;

// What differs between two snapshots of worktree, the second just taken, each item a line. A tracked file whose times alone differ is
// left out where it holds HEAD's bytes, which the first snapshot's git status found it to hold.
function differences(worktree: string, before: WorktreeSnapshot, after: WorktreeSnapshot): string[] {
  const found: string[] = [];
  if (after.head !== before.head) found.push(`HEAD moved from ${before.head} to ${after.head}`);
  if (after.ref !== before.ref) found.push(`HEAD moved from ${before.ref} to ${after.ref}`);
  if (after.index !== before.index) found.push('the index changed');
  if (after.rules !== before.rules) found.push('the git core or filter settings or info/attributes changed');
  const changed = [...new Set([...Object.keys(before.paths), ...Object.keys(after.paths)])].sort().filter((path) => before.paths[path] !== after.paths[path]);
  const touched = new Set(changed.filter((path) => { const state = untimed(before.paths[path]); return state !== null && state === untimed(after.paths[path]); }));
  // Git reads every tracked file for this, so only where a file was touched.
  const off = new Set(touched.size ? filesOffHead(worktree, true) : []);
  return [...found, ...changed.filter((path) => !touched.has(path) || off.has(path)).map((path) => `${path} changed`)];
}

// Throws FlowAccessError when a read-only step left the worktree other than before had it, or its state cannot be read; a workspace
// step may change it.
export function verifyWriteAccess(worktree: string, writeAccess: WriteAccess, before: WorktreeSnapshot): void {
  if (writeAccess !== 'read-only') return;
  let found: string[];
  try { found = differences(worktree, before, snapshotWorktree(worktree)); } catch (e) {
    // git's reason is on its stderr; Node's message starts with the command line.
    const reason = String((e as { stderr?: unknown }).stderr ?? '').split('\n').find((l) => l.trim()) ?? (e as Error).message.split('\n')[0];
    throw new FlowAccessError(`read-only step: the worktree ${worktree} cannot be read, so it counts as changed: ${reason}`);
  }
  if (found.length) throw new FlowAccessError(`read-only step changed the worktree ${worktree}: ${found.join('; ')}`);
}
