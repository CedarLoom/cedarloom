// The checks of the scout skill: prepares the local folder .cedarloom/scout/ and prints its sources.md, validated, as JSON.
// Usage, from a clone of the repository: node scout.mts
// Exit 0 ok, 1 refused (a link, tracked files, a folder git does not ignore), 2 a bad line in sources.md, 3 any other failure.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GIT, NO_FSMONITOR, gitOptions } from '../debloat/token-budget.mjs';

export class Refused extends Error {}
export class BadInput extends Error {}

export type Source = { id: string; name: string } & ({ releases: string } | { repo: string; file: string } | { url: string });
export type Sources = { unconfirmed: boolean; sources: Source[]; watch: string[] };

const BASE = '.cedarloom/scout';
const ID = /^[a-z0-9][a-z0-9-]*$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const FILE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;
const LINE = /^- `([^`]+)`: (.+), (\S.*)$/;

const gitArgs = (root: string, args: string[]) => [GIT ?? fail('git is not in the macOS developer tools, /usr/bin, /usr/local/bin, /opt/homebrew/bin or Program Files'), [...NO_FSMONITOR, '-C', root, ...args]] as const;
const git = (root: string, ...args: string[]) => execFileSync(...gitArgs(root, args), { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function fail(message: string): never { throw new Error(message); }

const isLink = (path: string) => {
  try { return lstatSync(path).isSymbolicLink(); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
};
const list = (dir: string) => {
  try { return readdirSync(dir); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
};

// Whether git ignores every file the skill writes and every file already in the folder: a .gitignore negation outranks info/exclude.
function allIgnored(root: string, names: string[]) {
  const paths = ['sources.md', 'last-seen.json', 'report-2000-01-01-0000.md', ...names].map((n) => `${BASE}/${n}`);
  const r = spawnSync(...gitArgs(root, ['check-ignore', '--', ...paths]), { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.split('\n').filter(Boolean).length === paths.length;
}

// The folder, local only: a link on its path or in it and tracked files in it are refused; else its line goes into info/exclude.
export function prepare(root: string): string {
  const dir = join(root, BASE);
  for (const rel of ['.cedarloom', BASE]) if (isLink(join(root, rel))) throw new Refused(`${rel} is a link`);
  const names = list(dir);
  for (const name of names) if (isLink(join(dir, name))) throw new Refused(`${BASE}/${name} is a link`);
  if (git(root, 'ls-files', '--', BASE)) throw new Refused(`${BASE} holds tracked files`);
  if (!allIgnored(root, names)) {
    // --git-path answers relative to the repository root, or absolute in a linked worktree.
    const exclude = resolve(root, git(root, 'rev-parse', '--git-path', 'info/exclude'));
    mkdirSync(dirname(exclude), { recursive: true });
    // One descriptor for the type check, read and append: no path race, no symlink follow and no wait on a FIFO.
    const fd = openSync(exclude, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${exclude} is no regular file`);
      const text = readFileSync(fd, 'utf8');
      if (!text.split(/\r?\n/).includes(`${BASE}/`)) appendFileSync(fd, `${text && !text.endsWith('\n') ? '\n' : ''}${BASE}/\n`);
    } finally {
      closeSync(fd);
    }
    if (!allIgnored(root, names)) throw new Refused(`git does not ignore ${BASE}/ even with the line in info/exclude: a .gitignore rule keeps it`);
  }
  mkdirSync(dir, { recursive: true });
  const dirFd = openSync(dir, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    fchmodSync(dirFd, 0o700);
  } finally {
    closeSync(dirFd);
  }
  return dir;
}

// A page source: public https only, never a local name or an address.
function pageUrl(text: string): string | undefined {
  let url: URL;
  try { url = new URL(text); } catch { return undefined; }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || isIP(host) || !host.includes('.') || /(^|\.)(localhost|local|internal)$/i.test(host)) return undefined;
  return url.href;
}

// sources.md: an optional first line `Unconfirmed`, then `## Sources` (one `- \`<id>\`: <name>, <where>` line each) and `## Watch list` (one `- <topic>` line each).
export function parseSources(text: string): Sources {
  const lines = text.split(/\r?\n/);
  const result: Sources = { unconfirmed: lines.find((l) => l.trim())?.trim() === 'Unconfirmed', sources: [], watch: [] };
  const ids = new Set<string>();
  let section = '';
  lines.forEach((line, i) => {
    const heading = /^## (.+)$/.exec(line);
    if (heading) { section = (heading[1] ?? '').trim(); return; }
    if (!line.startsWith('- ')) return;
    if (section === 'Watch list') { result.watch.push(line.slice(2).trim()); return; }
    if (section !== 'Sources') return;
    const bad = (why: string) => new BadInput(`sources.md:${i + 1}: ${why}: ${line}`);
    const m = LINE.exec(line);
    if (!m) throw bad('not a "- `<id>`: <name>, <where>" line');
    const [, id = '', name = '', where = ''] = m;
    if (!ID.test(id) || ids.has(id)) throw bad(ids.has(id) ? 'a second line with this id' : 'an id of lowercase letters, digits and dashes only');
    ids.add(id);
    const [, releases] = /^`([^`]+)` releases$/.exec(where) ?? [];
    const [, repo, path] = /^`([^`]+)` `([^`]+)`$/.exec(where) ?? [];
    if (releases !== undefined) {
      if (!REPO.test(releases)) throw bad('not an owner/repo');
      result.sources.push({ id, name, releases });
    } else if (repo !== undefined && path !== undefined) {
      if (!REPO.test(repo) || !FILE.test(path)) throw bad('not an owner/repo and a plain file path');
      result.sources.push({ id, name, repo, file: path });
    } else {
      const url = pageUrl(where);
      if (!url) throw bad('not `owner/repo` releases, `owner/repo` `<path>` or a public https URL');
      result.sources.push({ id, name, url });
    }
  });
  return result;
}

export function run(cwd: string): string {
  const root = git(cwd, 'rev-parse', '--show-toplevel');
  const folder = prepare(root);
  const file = join(folder, 'sources.md');
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  let parsed: Sources | { sources: null } = { sources: null };
  if (fd !== undefined) {
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${BASE}/sources.md is no regular file`);
      parsed = parseSources(readFileSync(fd, 'utf8'));
    } finally {
      closeSync(fd);
    }
  }
  return JSON.stringify({ folder, ...parsed }, null, 2);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    console.log(run(process.cwd()));
  } catch (e) {
    console.error((e as Error).message.split('\n')[0]);
    process.exitCode = e instanceof Refused ? 1 : e instanceof BadInput ? 2 : 3;
  }
}
