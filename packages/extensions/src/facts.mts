// What ext approve shows of an extension's files: what each agent plugin loads and runs, by Claude Code's plugin rules, the
// characters a reader does not see, and the files that changed since the commit in use. Facts alone, no verdict. The files are a
// stranger's: what Claude Code may read in another way than this file shows raw, and a path two file systems read apart is refused.
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { printableJson } from '@cedarloom/shared/child';
import { foldedPath, verifyPluginDir } from './plugins.mts';
import { own } from './store.mts';
import type { VerifiedExtension } from './verify.mts';
import { isObject } from '@cedarloom/shared/is-object';

const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const MAX_READ_BYTES = 200 * 1024 * 1024;
const MAX_MANIFEST_PATHS = 100;
const MAX_CONFIG_CHARS = 1024 * 1024;

/** Files by path. read gives a file's text, with U+FFFD for bytes that are no UTF-8, or null where it is no plain file or over 5 MB. */
export type Files = { paths: readonly string[]; read: (path: string) => string | null };

type Verified = VerifiedExtension & { localGit: (...args: string[]) => string };
// The entries of the commit's tree by path, each with its mode, type and object id.
const treeOf = ({ localGit, commit }: Verified): Map<string, string> =>
  new Map(localGit('ls-tree', '-r', '-z', commit).split('\0').filter(Boolean).map((entry) => {
    const tab = entry.indexOf('\t');
    return [entry.slice(tab + 1), entry.slice(0, tab)];
  }));

// The files of a verified extension, each read when asked for, so that one at a time is in memory.
function filesOf(verified: Verified): Files {
  let total = 0;
  return {
    paths: [...treeOf(verified).keys()],
    read: (path) => {
      let fd: number;
      try { fd = openSync(join(verified.realFolder, path), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); } catch { return null; }
      try {
        const st = fstatSync(fd);
        if (!st.isFile() || st.size > MAX_TEXT_BYTES) return null;
        total += st.size;
        if (total > MAX_READ_BYTES) throw new Error('the extension holds more text than an approval reads, 200 MB');
        return readFileSync(fd, 'utf8');
      } finally { closeSync(fd); }
    },
  };
}

// A default-ignorable character or a blank other than the space shows as nothing or as a space.
const BLANK = /[\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Zs}/gu;
const codeOf = (char: string) => char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
// As JSON: it escapes what a terminal would act on or not show, and a string's quotes keep a name apart from the text around it. A long run
// of spaces shows as its length, as it would push what follows out of sight.
export const shown = (value: unknown) => printableJson(value).replace(BLANK, (char) => `\\u{${codeOf(char)}}`).replace(/ {17,}/g, (run) => ` <${run.length} spaces> `);
const names = (list: readonly string[]) => list.map(shown).join(', ');

/** The files added, changed and removed between two verified commits, one line each. */
export function changedFiles(before: Verified, after: Verified): string[] {
  const from = treeOf(before), to = treeOf(after);
  return [
    ...[...to].flatMap(([path, entry]) => (!from.has(path) ? [`added: ${shown(path)}`] : from.get(path) !== entry ? [`changed: ${shown(path)}`] : [])),
    ...[...from.keys()].filter((path) => !to.has(path)).map((path) => `removed: ${shown(path)}`),
  ];
}

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const LINES_SHOWN = 5;

/** The characters of each name and text that a reader does not see, by code point with their lines, and the files that are no text. A tab,
 * a line break, a byte order mark that starts a file and the joiners inside an emoji are none. */
export function hiddenCharacters({ paths, read }: Files): string[] {
  const out: string[] = [], unread: string[] = [];
  for (const path of paths) {
    const inName = [...new Set(path.match(HIDDEN) ?? [])];
    if (inName.length) out.push(`${shown(path)}: ${inName.map((char) => `U+${codeOf(char)}`).join(', ')} in its name`);
    const text = read(path);
    if (text === null || /[\0\uFFFD]/.test(text)) {
      unread.push(path);
      continue;
    }
    const found = new Map<string, number[]>();
    const visible = text.replace(/^\uFEFF/, ' ').replace(/\p{RGI_Emoji}/gv, (emoji) => 'x'.repeat(emoji.length));
    visible.split('\n').forEach((line, i) => {
      for (const [char] of line.replace(/\r$/, '').matchAll(HIDDEN)) {
        if (char === '\t') continue;
        const at = found.get(char);
        if (at) at.push(i + 1);
        else found.set(char, [i + 1]);
      }
    });
    for (const [char, at] of found) {
      const lines = [...new Set(at)];
      out.push(`${shown(path)}: U+${codeOf(char)}, ${at.length} on line ${lines.slice(0, LINES_SHOWN).join(', ')}${lines.length > LINES_SHOWN ? ` and ${lines.length - LINES_SHOWN} more` : ''}`);
    }
  }
  return [...out, ...(unread.length ? [`not searched, as no UTF-8 text or over 5 MB: ${names(unread)}`] : [])];
}

