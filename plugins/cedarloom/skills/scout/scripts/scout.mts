// The checks of the scout skill: prepares the local folder .cedarloom/scout/ in the clone's main worktree and prints, as JSON,
// its sources.md, validated, and what the checkout builds on that no source covers.
// Usage, from a clone of the repository or one of its worktrees: node scout.mts
// Exit 0 ok, 1 refused (a bare clone, a link, tracked files, a folder git does not ignore), 2 a bad line in sources.md, 3 any other failure.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GIT, NO_FSMONITOR, gitOptions, trackedAt } from '../../audit/scripts/token-budget.mts';
import { help } from '../../../core/help.mts';

export class Refused extends Error {}
export class BadInput extends Error {}

export type Source = { id: string; required: boolean; name: string } & ({ releases: string } | { repo: string; file: string } | { url: string });
export type Sources = { sources: Source[]; watch: string[]; skipped: string[] };
export type Item = { kind: 'dependency' | 'action' | 'image' | 'program'; name: string; file: string };

const BASE = '.cedarloom/scout';
const ID = /^[a-z0-9][a-z0-9-]*$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const FILE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;
const LINE = /^- `([^`]+)` (required|proposed): (.+), (\S.*)$/;

const gitArgs = (root: string, args: string[]) => [GIT ?? fail('git is not in the macOS developer tools, /usr/bin, /usr/local/bin, /opt/homebrew/bin or Program Files'), [...NO_FSMONITOR, '-C', root, ...args]] as const;
const git = (root: string, ...args: string[]) => execFileSync(...gitArgs(root, args), { ...gitOptions(), encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function fail(message: string): never { throw new Error(message); }

const isLink = (path: string) => {
  try { return lstatSync(path).isSymbolicLink(); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
};
const list = (dir: string) => {
  try { return readdirSync(dir); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
};

// Whether git ignores the folder itself: git does not descend into an ignored folder, so no negation can expose a file in it.
// The folder must exist, or a rule for folders only (`dir/`) does not match.
function ignored(root: string) {
  const r = spawnSync(...gitArgs(root, ['check-ignore', '--', BASE]), { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.status === 0;
}

// The folder, local only: a link on its path or in it and tracked files in it are refused; else its line goes into info/exclude unless git already ignores it.
export function prepare(root: string): string {
  const dir = join(root, BASE);
  for (const rel of ['.cedarloom', BASE]) if (isLink(join(root, rel))) throw new Refused(`${rel} is a link`);
  for (const name of list(dir)) if (isLink(join(dir, name))) throw new Refused(`${BASE}/${name} is a link`);
  const hit = trackedAt(root, BASE);
  if (hit) throw new Refused(`${hit} is tracked`);
  // mode applies to a new folder only; no chmod of an existing one, since a swapped parent link would redirect it.
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!ignored(root)) {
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
    if (!ignored(root)) throw new Refused(`git does not ignore ${BASE}/ even with the line in info/exclude: a .gitignore rule keeps it`);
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

// sources.md: `## Sources` (one `- \`<id>\` required|proposed: <name>, <where>` line each), `## Watch list` (one `- <topic>` line each)
// and `## Skipped` (one `- <item>` line per coverage item the owner follows no source for).
export function parseSources(text: string): Sources {
  const result: Sources = { sources: [], watch: [], skipped: [] };
  const ids = new Set<string>();
  let section = '';
  text.split(/\r?\n/).forEach((line, i) => {
    const heading = /^## (.+)$/.exec(line);
    if (heading) { section = (heading[1] ?? '').trim(); return; }
    if (!line.startsWith('- ')) return;
    if (section === 'Watch list') { result.watch.push(line.slice(2).trim()); return; }
    if (section === 'Skipped') { result.skipped.push(line.slice(2).trim()); return; }
    if (section !== 'Sources') return;
    const bad = (why: string) => new BadInput(`sources.md:${i + 1}: ${why}: ${line}`);
    const m = LINE.exec(line);
    if (!m) throw bad('not a "- `<id>` required|proposed: <name>, <where>" line');
    const [, id = '', marker, name = '', where = ''] = m;
    if (!ID.test(id) || ids.has(id)) throw bad(ids.has(id) ? 'a second line with this id' : 'an id of lowercase letters, digits and dashes only');
    ids.add(id);
    const required = marker === 'required';
    const [, releases] = /^`([^`]+)` releases$/.exec(where) ?? [];
    const [, repo, path] = /^`([^`]+)` `([^`]+)`$/.exec(where) ?? [];
    if (releases !== undefined) {
      if (!REPO.test(releases)) throw bad('not an owner/repo');
      result.sources.push({ id, required, name, releases });
    } else if (repo !== undefined && path !== undefined) {
      if (!REPO.test(repo) || !FILE.test(path)) throw bad('not an owner/repo and a plain file path');
      result.sources.push({ id, required, name, repo, file: path });
    } else {
      const url = pageUrl(where);
      if (!url) throw bad('not `owner/repo` releases, `owner/repo` `<path>` or a public https URL');
      result.sources.push({ id, required, name, url });
    }
  });
  return result;
}

const PROGRAM_CALL = /(?<![\w.:])([\w.:]+)\(\s*(?:\[\s*)?(['"`])([^'"`\s]+)\2/g;
// The calls that start a program by name: Node.js, execa, Python subprocess, Go exec.Command, Rust Command::new and the usual lookup helpers.
const SPAWNS = /^(spawn|spawnsync|exec|execsync|execfile|execfilesync|execa|execasync|run|sh|program|programof|which|onpath|popen|call|check_call|check_output|command)$|(^|::)command::new$/i;

// What one tracked file builds on: manifest dependencies, workflow actions, base images and the programs the code starts by name.
// shortcut: line patterns, no manifest parser (pyproject `[project]` dependencies only, no Poetry); add a parser when a missed item matters.
export function items(path: string, text: string): Item[] {
  const out: Item[] = [];
  // An editor's byte-order mark would hide a line-start pattern's match on the first line.
  text = text.replace(/^\uFEFF/, '');
  // A name the agent looks up must be a package or image name: no variable, space or shell character.
  const add = (kind: Item['kind'], name: string | undefined) => { if (name && /^@?[\w.+:-]+(\/[\w.+:-]+)*$/.test(name)) out.push({ kind, name, file: path }); };
  const base = path.split('/').pop() ?? '';
  // Test fixtures declare what the tests need, not what the project builds on.
  if (/(^|\/)(tests?|__tests__|fixtures?)\//.test(path) || /[._-](test|spec)\.[^.]+$/.test(path)) return out;
  const all = (re: RegExp) => [...text.matchAll(re)].map((m) => m[1]);
  if (base === 'package.json') {
    let json: unknown;
    // A malformed package.json declares nothing.
    try { json = JSON.parse(text); } catch { return out; }
    const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
    for (const key of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const deps = object(json) ? json[key] : undefined;
      if (object(deps)) for (const name of Object.keys(deps)) if (!name.startsWith('@types/')) add('dependency', name);
    }
  } else if (/^requirements.*\.txt$/.test(base)) {
    // A URL or VCS line names no package.
    for (const line of text.split('\n')) if (!line.includes('://')) add('dependency', /^([A-Za-z0-9][\w.-]*)/.exec(line)?.[1]);
  } else if (base === 'pyproject.toml') {
    // The first `dependencies = [` alone: when its list finds no closing `]`, no later one does.
    const open = /^dependencies\s*=\s*\[/m.exec(text);
    const close = /([\s\S]*?)\]\s*(#.*)?$/my;
    close.lastIndex = open ? open.index + open[0].length : text.length + 1;
    const deps = (close.exec(text)?.[1] ?? '').replace(/#.*/g, '');
    // The first quoted name of each entry; a marker such as `python_version < '3.11'` sits inside the same string.
    for (const m of deps.matchAll(/(?:^|[,\n])[^\S\n]*["']([A-Za-z0-9][\w.-]*)/g)) add('dependency', m[1]);
  } else if (base === 'go.mod') {
    for (const line of text.split('\n')) if (!line.includes('// indirect')) add('dependency', /^\s*(?:require\s+)?([^\s.]+\.[^\s/]+\/\S+)\s+v\S+/.exec(line)?.[1]);
  } else if (base === 'Cargo.toml') {
    let deps = false;
    for (const line of text.split('\n')) {
      const header = /^\s*\[([^\]]+)\]/.exec(line)?.[1];
      if (header !== undefined) {
        deps = /(^|\.)(dev-|build-)?dependencies$/.test(header);
        add('dependency', /(?:^|\.)(?:dev-|build-)?dependencies\.([\w-]+)$/.exec(header)?.[1]);
      } else if (deps) add('dependency', /^([\w-]+)\s*=/.exec(line)?.[1]);
    }
  } else if (base === 'Gemfile') {
    for (const name of all(/^[ \t]*gem\s+['"]([^'"]+)['"]/gm)) add('dependency', name);
  } else if (/\.ya?ml$/.test(base) && (/(^|\/)\.github\//.test(path) || /^action\.ya?ml$/.test(base))) {
    for (const uses of all(/^[ \t]*(?:-[ \t]*)?uses:\s*['"]?([^'"\s@#]+)@/gm)) if (!uses?.startsWith('./') && !uses?.startsWith('docker://')) add('action', uses?.split('/').slice(0, 2).join('/'));
  }
  if (/^(Dockerfile|Containerfile)(\..+)?$|\.(Dockerfile|dockerfile|Containerfile)$/.test(base)) {
    const stages = new Set<string>();
    for (const m of text.matchAll(/^[ \t]*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/gim)) {
      if (m[1] && m[1] !== 'scratch' && !stages.has(m[1].toLowerCase())) add('image', image(m[1]));
      if (m[2]) stages.add(m[2].toLowerCase());
    }
  } else if (/^\.?devcontainer\.json$/.test(base)) {
    add('image', image(/"image"\s*:\s*"([^"]+)"/.exec(text)?.[1]));
  } else if (/^(docker-)?compose.*\.ya?ml$/.test(base)) {
    for (const name of all(/^[ \t]*image:\s*['"]?([^'"\s#]+)/gm)) add('image', image(name));
  } else if (/\.([cm]?[jt]s|[jt]sx|py|go|rs|rb)$/.test(base)) {
    for (const m of text.matchAll(PROGRAM_CALL)) {
      const [, callee = '', , arg = ''] = m;
      if (SPAWNS.test(callee.split('.').pop() ?? '') && /^([A-Za-z][\w.+-]*|\/[\w./+-]+)$/.test(arg)) add('program', arg.split('/').pop());
    }
  }
  return out;
}

// An image reference without its tag or digest: `node:22-slim` is `node`.
const image = (ref: string | undefined) => ref?.replace(/@[\s\S]*$/, '').replace(/:[^/:]*$/, '');

const KIND = /-(releases|changelog|docs|blog|news)$/;

// Whether a source covers the item `name`. An id names the item or its last segment, alone or with a kind suffix (`gh`, `gh-docs`);
// a repository is the item (`actions/checkout`, `host/owner/repo`), or its name is a bare item (`typescript`) or a scope (`@docusaurus/core`).
function covers(sources: Source[]): (name: string) => boolean {
  const ids = new Set(sources.flatMap((s) => [s.id, s.id.replace(KIND, '')]));
  const repos = sources.flatMap((s) => ('releases' in s ? [s.releases] : 'repo' in s ? [s.repo] : [])).map((r) => r.toLowerCase());
  const names = new Set(repos.map((r) => r.split('/')[1]));
  return (name) => {
    const n = name.toLowerCase().replace(/\/v\d+$/, '');
    const parts = n.split('/');
    const scope = n.startsWith('@') ? parts[0]?.slice(1) : undefined;
    return ids.has((parts.at(-1) ?? '').replace(/[_.]/g, '-')) || repos.includes(n) || repos.includes(parts.slice(-2).join('/'))
      || (parts.length === 1 && names.has(n)) || (scope !== undefined && (names.has(scope) || ids.has(scope)));
  };
}

// Each item the checkout builds on that no source covers and the owner did not skip, once, with the first file that names it.
export function missing(checkout: string, files: string[], { sources, skipped }: Sources): Item[] {
  const covered = covers(sources);
  const skip = new Set(skipped.map((s) => s.toLowerCase()));
  const seen = new Set<string>();
  const out: Item[] = [];
  for (const file of files) {
    // One descriptor for the type check and the read: a link, a submodule or a deleted file is not this checkout's text,
    // and a file over 1 MB is generated or vendored.
    let fd: number;
    try {
      fd = openSync(join(checkout, file), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    } catch (e) {
      if (['ELOOP', 'ENOENT', 'EISDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) continue;
      throw e;
    }
    let text: string | undefined;
    try {
      const stat = fstatSync(fd);
      if (stat.isFile() && stat.size <= 1 << 20) text = readFileSync(fd, 'utf8');
    } finally {
      closeSync(fd);
    }
    for (const item of text === undefined ? [] : items(file, text)) {
      const id = `${item.kind} ${item.name}`;
      if (seen.has(id) || skip.has(item.name.toLowerCase()) || covered(item.name)) continue;
      seen.add(id);
      out.push(item);
    }
  }
  return out;
}

// The main worktree of the clone, so every worktree shares one scout folder.
function mainWorktree(cwd: string): string {
  const [first = '', ...attributes] = git(cwd, 'worktree', 'list', '--porcelain', '-z').split('\0\0')[0]?.split('\0') ?? [];
  if (attributes.includes('bare')) throw new Refused('the clone is bare: run the scout in a clone with a main worktree');
  return first.replace(/^worktree /, '');
}

export function run(cwd: string): string {
  const folder = prepare(mainWorktree(cwd));
  const checkout = git(cwd, 'rev-parse', '--show-toplevel');
  const file = join(folder, 'sources.md');
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  let parsed: Sources = { sources: [], watch: [], skipped: [] };
  if (fd !== undefined) {
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${BASE}/sources.md is no regular file`);
      parsed = parseSources(readFileSync(fd, 'utf8'));
    } finally {
      closeSync(fd);
    }
  }
  return JSON.stringify({ folder, ...parsed, missing: missing(checkout, git(checkout, 'ls-files', '-z').split('\0').filter(Boolean), parsed) }, null, 2);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    console.log(run(process.cwd()));
  } catch (e) {
    console.error((e as Error).message.split('\n')[0]);
    process.exitCode = e instanceof Refused ? 1 : e instanceof BadInput ? 2 : 3;
  }
}
