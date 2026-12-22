// What an inventory holds, and the readers every host's inventory shares. The config files read here can hold secrets, so nothing of
// them passes on but names, versions, scopes and counts: each value goes through name, version, model or effort below, and an error
// of a file names the file's place, never its text (JSON.parse puts the text in its message).
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { readFrontMatter } from '@cedarloom/shared/front-matter';
import { readText } from '@cedarloom/shared/skills';

// session: loaded for one session only, as claude --plugin-dir does.
export type Scope = 'bundled' | 'managed' | 'user' | 'project' | 'local' | 'plugin' | 'session';
export type PluginItem = { name: string; version: string | null; marketplace: string | null; scope: Scope; enabled: boolean };
type SkillItem = { name: string; source: Scope; plugin: string | null; version: string | null };
type AgentItem = { name: string; source: Scope; plugin: string | null };
// count: the source's handlers of the event.
type HookItem = { event: string; source: Scope; plugin: string | null; count: number };
export type McpItem = { name: string; scope: Scope; transport: 'stdio' | 'http' | 'sse' | null; plugin: string | null };
export type Items = { plugins: PluginItem[]; skills: SkillItem[]; agents: AgentItem[]; hooks: HookItem[]; mcp_servers: McpItem[]; model: string | null; effort: string | null; account: string | null; unread: string[] };
export const LISTS = ['plugins', 'skills', 'agents', 'hooks', 'mcp_servers'] as const;

// The session a host's reader reads for: its environment, its folder's chain from the repository's root down to it, the plugin folders
// loaded for it alone (loaded), and the folder of the machine's managed config, which a test sets.
export type Setup = { env: NodeJS.ProcessEnv; home: string; config: string; dirs: string[]; loaded: string[]; managed: string };

