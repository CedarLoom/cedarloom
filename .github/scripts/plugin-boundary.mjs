// A plugin installs as its folder alone, each package in its node_modules: no file of a folder under plugins/ reaches outside that folder or keeps another plugin's matcher prefix, no file under packages/ reaches outside packages/ and none of an extension outside its folder, only the orchestration parts name Orca, and the guard, which runs on every tool call, loads no YAML parser as it starts.
// Usage: node .github/scripts/plugin-boundary.mjs   (exit 1 on any such file, listed with its rule names)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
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
// The packages the release bundles into the plugin ref (plugin-bundle.mjs): the root package.json's dependencies.
const dependencies = (folder) => new Set(Object.keys(parsed(readFileSync(resolve(root, folder, 'package.json'), 'utf8'))?.dependencies ?? {}));
const BUNDLED = dependencies('.');
// The plugin of the skills has packages of its own, which its release bundles into its scripts.
const SKILLS = 'plugins/cedarloom-skills/';
const SKILLS_BUNDLED = dependencies(SKILLS);
const packageOf = (spec) => spec.split('/', spec.startsWith('@') ? 2 : 1).join('/');
// An extension runs without a package, as one from another repository does.
const EXTENSION = /^extensions\//;
const provided = (spec, path) => (EXTENSION.test(path) ? spec.startsWith('node:') : PROVIDED.test(spec) || BUNDLED.has(packageOf(spec)) || (path.startsWith(SKILLS) && SKILLS_BUNDLED.has(packageOf(spec))));
// A path that climbs from the file's folder, in any file: a plugin is installed as its folder alone.
const PARENT = /(?<![\w./-])(?:[\w.-]+\/)*\.\.\/[^\s'"`)\]]*/g;
const ABOVE_ROOT = /CLAUDE_PLUGIN_ROOT\}?\/\.\.(?![\w.])/;
// A hook file of the plugin, and the command prefix of a hook matcher such as `^name:(ask|questions)$`.
const HOOKS = /^plugins\/[^/]+\/hooks\/[^/]+\.json$/;
const PREFIX = /^\^([\w-]+):/;
const MANIFEST = '.claude-plugin/plugin.json';
// Orca's name as a word or inside an identifier (`orca`, `OrcaClient`, `IOrcaClient`, `ORCA_*`, `CEDARLOOM_ORCA_HANDLE`, `isOrcaWorker`, `in_orca`) but not inside a plain word (`Majorca`), and the orchestration parts that may hold it (the owner-path list, which names orca.yaml, the generated config validators, the Orca provider's package, the session providers' name tables, the detection of a session Orca started, the Codex agent provider, the watcher, the assistant skill, the worker rules, the tests): the workflow, repository, rules and monitor features work without Orca.
const ORCA = /(?<![A-Za-z])orca|Orca|(?<![A-Z])ORCA/;
const ORCA_FILES = /^(?:(?:plugins|packages)\/[^/]+\/test\/|plugins\/[^/]+\/(?:skills\/assistant\/|instructions\/worker\.md$)|packages\/(?:config\/src\/validators\.mts$|session-orca\/|watcher\/|providers\/src\/session\/(?:run|dispatched)\.mts$|contracts\/src\/(?:owner-paths|session)\.mts$|hosts\/src\/agent\/codex\.mts$))/;
// What reaches outside its folder on purpose: the tests, which no install holds, and the module that finds the plugin's folder.
const REACHES = /^(?:plugins|packages|extensions)\/[^/]+\/test\/|^packages\/shared\/src\/plugin-folder\.mts$/;

