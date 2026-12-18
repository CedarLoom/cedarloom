// Instruction-file discovery, Markdown link/prose parsing, and dead-reference checks shared by lint.mts and repo checks.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';

const CONFIG = '.github/token-budget.json';
const INCLUDE = [
  '**/CLAUDE.md', '**/AGENTS.md', '.claude/rules/**/*.md', '.claude/skills/**/*.md', '.claude/agents/**/*.md', '.claude/commands/**/*.md',
  'plugins/*/skills/**/*.md', 'plugins/*/agents/**/*.md', 'plugins/*/rules/**/*.md',
  'docs/agents/**/*.md',
];
const EXCLUDE = ['**/node_modules/**', '**/CHANGELOG.md'];

type RawConfig = { include?: string[]; exclude?: string[]; ignoreRefs?: string[] };
export type Config = ReturnType<typeof loadConfig>;
type Ref = { file: string; line: number; kind: string; target: string; level: string };

export const linesOf = (text: string): string[] => (text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/));
const byCodeUnit = (a: string, b: string) => Number(a > b) - Number(a < b);

type GlobStep = 'dirs' | 'all' | 'name' | 'one' | { char: string };
// Whether a path matches glob: * any run of characters but /, ** any run, **/ any folders or none, ? one character but /. Linear in the
// path's length, whatever the glob.
export function globMatcher(glob: string) {
  const steps: GlobStep[] = [];
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') { i++; steps.push('dirs'); } else steps.push('all');
    } else steps.push(c === '*' ? 'name' : c === '?' ? 'one' : { char: c });
  }
  const enter = (states: Set<number>, i: number) => {
    for (; ; i++) {
      const id = steps[i] === 'dirs' ? -1 - i : i;
      if (states.has(id)) return;
      states.add(id);
      if (i === steps.length || typeof steps[i] === 'object' || steps[i] === 'one') return;
    }
  };
  return (path: string) => {
    let states = new Set<number>();
    enter(states, 0);
    for (const c of path.split('')) {
      const next = new Set<number>();
      for (const id of states) {
        if (id < 0) { next.add(id); if (c === '/') enter(next, -id); continue; }
        const step = steps[id];
        if (step === undefined) continue;
        if (typeof step === 'object') { if (step.char === c) enter(next, id + 1); }
        else if (step === 'one') { if (c !== '/') enter(next, id + 1); }
        else if (step === 'all' || c !== '/') enter(next, id);
      }
      if (!next.size) return false;
      states = next;
    }
    return states.has(steps.length);
  };
}