const listOf = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

// The paths Claude Code loads of a plugin without its manifest naming them.
const KNOWN_PATHS = ['.claude-plugin', '.claude-plugin/plugin.json', 'skills', 'commands', 'agents', 'output-styles', 'workflows', 'themes', 'bin', 'hooks', 'hooks/hooks.json', '.mcp.json', '.lsp.json', 'monitors', 'monitors/monitors.json', 'settings.json'];
// The manifest keys that load nothing.
const DESCRIPTIVE = new Set(['$schema', 'name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'metadata', 'icon', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl', 'defaultEnabled', 'engines', 'types']);
const LOADED = new Set(['skills', 'commands', 'agents', 'outputStyles', 'workflows', 'hooks', 'mcpServers', 'lspServers', 'monitors', 'themes', 'experimental']);
// What in front matter can add hooks or allow tools: the words, a merge key, an alias, a tag, and an escape that spells a key.
const FRONT_RUNS = /hooks|allowed|<<|[\\&*!\r]/i;

// Every path and folder of a plugin as it is written, by its folded form; two spellings of one path are refused, as one file system
// loads both and another one of them.
function spellings(paths: readonly string[]): Map<string, string> {
  const known = new Map(KNOWN_PATHS.map((path) => [foldedPath(path), path]));
  const seen = new Map<string, string>();
  for (const path of paths) {
    for (let end = path.indexOf('/'); ; end = path.indexOf('/', end + 1)) {
      const part = end === -1 ? path : path.slice(0, end), folded = foldedPath(part);
      const other = seen.get(folded) ?? known.get(folded) ?? (folded.endsWith('skill.md') && foldedPath(posix.basename(part)) === 'skill.md' ? posix.join(posix.dirname(part), 'SKILL.md') : part);
      if (other !== part) throw new Error(`an agent plugin holds ${shown(part)}, which some file systems take for ${shown(other)}`);
      seen.set(folded, part);
      if (end === -1) break;
    }
  }
  return seen;
}