// release-please wrote each plugin's changelog up to 0.13.0.
const GENERATED = /^plugins\/[^/]+\/CHANGELOG\.md$/;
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
  if (!ORCA_FILES.test(path) && (ORCA.test(path) || ORCA.test(text))) found.add('orca-only-orchestration');
  const outside = (spec) => {
    if (REACHES.test(path)) return false;
    const target = posix.join(posix.dirname(path), spec);
    return target !== plugin && !target.startsWith(`${plugin}/`);
  };
  if (ABOVE_ROOT.test(text) || [...text.matchAll(PARENT)].some(([spec]) => outside(spec))) found.add('import-outside');
  if (CODE.test(path)) {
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
      if (spec.startsWith('.') ? outside(spec) : !provided(spec, path)) found.add('import-outside');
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

// Offending file to its rule names, over every tracked file under plugins/, packages/ and extensions/.
export function scan(cwd = root) {
  const files = execFileSync('/usr/bin/git', ['ls-files', '-z', '--', 'plugins', 'packages', 'extensions'], { cwd, encoding: 'utf8' }).split('\0').filter(Boolean);
  const result = {};
  const names = {};
  for (const path of files) {
    if (GENERATED.test(path)) continue;
    // The packages lie beside each other in an install too, so one may name another's file by path.
    const plugin = path.startsWith('packages/') ? 'packages' : path.split('/').slice(0, 2).join('/');
    names[plugin] ??= existsSync(resolve(cwd, plugin, MANIFEST)) ? parsed(readFileSync(resolve(cwd, plugin, MANIFEST), 'utf8'))?.name : undefined;
    // An image is checked by its path alone. NUL bytes dropped, so UTF-16 text reads as its ASCII letters.
    const text = BINARY.test(path) ? '' : readFileSync(resolve(cwd, path), 'utf8').replaceAll('\0', '');
    const found = offences(path, text, plugin, names[plugin]);
    if (found.length) result[path] = found;
  }
  return result;
}

const GUARD = 'plugins/cedarloom/hooks/guard/guard.mts';
// An import or export statement that loads its module, as `import type` does not, with or without names.
const LOADS = /(?:^|;)[ \t]*(?:import|export)\b(?!\s+type\b)(?:[^'";]*\bfrom)?\s*(['"])([^'"\n]+)\1/gmd;
// An import() awaited by a statement at the start of a line, which runs as the module loads.
const AWAITED = /^(?:(?:export\s+)?(?:const|let|var)\s[^=;]*=\s*)?await\s+import\s*\(\s*(['"])([^'"\n]+)\1/gmd;
const TYPEOF = /\btypeof\s+$/;
// The files from the guard's to one that imports the yaml package, each imported by the one before it, null where none does. Of the
// guard's own file, which loads the guard by import(), each import() but a type's counts; elsewhere a module loaded on use is not followed.
export function guardLoadsYaml(cwd = root) {
  const exported = (spec) => {
    const [, name, path] = /^@cedarloom\/([^/]+)\/(.+)$/.exec(spec) ?? [];
    const file = name && parsed(readFileSync(join(cwd, 'packages', name, 'package.json'), 'utf8'))?.exports?.[`./${path}`];
    return file ? posix.join('packages', name, file) : undefined;
  };
  const from = new Map([[GUARD, null]]);
  for (const path of from.keys()) {
    const text = readFileSync(join(cwd, path), 'utf8');
    const code = blanked(text);
    for (const { indices } of [...code.matchAll(LOADS), ...(path === GUARD ? [...code.matchAll(DYNAMIC)].filter(({ index }) => !TYPEOF.test(code.slice(0, index))) : code.matchAll(AWAITED))]) {
      const spec = text.slice(...indices[2]);
      if (packageOf(spec) === 'yaml') {
        const chain = [];
        for (let at = path; at; at = from.get(at)) chain.unshift(at);
        return chain;
      }
      const file = spec.startsWith('.') ? posix.join(posix.dirname(path), spec) : exported(spec);
      if (file && CODE.test(file) && !from.has(file)) from.set(file, path);
    }
  }
  return null;
}

if (isMain(import.meta.url)) {
  const found = Object.entries(scan());
  for (const [path, rules] of found) console.error(`${path}: ${rules.join(', ')}`);
  const chain = guardLoadsYaml();
  if (chain) console.error(`the guard loads the yaml package on every call: ${chain.join(' > ')}: load it on use`);
  process.exit(found.length || chain ? 1 : 0);
}
