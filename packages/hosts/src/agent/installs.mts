// The plugin's folder for each agent's host. A built bundle holds one host's manifest, hooks and agents (docs/development.md#host-bundles),
// so a worker of another host loads that host's own install of the plugin, found as the cedarloom command's doctor finds it.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claude } from '@cedarloom/hosts/claude';
import { codex } from '@cedarloom/hosts/codex';
import { PLUGIN_ID } from '@cedarloom/hosts/host';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';

// This plugin's folder: the source tree, which serves every host, or one host's bundle.
const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));
/** Whether folder holds the plugin of agent's host. */
export const servesHost = (folder: string, agent: Agent) => existsSync(join(folder, HOSTS[agent].hookFile));

const absolute = (p: unknown): p is string => typeof p === 'string' && isAbsolute(p);

// Claude Code's user-scope install, from its list of installed plugins.
function claudeInstall(env: NodeJS.ProcessEnv): string | undefined {
  const dir = env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(claude.stateFolder(env), 'plugins');
  try {
    const list = JSON.parse(readFileSync(join(dir, 'installed_plugins.json'), 'utf8')) as { plugins?: Record<string, { scope?: string; installPath?: unknown }[]> };
    return list.plugins?.[PLUGIN_ID]?.find((i) => i.scope === 'user' && absolute(i.installPath))?.installPath as string | undefined;
  } catch { return undefined; }
}

// Codex's plugin cache, one folder per version: the newest.
function codexInstall(env: NodeJS.ProcessEnv): string | undefined {
  const cache = join(codex.stateFolder(env), 'plugins', 'cache', 'cedarloom', 'cedarloom');
  let versions: string[];
  try { versions = readdirSync(cache); } catch { return undefined; }
  // As the cedarloom command's newest orders them: by the first x.y.z in the name.
  const numbers = (v: string) => /(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number) ?? [];
  const below = (a: number[], b: number[]) => { const i = a.findIndex((n, k) => n !== b[k]); return i >= 0 && (a[i] ?? 0) < (b[i] ?? 0); };
  const newest = versions.filter((v) => numbers(v).length).sort((a, b) => (below(numbers(a), numbers(b)) ? -1 : 1)).at(-1);
  return newest && join(cache, newest);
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

// A plugin folder's version (core/release.json), or undefined.
const versionIn = (folder: string) => { try { return (JSON.parse(readFileSync(join(folder, 'core', 'release.json'), 'utf8')) as { version?: unknown }).version; } catch { return undefined; } };

/** The plugin folder a worker of agent loads: this one where it serves that host, else that host's install of the plugin at this
 * plugin's version, as the watcher writes the worker's settings and reads its result by this version, else null.
 * OpenCode loads the folder its own config names (opencode.mts hooksOff). */
export function hostPlugin(agent: Agent, env: NodeJS.ProcessEnv = process.env): string | null {
  if (servesHost(PLUGIN, agent)) return PLUGIN;
  const install = agent === 'claude' ? claudeInstall(env) : agent === 'codex' ? codexInstall(env) : agent === 'antigravity' ? agyInstall(env)?.path : undefined;
  const version = versionIn(PLUGIN);
  return install && servesHost(install, agent) && typeof version === 'string' && versionIn(install) === version ? install : null;
}
