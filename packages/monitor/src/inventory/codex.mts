// Codex's setup (https://learn.chatgpt.com/docs/config-file/config-reference): config.toml and hooks.json of the system, the user and a
// trusted project, the plugin cache, skill and agent folders. Its account is in auth.json beside its tokens, so it is not read.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { agents, effort, hooks, type Items, json, type Layout, manifestOf, model, name, type PluginItem, provided, real, type Scope, servers, type Setup, skills, text, version } from './items.mts';

export const MANAGED = '/etc/codex';
const LAYOUT: Layout = { manifest: ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json'], hooks: 'hooks/hooks.json', mcp: '.mcp.json' };

// A dotted TOML key as its parts, null where it is none.
function keyPath(key: string): string[] | null {
  const parts: string[] = [];
  const part = /\s*(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([\w-]+))\s*(\.|$)/y;
  for (;;) {
    const m = part.exec(key);
    if (!m) return null;
    parts.push(m[1] ?? m[2] ?? m[3] ?? '');
    if (m[4] === '') return parts;
  }
}
// The keys whose value an inventory takes; of every other key only its name is kept.
const VALUES = ['enabled', 'model', 'model_reasoning_effort', 'trust_level'];
type Entry = { path: string[]; value?: string };
type Toml = { keys: Entry[]; arrays: string[][] };
// The keys of a TOML file by their full path, and the path of each array table's header.
// shortcut: a line reader, not a TOML parser: of an inline table only the names of its keys count, and a header inside a multi-line
// array would pass for one. Use a parser once a bundled package has one.
function toml(source: string): Toml {
  const keys: Entry[] = [];
  const arrays: string[][] = [];
  let table: string[] = [];
  let until = '';
  for (const raw of source.split('\n')) {
    if (until) { if (raw.includes(until)) until = ''; continue; }
    const line = raw.trim();
    if (line.startsWith('[')) {
      const array = line.startsWith('[[');
      const end = line.lastIndexOf(array ? ']]' : ']');
      const path = end < 0 ? null : keyPath(line.slice(array ? 2 : 1, end));
      if (!path) continue;
      table = path;
      if (array) arrays.push(path);
      continue;
    }
    const key = /^(?:"(?:\\.|[^"\\])*"|'[^']*'|[^=#"'])+(?==)/.exec(line)?.[0];
    const own = key === undefined ? null : keyPath(key.trim());
    if (!own || key === undefined) continue;
    const value = line.slice(key.length + 1).trim();
    const path = [...table, ...own];
    const plain = /^(?:"([^"\\]*)"|'([^']*)'|(true|false))\s*(?:#.*)?$/.exec(value);
    keys.push({ path, ...(VALUES.includes(path.at(-1)!) && plain ? { value: plain[1] ?? plain[2] ?? plain[3]! } : {}) });
    if (value.startsWith('{')) for (const m of value.matchAll(/[{,]\s*([\w-]+)\s*=\s*(true|false)?/g)) keys.push({ path: [...path, m[1]!], ...(m[1] === 'enabled' && m[2] ? { value: m[2] } : {}) });
    for (const quote of ['"""', "'''"]) if (value.startsWith(quote) && !value.includes(quote, 3)) until = quote;
  }
  return { keys, arrays };
}

// The tables below key by name, each with the names of its keys and the values VALUES lists.
function tables(keys: Entry[], key: string): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  for (const { path, value } of keys) {
    if (path[0] !== key || path[1] === undefined || path.length !== 3) continue;
    const own = out.get(path[1]) ?? out.set(path[1], {}).get(path[1])!;
    own[path[2]!] = value === 'true' ? true : value === 'false' ? false : value;
  }
  return out;
}

export function codex(into: Items, { home, config, dirs, managed }: Setup) {
  const read = (dir: string) => toml(text(join(dir, 'config.toml')) ?? '');
  const user = read(config);
  const trusted = [...tables(user.keys, 'projects')].some(([path, own]) => own['trust_level'] === 'trusted' && dirs.includes(real(path)));
  const layers: [Scope, string, Toml][] = [
    ['managed', managed, read(managed)],
    ['user', config, user],
    ...(trusted ? dirs.map((d) => join(d, '.codex')).filter((d) => d !== real(config)).map((d): [Scope, string, Toml] => ['project', d, read(d)]) : []),
  ];
  const plugins = new Map<string, Record<string, unknown>>();
  for (const [scope, dir, { keys, arrays }] of layers) {
    const top = (key: string) => keys.find((k) => k.path.length === 1 && k.path[0] === key)?.value;
    into.model = model(top('model')) ?? into.model;
    into.effort = effort(top('model_reasoning_effort')) ?? into.effort;
    servers(into, Object.fromEntries(tables(keys, 'mcp_servers')), scope);
    for (const [id, own] of tables(keys, 'plugins')) plugins.set(id, own);
    for (const [role, own] of tables(keys, 'agents')) if ('config_file' in own || 'description' in own) into.agents.push({ name: name(role), source: scope, plugin: null });
    agents(into, join(dir, 'agents'), scope, null, '.toml');
    hooks(into, json(into, join(dir, 'hooks.json'), `${scope} hooks`)['hooks'], scope);
    // Each [[hooks.<event>.hooks]] is one handler.
    hooks(into, Object.groupBy(arrays.filter((p) => p[0] === 'hooks' && p.length === 3 && p[2] === 'hooks'), (p) => p[1]!), scope);
    skills(into, join(dir, 'skills'), scope);
  }
  skills(into, join(config, 'skills', '.system'), 'bundled');
  skills(into, join(home, '.agents', 'skills'), 'user');
  for (const d of dirs) if (d !== real(home)) skills(into, join(d, '.agents', 'skills'), 'project');

  for (const [id, own] of plugins) {
    const at = id.lastIndexOf('@');
    const [plugin, marketplace] = [id.slice(0, at), id.slice(at + 1)];
    // Both name one folder below the cache.
    if (at < 1 || ![plugin, marketplace].every((n) => /^\w[\w.-]*$/.test(n))) continue;
    const cache = join(config, 'plugins', 'cache', marketplace, plugin);
    let versions: string[];
    try { versions = readdirSync(cache).filter((v) => !v.startsWith('.')); } catch { continue; }
    const newest = versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
    if (newest === undefined) continue;
    const folder = join(cache, newest);
    const manifest = manifestOf(into, folder, LAYOUT);
    const item: PluginItem = { name: name(plugin), version: version(manifest['version'] ?? newest), marketplace: name(marketplace), scope: 'user', enabled: own['enabled'] !== false };
    into.plugins.push(item);
    if (item.enabled) provided(into, folder, item, manifest, LAYOUT);
  }
}
