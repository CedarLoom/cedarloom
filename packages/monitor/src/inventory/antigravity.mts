// Antigravity's setup (https://antigravity.google/docs/plugins, https://antigravity.google/docs/hooks): ~/.gemini/config for the user and
// .agents in the project, each with plugins, skills, hooks.json and mcp_config.json. A plugin's switch is in the user's config.json.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { real } from './chain.mts';
import { doc, eventMaps, hooks, type Items, json, type Layout, manifestOf, model, name, type PluginItem, provided, type Scope, servers, type Setup, skills, version } from './items.mts';

const LAYOUT: Layout = { manifest: ['plugin.json', '.antigravity-plugin/plugin.json'], hooks: ['hooks.json'], mcp: ['mcp_config.json'] };

export function antigravity(into: Items, { home, config, dirs }: Setup) {
  into.model = model(json(into, join(config, 'antigravity-cli', 'settings.json'), 'CLI settings')['model']);
  const user = join(config, 'config');
  const switches = doc(json(into, join(user, 'config.json'), 'user config')['plugins']);
  const layers: [Scope, string][] = [['user', user], ...dirs.filter((d) => d !== real(home)).map((d): [Scope, string] => ['project', join(d, '.agents')])];
  for (const [scope, dir] of layers) {
    for (const events of eventMaps(json(into, join(dir, 'hooks.json'), `${scope} hooks`))) hooks(into, events, scope);
    servers(into, json(into, join(dir, 'mcp_config.json'), `${scope} MCP servers`)['mcpServers'], scope);
    skills(into, join(dir, 'skills'), scope);
    let folders: string[] = [];
    try { folders = readdirSync(join(dir, 'plugins')).filter((f) => !f.startsWith('.')).sort(); } catch { /* no such folder */ }
    for (const plugin of folders) {
      const folder = join(dir, 'plugins', plugin);
      const manifest = manifestOf(into, folder, LAYOUT);
      if (!Object.keys(manifest).length) continue;
      const own = name(manifest['name'] ?? plugin);
      const item: PluginItem = { name: own, version: version(manifest['version']), marketplace: null, scope, enabled: doc(switches[own])['enabled'] !== false };
      into.plugins.push(item);
      if (item.enabled) provided(into, folder, item, manifest, LAYOUT);
    }
  }
  for (const dir of [join(home, '.agents', 'skills'), join(config, 'antigravity-cli', 'skills'), join(config, 'skills')]) skills(into, dir, 'user');
}
