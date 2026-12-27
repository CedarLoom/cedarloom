// The plugin's folder for each agent's host. A built bundle holds one host's manifest, hooks and agents (docs/development.md#host-bundles),
// so a worker of another host loads that host's own install of the plugin, found as the cedarloom command's doctor finds it.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codexVersions } from '@cedarloom/shared/codex-cache';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { claude } from '../claude.mts';
import { codex } from '../codex.mts';
import { copilot } from '../copilot.mts';
import { PLUGIN_ID } from '../host.mts';
import { type Agent, HOSTS } from '../registry.mts';
import { isObject } from './usage.mts';

/** Whether folder holds the plugin of agent's host. */
export const servesHost = (folder: string, agent: Agent) => existsSync(join(folder, HOSTS[agent].hookFile));

const absolute = (p: unknown): p is string => typeof p === 'string' && isAbsolute(p);

// Claude Code's user-scope install, from its list of installed plugins.
function claudeInstall(env: NodeJS.ProcessEnv): string | undefined {
  const dir = env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(claude.stateFolder(env), 'plugins');
  try {
    const list = JSON.parse(readFileSync(join(dir, 'installed_plugins.json'), 'utf8')) as { plugins?: Record<string, ({ scope?: string; installPath?: unknown } | null)[]> };
    return list.plugins?.[PLUGIN_ID]?.find((i) => i?.scope === 'user' && absolute(i.installPath))?.installPath as string | undefined;
  } catch { return undefined; }
}

// The version of Codex's plugin cache that Codex loads.
function codexInstall(env: NodeJS.ProcessEnv): string | undefined {
  const cache = join(codex.stateFolder(env), 'plugins', 'cache', 'cedarloom', 'cedarloom');
  const [version] = codexVersions(cache);
  return version && join(cache, version);
}

/** Antigravity's entry of the plugin, as agy plugin list --json names it: its folder and whether it is on. */
export function agyInstall(env: NodeJS.ProcessEnv): { path?: string; enabled: boolean } | undefined {
  const listed = spawnSync('agy', ['plugin', 'list', '--json'], { env, encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL', windowsHide: true });
  try {
    const plugins = listed.status === 0 ? (JSON.parse(listed.stdout) as unknown) : [];
    const entry = Array.isArray(plugins) ? (plugins as { name?: unknown; path?: unknown; enabled?: unknown }[]).find((p) => p?.name === 'cedarloom') : undefined;
    return entry && { ...(absolute(entry.path) ? { path: entry.path } : {}), enabled: entry.enabled === true };
  } catch { return undefined; }
}

/** The global config file OpenCode's plugins are read from. */
export const openCodeConfig = (env: NodeJS.ProcessEnv) => join(HOSTS.opencode.stateFolder(env), 'opencode.json');

/** OpenCode's install of the plugin: the first folder in plugins of its global config that serves OpenCode, and whether it is on. A path
 * is relative to that file; a later "-<id>" entry, or a pattern of it ("-*", "-<prefix>.*"), turns it off and a later "<id>" back on.
 * serves: the cedarloom command, which is no plugin bundle, passes its own, as a built folder names its hook file otherwise than the source.
 * shortcut: reads opencode.json as plain JSON (no comments, not opencode.jsonc) and IDs only after the folder's entry; parse JSONC if a setup goes unseen. */
export function openCodeInstall(env: NodeJS.ProcessEnv, serves = (folder: string) => servesHost(folder, 'opencode')): { path: string; enabled: boolean } | undefined {
  const file = openCodeConfig(env), name = 'cedarloom';
  let plugins: unknown;
  try { plugins = (JSON.parse(readFileSync(file, 'utf8')) as { plugins?: unknown }).plugins; } catch { return undefined; }
  const entries: unknown[] = Array.isArray(plugins) ? plugins : [];
  // A folder entry: a path, a file:// URL, or either as the object form's package; a URL Node cannot convert names no folder.
  const folderOf = (entry: unknown) => {
    const e = isObject(entry) ? entry['package'] : entry;
    if (typeof e !== 'string' || !/^(\.{0,2}\/|file:\/\/)/.test(e)) return undefined;
    try { return resolve(dirname(file), e.startsWith('file://') ? fileURLToPath(e) : e); } catch { return undefined; }
  };
  const ours = (folder: string | undefined) => {
    if (folder === undefined || !serves(folder)) return false;
    try { return (JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { name?: unknown }).name === name; } catch { return false; }
  };
  const at = entries.findIndex((e) => ours(folderOf(e)));
  const path = folderOf(entries[at]);
  if (path === undefined) return undefined;
  const matches = (p: string) => p === '*' || p === name || (p.endsWith('.*') && name.startsWith(p.slice(0, -1)));
  let enabled = true;
  for (const e of entries.slice(at + 1)) if (typeof e === 'string' && folderOf(e) === undefined && matches(e.replace(/^-/, ''))) enabled = !e.startsWith('-');
  return { path, enabled };
}

// A plugin folder's version (release.json), or undefined.
const versionIn = (folder: string) => { try { return (JSON.parse(readFileSync(join(folder, 'release.json'), 'utf8')) as { version?: unknown }).version; } catch { return undefined; } };

/** The plugin folder a worker of agent loads: this one where it serves that host, else that host's install of the plugin at this
 * plugin's version, as the watcher writes the worker's settings and reads its result by this version, else null.
 * OpenCode loads the folder its own config names (openCodeInstall). */
export function hostPlugin(agent: Agent, env: NodeJS.ProcessEnv = process.env): string | null {
  if (servesHost(PLUGIN, agent)) return PLUGIN;
  const install = agent === 'claude' ? claudeInstall(env) : agent === 'codex' ? codexInstall(env) : agent === 'antigravity' ? agyInstall(env)?.path
    : agent === 'copilot' ? join(copilot.stateFolder(env), 'installed-plugins', 'cedarloom', 'cedarloom') : undefined;
  const version = versionIn(PLUGIN);
  return install && servesHost(install, agent) && typeof version === 'string' && versionIn(install) === version ? install : null;
}
