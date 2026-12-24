// What ext approve shows of an extension's files: what each agent plugin loads and runs, by Claude Code's plugin rules, the
// characters a reader does not see, and the files that changed since the commit in use. Facts alone, no verdict.
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { isObject } from '@cedarloom/contracts/schema';
import { printableJson } from '@cedarloom/shared/child';
import { readFrontMatter } from '@cedarloom/shared/front-matter';
import { verifyPluginDir } from './plugins.mts';
import { own } from './store.mts';
import type { VerifiedExtension } from './verify.mts';

const MAX_TEXT_BYTES = 5 * 1024 * 1024;

/** An extension's files by path, each its text, with U+FFFD for bytes that are no UTF-8, or null where it is no plain file or over 5 MB. */
export type Files = ReadonlyMap<string, string | null>;

type Verified = VerifiedExtension & { localGit: (...args: string[]) => string };
// The entries of the commit's tree by path, each with its mode, type and object id.
const treeOf = ({ localGit, commit }: Verified): Map<string, string> =>
  new Map(localGit('ls-tree', '-r', '-z', commit).split('\0').filter(Boolean).map((entry) => {
    const tab = entry.indexOf('\t');
    return [entry.slice(tab + 1), entry.slice(0, tab)];
  }));

function textOf(file: string): string | null {
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); } catch { return null; }
  try {
    const st = fstatSync(fd);
    return st.isFile() && st.size <= MAX_TEXT_BYTES ? readFileSync(fd, 'utf8') : null;
  } finally { closeSync(fd); }
}

// As a JSON string: it escapes what a terminal would act on, and its quotes keep a name apart from the text around it.
const shown = (s: string) => printableJson(s);
const names = (list: readonly string[]) => list.map(shown).join(', ');

/** The files added, changed and removed between two verified commits, one line each. */
export function changedFiles(before: Verified, after: Verified): string[] {
  const from = treeOf(before), to = treeOf(after);
  return [
    ...[...to].flatMap(([path, entry]) => (!from.has(path) ? [`added: ${shown(path)}`] : from.get(path) !== entry ? [`changed: ${shown(path)}`] : [])),
    ...[...from.keys()].filter((path) => !to.has(path)).map((path) => `removed: ${shown(path)}`),
  ];
}

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const LINES_SHOWN = 5;

/** The characters of each text that a reader does not see, by code point with their lines, and the files that are no text. A tab, a line
 * break, a byte order mark that starts a file and the joiners inside an emoji are none. */
