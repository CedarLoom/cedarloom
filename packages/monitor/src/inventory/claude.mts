// Claude Code's setup (https://code.claude.com/docs/en/settings, https://code.claude.com/docs/en/plugins-reference): settings.json of the
// managed, user, project and local scope, the installed plugins, .claude.json and .mcp.json for MCP servers, skill and agent folders.
// Its command line is not visible: of --plugin-dir only the folders the caller knows (loaded), of --settings, --mcp-config and --agents nothing.
import { existsSync, readdirSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { accountHash } from '../account.mts';
import { agents, type Doc, doc, effort, hooks, type Items, json, type Layout, manifestOf, model, name, type PluginItem, provided, real, type Scope, servers, type Setup, skills, version } from './items.mts';

export const MANAGED = process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code';
const LAYOUT: Layout = { manifest: ['.claude-plugin/plugin.json'], hooks: 'hooks/hooks.json', mcp: '.mcp.json' };

export function claude(into: Items, { env, home, config, dirs, loaded, managed }: Setup) {
  // The folders of the project that are not the user's own config: a session in the home folder has its .claude as both.
  const projects = dirs.map((d) => join(d, '.claude')).filter((d) => real(d) !== real(config));
  const drops = existsSync(join(managed, 'managed-settings.d')) ? readdirSync(join(managed, 'managed-settings.d')).filter((f) => f.endsWith('.json')).sort().map((f) => join(managed, 'managed-settings.d', f)) : [];
  // From the lowest to the highest precedence.
  const settings: [Scope, Doc][] = [
    ['user', json(into, join(config, 'settings.json'), 'user settings')],
    ...projects.map((d): [Scope, Doc] => ['project', json(into, join(d, 'settings.json'), 'project settings')]),
    ...projects.map((d): [Scope, Doc] => ['local', json(into, join(d, 'settings.local.json'), 'local settings')]),
    ...[join(config, 'remote-settings.json'), join(managed, 'managed-settings.json'), ...drops].map((f): [Scope, Doc] => ['managed', json(into, f, 'managed settings')]),
  ];
  const effective = (key: string) => settings.map(([, s]) => s[key]).findLast((v) => v !== undefined);
  into.model = model(env['ANTHROPIC_MODEL'] ?? effective('model'));
  into.effort = effort(env['CLAUDE_EFFORT'] ?? env['CLAUDE_CODE_EFFORT_LEVEL'] ?? effective('effortLevel'));
  for (const [scope, s] of settings) hooks(into, s['hooks'], scope);

  const overrides = Object.assign({}, ...settings.map(([, s]) => doc(s['skillOverrides']))) as Doc;
  skills(into, join(config, 'skills'), 'user');
  for (const d of projects) skills(into, join(d, 'skills'), 'project');
  into.skills = into.skills.filter((s) => overrides[s.name] !== 'off');
  // Without a name a file there is documentation (https://code.claude.com/docs/en/sub-agents).
  agents(into, join(config, 'agents'), 'user', null, { named: true });
  for (const d of projects) agents(into, join(d, 'agents'), 'project', null, { named: true });

  const state = json(into, join(env['CLAUDE_CONFIG_DIR'] ? config : home, '.claude.json'), 'the Claude Code state file', { limit: Infinity });
  const uuid = doc(state['oauthAccount'])['accountUuid'];
  if (typeof uuid === 'string') into.account = accountHash(uuid);
  servers(into, state['mcpServers'], 'user');
  const local = Object.entries(doc(state['projects'])).flatMap(([p, own]) => (dirs.includes(real(p)) ? [doc(own)] : []));
  const off = [...local, ...settings.map(([, s]) => s)].flatMap((s) => ['disabledMcpServers', 'disabledMcpjsonServers'].flatMap((k) => (Array.isArray(s[k]) ? s[k] as unknown[] : [])));
  for (const p of local) servers(into, p['mcpServers'], 'local', null, off);
  for (const d of dirs) servers(into, json(into, join(d, '.mcp.json'), 'project MCP servers')['mcpServers'], 'project', null, off);
  servers(into, json(into, join(managed, 'managed-mcp.json'), 'managed MCP servers')['mcpServers'], 'managed');
  into.mcp_servers = into.mcp_servers.filter((s) => s.scope !== 'user' || !off.includes(s.name));

  const enabled = Object.assign({}, ...settings.map(([, s]) => doc(s['enabledPlugins']))) as Doc;
  const plugins = env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(config, 'plugins');
  const installed = doc(json(into, join(plugins, 'installed_plugins.json'), 'the list of installed plugins', { limit: Infinity })['plugins']);
  let active: { item: PluginItem; folder: string }[] = [];
  for (const [id, copies] of Object.entries(installed)) {
    // The copy of this session: the nearest scope's, a project's only in that project.
    const here = (Array.isArray(copies) ? copies : []).map(doc).filter((c) => c['scope'] === 'user' || c['scope'] === 'managed' || (typeof c['projectPath'] === 'string' && dirs.includes(real(c['projectPath']))));
    const copy = (['local', 'project', 'user', 'managed'] as const).flatMap((scope) => here.filter((c) => c['scope'] === scope))[0];
    const folder = copy?.['installPath'];
    if (!copy || typeof folder !== 'string' || !isAbsolute(folder)) continue;
    const at = id.lastIndexOf('@');
    active.push({ folder, item: { name: name(id.slice(0, at)), version: version(copy['version']), marketplace: name(id.slice(at + 1)), scope: copy['scope'] as Scope, enabled: Boolean(enabled[id]) } });
  }
  // A folder of --plugin-dir takes the place of an installed plugin of its name.
  for (const folder of loaded.filter((f) => !active.some((p) => p.item.enabled && real(p.folder) === real(f)))) {
    const manifest = manifestOf(into, folder, LAYOUT);
    const item: PluginItem = { name: name(manifest['name'] ?? basename(folder)), version: version(manifest['version']), marketplace: null, scope: 'session', enabled: true };
    active = [...active.filter((p) => p.item.name !== item.name), { folder, item }];
  }
  for (const { item, folder } of active) {
    into.plugins.push(item);
    if (item.enabled) provided(into, folder, item, manifestOf(into, folder, LAYOUT), LAYOUT);
  }
}
