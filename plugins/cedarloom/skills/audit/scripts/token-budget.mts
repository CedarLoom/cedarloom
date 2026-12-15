#!/usr/bin/env node
// Token budget for instruction files and docs: estimated tokens per file, protected spans, cuts by line range, dead references.
// Usage: node token-budget.mts <measure|protect|cut|baseline|check> [options]   (USAGE below; exit 0 ok, 1 check failed, 2 usage error or a failure such as git's)
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { help } from '../../../core/help.mts';

const USAGE = `node token-budget.mts <command> [--root <dir>]
  measure [files...] [--json]        lines, bytes, estimated, always-loaded and listed tokens and sha256 per file
  protect --suggest [files...]       candidate spans that must stay, as JSON line ranges
  protect --add <file>:<start>-<end> ...   copy these lines into the protect list of the config
  cut --plan <plan.json> [--apply]   check a cut plan; write the cuts only with --apply
  baseline [--write]                 print the current counts; --write stores them in the config
  check [--against <measure.json>]   token change, protected spans, dead references, budgets
        [--budget-only]              fail only above a budget; the rest becomes a warning`;

const CONFIG = '.github/token-budget.json';
const INCLUDE = [
  '**/CLAUDE.md', '**/AGENTS.md', '.claude/rules/**/*.md', '.claude/skills/**/*.md', '.claude/agents/**/*.md', '.claude/commands/**/*.md',
  'plugins/*/skills/**/*.md', 'plugins/*/agents/**/*.md', 'plugins/*/rules/**/*.md',
  'docs/agents/**/*.md',
];
const EXCLUDE = ['**/node_modules/**', '**/CHANGELOG.md'];

// The config file as JSON.parse gives it, unchecked: budgetErrors checks the budget, the rest is read as typed here.
type Protect = { file: string; text: string };
type RawConfig = { include?: string[]; exclude?: string[]; budget?: unknown; alwaysLoadedFiles?: string[]; protect?: Protect[]; baseline?: Record<string, number>; ignoreRefs?: string[] };
type Budget = { alwaysLoaded?: number; listed?: number; files?: Record<string, number>; skills?: unknown };
export type Config = ReturnType<typeof loadConfig>;
type FileInfo = { lines: number; bytes: number; tokens: number; listed: number; sha256: string; always?: number };
type Measure = ReturnType<typeof measure>;
// A front matter field; parts are dropped once value is set.
type Field = { parts?: string[]; line: number; end: number; value?: string };
type Range = { start: number; end: number; reason: string };
type Cut = { file: string; start: number; end: number; reason?: string; sha256?: string };
type Plan = { cuts?: Cut[] };
type Ref = { file: string; line: number; kind: string; target: string; level: string };
type Options = { _: string[]; root?: string; plan?: string; against?: string; json?: boolean; suggest?: boolean; add?: boolean; apply?: boolean; write?: boolean; 'budget-only'?: boolean };

// A token is counted as four bytes: an offline estimate. Compare changes, not absolute values.
const tokensOf = (text: string) => Math.ceil(Buffer.byteLength(text, 'utf8') / 4);
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
export const linesOf = (text: string): string[] => (text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/));
const sum = (values: number[]) => values.reduce((n, v) => n + v, 0);
// Code-unit order, the same on every machine: localeCompare would follow the locale and reorder the stored baseline.
const byCodeUnit = (a: string, b: string) => Number(a > b) - Number(a < b);

// A glob as a matcher: `**/` any folders or none, `**` anything, `*` anything but `/`, `?` one character but `/`. It runs the
// pattern's states side by side, so a config's glob costs at most its length times the path's: a regular expression backtracks.
type GlobStep = 'dirs' | 'all' | 'name' | 'one' | { char: string };
function globMatcher(glob: string) {
  const steps: GlobStep[] = [];
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') { i++; steps.push('dirs'); } else steps.push('all');
    } else steps.push(c === '*' ? 'name' : c === '?' ? 'one' : { char: c });
  }
  // Entering a step that can match nothing enters the next one too. A `dirs` step i is the state -1 - i, which ends only at a `/`.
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
    // By UTF-16 code unit, as the glob's characters are read.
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

// The raw config is what `protect --add` and `baseline --write` write back; the defaults never land in the file. Never read through
// a link at the config or its folder, for the reason saveConfig gives.
export function loadConfig(root: string) {
  const file = join(root, CONFIG);
  if (existsSync(file) && realpathSync(file) !== join(realpathSync(root), CONFIG)) throw new Error(`${CONFIG}: a symlink or in a symlinked folder: not read`);
  const raw: RawConfig = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  // A protect entry names its file as measure does (`./AGENTS.md` is `AGENTS.md`), so that the guard finds the file a cut changes.
  const protect = (raw.protect ?? []).map((p) => ({ ...p, file: posix.normalize(p.file) }));
  return { raw, include: raw.include ?? INCLUDE, exclude: raw.exclude ?? EXCLUDE, budget: (raw.budget ?? {}) as Budget, alwaysLoadedFiles: raw.alwaysLoadedFiles ?? [], protect, baseline: raw.baseline ?? {}, ignoreRefs: raw.ignoreRefs ?? [] };
}

// Never through a link at the config or its folder: a repository could point either at a file outside it.
function saveConfig(root: string, raw: RawConfig) {
  const dir = dirname(join(root, CONFIG));
  mkdirSync(dir, { recursive: true });
  if (realpathSync(dir) !== join(realpathSync(root), dirname(CONFIG))) throw new Error(`${dirname(CONFIG)}: a symlink or in a symlinked folder: not written`);
  const fd = openSync(join(root, CONFIG), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
  try { writeFileSync(fd, `${JSON.stringify(raw, null, 2)}\n`); } finally { closeSync(fd); }
}

function walk(root: string, dir = ''): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.git' || entry.name === 'node_modules') return [];
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(root, path) : [path];
  });
}

