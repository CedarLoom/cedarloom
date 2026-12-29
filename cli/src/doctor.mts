// cedarloom doctor: runs each check of doctor/ on the installed plugin and this machine and prints them in their order.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Rating } from '@cedarloom/extensions/directory';
import { filesIn, loadFrom } from './folder.mts';
import { agyListed, type Install, installOf, loaderPath, type PluginAgent, pluginAgent, type Resolved, stateFolder } from './plugin.mts';
import { started } from './process.mts';
import { namedRepos, repoConfigs } from './repositories.mts';

export type Check = { id: string; status: 'pass' | 'warn' | 'fail' | 'skipped' | 'advice'; text: string; directory?: { source: string | null; installedCommit: string | null; rating: Rating | null } };
export const line = (id: string, ok: boolean | null, text: string): Check => ({ id, status: ok === null ? 'skipped' : ok ? 'pass' : 'fail', text });
// What the checks share, each read once.
export type Machine = {
  // The plugin agent and its install; why neither is read.
  agent?: PluginAgent;
  own?: Install;
  refused?: string;
  // Whether host.json turns the watcher's usage reads off.
  usageOff: boolean;
  // The plugin's config loader on the folder here, and the config it resolves: undefined without an install, or where it failed or
  // printed no JSON; the config check reports why.
  config: () => ReturnType<typeof started> | undefined;
  resolved: () => Promise<Resolved | undefined>;
  // The repositories the user config names that the watcher polls, each with the config the watcher reads for it, or why it is not read.
  watched: () => Promise<{ repo: string; config: Resolved | Error }[]>;
  agyPlugins: () => ReturnType<typeof agyListed>;
};
export type CheckModule = { order: number; run(machine: Machine): Check[] | Promise<Check[]> };

const FOLDER = new URL('./doctor/', import.meta.url);
const once = <T,>(read: () => T) => { let kept: { value: T } | undefined; return () => (kept ??= { value: read() }).value; };
function machineHere(): Machine {
  let agent: PluginAgent | undefined, own: Install | undefined, refused: string | undefined;
  try { agent = pluginAgent(); own = installOf(agent); } catch (e) { refused = (e as Error).message; }
  // Usage as the watcher reads it: on unless host.json turns usage off. A missing host.json, or one that is no JSON, leaves it on.
  // shortcut: a JSON host.json that the watcher refuses for another key still turns the check off here; validate it as parseHost does if that misleads.
  let usageOff = false;
  try { usageOff = JSON.parse(readFileSync(join(stateFolder(), 'host.json'), 'utf8'))?.usage?.enabled === false; } catch { /* the watcher reads accounts */ }
  const config = once(() => (own ? started(process.execPath, [loaderPath(), '--models', '--json'], { timeout: 60_000, killSignal: 'SIGKILL' }) : undefined));
  const resolved = once(async () => {
    const cfg = await config();
    try { return cfg?.status === 0 ? JSON.parse(cfg.stdout) as Resolved : undefined; } catch { return undefined; }
  });
  const watched = once(async () => {
    const cfg = await resolved(), repos = cfg ? namedRepos(cfg) : [];
    return repos.length ? repoConfigs(repos) : [];
  });
  return { ...(agent ? { agent } : {}), ...(own ? { own } : {}), ...(refused === undefined ? {} : { refused }), usageOff, config, resolved, watched, agyPlugins: once(agyListed) };
}
// Runs no model and writes no state but the branch rules read, the telemetry collector's config and the list of session profile folders an
// accounts provider names (the hooks run on a temporary state folder):
// each check as a line, or all as one JSON document. The checks run at once. True when one fails.
export async function doctor(json: boolean) {
  const modules = await Promise.all([...filesIn(FOLDER).values()].map((file) => loadFrom<CheckModule>(FOLDER, file)));
  const machine = machineHere();
  const checks = (await Promise.all(modules.sort((a, b) => a.order - b.order).map(async (m) => m.run(machine)))).flat();
  if (json) console.log(JSON.stringify({ checks }, null, 2));
  else for (const check of checks) console.log(`${{ pass: 'ok  ', warn: 'WARN', fail: 'FAIL', skipped: 'skip', advice: 'note' }[check.status]} ${check.text}`);
  return checks.some((c) => c.status === 'fail');
}
