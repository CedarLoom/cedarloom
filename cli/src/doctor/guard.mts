// The lock an administrator puts on the guard (docs/plugins/guard.md#lock-the-guard), and the guard's newest failure to run, from guard-failure.json in the watcher's state folder (hooks/guard/guard.mts writes it): a failure
// of the last 7 days fails, as each refused a call the session then could not make, until the guard of that agent's install runs again.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { guardProblem } from '@cedarloom/hosts/agent/guard-probe';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { configuredHosts, installOf, opencodeEntry, PLUGIN_AGENTS, type PluginAgent, pluginScript, scriptIn, stateFolder } from '../plugin.mts';
import { started } from '../process.mts';
import { HOUR, isObject, printable } from '../values.mts';

// The agents that load the plugin from a clone, which cedarloom update does not repair.
const CLONED: readonly unknown[] = ['opencode'];

// Whether the guard of the agent's install runs now, tried with a planted call.
const works = (agent: unknown): boolean => {
  if (typeof agent !== 'string' || (agent !== 'opencode' && !Object.hasOwn(PLUGIN_AGENTS, agent))) return false;
  const folder = agent === 'opencode' ? opencodeEntry()?.folder : installOf(agent as PluginAgent)?.folder;
  return folder !== undefined && guardProblem(scriptIn(folder, 'hooks/guard/guard.mts'), ['--agent', agent]) === null;
};
const check = (): Check => {
  let failure: unknown;
  try { failure = JSON.parse(readFileSync(join(stateFolder(), 'guard-failure.json'), 'utf8')); } catch { /* none kept */ }
  const at = isObject(failure) && typeof failure['at'] === 'string' ? Date.parse(failure['at']) : Number.NaN;
  if (!isObject(failure) || Number.isNaN(at) || Date.now() - at > 7 * 24 * HOUR) return line('guard', true, 'no guard failure kept on this host in the last 7 days');
  if (works(failure['agent'])) return line('guard', true, printable(`the guard runs: its last failure, on ${String(failure['agent'])} at ${String(failure['at'])} (${String(failure['cause']).slice(0, 200)}), is over`));
  return line('guard', false, printable(`the guard could not run on ${String(failure['agent'])} at ${String(failure['at'])} (${String(failure['cause']).slice(0, 200)}) and refused the call: ${CLONED.includes(failure['agent']) ? 'git restore . and git pull in the clone of its plugin repair it' : 'cedarloom update repairs an install'}; this check passes once the guard runs again there, or 7 days after the last failure`));
};
type Lock = { agent: string; state: 'locked' | 'outdated' | 'open' | 'faulty' | 'none'; problems: string[] };
const LOCK: Record<Lock['state'], [Check['status'], string]> = {
  locked: ['pass', 'locked'],
  outdated: ['warn', 'locked, with other guard code than the installed plugin: an administrator follows the update steps of cedarloom guard lock'],
  open: ['advice', 'not locked, as the locked settings let the user config switch it off'],
  faulty: ['fail', 'the lock has a fault'],
  none: ['advice', 'not locked, so a setting of the user config switches it off: cedarloom guard lock prints how an administrator locks it'],
};
/** The lock of each agent of the user config that has one. probe: runs the lock's hook once with a planted call. */
export async function lockChecks(probe: boolean): Promise<Check[]> {
  const out = await started(process.execPath, [pluginScript('packages/guard/src/lock.mts'), 'state', ...(probe ? ['--probe'] : [])], { timeout: 60_000, killSignal: 'SIGKILL' });
  let locks: Lock[];
  try { locks = JSON.parse(out.stdout) as Lock[]; } catch { return [line('guard-lock', false, `guard: its lock was not read: ${printable(out.stderr.split('\n').find(Boolean) ?? 'no output')}`)]; }
  const hosts: string[] = configuredHosts();
  const used = locks.filter(({ agent }) => hosts.includes(agent));
  if (!used.length) return [];
  if (used.every(({ state }) => state === 'none')) return [{ id: 'guard-lock', status: LOCK.none[0], text: `guard: ${LOCK.none[1]}` }];
  return used.map(({ agent, state, problems }) => ({ id: `guard-lock:${agent}`, status: LOCK[state][0], text: printable(`guard in ${PLUGIN_AGENTS[agent as keyof typeof PLUGIN_AGENTS].name}: ${[LOCK[state][1], ...problems].join('; ')}`) }));
}
export default { order: 70, run: async ({ own }) => (own ? [check(), ...await lockChecks(true)] : []) } satisfies CheckModule;