export function hiddenCharacters(files: Files): string[] {
  const out: string[] = [], unread: string[] = [];
  for (const [path, text] of files) {
    if (text === null || /[\0\uFFFD]/.test(text)) {
      unread.push(path);
      continue;
    }
    const found = new Map<string, number[]>();
    const visible = text.replace(/^\uFEFF/, ' ').replace(/\p{RGI_Emoji}/gv, (emoji) => 'x'.repeat(emoji.length));
    visible.split('\n').forEach((line, i) => {
      for (const [char] of line.replace(/\r$/, '').matchAll(HIDDEN)) {
        if (char === '\t') continue;
        const code = `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
        const at = found.get(code);
        if (at) at.push(i + 1);
        else found.set(code, [i + 1]);
      }
    });
    for (const [code, at] of found) {
      const lines = [...new Set(at)];
      out.push(`${shown(path)}: ${code}, ${at.length} on line ${lines.slice(0, LINES_SHOWN).join(', ')}${lines.length > LINES_SHOWN ? ` and ${lines.length - LINES_SHOWN} more` : ''}`);
    }
  }
  return [...out, ...(unread.length ? [`not searched, as no UTF-8 text or over 5 MB: ${names(unread)}`] : [])];
}

// A Mac's file system takes Hooks/hooks.json for hooks/hooks.json, so paths compare folded.
const fold = (path: string) => path.normalize('NFC').toUpperCase().toLowerCase();
const listOf = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

// As Claude Code finds it, looser than the front matter of this repository's own files: spaces may follow either line of dashes.
const FRONT_MATTER = /^---\s*\n([\s\S]*?)---\s*\n?/;

// The manifest keys that load nothing.
const DESCRIPTIVE = new Set(['$schema', 'name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'metadata', 'icon', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl', 'defaultEnabled', 'engines', 'types']);
const LOADED = new Set(['skills', 'commands', 'agents', 'outputStyles', 'workflows', 'hooks', 'mcpServers', 'lspServers', 'monitors', 'themes', 'experimental']);

/** What Claude Code loads of the plugin that holds files, one line each: https://code.claude.com/docs/en/plugins/manifest-reference. */
export function pluginFacts(files: Files): string[] {
  const out: string[] = [], named = new Set<string>(), folded = new Map<string, string>();
  // On Linux both files exist and on a Mac one: which of them loads would depend on the machine.
  for (const file of files.keys()) {
    const twin = folded.get(fold(file));
    if (twin !== undefined) throw new Error(`an agent plugin holds ${shown(twin)} and ${shown(file)}, which some file systems take for one file`);
    folded.set(fold(file), file);
  }
  const entry = (kind: string, name: string, value: unknown) =>
    out.push(`${kind}${name ? ` ${shown(name)}` : ''}${runs(value) || (kind === 'hook' && name === 'modules') ? ' runs' : ''}: ${printableJson(value)}`);
  const find = (path: string) => folded.get(fold(path));
  // The files at path, which is a file or a folder; '' is the plugin's own folder.
  const under = (path: string) => [...files.keys()].filter((file) => path === '' || fold(file) === fold(path) || fold(file).startsWith(`${fold(path)}/`));
  // A path of the manifest from the plugin's folder, or null for one that leaves it or names nothing.
  const inside = (kind: string, raw: unknown): string | null => {
    const path = typeof raw === 'string' ? posix.normalize(raw).replace(/^\.\/|\/$/g, '').replace(/^\.$/, '') : null;
    if (path !== null && !path.startsWith('/') && path !== '..' && !path.startsWith('../') && under(path).length) return path;
    out.push(`${kind}: ${printableJson(raw)} names no file of the plugin`);
    return null;
  };
  const json = (path: string): unknown => {
    named.add(path);
    try { return JSON.parse((files.get(path) ?? '').replace(/^\uFEFF/, '')); } catch {
      out.push(`${shown(path)}: cannot be read as JSON, so what it loads is not shown`);
      return undefined;
    }
  };
  const manifestFile = find('.claude-plugin/plugin.json');
  const read = manifestFile === undefined ? {} : json(manifestFile);
  const manifest = isObject(read) ? read : {};
  const rawExperimental = own(manifest, 'experimental'), experimental = isObject(rawExperimental) ? rawExperimental : {};

  // Files Claude Code loads as they are: the manifest's paths in place of the default folder, or beside it for skills.
  const load = (kind: string, paths: (string | null)[], pick: (file: string) => boolean): string[] => {
    const found = [...new Set(paths.flatMap((path) => (path === null ? [] : under(path))))].filter(pick);
    if (found.length) out.push(`${kind}: ${names(found)}`);
    for (const file of found) named.add(file);
    return found;
  };
  const at = (kind: string, value: unknown, fallback: string) => (value === undefined ? [fallback] : listOf(value).map((path) => inside(kind, path)));
  const ends = (suffix: string) => (file: string) => fold(file).endsWith(suffix);
  const isSkill = (file: string) => fold(posix.basename(file)) === 'skill.md';
  const rawSkills = own(manifest, 'skills');
  const root = rawSkills === undefined && !under('skills').length ? find('SKILL.md') : undefined;
  const skills = load('skills', root === undefined ? ['skills', ...at('skills', rawSkills, 'skills')] : [root], isSkill);
  const rawCommands = own(manifest, 'commands');
  const inline = isObject(rawCommands) ? Object.entries(rawCommands) : [];
  const commands = load('commands', isObject(rawCommands)
    ? inline.flatMap(([, value]) => (isObject(value) && own(value, 'source') !== undefined ? [inside('commands', own(value, 'source'))] : []))
    : at('commands', rawCommands, 'commands'), ends('.md'));
  for (const [name, value] of inline) entry('command', name, value);
  load('agents', at('agents', own(manifest, 'agents'), 'agents'), ends('.md'));
  load('output styles', at('output styles', own(manifest, 'outputStyles'), 'output-styles'), ends('.md'));
  load('workflows', at('workflows', own(manifest, 'workflows'), 'workflows'), ends('.js'));
  // A key of experimental also loads from the manifest itself; both show.
  const both = (key: string) => [own(experimental, key), own(manifest, key)].filter((value) => value !== undefined);
  load('themes', both('themes').length ? both('themes').flatMap((value) => at('themes', value, '')) : ['themes'], ends('.json'));
  load('programs on the PATH of an agent\'s shell', ['bin'], () => true);

  // Each configuration a component reads: the default file's, then the manifest's, inline or from the files it names.
  const configs = (kind: string, value: unknown, fallback: string): unknown[] => {
    const file = find(fallback);
    return [...(file === undefined ? [] : [json(file)]), ...listOf(value).flatMap((one) => {
      if (typeof one !== 'string') return [one];
      if (/^https?:/i.test(one) || /\.(?:mcpb|dxt)$/i.test(one)) {
        out.push(`${kind} runs from a bundle, whose content is not shown: ${printableJson(one)}`);
        return [];
      }
      const path = inside(kind, one), listed = path === null ? undefined : find(path);
      return listed === undefined ? [] : [json(listed)];
    })];
  };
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

  // A skill or a command can run commands as it loads, and add hooks and allowed tools.
  for (const [path, text] of [...[...skills, ...commands].map((file) => [file, files.get(file) ?? null] as const), ...inline.map(([name, value]) => [name, isObject(value) ? String(own(value, 'content') ?? '') : ''] as const)]) {
    if (text === null) {
      out.push(`${shown(path)}: over 5 MB or no plain file, so what it runs is not shown`);
      continue;
    }
    const body = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    if (body.startsWith('---')) {
      const inner = FRONT_MATTER.exec(body)?.[1];
      const front = inner === undefined ? { error: 'front matter that does not end' } : readFrontMatter(`---\n${inner.trimEnd()}\n---\n`);
      if ('error' in front) out.push(`${shown(path)}: ${shown(front.error)}, so its hooks and tools are not shown`);
      else for (const key of ['hooks', 'allowed-tools', 'shell']) if (front.data[key] !== undefined) entry(shown(path), key, front.data[key]);
    }
    for (const [, block, line] of body.matchAll(/```!([\s\S]*?)(?:```|$)|(?<=^|\s)!`([^`]+)`/g)) out.push(`${shown(path)} runs as it loads: ${printableJson((block ?? line ?? '').trim())}`);
  }

  for (const [key, value] of [...Object.entries(manifest).filter(([key]) => !DESCRIPTIVE.has(key) && (!LOADED.has(key) || (key === 'experimental' && !isObject(rawExperimental)))), ...Object.entries(experimental).filter(([key]) => key !== 'themes' && key !== 'monitors')]) entry('manifest key', key, value);
  const rest = [...files.keys()].filter((file) => !named.has(file));
  if (rest.length) out.push(`other files: ${names(rest)}`);
  return out;
}

// Whether a configuration, or one inside it, names a command of this machine or a module Claude Code runs.
function runs(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(runs);
  return isObject(value) && Object.entries(value).some(([key, inner]) => (typeof inner === 'string' && (key === 'command' || key === 'headersHelper')) || runs(inner));
}

/** The lines ext approve shows of a verified extension's files: each agent plugin, then the characters of all its texts a reader does not see. */
export function fileFacts(id: string, verified: Verified): string[] {
  const files: Files = new Map([...treeOf(verified).keys()].map((path) => [path, textOf(join(verified.realFolder, path))]));
  const out: string[] = [];
  for (const plugin of listOf(own(verified.manifest, 'agentPlugins')).filter(isObject)) {
    const path = String(own(plugin, 'path'));
    out.push(`Agent plugin ${shown(String(own(plugin, 'name')))} loads in each Claude Code worker, from ${shown(path)}:`);
    try {
      verifyPluginDir(id, verified, path);
    } catch (e) {
      out.push(`  cannot load, and no worker starts while the extension is approved: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    out.push(...pluginFacts(new Map([...files].flatMap(([file, text]) => (file.startsWith(`${path}/`) ? [[file.slice(path.length + 1), text]] : [])))).map((line) => `  ${line}`));
  }
  const hidden = hiddenCharacters(files);
  return [...out, ...(hidden.length ? ['Characters a reader does not see:', ...hidden.map((line) => `  ${line}`)] : ['Characters a reader does not see: none'])];
}