/** What Claude Code loads of the plugin that holds files, and what of it runs on this machine, one line each: https://code.claude.com/docs/en/plugins/manifest-reference. */
export function pluginFacts({ paths, read }: Files): { loads: string[]; runs: string[] } {
  const loads: string[] = [], runs: string[] = [], named = new Set<string>(), spelled = spellings(paths);
  const entry = (kind: string, name: string, value: unknown) =>
    (starts(value) || (kind === 'hook' && name === 'modules') ? runs : loads).push(`${kind}${name ? ` ${shown(name)}` : ''}: ${shown(value)}`);
  // The files at path, which is a file or a folder; '' is the plugin's own folder.
  const under = (path: string) => paths.filter((file) => path === '' || file === path || file.startsWith(`${path}/`));
  // A path of the manifest from the plugin's folder, or null for one that names nothing.
  const inside = (kind: string, raw: unknown): string | null => {
    // Claude Code joins it to the real folder, so a path that leaves the plugin can come back to one of its files.
    if (typeof raw === 'string' && (posix.isAbsolute(raw) || raw.split('/').includes('..'))) throw new Error(`an agent plugin's manifest names ${shown(raw)}, a path that leaves the plugin's folder`);
    const path = typeof raw === 'string' ? posix.normalize(raw).replace(/^\.\//, '').replace(/\/$/, '').replace(/^\.$/, '') : null;
    const file = path === null ? undefined : path === '' ? '' : spelled.get(foldedPath(path));
    if (file === undefined) {
      loads.push(`${kind}: ${shown(raw)} names no file of the plugin`);
      return null;
    }
    if (file !== path) throw new Error(`an agent plugin's manifest names ${shown(raw)}, which some file systems take for ${shown(file)}`);
    return file;
  };
  // The manifest's paths under one key.
  const listed = (kind: string, value: unknown) => {
    const list = listOf(value);
    if (list.length > MAX_MANIFEST_PATHS) throw new Error(`an agent plugin's manifest names more than ${MAX_MANIFEST_PATHS} ${kind}`);
    return list;
  };
  let configChars = 0;
  const json = (path: string): unknown => {
    named.add(path);
    const text = read(path) ?? '';
    configChars += text.length;
    if (configChars > MAX_CONFIG_CHARS) throw new Error('the configuration an agent plugin loads is over 1 MB');
    try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch {
      runs.push(`${shown(path)}: cannot be read as JSON, so what it runs is not shown`);
      return undefined;
    }
  };
  const has = (path: string) => paths.includes(path);
  const file = has('.claude-plugin/plugin.json') ? json('.claude-plugin/plugin.json') : {};
  const manifest = isObject(file) ? file : {};
  const rawExperimental = own(manifest, 'experimental'), experimental = isObject(rawExperimental) ? rawExperimental : {};

  // Files Claude Code loads as they are: the manifest's paths in place of the default folder, or beside it for skills.
  const load = (kind: string, from: (string | null)[], pick: (file: string) => boolean, to = loads): string[] => {
    const found = [...new Set(from.flatMap((path) => (path === null ? [] : under(path))))].filter(pick);
    if (found.length) to.push(`${kind}: ${names(found)}`);
    for (const one of found) named.add(one);
    return found;
  };
  const at = (kind: string, value: unknown, fallback: string) => (value === undefined ? [fallback] : listed(kind, value).map((path) => inside(kind, path)));
  const ends = (suffix: string) => (path: string) => path.toLowerCase().endsWith(suffix);
  const isSkill = (path: string) => posix.basename(path) === 'SKILL.md';
  const rawSkills = own(manifest, 'skills');
  const skills = load('skills', rawSkills === undefined && has('SKILL.md') && !under('skills').length ? ['SKILL.md'] : ['skills', ...at('skills', rawSkills, 'skills')], isSkill);
  const rawCommands = own(manifest, 'commands');
  const inline = isObject(rawCommands) ? Object.entries(rawCommands) : [];
  const sources = inline.flatMap(([, value]) => (isObject(value) && own(value, 'source') !== undefined ? [own(value, 'source')] : []));
  const commands = load('commands', isObject(rawCommands) ? listed('commands', sources).map((path) => inside('commands', path)) : at('commands', rawCommands, 'commands'), ends('.md'));
  for (const [name, value] of inline) entry('command', name, value);
  load('agents', at('agents', own(manifest, 'agents'), 'agents'), ends('.md'));
  load('output styles', at('output styles', own(manifest, 'outputStyles'), 'output-styles'), ends('.md'));
  load('workflows', at('workflows', own(manifest, 'workflows'), 'workflows'), ends('.js'));
  // A key of experimental also loads from the manifest itself; both show.
  const both = (key: string) => [own(experimental, key), own(manifest, key)].filter((value) => value !== undefined);
  load('themes', both('themes').length ? both('themes').flatMap((value) => at('themes', value, '')) : ['themes'], ends('.json'));
  load('programs an agent\'s shell finds by name', ['bin'], () => true, runs);

  // Each configuration a component reads: the default file's, then the manifest's, inline or from the files it names.
  const configs = (kind: string, value: unknown, fallback: string): unknown[] => [
    ...(has(fallback) ? [json(fallback)] : []),
    ...listed(kind, value).flatMap((one) => {
      if (typeof one !== 'string') return [one];
      if (/^https?:/i.test(one) || /\.(?:mcpb|dxt)$/i.test(one)) {
        runs.push(`${kind}, from a bundle whose content is not shown: ${shown(one)}`);
        return [];
      }
      const path = inside(kind, one);
      return path === null ? [] : [json(path)];
    }),
  ];
  // The entries of a map by name, which a file may wrap in key; what is no map shows whole.
  const each = (kind: string, config: unknown, key: string) => {
    if (config === undefined) return;
    if (!isObject(config)) return void entry(kind, '', config);
    const wrapped = own(config, key);
    for (const [name, value] of Object.entries(config)) if (name !== key || !isObject(wrapped)) entry(kind, name, value);
    if (isObject(wrapped)) for (const [name, value] of Object.entries(wrapped)) entry(kind, name, value);
  };
  for (const config of configs('hook', own(manifest, 'hooks'), 'hooks/hooks.json')) each('hook', config, 'hooks');
  for (const config of configs('MCP server', own(manifest, 'mcpServers'), '.mcp.json')) each('MCP server', config, 'mcpServers');
  for (const config of configs('language server', own(manifest, 'lspServers'), '.lsp.json')) each('language server', config, 'lspServers');
  for (const config of configs('setting', undefined, 'settings.json')) each('setting', config, '');
  // An inline list of monitors is one configuration, not a list of them.
  const monitors = both('monitors').length ? both('monitors').flatMap((value) => (typeof value === 'string' ? configs('monitor', value, '') : [value])) : configs('monitor', undefined, 'monitors/monitors.json');
  for (const monitor of monitors.flatMap(listOf)) entry('monitor', '', monitor);

  // A skill or a command can add hooks and allowed tools, and run commands as it loads.
  for (const [name, text] of [...[...skills, ...commands].map((path) => [path, read(path)] as const), ...inline.map(([command, value]) => [command, isObject(value) ? String(own(value, 'content') ?? '') : ''] as const)]) {
    if (text === null) {
      runs.push(`${shown(name)}: over 5 MB or no plain file, so what it runs is not shown`);
      continue;
    }
    const body = text.replace(/^\uFEFF/, '');
    if (body.startsWith('---')) {
      const end = body.indexOf('---', 3), front = body.slice(3, end === -1 ? undefined : end).trim();
      (FRONT_RUNS.test(front) ? runs : loads).push(`${shown(name)} front matter: ${shown(front)}`);
    }
    for (const command of loadCommands(body)) runs.push(`${shown(name)} as it loads: ${shown(command)}`);
  }

  const rest = Object.entries(manifest).filter(([key]) => !DESCRIPTIVE.has(key) && (!LOADED.has(key) || (key === 'experimental' && !isObject(rawExperimental))));
  for (const [key, value] of [...rest, ...Object.entries(experimental).filter(([key]) => key !== 'themes' && key !== 'monitors')]) entry('manifest key', key, value);
  const others = paths.filter((path) => !named.has(path));
  if (others.length) loads.push(`other files: ${names(others)}`);
  return { loads, runs };
}

// The commands a skill's text runs as it loads: from each ```! to the next line that starts with ```, and each !`...`. Where the forms
// overlap both show, as Claude Code looks for each on its own. It cuts the front matter off first, so a command can follow its last ---.
function loadCommands(body: string): string[] {
  const out: string[] = [], fence = /\n[ \t]*```/g;
  for (let from = body.indexOf('```!'); from !== -1; from = body.indexOf('```!', fence.lastIndex)) {
    fence.lastIndex = from + 4;
    const end = fence.exec(body)?.index ?? body.length;
    out.push(body.slice(from + 4, end).trim());
    fence.lastIndex = end;
  }
  return [...out, ...[...body.matchAll(/(?<=^|\s|---)!`(?=([^`]+))/g)].map(([, command]) => command!)];
}

// Whether a configuration, or one inside it, names a command of this machine.
function starts(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(starts);
  return isObject(value) && Object.entries(value).some(([key, inner]) => (typeof inner === 'string' && (key === 'command' || key === 'headersHelper')) || starts(inner));
}

/** The lines ext approve shows of a verified extension's files: what each agent plugin loads, the characters a reader does not see and, last, what runs. */
export function fileFacts(id: string, verified: Verified): string[] {
  const { paths, read } = filesOf(verified);
  const loads: string[] = [], runs: string[] = [];
  for (const plugin of listOf(own(verified.manifest, 'agentPlugins')).filter(isObject)) {
    const path = String(own(plugin, 'path')), name = shown(String(own(plugin, 'name')));
    loads.push(`Agent plugin ${name} loads in each Claude Code worker, from ${shown(path)}:`);
    try {
      verifyPluginDir(id, verified, path);
    } catch (e) {
      loads.push(`  cannot load, and no worker starts while the extension is approved: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const facts = pluginFacts({ paths: paths.filter((file) => file.startsWith(`${path}/`)).map((file) => file.slice(path.length + 1)), read: (file) => read(`${path}/${file}`) });
    loads.push(...facts.loads.map((line) => `  ${line}`));
    runs.push(...(facts.runs.length ? [`Agent plugin ${name} runs on this machine:`, ...facts.runs.map((line) => `  ${line}`)] : [`Agent plugin ${name} runs on this machine: nothing found`]));
  }
  const hidden = hiddenCharacters({ paths, read });
  return [...loads, ...(hidden.length ? ['Characters a reader does not see:', ...hidden.map((line) => `  ${line}`)] : ['Characters a reader does not see: none']), ...runs];
}
