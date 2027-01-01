// OpenCode's setup (https://opencode.ai/docs/config/): opencode.json or opencode.jsonc of the system, the global folder, the project's
// folders and their .opencode, with the agent, skill and plugin folders beside them. A plugin's own hooks are code, so they do not show.
import { readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { real } from './chain.mts';
import { agents, type Doc, doc, effort, isDoc, type Items, json, model, name, parseJsonc, type Scope, servers, type Setup, skills, UNNAMED, version } from './items.mts';

export const MANAGED = '/etc/opencode';

const SCRIPT = /\.[cm]?[jt]s$/;
// A plugin entry as its name and version: an npm spec's, else a local folder's by its package.json, else the file's name. dir: the
// folder of the config that names it.
function pluginOf(into: Items, entry: string, dir: string): { name: string; version: string | null } {
  if (/^(?:\.{0,2}\/|~\/|file:)/.test(entry)) {
    let path: string;
    try { path = entry.startsWith('file:') ? fileURLToPath(entry) : resolve(dir, entry); } catch { return { name: name(undefined), version: null }; }
    const own = statSync(path, { throwIfNoEntry: false })?.isDirectory() ? json(into, join(path, 'package.json'), 'a plugin manifest') : {};
    return { name: name(own['name'] ?? basename(path).replace(SCRIPT, '')), version: version(own['version']) };
  }
  // Of a spec that is no npm package, such as a URL, what follows the @ is no version.
  const at = entry.lastIndexOf('@');
  const own = name(at > 0 ? entry.slice(0, at) : entry);
  return { name: own, version: at > 0 && own !== UNNAMED ? version(entry.slice(at + 1)) : null };
}

export function opencode(into: Items, { home, config, dirs, managed }: Setup) {
  // From the lowest to the highest precedence.
  const layers: [Scope, string, string][] = [
    ['user', config, 'global config'],
    ...dirs.filter((d) => d !== real(config)).map((d): [Scope, string, string] => ['project', d, 'project config']),
    ...dirs.map((d): [Scope, string, string] => ['project', join(d, '.opencode'), 'project config']),
    ['managed', managed, 'system config'],
  ];
  const mcp = new Map<string, [Scope, Doc]>();
  const plugin = (found: { name: string; version: string | null }, scope: Scope) => {
    const known = into.plugins.find((p) => p.name === found.name);
    if (known) { known.enabled = true; known.version ??= found.version; } else into.plugins.push({ ...found, marketplace: null, scope, enabled: true });
  };
  for (const [scope, dir, what] of layers) {
    for (const file of ['opencode.json', 'opencode.jsonc']) {
      const own = json(into, join(dir, file), what, { parse: parseJsonc });
      // A model may carry its effort: <provider>/<model>#<effort>.
      if (typeof own['model'] === 'string') {
        const [id, level] = own['model'].split('#');
        into.model = model(id);
        into.effort = effort(level);
      }
      // A later config changes single fields of a server, such as disabled.
      for (const [key, server] of Object.entries(doc(doc(own['mcp'])['servers']))) if (isDoc(server)) mcp.set(key, [mcp.get(key)?.[0] ?? scope, { ...mcp.get(key)?.[1], ...server }]);
      for (const key of Object.keys(doc(own['agents']))) into.agents.push({ name: name(key), source: scope, plugin: null });
      // Each entry goes over the plugins before it, so no more than 1,000 count of a file, which a repository may bring.
      for (const entry of Array.isArray(own['plugins']) ? own['plugins'].slice(0, 1000) : []) {
        const spec: unknown = isDoc(entry) ? entry['package'] : entry;
        if (typeof spec !== 'string') continue;
        // "-<id>" turns the plugins of that id named before it off, a pattern ending in * each it matches.
        if (!spec.startsWith('-')) plugin(pluginOf(into, spec, dir), scope);
        else for (const p of into.plugins) if (spec.endsWith('*') ? p.name.startsWith(spec.slice(1, -1)) : p.name === spec.slice(1)) p.enabled = false;
      }
    }
    // Beside a project's own config its folders hold no parts of OpenCode's; .opencode does.
    if (scope === 'project' && basename(dir) !== '.opencode') continue;
    agents(into, join(dir, 'agents'), scope);
    skills(into, join(dir, 'skills'), scope);
    let files: string[] = [];
    try { files = readdirSync(join(dir, 'plugins')).sort(); } catch { /* no such folder */ }
    for (const file of files) if (SCRIPT.test(file)) plugin({ name: name(file.replace(SCRIPT, '')), version: null }, scope);
  }
  for (const [key, [scope, server]] of mcp) servers(into, { [key]: server }, scope);
  for (const folder of ['.claude', '.agents']) {
    skills(into, join(home, folder, 'skills'), 'user');
    for (const d of dirs) if (d !== real(home)) skills(into, join(d, folder, 'skills'), 'project');
  }
}
