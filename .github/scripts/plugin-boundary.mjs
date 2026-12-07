// A plugin installs as its folder alone: no file of a folder under plugins/ reaches outside that folder or keeps another plugin's matcher prefix, and only cl-orchestration, the bundle that installs it and the Orca adapter cl-orca name Orca.
// Usage: node .github/scripts/plugin-boundary.mjs   (exit 1 on any such file, listed with its rule names)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
// Specifiers of import and export statements (at the start of a line or after `;`, so a string that says "from 'x'" is none), dynamic import and require, each of which may span lines.
const STATIC = /(?:^|;)[ \t]*(?:import|export)\b[^'";]*\bfrom\s*(['"])([^'"\n]+)\1/gmd;
const DYNAMIC = /\b(?:import\s*(?:\(\s*)?|require\(\s*)(['"])([^'"\n]+)\1/gd;
// A require function made by `createRequire`: a name it is bound to, and the call that makes it, which a load may follow in place.
const REQUIRER = /(?<![\w$.])([\w$]+)\s*=\s*(?:[\w$]+\.)?createRequire\b/g;
const CREATE = /\bcreateRequire\s*\(/g;
const LOAD = /\s*\(\s*(['"])([^'"\n]+)\1/dy;
// A path join or resolve call, whose string arguments may climb segment by segment (`'..', '..', 'two'`).
const JOIN = /(?<![\w$])(?:[\w$]+\.)?(?:join|resolve)\s*\(/g;
// A string argument in the blanked code, comments around it blanked to spaces.
const QUOTED = /^(\s*)(['"])_*\2\s*$/;
// Comments and strings, which hold text but no statement; a template literal counts as a string.
const LITERALS = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`/g;
// What Claude Code supplies to a plugin's mods besides Node's built-ins.
const PROVIDED = /^(?:node:|claude-code(?:\/|$))/;
// A path that climbs from the file's folder, in any file: a plugin is installed as its folder alone.
const PARENT = /(?<![\w./-])(?:[\w.-]+\/)*\.\.\/[^\s'"`)\]]*/g;
const ABOVE_ROOT = /CLAUDE_PLUGIN_ROOT\}?\/\.\.(?![\w.])/;
// A hook file of the plugin, and the command prefix of a hook matcher such as `^name:(ask|questions)$`.
const HOOKS = /^plugins\/[^/]+\/hooks\/[^/]+\.json$/;
const PREFIX = /^\^([\w-]+):/;
const MANIFEST = '.claude-plugin/plugin.json';
// Orca's name as a word or inside an identifier (`orca`, `OrcaClient`, `IOrcaClient`, `ORCA_*`, `CEDARLOOM_ORCA_HANDLE`, `isOrcaWorker`, `in_orca`) but not inside a plain word (`Majorca`), and the plugin folders that may hold it: cl-workflow and cl-repo work without Orca.
const ORCA = /(?<![A-Za-z])orca|Orca|(?<![A-Z])ORCA/;
const ORCA_PLUGINS = new Set(['plugins/cl-orchestration', 'plugins/cedarloom', 'plugins/cl-orca']);

// Each plugin that runs git keeps its own copy of the git lookup, since no plugin may import another's: the copies stay byte-identical.
const COPIES = /^plugins\/[^/]+\/hooks\/git-program\.mts$/;

// release-please wrote each plugin's changelog up to 0.13.0.
const GENERATED = /^plugins\/[^/]+\/CHANGELOG\.md$/;
// Third-party browser code that a plugin script inlines into a page, never loads (vendor-charts.mjs keeps it equal to the installed package).
const VENDOR = /^plugins\/cl-monitor\/vendor\/(?:chart\.umd\.min\.js|chartjs-chart-matrix\.min\.js)$/;
// Image files hold no text; any other file is read as text.
const BINARY = /\.(?:gif|jpe?g|png|webp)$/i;

// JSON text as a value, null when it does not parse (the plugin validation reports that).
function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Matcher strings anywhere in a parsed hook file.
function matchers(value) {
  if (Array.isArray(value)) return value.flatMap(matchers);
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, entry]) => (key === 'matcher' && typeof entry === 'string' ? [entry] : matchers(entry)));
}

// The source ranges of the arguments of the call whose `(` is at `open` in the blanked code.
function argumentRanges(code, open) {
  const ranges = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < code.length; i++) {
    if ('([{'.includes(code[i])) depth++;
    else if (')]}'.includes(code[i]) && --depth === 0) return [...ranges, [start, i]];
    else if (code[i] === ',' && depth === 1) {
      ranges.push([start, i]);
      start = i + 1;
    }
  }
  return ranges;
}

// The text with comments and the inside of strings blanked to spaces and underscores of the same length, so a match position indexes the original.
function blanked(text) {
  return text.replace(LITERALS, (token) => (/^['"`]/.test(token) ? token[0] + token.slice(1, -1).replace(/[^\n]/g, '_') + token.at(-1) : token.replace(/[^\n]/g, ' ')));
}

// Rule names that match in `text` of the file `path` (relative to the repository root), `plugin` being the plugin's folder and `name` its manifest name.
export function offences(path, text, plugin, name) {
  const found = new Set();
  if (!ORCA_PLUGINS.has(plugin) && (ORCA.test(path) || ORCA.test(text))) found.add('orca-only-orchestration');
  const outside = (spec) => {
    const target = posix.join(posix.dirname(path), spec);
    return target !== plugin && !target.startsWith(`${plugin}/`);
  };
  if (ABOVE_ROOT.test(text) || [...text.matchAll(PARENT)].some(([spec]) => outside(spec))) found.add('import-outside');
  if (CODE.test(path) && !VENDOR.test(path)) {
    const code = blanked(text);
    const requirers = [...code.matchAll(REQUIRER)].map(([, name]) => name.replaceAll('$', '\\$'));
    const loads = requirers.length ? [...code.matchAll(new RegExp(`(?<![\\w$.])(?:${requirers.join('|')})\\s*\\(\\s*(['"])([^'"\\n]+)\\1`, 'gd'))] : [];
    const created = [...code.matchAll(CREATE)].flatMap((call) => {
      const close = argumentRanges(code, call.index + call[0].length - 1).at(-1)?.[1];
      LOAD.lastIndex = close + 1;
      const load = code[close] === ')' && LOAD.exec(code);
      return load ? [load] : [];
    });
    for (const { indices } of [...code.matchAll(STATIC), ...code.matchAll(DYNAMIC), ...created, ...loads]) {
      const spec = text.slice(...indices[2]);
      if (spec.startsWith('.') ? outside(spec) : !PROVIDED.test(spec)) found.add('import-outside');
    }
    // The string arguments of a join or resolve call, taken from the file's folder.
    for (const call of code.matchAll(JOIN)) {
      const segments = argumentRanges(code, call.index + call[0].length - 1).flatMap(([start, end]) => {
        const quoted = QUOTED.exec(code.slice(start, end));
        if (!quoted) return [];
        const from = start + quoted[1].length + 1;
        return [text.slice(from, from + code.slice(from).indexOf(quoted[2]))];
      });
      if (segments.some((segment) => segment.split('/').includes('..')) && outside(posix.join(...segments))) found.add('import-outside');
    }
  }
  // A matcher keeps firing only for the commands of its own plugin, whose name is the command prefix.
  if (name && HOOKS.test(path)) {
    const prefixes = matchers(parsed(text)).map((matcher) => PREFIX.exec(matcher)?.[1]);
    if (prefixes.some((prefix) => prefix !== undefined && prefix !== name)) found.add('matcher-prefix');
  }
  return [...found].sort((a, b) => a.localeCompare(b));
}

// Offending file to its rule names, over every tracked file of every folder under plugins/.
export function scan(cwd = root) {
  const files = execFileSync('/usr/bin/git', ['ls-files', '-z', '--', 'plugins'], { cwd, encoding: 'utf8' }).split('\0').filter(Boolean);
  const result = {};
  const names = {};
  for (const path of files) {
    if (GENERATED.test(path)) continue;
    const plugin = path.split('/').slice(0, 2).join('/');
    names[plugin] ??= existsSync(resolve(cwd, plugin, MANIFEST)) ? parsed(readFileSync(resolve(cwd, plugin, MANIFEST), 'utf8'))?.name : undefined;
    // An image is checked by its path alone. NUL bytes dropped, so UTF-16 text reads as its ASCII letters.
    const text = BINARY.test(path) ? '' : readFileSync(resolve(cwd, path), 'utf8').replaceAll('\0', '');
    const found = offences(path, text, plugin, names[plugin]);
    if (found.length) result[path] = found;
  }
  const copies = files.filter((path) => COPIES.test(path));
  for (const path of copies.slice(1)) {
    if (!readFileSync(resolve(cwd, path)).equals(readFileSync(resolve(cwd, copies[0])))) (result[path] ??= []).push(`differs-from ${copies[0]}`);
  }
  return result;
}

if (isMain(import.meta.url)) {
  const found = Object.entries(scan());
  for (const [path, rules] of found) console.error(`${path}: ${rules.join(', ')}`);
  process.exit(found.length ? 1 : 0);
}
