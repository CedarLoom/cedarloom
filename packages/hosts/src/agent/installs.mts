// The plugin's folder for each agent's host. A built bundle holds one host's manifest, hooks and agents (docs/development.md#host-bundles),
// so a worker of another host loads that host's own install of the plugin, found as the cedarloom command's doctor finds it.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codexVersions } from '@cedarloom/shared/codex-cache';
import { json } from '@cedarloom/shared/jsonc';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { claude } from '../claude.mts';
import { codex } from '../codex.mts';
import { copilot } from '../copilot.mts';
import { PLUGIN_ID } from '../host.mts';
import { type Agent, HOSTS } from '../registry.mts';
import { isObject } from '@cedarloom/shared/is-object';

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

// The global config files OpenCode reads plugins from, in its order (packages/core/src/config/discovery.ts).
const openCodeConfigs = (env: NodeJS.ProcessEnv) => ['opencode.json', 'opencode.jsonc'].map((name) => join(HOSTS.opencode.stateFolder(env), name));
/** The global config file a new plugin entry goes in: the last one there, as its entries win, else opencode.json. */
export const openCodeConfig = (env: NodeJS.ProcessEnv) => { const files = openCodeConfigs(env); return files.findLast((file) => existsSync(file)) ?? files[0]!; };

/** The plugin in the text of an OpenCode settings file. path: the first folder in its entries that serves OpenCode, undefined where there is
 * none. enabled: whether the file turns the plugin on, undefined where no entry says so. */
export type OpenCodePlugin = { path: string | undefined; enabled: boolean | undefined };

/** Reads the plugin entries in text, the content of the OpenCode settings file at file, JSON with or without comments, as OpenCode 2.7.0
 * does (packages/core/src: config/normalize.ts, config/plugin/source.ts, plugin/supervisor.ts): those of plugin, then those of plugins,
 * each a string or with options, [<package>, <options>] in plugin and { package, options } in plugins; one of another form is dropped.
 * A folder's entry is a path, relative to that file or to the home folder (~/), or a file:// URL, and turns the plugin on. A "-<id>"
 * entry, or a pattern of it ("-*", "-<prefix>.*"), turns it off and a later "<id>" or folder back on. */
export function openCodePlugin(text: string, file: string, env: NodeJS.ProcessEnv, serves: (folder: string) => boolean): OpenCodePlugin {
  const name = 'cedarloom', config = json(text.replace(/^\uFEFF/, ''));
  const list = (key: string): unknown[] => { const value = isObject(config) ? config[key] : undefined; return Array.isArray(value) ? value : []; };
  const entries = [
    ...list('plugin').map((e) => (Array.isArray(e) && e.length === 2 ? { package: e[0] as unknown, options: e[1] as unknown } : typeof e === 'string' ? e : undefined)),
    ...list('plugins'),
  ];
  // A URL Node cannot convert names no folder.
  const folderOf = (e: string) => {
    if (!/^(\.{0,2}\/|~\/|file:\/\/)/.test(e)) return undefined;
    try { return e.startsWith('~/') ? join(env['HOME'] || homedir(), e.slice(2)) : resolve(dirname(file), e.startsWith('file://') ? fileURLToPath(e) : e); } catch { return undefined; }
  };
  const ours = (folder: string) => {
    if (!serves(folder)) return false;
    try { return (JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { name?: unknown }).name === name; } catch { return false; }
  };
  const matches = (p: string) => p === '*' || p === name || (p.endsWith('.*') && name.startsWith(p.slice(0, -1)));
  let path: string | undefined, enabled: boolean | undefined;
  for (const e of entries) {
    const off = typeof e === 'string' && e.startsWith('-');
    const target = isObject(e) ? (e['options'] === undefined || isObject(e['options']) ? e['package'] : undefined) : off ? e.slice(1) : e;
    if (typeof target !== 'string') continue;
    const folder = off ? undefined : folderOf(target);
    if (folder === undefined) { if (matches(target)) enabled = !off; } else if (ours(folder)) { path ??= folder; enabled = true; }
  }
  return { path, enabled };
}

/** OpenCode's install of the plugin: the folder its global config names, the file that names it and whether it is on (openCodePlugin).
 * serves: the cedarloom command, which is no plugin bundle, passes its own, as a built folder names its hook file otherwise than the source. */
export function openCodeInstall(env: NodeJS.ProcessEnv, serves = (folder: string) => servesHost(folder, 'opencode')): { path: string; file: string; enabled: boolean } | undefined {
  let found: { path: string; file: string } | undefined, on: boolean | undefined;
  for (const file of openCodeConfigs(env)) {
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch { continue; }
    const { path, enabled } = openCodePlugin(text, file, env, serves);
    if (path !== undefined) found ??= { path, file };
    on = enabled ?? on;
  }
  return found && { ...found, enabled: on === true };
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
