// Copilot CLI's setup (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference and
// cli-plugin-reference): settings.json, hooks, mcp-config.json, skill, agent and plugin folders of the user, the project's .github,
// .claude, .agents and .mcp.json, and managed settings and policy hooks. config.json holds its sign-in, so it is not read.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { hooksDisabled } from '@cedarloom/hosts/copilot';
import { real } from './chain.mts';
import { agents, type Doc, doc, effort, hooks, type Items, json, type Layout, manifestOf, model, name, parseJsonc, type PluginItem, provided, type Scope, servers, type Setup, skills, version } from './items.mts';

const POLICY = '/etc/github-copilot';
export const MANAGED = process.platform === 'darwin' ? '/Library/Application Support/GitHubCopilot' : POLICY;
// The default places of a plugin of its own kind, then those of an Agent Plugin (com.github.copilot, mcp.json).
const LAYOUT: Layout = {
  manifest: ['.plugin/plugin.json', 'plugin.json', '.github/plugin/plugin.json', '.claude-plugin/plugin.json'],
  hooks: ['hooks.json', 'hooks/hooks.json', 'com.github.copilot/hooks/hooks.json'],
  mcp: ['.mcp.json', '.github/mcp.json', 'mcp.json'],
  agents: { folders: ['agents', 'com.github.copilot/agents'], extension: '.agent.md' },
};
const folders = (dir: string) => { try { return readdirSync(dir).filter((f) => !f.startsWith('.')).sort(); } catch { return []; } };

export function copilot(into: Items, { home, config, dirs, managed }: Setup) {
  const root = dirs[0]!, github = join(root, '.github');
  const read = new Map<string, Doc>();
  const settingsFile = (file: string, what: string): Doc => {
    const own = json(into, file, what, { parse: parseJsonc });
    read.set(file, own);
    return own;
  };
  // Of Claude Code's files Copilot takes the hooks, their switch and the plugin switches.
  const claude = (file: string, what: string): Doc => {
    const own = settingsFile(join(root, '.claude', file), what);
    return { hooks: own['hooks'], enabledPlugins: own['enabledPlugins'] };
  };
  // The later one wins.
  const settings: [Scope, Doc][] = [
    ['managed', settingsFile(join(managed, 'managed-settings.json'), 'managed settings')],
    ['user', settingsFile(join(config, 'settings.json'), 'user settings')],
    ['project', claude('settings.json', 'project settings')],
    ['project', settingsFile(join(github, 'copilot', 'settings.json'), 'project settings')],
    ['local', claude('settings.local.json', 'local settings')],
    ['local', settingsFile(join(github, 'copilot', 'settings.local.json'), 'local settings')],
  ];
  const effective = (key: string) => settings.map(([, s]) => s[key]).findLast((v) => v !== undefined);
  const off = (key: string) => settings.flatMap(([, s]) => (Array.isArray(s[key]) ? s[key] as unknown[] : []));
  into.model = model(effective('model'));
  into.effort = effort(effective('effortLevel'));

  for (const [scope, s] of settings) hooks(into, s['hooks'], scope);
  const policy = join(managed === MANAGED ? POLICY : managed, 'policy.d');
  for (const [scope, dir] of [['managed', policy], ['user', join(config, 'hooks')], ['project', join(github, 'hooks')]] as const) {
    for (const file of folders(dir).filter((f) => f.endsWith('.json'))) {
      const own = json(into, join(dir, file), `${scope} hooks`, { parse: parseJsonc });
      // A file can turn itself off, but not a policy.
      if (scope === 'managed' || own['disableAllHooks'] !== true) hooks(into, own['hooks'], scope);
    }
  }

  const refused = off('disabledMcpServers');
  servers(into, json(into, join(config, 'mcp-config.json'), 'user MCP servers', { parse: parseJsonc })['mcpServers'], 'user', null, refused);
  for (const file of [join(root, '.mcp.json'), join(github, 'mcp.json')]) servers(into, json(into, file, 'project MCP servers', { parse: parseJsonc })['mcpServers'], 'project', null, refused);

  agents(into, join(config, 'agents'), 'user', null, { extension: '.agent.md' });
  for (const dir of [join(config, 'skills'), join(home, '.agents', 'skills')]) skills(into, dir, 'user');
  for (const d of dirs.filter((path) => path !== real(home))) {
    for (const folder of ['.github', '.agents', '.claude']) skills(into, join(d, folder, 'skills'), 'project');
    agents(into, join(d, '.github', 'agents'), 'project', null, { extension: '.agent.md' });
    agents(into, join(d, '.claude', 'agents'), 'project', null, { named: true });
  }

  // Here alone the managed value wins.
  const enabled = Object.assign({}, ...[...settings.slice(1), settings[0]!].map(([, s]) => doc(s['enabledPlugins']))) as Doc;
  const plugins = join(config, 'installed-plugins');
  for (const market of folders(plugins)) for (const plugin of folders(join(plugins, market))) {
    const folder = join(plugins, market, plugin);
    const manifest = manifestOf(into, folder, LAYOUT);
    if (!Object.keys(manifest).length) continue;
    // A plugin installed from a repository or folder has no marketplace.
    const direct = market === '_direct';
    const item: PluginItem = { name: name(manifest['name'] ?? plugin), version: version(manifest['version']), marketplace: direct ? null : name(market), scope: 'user', enabled: enabled[direct ? plugin : `${plugin}@${market}`] !== false };
    into.plugins.push(item);
    if (item.enabled) provided(into, folder, item, manifest, LAYOUT);
  }
  const without = new Set(off('disabledSkills'));
  into.skills = into.skills.filter((s) => !without.has(s.name));
  if (hooksDisabled(config, root, (file) => read.get(file) ?? {}, [join(managed, 'managed-settings.json')]).off) into.hooks = into.hooks.filter((h) => h.source === 'managed');
}