// Never read through a link at the config or its folder: a repository could point either at a file outside it.
export function loadConfig(root: string) {
  const file = join(root, CONFIG);
  let raw: RawConfig = {};
  try {
    if (realpathSync(file) !== join(realpathSync(root), CONFIG)) throw new Error(`${CONFIG}: a symlink or in a symlinked folder: not read`);
    raw = JSON.parse(readFileSync(file, 'utf8')) as RawConfig;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${CONFIG}: a symlink or in a symlinked folder: not read`);
    } else {
      throw e;
    }
  }
  return { include: raw.include ?? INCLUDE, exclude: raw.exclude ?? EXCLUDE, ignoreRefs: raw.ignoreRefs ?? [] };
}

function walk(root: string, dir = ''): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.git' || entry.name === 'node_modules') return [];
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(root, path) : [path];
  });
}

// git from a system folder, so the PATH search does not decide which program runs. On macOS the developer tools' git comes
// before /usr/bin/git, a shim that runs it through xcrun, which fails in sandboxes when it cannot write its cache.
const GIT = ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git', '/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git', join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe')].find((p) => existsSync(p));

const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/i;
const gitEnv = () => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k))));
};

const NO_FSMONITOR = ['-c', 'core.fsmonitor=false'];
const gitOptions = () => ({ env: gitEnv(), windowsHide: true, timeout: 60_000, killSignal: 'SIGKILL' as const });

const gitAtOrAbove = (dir: string): boolean => existsSync(join(dir, '.git')) || (dirname(dir) !== dir && gitAtOrAbove(dirname(dir)));

// Tracked and untracked files that git does not ignore; outside a git repository (no .git in root or above) or without git, every file.
export function repoFiles(root: string): string[] {
  if (!GIT) return walk(root);
  const r = spawnSync(GIT, [...NO_FSMONITOR, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { ...gitOptions(), cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status === 0) return r.stdout.split('\0').filter(Boolean);
  if (r.status === 128 && !gitAtOrAbove(resolve(root))) return walk(root);
  throw new Error(`git ls-files failed in ${root}: ${r.error?.message ?? r.stderr.trim().split('\n')[0]}`);
}

function ignored(root: string, path: string) {
  if (!GIT) return false;
  try {
    execFileSync(GIT, [...NO_FSMONITOR, 'check-ignore', '-q', '--', path], { ...gitOptions(), cwd: root, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function inRepo(root: string, path: string) {
  try {
    const top = realpathSync(root);
    const real = realpathSync(join(root, path));
    if (!real.startsWith(top + sep) || !statSync(real).isFile()) return false;
    const target = relative(top, real).split(sep).join('/');
    return real === join(top, path) || (!target.split('/').includes('.git') && !ignored(root, target));
  } catch {
    return false;
  }
}

export function scope(root: string, cfg: Config) {
  const inc = cfg.include.map(globMatcher);
  const exc = cfg.exclude.map(globMatcher);
  return [...new Set(repoFiles(root))].filter((p) => inc.some((match) => match(p)) && !exc.some((match) => match(p)) && inRepo(root, p)).sort(byCodeUnit);
}

export const SKILL = /(^|\/)skills\/[^/]+\/SKILL\.md$/;
export const AGENT = /(^|\/)(\.claude|plugins\/[^/]+(\/claude-code)?)\/agents\/.+\.md$/;
export const COMMAND = /^\.claude\/commands\/.+\.md$/;

export function yamlChild(text: string, map: string, key: string) {
  let inMap = false;
  let indent: number | undefined;
  for (const line of linesOf(text)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const lead = /^ */.exec(line)![0].length;
    if (!lead) { inMap = line.replace(/\s*(#.*)?$/, '') === `${map}:`; indent = undefined; continue; }
    if (!inMap || lead !== (indent ??= lead)) continue;
    const value = /^\s*([\w-]+):\s*("(?:[^"\\]|\\.)*"|.*?)(?:\s+#.*)?\s*$/.exec(line);
    if (value?.[1] === key) return value[2];
  }
  return undefined;
}

const IMPORT = /(^|\s)@([\w./-]*[/.][\w/-]+)/g;
export const importsOf = (path: string, text: string) => [...prose(linesOf(text))].flatMap(([, line]) => [...line.replace(/`[^`]*`/g, ' ').matchAll(IMPORT)].map((m) => posix.join(posix.dirname(path), m[2]!)));

// Lines outside code fences, as [1-based number, text].
export function* prose(lines: string[]): Generator<[number, string]> {
  let fence: string | undefined;
  let item = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const [, indent, mark] = /^([ \t]*)(`{3,}|~{3,})?/.exec(line)!;
    if (mark && (indent!.length <= 3 || item)) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = undefined;
      continue;
    }
    if (fence) continue;
    const marker = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/.exec(line)?.[0];
    if (marker) item = marker.length;
    else if (line.trim() && indent!.length < item) item = 0;
    yield [i + 1, line];
  }
}

export const RULE = /\b(never|must not|do not|don't|may not|forbidden|prohibited)\b/i;
const HEADING = /^ {0,3}(#{1,6})[ \t](.*)$/;

const headingText = (text: string) => {
  const t = text.trim();
  let end = t.length;
  while (end > 0 && t[end - 1] === '#') end--;
  return t.slice(0, end).trimEnd();
};
const slug = (heading: string) => heading.replace(/\[([^[\]]*)\]\([^()]*\)/g, '$1').replace(/[`*]/g, '').trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');