// git from a system folder, so the PATH search does not decide which program runs. On macOS the developer tools' git comes
// before /usr/bin/git, a shim that runs it through xcrun, which fails in Claude Code's sandbox when it cannot write its cache.
export const GIT = ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git', '/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git', join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe')].find((p) => existsSync(p));

// Started from a hook or `git rebase --exec`, these variables name another repository or index and carry that command's -c settings;
// outside a hook the GIT_CONFIG_* ones are the caller's own settings (safe.directory of a checkout another user owns) and reach git.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/i;
const gitEnv = () => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k))));
};

// No fsmonitor, which the repository's configuration could start; a git that hangs is killed after a minute.
export const NO_FSMONITOR = ['-c', 'core.fsmonitor=false'];
export const gitOptions = () => ({ env: gitEnv(), windowsHide: true, timeout: 60_000, killSignal: 'SIGKILL' as const });

// A file git tracks at a folder above `base` or at or under `base` (a relative path), or undefined. Matched without regard to case,
// and by each path as written and as stored on disk: a case-insensitive or HFS+ file system opens .CedarLoom or a name with an
// ignored character at the same folder.
export function trackedAt(root: string, base: string) {
  if (!GIT) throw new Error('git is not in the macOS developer tools, /usr/bin, /usr/local/bin, /opt/homebrew/bin or Program Files');
  const real = realpathSync.native(root);
  const names = (rel: string) => {
    try { return [rel, relative(real, realpathSync.native(join(root, rel))).split(sep).join('/')]; } catch (e) { const { code } = e as NodeJS.ErrnoException; if (code === 'ENOENT' || code === 'ENOTDIR') return [rel]; throw e; }
  };
  const parts = base.split('/');
  const above = parts.slice(0, -1).flatMap((_, i) => names(parts.slice(0, i + 1).join('/'))).map((p) => p.toLowerCase());
  const bases = names(base).map((p) => p.toLowerCase());
  // --no-literal-pathspecs: GIT_LITERAL_PATHSPECS in the environment makes git refuse --icase-pathspecs.
  const tracked = execFileSync(GIT, [...NO_FSMONITOR, '-C', root, '--no-literal-pathspecs', '--icase-pathspecs', 'ls-files', '-z', '--', ...new Set([...above, ...bases])], { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).split('\0');
  return tracked.find((p) => p && (above.includes(p.toLowerCase()) || bases.some((b) => p.toLowerCase() === b || p.toLowerCase().startsWith(`${b}/`))));
}

// Whether `dir` or a folder above it holds a .git entry, intact or not.
const gitAtOrAbove = (dir: string): boolean => existsSync(join(dir, '.git')) || (dirname(dir) !== dir && gitAtOrAbove(dirname(dir)));

// Tracked and untracked files that git does not ignore; outside a git repository (no .git in root or above) or without git, every file.
// Any other git failure (a timeout, dubious ownership, a damaged .git) throws: every file would count the ones git ignores.
export function repoFiles(root: string): string[] {
  if (!GIT) return walk(root);
  const r = spawnSync(GIT, [...NO_FSMONITOR, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { ...gitOptions(), cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status === 0) return r.stdout.split('\0').filter(Boolean);
  if (r.status === 128 && !gitAtOrAbove(resolve(root))) return walk(root);
  throw new Error(`git ls-files failed in ${root}: ${r.error?.message ?? r.stderr.trim().split('\n')[0]}`);
}

// Whether git ignores `path`; false outside a git repository, without git, or when git cannot check the path (exit 128).
function ignored(root: string, path: string) {
  if (!GIT) return false;
  try {
    execFileSync(GIT, [...NO_FSMONITOR, 'check-ignore', '-q', '--', path], { ...gitOptions(), cwd: root, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Whether `path` resolves, links followed, to a regular file of the repository: a tracked link can point anywhere, a FIFO would hang the read.
// A link's target must be a file git could list too, so that no link reads .git or an ignored file such as .env.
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

// The paths a command names, each checked as scope checks the files it lists.
function named(root: string, paths: string[]) {
  return paths.map((p) => {
    if (!inRepo(root, p)) throw new Error(`${p}: not a regular file in the repository`);
    return posix.normalize(p);
  });
}

// The files include and exclude select, as git lists them; scope keeps those inRepo accepts.
function selected(root: string, cfg: Config) {
  const inc = cfg.include.map(globMatcher);
  const exc = cfg.exclude.map(globMatcher);
  return [...new Set(repoFiles(root))].filter((p) => inc.some((match) => match(p)) && !exc.some((match) => match(p)) && existsSync(join(root, p))).sort(byCodeUnit);
}
export const scope = (root: string, cfg: Config) => selected(root, cfg).filter((p) => inRepo(root, p));

// Front matter as `key: value` fields (quotes dropped) with their first and last line, and the number of its closing `---` line;
// end 0 when there is none. Indented lines continue the field above: a folded or literal block, or a wrapped value.
function frontMatter(lines: string[]): { fields: Record<string, Field>; end: number } {
  if (lines[0] !== '---') return { fields: {}, end: 0 };
  const close = lines.indexOf('---', 1);
  if (close < 0) return { fields: {}, end: 0 };
  const fields: Record<string, Field> = {};
  let last: Field | undefined;
  for (let i = 1; i < close; i++) {
    const kv = /^([A-Za-z][\w-]*):(.*)$/.exec(lines[i]!);
    if (kv) last = fields[kv[1]!] = { parts: [kv[2]!.trim()], line: i + 1, end: i + 1 };
    else if (last && /^\s+\S/.test(lines[i]!)) { last.parts!.push(lines[i]!.trim()); last.end = i + 1; }
  }
  for (const f of Object.values(fields)) {
    const parts = /^[|>][1-9+-]*$/.test(f.parts![0]!) ? f.parts!.slice(1) : f.parts!;
    f.value = parts.join(' ').replace(/^(["'])(.*)\1$/, '$2');
    delete f.parts;
  }
  return { fields, end: close + 1 };
}

export const SKILL = /(^|\/)skills\/[^/]+\/SKILL\.md$/;
export const AGENT = /(^|\/)(\.claude|plugins\/[^/]+(\/claude-code)?)\/agents\/.+\.md$/;
export const COMMAND = /^\.claude\/commands\/.+\.md$/;

// The value of `key` as a direct child of the top-level map `map` in a YAML text, as written: a double-quoted string with its
// quotes, else up to a comment, which starts at a # after a space. Blank and comment lines are skipped. Undefined when the key is not there.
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

// A skill whose agents/openai.yaml sets `allow_implicit_invocation: false` as a direct child of `policy` is not listed in Codex;
// Codex does not read .claude/skills.
function codexHides(root: string, path: string) {
  if (path.startsWith('.claude/')) return true;
  const yaml = join(dirname(path), 'agents', 'openai.yaml');
  return inRepo(root, yaml) && yamlChild(readFileSync(join(root, yaml), 'utf8'), 'policy', 'allow_implicit_invocation') === 'false';
}

// The description line of a skill or command the model can start, or of a subagent: it sits in every session's listing.
// A skill counts as listed when either agent lists it; Claude Code hides one with `disable-model-invocation: true`
// (https://code.claude.com/docs/en/skills). A .claude/commands file is a skill to Claude Code; Codex does not read it.
function routing(path: string, lines: string[], root: string) {
  const { fields } = frontMatter(lines);
  const hidden = fields['disable-model-invocation']?.value === 'true';
  const listed = (SKILL.test(path) && !(hidden && codexHides(root, path))) || (COMMAND.test(path) && !hidden) || AGENT.test(path);
  return listed && fields['description'] ? fields : null;
}

// Listing cost: name and description, and for a skill `when_to_use`, cut at 1,536 characters as Claude Code cuts them.
// A command has no `name` field: the file name is its name.
function listedTokens(path: string, lines: string[], root = '.') {
  const fields = routing(path, lines, root);
  if (!fields) return 0;
  const text = [fields['description']!.value, fields['when_to_use']?.value].filter(Boolean).join(' ');
  const command = COMMAND.test(path);
  return tokensOf(`${command ? posix.basename(path, '.md') : fields['name']?.value ?? ''}: ${SKILL.test(path) || command ? text.slice(0, 1536) : text}`);
}

const ROOT_INSTRUCTIONS = /^(\.claude\/)?(CLAUDE|AGENTS)\.md$/;
const IMPORT = /(^|\s)@([\w./-]*[/.][\w/-]+)/g;
export const importsOf = (path: string, text: string) => [...prose(linesOf(text))].flatMap(([, line]) => [...line.replace(/`[^`]*`/g, ' ').matchAll(IMPORT)].map((m) => posix.join(posix.dirname(path), m[2]!)));

// Text every session loads in at least one agent, so the sum is an upper bound. Counted whole: root CLAUDE.md and AGENTS.md
// (also in .claude/), root .claude/rules without `paths`, the files in alwaysLoadedFiles, and in-scope files these import up to
// four hops (https://code.claude.com/docs/en/memory). Every other file counts its listing text.
// Returns the always-loaded text it cannot count: imported files in the repository that git does not ignore outside the
// measured set, and alwaysLoadedFiles patterns that match no measured file.
function classify(root: string, cfg: Config, files: Record<string, FileInfo>, texts: Record<string, string>) {
  const extra = cfg.alwaysLoadedFiles.map(globMatcher);
  const unscopedRule = (p: string) => /^\.claude\/rules\/.+\.md$/.test(p) && !('paths' in frontMatter(linesOf(texts[p]!)).fields);
  const paths = Object.keys(files);
  const unmeasured = cfg.alwaysLoadedFiles.filter((_, i) => !paths.some((p) => extra[i]!(p))).map((g) => `alwaysLoadedFiles ${g} matches no measured file`);
  let hop = paths.filter((p) => ROOT_INSTRUCTIONS.test(p) || unscopedRule(p) || extra.some((match) => match(p)));
  const whole = new Set(hop);
  for (let depth = 0; depth < 4 && hop.length; depth++) {
    const next = new Set<string>();
    for (const from of hop) {
      for (const p of importsOf(from, texts[from]!)) {
        if (Object.hasOwn(files, p)) { if (!whole.has(p)) next.add(p); }
        else if (!p.startsWith('../') && isFile(join(root, p)) && !ignored(root, p)) unmeasured.push(`${p}: loads every session (imported by ${from}) but is not measured (include, exclude)`);
      }
    }
    hop = [...next];
    for (const p of hop) whole.add(p);
  }
  // A CLAUDE.md that links to AGENTS.md is one text: count each target once.
  const seen = new Set<string>();
  for (const [p, f] of Object.entries(files)) {
    const real = whole.has(p) ? realpathSync(join(root, p)) : null;
    f.always = real && !seen.has(real) ? f.tokens : f.listed;
    if (real) seen.add(real);
  }
  return [...new Set(unmeasured)];
}

export function measure(root: string, cfg: Config, only: string[] = []) {
  const files: Record<string, FileInfo> = {};
  const texts: Record<string, string> = {};
  const picked = only.length ? named(root, only) : selected(root, cfg);
  const refused = picked.filter((p) => !inRepo(root, p));
  for (const path of picked.filter((p) => !refused.includes(p))) {
    const text = texts[path] = readFileSync(join(root, path), 'utf8');
    files[path] = { lines: linesOf(text).length, bytes: Buffer.byteLength(text, 'utf8'), tokens: tokensOf(text), listed: listedTokens(path, linesOf(text), root), sha256: sha256(text) };
  }
  const unmeasured = [...refused.map((p) => `${p}: not measured: a link out of the repository, into .git, to a file git ignores or to no regular file`), ...classify(root, cfg, files, texts)];
  const all = Object.values(files);
  return { files, total: sum(all.map((f) => f.tokens)), listed: sum(all.map((f) => f.listed)), alwaysLoaded: sum(all.map((f) => f.always!)), unmeasured };
}

// The 1-based line range that holds a protected span, whatever the line breaks and spacing are now; null when the text is gone.
function locate(lines: string[], span: string) {
  const starts: [number, number][] = [];
  let joined = '';
  lines.forEach((line, i) => {
    const n = norm(line);
    if (!n) return;
    if (joined) joined += ' ';
    starts.push([joined.length, i + 1]);
    joined += n;
  });
  const at = joined.indexOf(span);
  if (at < 0) return null;
  const lineAt = (offset: number) => starts.findLast(([o]) => o <= offset)![1];
  return { start: lineAt(at), end: lineAt(at + span.length - 1) };
}

// Lines outside code fences, as [1-based number, text]. A fence is indented up to 3 spaces, inside a list item by any amount;
// deeper at the top level, it is indented code.
export function* prose(lines: string[]): Generator<[number, string]> {
  let fence: string | undefined;
  // The content column of the open list item, 0 outside a list.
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
const LEGAL = /\b(licen[sc]e[sd]?|copyright|SPDX-License-Identifier|warranty|liabilit(y|ies)|trademarks?)\b/i;
const SECTION = /\b(never|safety|security|legal|licen[sc]e|constraints?|rules|decisions?)\b/i;
const ITEM = /^\s*([-*+]|\d+[.)])\s/;
const HEADING = /^ {0,3}(#{1,6})[ \t](.*)$/;

// Candidates only: the patterns miss rules worded another way, so the reader of the file adds those by hand.
// A listed description is one line whose trigger and boundary sentences ("Use when", "Do not use") route every session.
function suggest(lines: string[], path = '', root = '.') {
  const ranges: Range[] = [];
  const text = (n: number) => lines[n - 1] ?? '';
  const description = routing(path, lines, root)?.['description'];
  if (description) ranges.push({ start: description.line, end: description.end, reason: 'routing description' });
  for (const [no, line] of prose(lines)) {
    const h = HEADING.exec(line);
    if (h && h[1]!.length > 1 && SECTION.test(h[2]!)) {
      let end = no;
      while (end < lines.length && !((HEADING.exec(text(end + 1))?.[1]!.length ?? Infinity) <= h[1]!.length)) end++;
      while (end > no && !text(end).trim()) end--;
      ranges.push({ start: no, end, reason: `section "${h[2]!.trim()}"` });
    } else if (!h && (RULE.test(line) || LEGAL.test(line))) {
      let start = no;
      let end = no;
      while (start > 1 && !ITEM.test(text(start)) && text(start - 1).trim() && !HEADING.test(text(start - 1))) start--;
      while (end < lines.length && text(end + 1).trim() && !ITEM.test(text(end + 1)) && !HEADING.test(text(end + 1))) end++;
      ranges.push({ start, end, reason: RULE.test(line) ? 'prohibition' : 'legal or license text' });
    }
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Range[] = [];
  for (const r of ranges) {
    const last = merged.at(-1);
    if (last && r.start <= last.end + 1) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

function addProtected(root: string, cfg: Config, refs: string[]) {
  const protect = [...cfg.protect];
  const files = scope(root, cfg);
  for (const ref of refs) {
    const m = /^(.+):(\d+)-(\d+)$/.exec(ref);
    if (!m) throw new Error(`protect --add takes <file>:<start>-<end>, got ${ref}`);
    // The three groups always match.
    const [, typed, start, end] = m as unknown as [string, string, string, string];
    const file = posix.normalize(typed);
    if (!files.includes(file)) throw new Error(`${ref}: not a measured file (include, exclude)`);
    const lines = linesOf(readFileSync(join(root, file), 'utf8'));
    if (+start < 1 || +end > lines.length || +start > +end) throw new Error(`${ref}: the file has ${lines.length} lines`);
    const text = norm(lines.slice(+start - 1, +end).join(' '));
    if (text && !protect.some((p) => p.file === file && p.text === text)) protect.push({ file, text });
  }
  saveConfig(root, { ...cfg.raw, protect });
  return protect;
}

// The protect entries that guard nothing, each with its message: the text is gone from its file, or the file is not measured,
// so no cut and no check reads it. `contents` stands in for files on disk.
function lostSpans(root: string, cfg: Config, contents: Record<string, string> = {}) {
  const files = scope(root, cfg);
  const read = (path: string) => contents[path] ?? readFileSync(join(root, path), 'utf8');
  return cfg.protect.flatMap((entry) => {
    const { file, text } = entry;
    const quote = `"${text.slice(0, 80)}"`;
    if (!files.includes(file)) return [{ entry, message: `${file}: the protected file is not measured (include, exclude): ${quote}` }];
    if (locate(linesOf(read(file)), text)) return [];
    const moved = files.find((p) => p !== file && locate(linesOf(read(p)), text));
    return [{ entry, message: `${file}: protected text is gone${moved ? ` (found in ${moved}: change the entry's file if the move is intended)` : ''}: ${quote}` }];
  });
}

// A plan is { "cuts": [{ "file", "start", "end", "reason", "sha256" }] }. Cuts delete whole lines; nothing is reworded.
function planCuts(root: string, cfg: Config, plan: Plan) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const contents: Record<string, string> = {};
  const rows: { file: string; start: number; end: number; freed: number; reason: string | undefined }[] = [];
  const inScope = new Set(scope(root, cfg));
  // Each planned file as read once: its sha256 check and both protect checks judge the same bytes.
  const original: Record<string, string> = {};
  const byFile = Map.groupBy(plan.cuts ?? [], (c) => c.file);
  for (const [file, cuts] of byFile) {
    // The config holds the protect list: a cut there could remove the guard that checks this plan.
    if (!inScope.has(file) || file === CONFIG) { errors.push(`${file}: not an instruction file or doc in scope`); continue; }
    // A write follows a symlink, of the file or of a folder above it, to a target that can lie outside the repository or the scope.
    if (realpathSync(join(root, file)) !== join(realpathSync(root), file)) { errors.push(`${file}: a symlink or in a symlinked folder: cut the file it points to`); continue; }
    const text = original[file] = readFileSync(join(root, file), 'utf8');
    const lines = linesOf(text);
    // Each line with its own line break, so that the kept lines stay byte for byte (CRLF, a missing last break).
    const raw = text.split(/(?<=\n)/).filter(Boolean);
    cuts.sort((a, b) => a.start - b.start);
    const head = frontMatter(lines).end;
    const inFile = (c: Cut) => Number.isInteger(c.start) && Number.isInteger(c.end) && c.start >= 1 && c.end <= lines.length && c.start <= c.end;
    for (const [i, c] of cuts.entries()) {
      const at = `${file}:${c.start}-${c.end}`;
      if (!inFile(c)) errors.push(`${at}: not a line range of this file (${lines.length} lines)`);
      if (c.start <= head) errors.push(`${at}: cuts into the front matter (lines 1-${head}); a description or setting changes through a reviewed rewrite, not a cut`);
      if (!c.reason?.trim()) errors.push(`${at}: no reason`);
      if (!c.sha256) errors.push(`${at}: no sha256: take it from measure --json`);
      else if (c.sha256 !== sha256(text)) errors.push(`${at}: the file changed since the plan was made; measure again`);
      if (i && c.start <= cuts[i - 1]!.end) errors.push(`${at}: overlaps ${file}:${cuts[i - 1]!.start}-${cuts[i - 1]!.end}`);
    }
    // Only ranges inside the file: an end far beyond it would allocate one entry per line number.
    const drop = new Set(cuts.filter(inFile).flatMap((c) => Array.from({ length: Math.max(0, c.end - c.start + 1) }, (_, k) => c.start + k)));
    const kept = lines.filter((_, i) => !drop.has(i + 1));
    contents[file] = raw.filter((_, i) => !drop.has(i + 1)).join('');
    for (const c of cuts) rows.push({ file, start: c.start, end: c.end, freed: tokensOf(raw.slice(c.start - 1, c.end).join('')), reason: c.reason });
    if (!kept.some((l) => l.trim())) errors.push(`${file}: every line would be cut; this tool does not empty or delete files`);
  }
  // A protect entry on an unmeasured file guards nothing, so it refuses the plan; text gone before the plan is the plan's to report, not to refuse,
  // unless the plan cuts a copy of it from another file: that copy can be the last one.
  const goneBefore = new Set(lostSpans(root, cfg, original).map((l) => l.entry));
  const cutsCopy = (text: string) => Object.keys(contents).some((p) => locate(linesOf(original[p]!), text) && !locate(linesOf(contents[p]!), text));
  for (const { entry, message } of lostSpans(root, cfg, contents)) {
    if (!inScope.has(entry.file)) errors.push(`refused, a protect entry guards no measured file:${message}`);
    else if (goneBefore.has(entry) && !cutsCopy(entry.text)) warnings.push(`already gone before this plan: ${message}`);
    else errors.push(`refused, a cut removes protected text: ${message}`);
  }
  const before = measure(root, cfg);
  const after = { ...Object.fromEntries(Object.entries(before.files).map(([p, f]) => [p, f.tokens])), ...Object.fromEntries(Object.entries(contents).filter(([p]) => before.files[p]).map(([p, t]) => [p, tokensOf(t)])) };
  // The floor: what stays when everything but the protected text is cut. A budget below it cannot be reached.
  // Per file the lines its spans cover, so overlapping spans count once.
  const floor = sum([...Map.groupBy(cfg.protect.filter((p) => before.files[p.file]), (p) => p.file)].map(([file, spans]) => {
    const lines = linesOf(readFileSync(join(root, file), 'utf8'));
    const keep = new Set(spans.map((p) => locate(lines, p.text)).filter((r) => r !== null).flatMap((r) => Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k)));
    return tokensOf(lines.filter((_, i) => keep.has(i + 1)).map((l) => `${l}\n`).join(''));
  }));
  return { errors, warnings, contents, rows, before: before.total, after: sum(Object.values(after)), floor };
}

// A heading's text without its closing `#` sequence.
const headingText = (text: string) => {
  const t = text.trim();
  let end = t.length;
  while (end > 0 && t[end - 1] === '#') end--;
  return t.slice(0, end).trimEnd();
};
const slug = (heading: string) => heading.replace(/\[([^[\]]*)\]\([^()]*\)/g, '$1').replace(/[`*]/g, '').trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');

// Heading anchors as GitHub builds them (a repeated heading gets -1, -2), plus explicit name and id attributes.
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

const isFile = (p: string) => existsSync(p) && statSync(p).isFile();
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

// The path in a backticked token, without trailing punctuation, a `#fragment` or a `:line` or `:start-end` suffix.
export function pathOf(token: string) {
  let end = token.length;
  while (end > 0 && '.,;:'.includes(token[end - 1]!)) end--;
  const t = token.slice(0, end);
  const hash = t.indexOf('#');
  if (hash >= 0) return t.slice(0, hash);
  const colon = t.lastIndexOf(':');
  return colon >= 0 && /^\d+(?:-\d+)?$/.test(t.slice(colon + 1)) ? t.slice(0, colon) : t;
}

// Link destinations as CommonMark reads them (https://spec.commonmark.org/0.31.2/#links): inside `<>` with spaces and escapes,
// or bare with backslash escapes and balanced parentheses (three levels, the depth the spec asks for); an inline link may
// close with a title in "", '' or (), where a backslash escapes the delimiter.
const CHAR = String.raw`\\.|[^()\s\\]`;
const nest = (inner: string): string => String.raw`\((?:${CHAR}${inner})*\)`;
const DESTINATION = String.raw`(?:<((?:\\.|[^<>\n\\])*)>|(?!<)((?:${CHAR}|${nest(`|${nest(`|${nest('')}`)}`)})+))`;
const TITLE = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\))`;
const INLINE = new RegExp(String.raw`\]\(\s*${DESTINATION}(?:\s+${TITLE})?\s*\)`, 'g');
// A definition holds nothing after its destination and title: `[note]: this is prose` is text.
const DEFINITION = new RegExp(String.raw`^ {0,3}\[(?!\^)[^\]]+\]:\s*${DESTINATION}(?:\s+${TITLE})?\s*$`);
const unescape = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');

// Claude Code replaces ${CLAUDE_PLUGIN_ROOT} with the plugin folder when it loads a plugin file
// (https://code.claude.com/docs/en/plugins-reference#environment-variables).
export const PLUGIN_ROOT = '${CLAUDE_PLUGIN_ROOT}/';

// The plugin folder that holds a file: the nearest folder from `dir` up to `root` with .claude-plugin/plugin.json, or one
// right under a `plugins` folder, as the manifest is optional (https://code.claude.com/docs/en/plugins-reference).
function pluginFolder(root: string, dir: string) {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, '.claude-plugin', 'plugin.json')) || basename(dirname(d)) === 'plugins') return d;
    if (d === root || d === dirname(d)) return undefined;
  }
}

const blankCode = (line: string) => line.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
// The link destinations of a prose line with its code spans blanked: inline links, and the definition of a reference link
// (`[s]: #setup`), whose destination may stand on the next line; a footnote (`[^1]:`) is no link.
const LABEL = /^ {0,3}\[(?!\^)[^\]]+\]:\s*$/;
const lineLinks = (plain: string, next?: string) => {
  const definition = DEFINITION.exec(next !== undefined && LABEL.test(plain) ? `${plain} ${next}` : plain);
  return [...plain.matchAll(INLINE), ...(definition ? [definition] : [])].map((m) => unescape(m[1] ?? m[2]!));
};
// The links of prose row j, read with the next row when that is the next line.
const rowLinks = (rows: [number, string][], j: number) => lineLinks(blankCode(rows[j]![1]), rows[j + 1]?.[0] === rows[j]![0] + 1 ? blankCode(rows[j + 1]![1]) : undefined);
// The link destinations of a Markdown text outside code, as [line, target].
export const links = (text: string) => {
  const rows = [...prose(linesOf(text))];
  return rows.flatMap(([line], j) => rowLinks(rows, j).map((target) => [line, target] as const));
};

// Dead references: links, heading anchors and CLAUDE.md imports are errors; a backticked path is a warning, as that match is a heuristic.
export function deadRefs(root: string, cfg: Config, paths = scope(root, cfg)) {
  const out: Ref[] = [];
  const anchors = new Map<string, Set<string>>();
  const anchorsIn = (abs: string) => anchors.get(abs) ?? anchors.set(abs, anchorsOf(readFileSync(abs, 'utf8'))).get(abs)!;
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
        if (!existsSync(to)) dead('link', target);
        // Anchors only of a file in the repository: a link can lead out of it, with `../` or through a link.
        else if (fragment && to.endsWith('.md') && inRepo(root, relative(root, to)) && !anchorsIn(to).has(decode(fragment).toLowerCase())) dead('anchor', target);
      }
      if (imports) for (const [, , target] of plain.matchAll(IMPORT)) if (!existsSync(join(dir, target!))) dead('import', `@${target}`);
      for (const [, token] of raw.matchAll(/`([^`\s]+)`/g)) {
        const path = pathOf(token!);
        if (!/^(\.{1,2}\/)?[\w@.-]+(\/[\w@.-]+)+\/?$/.test(path)) continue;
        if ([dir, root].some((base) => existsSync(join(base, path)))) continue;
        const first = path.split('/')[0]!;
        // A path under .git is git's own data, and in a worktree .git is a file; .cedarloom holds the files CedarLoom writes in a clone.
        if (first === '.git' || first === '.cedarloom') continue;
        if (first.startsWith('.') ? /^\.{1,2}$/.test(first) || existsSync(join(root, first)) : [dir, root].some((base) => existsSync(join(base, first)))) dead('path', token!, 'warning');
      }
    }
  }
  return out;
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// What invoking each skill loads before the files the config names as read first: its SKILL.md body, as the front matter is
// listing text. Every skill's body can load: `user-invocable` and `disable-model-invocation` change only who invokes it
// (https://code.claude.com/docs/en/skills).
function measuredSkills(root: string, files: Record<string, FileInfo>) {
  return Object.fromEntries(Object.keys(files).filter((p) => SKILL.test(p)).map((p) => {
    const lines = linesOf(readFileSync(join(root, p), 'utf8'));
    return [p, tokensOf(lines.slice(frontMatter(lines).end).join('\n'))];
  }));
}
const isPaths = (v: unknown): v is string[] => Array.isArray(v) && v.every((f) => typeof f === 'string');
const readFirstTokens = (root: string, entry: Record<string, unknown>) => sum((isPaths(entry['readFirst']) ? entry['readFirst'] : []).filter((f) => inRepo(root, f)).map((f) => tokensOf(readFileSync(join(root, f), 'utf8'))));
// The headroom rule for a new limit: the measured load plus 10 percent, rounded up to the next 100.
const suggested = (tokens: number) => Math.ceil((tokens * 11) / 1000) * 100;
const entryHint = (p: string, tokens: number) => `"${p}": { "max": ${suggested(tokens)} } in budget.skills`;

const BUDGET_KEYS = ['alwaysLoaded', 'listed', 'files', 'skills'];
const SKILL_KEYS = ['max', 'readFirst'];
// The cap of a skill without an entry of its own.
const DEFAULT = 'default';
const limitErrors = (at: string, max: unknown) => (!isNumber(max) ? [`${at} is not a number`] : max < 0 ? [`${at} is negative`] : []);

// A budget the caps cannot read would pass silently: a misspelled key, a string, a capped file that is no longer measured,
// a skill without a cap.
function budgetErrors(root: string, budget: unknown, files: Record<string, FileInfo>, skills: Record<string, number>) {
  if (!isObject(budget)) return ['budget is not an object'];
  const out = Object.keys(budget).filter((k) => !BUDGET_KEYS.includes(k)).map((k) => `budget.${k} is not a budget key (${BUDGET_KEYS.join(', ')})`);
  out.push(...['alwaysLoaded', 'listed'].filter((k) => k in budget && !isNumber(budget[k])).map((k) => `budget.${k} is not a number`));
  if ('files' in budget && !isObject(budget['files'])) out.push('budget.files is not an object');
  for (const [p, max] of Object.entries(isObject(budget['files']) ? budget['files'] : {})) {
    out.push(...limitErrors(`budget.files ${p}`, max));
    if (!Object.hasOwn(files, p)) out.push(`budget.files ${p} is not a measured file`);
  }
  if (!('skills' in budget)) return out;
  const skillEntries = budget['skills'];
  if (!isObject(skillEntries)) return [...out, 'budget.skills is not an object'];
  for (const [p, entry] of Object.entries(skillEntries)) {
    const at = `budget.skills ${p}`;
    const keys = p === DEFAULT ? ['max'] : SKILL_KEYS;
    if (p !== DEFAULT && !Object.hasOwn(skills, p)) out.push(`${at} is not a measured skill`);
    if (!isObject(entry)) { out.push(`${at} is not an object`); continue; }
    out.push(...Object.keys(entry).filter((k) => !keys.includes(k)).map((k) => `${at}: ${k} is not a key (${keys.join(', ')})`));
    out.push(...limitErrors(`${at}: max`, entry['max']));
    if (!('readFirst' in entry) || p === DEFAULT) continue;
    if (!isPaths(entry['readFirst'])) out.push(`${at}: readFirst is not a list of paths`);
    else out.push(...entry['readFirst'].filter((f) => !inRepo(root, f)).map((f) => `${at}: read-first file ${f} is not a regular file in the repository`));
  }
  if (!Object.hasOwn(skillEntries, DEFAULT)) {
    out.push(...Object.entries(skills).filter(([p]) => !Object.hasOwn(skillEntries, p)).map(([p, tokens]) => `${p}: ${tokens} on invocation and no budget.skills entry or default; add ${entryHint(p, tokens)}`));
  }
  return out;
}
const change = (before: number | undefined, now: number) => `${before == null ? '' : `${before} before, `}${now} now`;

// The report of the CI check and of the skill's verify step, as Markdown.
export function check(root: string, cfg: Config, against?: Measure, budgetOnly = false) {
  const now = measure(root, cfg);
  const prev: Record<string, number> = against ? Object.fromEntries(Object.entries(against.files).map(([p, f]) => [p, f.tokens])) : cfg.baseline;
  const known = Object.keys(prev).length > 0;
  const paths = [...new Set([...Object.keys(prev), ...Object.keys(now.files)])].sort(byCodeUnit);
  const changed = paths.filter((p) => (prev[p] ?? 0) !== (now.files[p]?.tokens ?? 0));
  const before = sum(Object.values(prev));
  const out = ['### Token budget', ''];
  if (!known) out.push(`No baseline: ${now.total} estimated tokens in ${paths.length} files. Store one with \`baseline --write\`.`);
  else {
    out.push('| File | Before | After | Change |', '| --- | ---: | ---: | ---: |');
    for (const p of changed) out.push(`| ${p} | ${prev[p] ?? 0} | ${now.files[p]?.tokens ?? 0} | ${signed((now.files[p]?.tokens ?? 0) - (prev[p] ?? 0))} |`);
    out.push(`| **Text agents load (${paths.length} files)** | ${before} | ${now.total} | ${signed(now.total - before)} |`);
  }
  const refs = deadRefs(root, cfg);
  const broken = [...lostSpans(root, cfg).map((l) => l.message),...refs.filter((r) => r.level === 'error').map((r) => `${r.file}:${r.line}: dead ${r.kind} ${r.target}`)];
  const skills = measuredSkills(root, now.files);
  const entries: Record<string, unknown> = isObject(cfg.budget.skills) ? cfg.budget.skills : {};
  const fallback = isObject(entries[DEFAULT]) ? entries[DEFAULT] : undefined;
  const loads = Object.keys(skills).flatMap((p) => {
    const own = Object.hasOwn(entries, p) && isObject(entries[p]) ? entries[p] : undefined;
    const entry = own ?? fallback;
    const tokens = skills[p]! + (own ? readFirstTokens(root, own) : 0);
    // Raising an existing entry changes only its max, so its read-first files stay counted.
    const fix = own ? `raise its max in budget.skills to ${suggested(tokens)}` : `add ${entryHint(p, tokens)}`;
    return entry ? [{ path: p, tokens, max: entry['max'] as number, by: own ? 'its budget' : 'the default budget', fix }] : [];
  });
  const failures = [
    // The raw value: loadConfig reads a null budget as none.
    ...(Object.hasOwn(cfg.raw, 'budget') ? budgetErrors(root, cfg.raw.budget, now.files, skills) : []),
    ...now.unmeasured,
    ...(budgetOnly ? [] : broken),
    ...(cfg.budget.alwaysLoaded != null && now.alwaysLoaded > cfg.budget.alwaysLoaded ? [`always loaded ${now.alwaysLoaded} is above the budget ${cfg.budget.alwaysLoaded}`] : []),
    ...(cfg.budget.listed != null && now.listed > cfg.budget.listed ? [`listed ${now.listed} is above the budget ${cfg.budget.listed}`] : []),
    ...Object.entries(cfg.budget.files ?? {}).filter(([p, max]) => max >= 0 && Object.hasOwn(now.files, p) && now.files[p]!.tokens > max).map(([p, max]) => `${p}: ${now.files[p]!.tokens} is above its budget ${max}`),
    ...loads.filter((l) => l.max >= 0 && l.tokens > l.max).map((l) => `${l.path}: ${l.tokens} on invocation is above ${l.by} ${l.max}; to raise it, ${l.fix}`),
  ];
  const warnings = [...(budgetOnly ? broken : []), ...refs.filter((r) => r.level === 'warning').map((r) => `${r.file}:${r.line}: path ${r.target} not found`)];
  // Against the stored baseline (path to tokens) or an older measure file there is no earlier always-loaded sum.
  out.push('', `Always loaded: ${change(against?.alwaysLoaded, now.alwaysLoaded)}${cfg.budget.alwaysLoaded == null ? '' : `, budget ${cfg.budget.alwaysLoaded}`}.`);
  out.push(`Skill and agent descriptions, part of always loaded: ${change(against?.listed, now.listed)}${cfg.budget.listed == null ? '' : `, budget ${cfg.budget.listed}`}.`);
  const largest = loads.toSorted((a, b) => b.tokens - a.tokens)[0];
  if (largest) out.push(`Largest skill when invoked: ${largest.path} ${largest.tokens}, budget ${largest.max}.`);
  if (cfg.protect.length) out.push(`Protected spans: ${cfg.protect.length}.`);
  out.push('Counts are estimates at 4 bytes per token.');
  if (failures.length) out.push('', '**Failed**', ...failures.map((f) => `- ${f}`));
  if (warnings.length) out.push('', 'Warnings', ...warnings.map((w) => `- ${w}`));
  return { ok: failures.length === 0, failures, warnings, text: out.join('\n'), total: now.total };
}

function options(argv: string[]) {
  const opts: Options = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (['--root', '--plan', '--against'].includes(arg)) (opts as Record<string, unknown>)[arg.slice(2)] = argv[++i];
    else if (arg.startsWith('--')) (opts as Record<string, unknown>)[arg.slice(2)] = true;
    else opts._.push(arg);
  }
  return opts;
}

export function run(argv: string[], print: (line: string) => void = console.log) {
  const [command, ...rest] = argv;
  const opts = options(rest);
  const root = resolve(opts.root ?? '.');
  const cfg = loadConfig(root);
  if (command === 'measure') {
    const m = measure(root, cfg, opts._);
    if (opts.json) print(JSON.stringify(m, null, 2));
    else {
      for (const [path, f] of Object.entries(m.files).sort((a, b) => b[1].tokens - a[1].tokens)) print(`${String(f.tokens).padStart(7)}  ${String(f.lines).padStart(5)} lines  ${path}`);
      print(`${String(m.total).padStart(7)}  estimated tokens in ${Object.keys(m.files).length} files`);
      print(`${String(m.alwaysLoaded).padStart(7)}  of them always loaded in every session`);
      print(`${String(m.listed).padStart(7)}  of them listed in every session (descriptions of agents and of skills an agent lists)`);
    }
    return 0;
  }
  if (command === 'protect' && opts.suggest) {
    // In measured form, so that each printed file can go to `protect --add` as it stands.
    const out = (opts._.length ? named(root, opts._) : scope(root, cfg)).flatMap((file) => {
      const lines = linesOf(readFileSync(join(root, file), 'utf8'));
      return suggest(lines, file, root).map((r) => ({ file, ...r, text: norm(lines.slice(r.start - 1, r.end).join(' ')).slice(0, 100) }));
    });
    print(JSON.stringify(out, null, 2));
    return 0;
  }
  if (command === 'protect' && opts.add) {
    print(`${addProtected(root, cfg, opts._).length} protected spans in ${CONFIG}`);
    return 0;
  }
  if (command === 'cut' && opts.plan) {
    const plan: Plan = JSON.parse(readFileSync(opts.plan, 'utf8'));
    const p = planCuts(root, cfg, plan);
    for (const r of p.rows) print(`${String(-r.freed).padStart(7)}  ${r.file}:${r.start}-${r.end}  ${r.reason ?? ''}`);
    print(`total ${p.before} -> ${p.after} estimated tokens; protected floor ${p.floor}`);
    for (const w of p.warnings) print(`warning: ${w}`);
    for (const e of p.errors) print(`error: ${e}`);
    if (p.errors.length) return 1;
    if (!opts.apply) { print('dry run: nothing written (add --apply)'); return 0; }
    // A save since planCuts read the files would be overwritten: check every file again, then write all or nothing.
    const changed = Object.keys(p.contents).filter((file) => sha256(readFileSync(join(root, file), 'utf8')) !== plan.cuts!.find((c) => c.file === file)!.sha256);
    for (const file of changed) print(`error: ${file}: the file changed since the plan was checked; measure again`);
    if (changed.length) return 1;
    for (const [file, text] of Object.entries(p.contents)) writeFileSync(join(root, file), text);
    print(`${p.rows.length} cuts written; run check`);
    return 0;
  }
  if (command === 'baseline') {
    const m = measure(root, cfg);
    const baseline = Object.fromEntries(Object.entries(m.files).map(([p, f]) => [p, f.tokens]));
    if (opts.write) saveConfig(root, { ...cfg.raw, baseline });
    print(opts.write ? `baseline of ${m.total} estimated tokens written to ${CONFIG}` : JSON.stringify(baseline, null, 2));
    return 0;
  }
  if (command === 'check') {
    const c = check(root, cfg, opts.against ? JSON.parse(readFileSync(opts.against, 'utf8')) : undefined, opts['budget-only']);
    print(c.text);
    return c.ok ? 0 : 1;
  }
  print(USAGE);
  return 2;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2), USAGE)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    // The message can carry git's text or a path: a control or format character there could rewrite the terminal line.
    console.error((error as Error).message.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    process.exitCode = 2;
  }
}