export type Doc = Record<string, unknown>;
export const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
export const doc = (v: unknown): Doc => (isDoc(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

// A name as an inventory holds one: letters, digits, space and . _ -, with an npm scope at most, so no URL, path, assignment or
// command line passes. Any other value is counted under a fixed text.
const NAME = /^(?:@[\w.-]{1,60}\/)?\w[\w .-]{0,79}$/;
export const name = (v: unknown) => (typeof v === 'string' && NAME.test(v) ? v : '(unnamed)');
// A version starts with a number, or is a commit.
export const version = (v: unknown) => (typeof v === 'number' || typeof v === 'string') && /^(?:v?\d[\w.+-]{0,63}|[0-9a-f]{7,40})$/.test(String(v)) ? String(v) : null;
// A model id, with a provider before a slash; an ARN holds an account number, so it is left out.
export const model = (v: unknown) => (typeof v === 'string' && v.length <= 100 && /^\w[\w.:-]*(?:\/[\w.:-]+){0,2}(?:\[1m\])?$/.test(v) && !v.startsWith('arn:') ? v : null);
export const effort = (v: unknown) => (typeof v === 'string' && /^[a-z]{1,10}$/.test(v) ? v : null);

export const items = (): Items => ({ plugins: [], skills: [], agents: [], hooks: [], mcp_servers: [], model: null, effort: null, account: null, unread: [] });

// A regular file's text, or null: a FIFO in a project would hold the hook.
export const text = (file: string) => (statSync(file, { throwIfNoEntry: false })?.isFile() ? readText(file) : null);

// JSON with // and /* comments and trailing commas as plain JSON, in one pass.
export function plainJson(source: string): string {
  const out: string[] = [];
  let last = -1;
  for (let i = 0; i < source.length;) {
    const c = source[i]!;
    if (source.startsWith('//', i)) { const end = source.indexOf('\n', i); i = end < 0 ? source.length : end; continue; }
    if (source.startsWith('/*', i)) { const end = source.indexOf('*/', i + 2); i = end < 0 ? source.length : end + 2; continue; }
    let end = i + 1;
    if (c === '"') {
      while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
      end++;
    }
    if ((c === '}' || c === ']') && out[last] === ',') out[last] = '';
    if (!/\s/.test(c)) last = out.length;
    out.push(source.slice(i, end));
    i = end;
  }
  return out.join('');
}

// A JSON file as an object, empty where there is none. what names the file's place in unread when it does not parse.
export function json(into: Items, file: string, what: string, parse: (text: string) => unknown = JSON.parse): Doc {
  const source = text(file);
  if (source === null || source.trim() === '') return {};
  try { return doc(parse(source)); } catch { into.unread.push(what); return {}; }
}

const entries = (dir: string) => { try { return readdirSync(dir).filter((n) => !n.startsWith('.')).sort(); } catch { return []; } };
// The front matter's fields, none where it has none or it does not parse.
const fields = (source: string): Doc => { const fm = readFrontMatter(source); return 'error' in fm ? {} : fm.data; };

// The skills in dir, each a folder with a SKILL.md, or dir itself where it is one. The version is the front matter's, else its plugin's.
export function skills(into: Items, dir: string, source: Scope, plugin: string | null = null, ofPlugin: string | null = null) {
  const own = text(join(dir, 'SKILL.md'));
  for (const [folder, found] of own === null ? entries(dir).map((n) => [n, text(join(dir, n, 'SKILL.md'))] as const) : [[basename(dir), own] as const]) {
    if (found === null) continue;
    const fm = fields(found);
    into.skills.push({ name: name(typeof fm['name'] === 'string' ? fm['name'] : folder), source, plugin, version: version(fm['version'] ?? doc(fm['metadata'])['version']) ?? ofPlugin });
  }
}

// The agents in dir: a file with extension per agent, named by its front matter, else by the file.
export function agents(into: Items, dir: string, source: Scope, plugin: string | null = null, extension = '.md') {
  for (const file of entries(dir)) {
    const found = file.endsWith(extension) ? text(join(dir, file)) : null;
    if (found === null) continue;
    const named = extension === '.md' ? fields(found)['name'] : undefined;
    into.agents.push({ name: name(typeof named === 'string' ? named : file.slice(0, -extension.length)), source, plugin });
  }
}

// The hooks of an event map, { <event>: [{ matcher, hooks: [...] } or a handler] }: how many handlers each event has.
export function hooks(into: Items, map: unknown, source: Scope, plugin: string | null = null) {
  for (const [event, groups] of Object.entries(doc(map))) {
    if (!Array.isArray(groups) || !/^[A-Za-z]{1,40}$/.test(event)) continue;
    const count = groups.reduce((n: number, g) => n + (Array.isArray(doc(g)['hooks']) ? (doc(g)['hooks'] as unknown[]).length : 1), 0);
    const known = into.hooks.find((h) => h.event === event && h.source === source && h.plugin === plugin);
    if (known) known.count += count;
    else if (count) into.hooks.push({ event, source, plugin, count });
  }
}

const TRANSPORTS: Record<string, McpItem['transport']> = { stdio: 'stdio', local: 'stdio', http: 'http', 'streamable-http': 'http', remote: 'http', sse: 'sse' };
// How a server is reached, by its type, else by which of its keys are there; their values are never read.
function transport(server: Doc): McpItem['transport'] {
  const type = server['type'];
  if (typeof type === 'string') return Object.hasOwn(TRANSPORTS, type) ? TRANSPORTS[type]! : null;
  return 'command' in server ? 'stdio' : ['url', 'serverUrl'].some((k) => k in server) ? 'http' : null;
}
// The MCP servers of a map by name, but those off names or an entry turns off itself.
export function servers(into: Items, map: unknown, scope: Scope, plugin: string | null = null, off: unknown = []) {
  for (const [key, server] of Object.entries(doc(map))) {
    if (!isDoc(server) || server['disabled'] === true || server['enabled'] === false || (Array.isArray(off) && off.includes(key))) continue;
    into.mcp_servers.push({ name: name(key), scope, transport: transport(server), plugin });
  }
}

// A path of a plugin's manifest, only inside its folder.
const inside = (folder: string, path: unknown) => {
  const full = typeof path === 'string' ? resolve(folder, path) : '';
  return full === folder || full.startsWith(folder + sep) ? full : null;
};
// Where a plugin of one host keeps its parts: its manifest, hook file and MCP file, by path from the plugin's folder.
export type Layout = { manifest: string[]; hooks: string; mcp: string };
// The manifest of the plugin in folder.
export const manifestOf = (into: Items, folder: string, layout: Layout): Doc => layout.manifest.map((m) => json(into, join(folder, m), 'a plugin manifest')).find((m) => Object.keys(m).length) ?? {};
// What an enabled plugin in folder provides: the default places and those its manifest names.
export function provided(into: Items, at: string, plugin: PluginItem, manifest: Doc, layout: Layout) {
  const folder = resolve(at);
  const paths = (key: string, fallback: string) => new Set([join(folder, fallback), ...list(manifest[key]).map((p) => inside(folder, p))].filter((p) => p !== null));
  const files = (key: string, fallback: string) => [...paths(key, fallback)].filter((p) => p.endsWith('.json'));
  const { name: by, version: of } = plugin;
  for (const dir of paths('skills', 'skills')) skills(into, dir, 'plugin', by, of);
  for (const path of paths('agents', 'agents')) {
    // The manifest may name single agent files beside folders.
    if (path.endsWith('.md')) { if (text(path) !== null) into.agents.push({ name: name(basename(path, '.md')), source: 'plugin', plugin: by }); } else agents(into, path, 'plugin', by);
  }
  const wrapped = (d: Doc, key: string) => (isDoc(d[key]) ? d[key] : d);
  const inline = (key: string) => list(manifest[key]).filter(isDoc);
  for (const map of [...files('hooks', layout.hooks).map((f) => json(into, f, 'a plugin hook file')), ...inline('hooks')]) for (const events of eventMaps(map)) hooks(into, events, 'plugin', by);
  for (const map of [...files('mcpServers', layout.mcp).map((f) => json(into, f, 'a plugin MCP file')), ...inline('mcpServers')]) servers(into, wrapped(map, 'mcpServers'), 'plugin', by);
}
// The event maps of a hook file: the one under hooks, the file itself, or, as Antigravity writes them, one per name.
export const eventMaps = (map: Doc): Doc[] => (isDoc(map['hooks']) ? [map['hooks']] : [map, ...Object.values(map).filter(isDoc)]);

// The real path of a folder, the path itself where it is none.
export const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
// cwd and its parents up to the root of its repository by their real paths, the root first; only cwd outside a repository.
export function chain(cwd: string): string[] {
  const dirs = [real(cwd)];
  while (!statSync(join(dirs[0]!, '.git'), { throwIfNoEntry: false })) {
    const parent = dirname(dirs[0]!);
    if (parent === dirs[0]) return [real(cwd)];
    dirs.unshift(parent);
  }
  return dirs;
}