function anchorsOf(text: string) {
  const out = new Set<string>();
  const seen = new Map<string, number>();
  for (const [, line] of prose(linesOf(text))) {
    for (const [, id] of line.matchAll(/<[a-z]+\s[^<>]*\b(?:name|id)="([^"]+)"/g)) out.add(id!.toLowerCase());
    const h = HEADING.exec(line);
    if (!h) continue;
    const base = slug(headingText(h[2]!));
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
}

const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export function pathOf(token: string) {
  let end = token.length;
  while (end > 0 && '.,;:'.includes(token[end - 1]!)) end--;
  const t = token.slice(0, end);
  const hash = t.indexOf('#');
  if (hash >= 0) return t.slice(0, hash);
  const colon = t.lastIndexOf(':');
  return colon >= 0 && /^\d+(?:-\d+)?$/.test(t.slice(colon + 1)) ? t.slice(0, colon) : t;
}

const CHAR = String.raw`\\.|[^()\s\\]`;
const nest = (inner: string): string => String.raw`\((?:${CHAR}${inner})*\)`;
const DESTINATION = String.raw`(?:<((?:\\.|[^<>\n\\])*)>|(?!<)((?:${CHAR}|${nest(`|${nest(`|${nest('')}`)}`)})+))`;
const TITLE = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\))`;
const INLINE = new RegExp(String.raw`\]\(\s*${DESTINATION}(?:\s+${TITLE})?\s*\)`, 'g');
const DEFINITION = new RegExp(String.raw`^ {0,3}\[(?!\^)[^\]]+\]:\s*${DESTINATION}(?:\s+${TITLE})?\s*$`);
const unescape = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');

export const PLUGIN_ROOT = '${CLAUDE_PLUGIN_ROOT}/';

function pluginFolder(root: string, dir: string) {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, '.claude-plugin', 'plugin.json')) || basename(dirname(d)) === 'plugins') return d;
    if (d === root || d === dirname(d)) return undefined;
  }
}

const blankCode = (line: string) => line.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
const LABEL = /^ {0,3}\[(?!\^)[^\]]+\]:\s*$/;
const lineLinks = (plain: string, next?: string) => {
  const definition = DEFINITION.exec(next !== undefined && LABEL.test(plain) ? `${plain} ${next}` : plain);
  return [...plain.matchAll(INLINE), ...(definition ? [definition] : [])].map((m) => unescape(m[1] ?? m[2]!));
};
const rowLinks = (rows: [number, string][], j: number) => lineLinks(blankCode(rows[j]![1]), rows[j + 1]?.[0] === rows[j]![0] + 1 ? blankCode(rows[j + 1]![1]) : undefined);

export const links = (text: string) => {
  const rows = [...prose(linesOf(text))];
  return rows.flatMap(([line], j) => rowLinks(rows, j).map((target) => [line, target] as const));
};

// Dead references: links, heading anchors and CLAUDE.md imports are errors; a backticked path is a warning, as that match is a heuristic.
export function deadRefs(root: string, cfg: Config, paths = scope(root, cfg)) {
  const out: Ref[] = [];
  const anchors = new Map<string, Set<string> | null>();
  const anchorsIn = (abs: string) => {
    if (anchors.has(abs)) return anchors.get(abs)!;
    try {
      const parsed = anchorsOf(readFileSync(abs, 'utf8'));
      anchors.set(abs, parsed);
      return parsed;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') {
        anchors.set(abs, null);
        return null;
      }
      throw e;
    }
  };
  for (const file of paths) {
    const abs = join(root, file);
    const dir = dirname(abs);
    const imports = /(^|\/)CLAUDE(\.local)?\.md$/.test(file);
    const rows = [...prose(linesOf(readFileSync(abs, 'utf8')))];
    for (const [j, [line, raw]] of rows.entries()) {
      const plain = blankCode(raw);
      const dead = (kind: string, target: string, level = 'error') => { if (!cfg.ignoreRefs.includes(target)) out.push({ file, line, kind, target, level }); };
      for (const target of rowLinks(rows, j)) {
        if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue;
        const [path, fragment] = target.split('#');
        const clean = decode(path!.split('?')[0]!);
        const plugin = clean.startsWith(PLUGIN_ROOT) && pluginFolder(root, dir);
        const to = !clean ? abs : plugin ? join(plugin, clean.slice(PLUGIN_ROOT.length)) : clean.startsWith('/') ? join(root, clean) : join(dir, clean);
        if (fragment && to.endsWith('.md') && inRepo(root, relative(root, to))) {
          const found = anchorsIn(to);
          if (found === null) dead('link', target);
          else if (!found.has(decode(fragment).toLowerCase())) dead('anchor', target);
        } else if (!statSync(to, { throwIfNoEntry: false })) {
          dead('link', target);
        }
      }
      if (imports) for (const [, , target] of plain.matchAll(IMPORT)) if (!statSync(join(dir, target!), { throwIfNoEntry: false })) dead('import', `@${target}`);
      for (const [, token] of raw.matchAll(/`([^`\s]+)`/g)) {
        const path = pathOf(token!);
        if (!/^(\.{1,2}\/)?[\w@.-]+(\/[\w@.-]+)+\/?$/.test(path)) continue;
        if ([dir, root].some((base) => statSync(join(base, path), { throwIfNoEntry: false }))) continue;
        const first = path.split('/')[0]!;
        if (first === '.git' || first === '.cedarloom') continue;
        if (first.startsWith('.') ? /^\.{1,2}$/.test(first) || statSync(join(root, first), { throwIfNoEntry: false }) : [dir, root].some((base) => statSync(join(base, first), { throwIfNoEntry: false }))) dead('path', token!, 'warning');
      }
    }
  }
  return out;
}
