// Codex's setup (https://learn.chatgpt.com/docs/config-file/config-reference): config.toml and hooks.json of the system, the user and a
// trusted project, the plugin cache, skill and agent folders. Its account is in auth.json beside its tokens, so it is not read.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { agents, config as configText, effort, hooks, type Items, json, type Layout, manifestOf, model, name, type PluginItem, provided, real, type Scope, servers, type Setup, skills, version } from './items.mts';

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
// A table's or array table's header, its path in the first or second group.
const HEADER = /^\[(?:\[((?:"(?:\\.|[^"\\])*"|'[^']*'|[^\]"'#])+)\]|((?:"(?:\\.|[^"\\])*"|'[^']*'|[^\]"'#])+))\]\s*(?:#.*)?$/;
// The quotes of the multi-line string open at the end of a line, '' for none. quote: those open at its start.
function open(line: string, quote = ''): string {
  for (let i = 0; ;) {
    if (quote) {
      while (i < line.length && !line.startsWith(quote, i)) i += quote.startsWith('"') && line[i] === '\\' ? 2 : 1;
      if (i >= line.length) return quote.length === 3 ? quote : '';
      const last = quote[0];
      i += quote.length;
      // The text may end in up to two quotes of its own.
      if (quote.length === 3) while (line[i] === last) i++;
    }
    while (i < line.length && !['"', "'", '#'].includes(line[i]!)) i++;
    if (i >= line.length || line[i] === '#') return '';
    const three = line[i]!.repeat(3);
    quote = line.startsWith(three, i) ? three : line[i]!;
    i += quote.length;
  }
}
// The keys of a TOML file by their full path, and the path of each array table's header.
// shortcut: a line reader, not a TOML parser: of an inline table only the names of its keys count, and a header inside a multi-line
// array would pass for one. Use a parser once a bundled package has one.
function toml(source: string): Toml {
  const keys: Entry[] = [];
  const arrays: string[][] = [];
  let table: string[] = [];
  let until = '';
  for (const raw of source.split('\n')) {
    if (until) { until = open(raw, until); continue; }
    const line = raw.trim();
    const header = HEADER.exec(line);
    const path = header && keyPath(header[1] ?? header[2]!);
    if (path) {
      table = path;
      if (header[1] !== undefined) arrays.push(path);
      continue;
    }
    const key = /^(?:"(?:\\.|[^"\\])*"|'[^']*'|[^=#"'])+(?==)/.exec(line)?.[0];
    const own = key === undefined ? null : keyPath(key.trim());
    if (!own || key === undefined) { until = open(line); continue; }
    const value = line.slice(key.length + 1).trim();
    const full = [...table, ...own];
    const plain = /^(?:"([^"\\]*)"|'([^']*)'|(true|false))\s*(?:#.*)?$/.exec(value);
    keys.push({ path: full, ...(VALUES.includes(full.at(-1)!) && plain ? { value: plain[1] ?? plain[2] ?? plain[3]! } : {}) });
    if (value.startsWith('{')) for (const m of value.matchAll(/[{,]\s*([\w-]+)\s*=\s*(true|false)?/g)) keys.push({ path: [...full, m[1]!], ...(m[1] === 'enabled' && m[2] ? { value: m[2] } : {}) });
    until = open(value);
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
  const read = (dir: string, scope: Scope) => toml(configText(into, join(dir, 'config.toml'), `${scope} config`) ?? '');
  const user = read(config, 'user');
  const trusted = [...tables(user.keys, 'projects')].some(([path, own]) => own['trust_level'] === 'trusted' && dirs.includes(real(path)));
  const layers: [Scope, string, Toml][] = [
    ['managed', managed, read(managed, 'managed')],
    ['user', config, user],
    ...(trusted ? dirs.map((d) => join(d, '.codex')).filter((d) => d !== real(config)).map((d): [Scope, string, Toml] => ['project', d, read(d, 'project')]) : []),
  ];
  const plugins = new Map<string, Record<string, unknown>>();
  for (const [scope, dir, { keys, arrays }] of layers) {
    const top = (key: string) => keys.find((k) => k.path.length === 1 && k.path[0] === key)?.value;
    into.model = model(top('model')) ?? into.model;
    into.effort = effort(top('model_reasoning_effort')) ?? into.effort;
    servers(into, Object.fromEntries(tables(keys, 'mcp_servers')), scope);
    for (const [id, own] of tables(keys, 'plugins')) plugins.set(id, own);
    for (const [role, own] of tables(keys, 'agents')) if ('config_file' in own || 'description' in own) into.agents.push({ name: name(role), source: scope, plugin: null });
    agents(into, join(dir, 'agents'), scope, null, { extension: '.toml' });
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
