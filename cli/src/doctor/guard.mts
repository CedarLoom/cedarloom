// The lock an administrator puts on the guard (docs/plugins/guard.md#lock-the-guard), and the guard's newest failure to run, from guard-failure.json in the watcher's state folder (hooks/guard/guard.mts writes it): a failure
// of the last 7 days fails, as each refused a call the session then could not make, until the guard of that agent's install runs again.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type RuleHolds, ruleHolds, type RuleId } from '@cedarloom/config/guard-rules';
import { guardProblem } from '@cedarloom/hosts/agent/guard-probe';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { configuredHosts, installOf, PLUGIN_AGENTS, type PluginAgent, pluginScript, resolving, scriptIn, stateFolder } from '../plugin.mts';
import { started } from '../process.mts';
import { HOUR, isObject, printable } from '../values.mts';

// The agents that load the plugin from a clone, which cedarloom update does not repair.
const CLONED: readonly unknown[] = ['opencode'];

// Whether the guard of the agent's install runs now, tried with a planted call.
const works = (agent: unknown): boolean => {
  if (typeof agent !== 'string' || !Object.hasOwn(PLUGIN_AGENTS, agent)) return false;
  const folder = installOf(agent as PluginAgent)?.folder;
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
type Loose = RuleHolds & { id: RuleId };
const LOCK: Record<Lock['state'], [Check['status'], string]> = {
  locked: ['pass', 'locked'],
  outdated: ['warn', 'locked, with other guard code than the installed plugin: an administrator follows the update steps of cedarloom guard lock'],
  open: ['advice', 'not locked, as the locked settings let the user config switch it off'],
  faulty: ['fail', 'the lock has a fault'],
  none: ['advice', 'not locked, so a setting of the user config switches it off: cedarloom guard lock prints how an administrator locks it'],
};
/** The lock of each agent of the user config that has one, and the guard rules the user config switches off, lets pass or has ask, none where it is refused,
 *  as every rule then refuses. probe: runs the lock's hook once with a planted call. */
export async function settingChecks(probe: boolean): Promise<Check[]> {
  // A plugin of another version may know no guard rules, or others.
  const [out, config] = await Promise.all([
    started(process.execPath, [pluginScript('packages/guard/src/lock.mts'), 'state', ...(probe ? ['--probe'] : [])], { timeout: 60_000, killSignal: 'SIGKILL' }),
    resolving().then(({ agents, guard = { rules: {} } }) => ({ agents, loose: (Object.keys(guard.rules) as RuleId[]).map((id): Loose => ({ id, ...ruleHolds(guard.rules, id) })).filter(({ answer }) => answer !== 'refuse') })).catch(() => undefined),
  ]);
  const loose = config?.loose ?? [];
  let locks: Lock[];
  try { locks = JSON.parse(out.stdout) as Lock[]; } catch { return [line('guard-lock', false, `guard: its lock was not read: ${printable(out.stderr.split('\n').find(Boolean) ?? 'no output')}`), ...looseLines(loose, [])]; }
  const hosts: string[] = configuredHosts();
  const used = locks.filter(({ agent }) => hosts.includes(agent));
  // With a lock whose hook runs, every rule refuses for its agent; an agent that can have none follows the config.
  const strict = used.filter(({ state }) => state !== 'none' && state !== 'faulty').map(({ agent }) => agent);
  const offs = config?.agents.every((agent) => strict.includes(agent)) ? [] : looseLines(loose, strict);
  if (!used.length) return offs;
  if (used.every(({ state }) => state === 'none')) return [{ id: 'guard-lock', status: LOCK.none[0], text: `guard: ${LOCK.none[1]}` }, ...offs];
  return [...used.map(({ agent, state, problems }) => ({ id: `guard-lock:${agent}`, status: LOCK[state][0], text: printable(`guard in ${nameOf(agent)}: ${[LOCK[state][1], ...problems].join('; ')}`) })), ...offs];
}
const nameOf = (agent: string) => PLUGIN_AGENTS[agent as PluginAgent].name;
// strict: the agents whose lock has every rule refuse.
const looseLines = (loose: Loose[], strict: string[]): Check[] => [
  ...(loose.length ? [{ id: 'guard-rules', status: 'advice' as const, text: printable(`guard: ${loose.length} built-in rule${loose.length === 1 ? '' : 's'} off or set to allow or ask${strict.length ? `, but not in ${strict.map(nameOf).join(' and ')}, where the lock has every rule refuse` : ''}: ${loose.map(({ id, answer, layer }) => `${id} (${answer}, ${layer} config)`).join(', ')}`) }] : []),
  ...loose.filter(({ id, answer }) => id === 'shell-unread' && answer !== 'ask').map(({ answer }) => ({ id: 'guard-rules:shell-unread', status: 'warn' as const, text: `guard: shell-unread is ${answer === 'off' ? 'off' : 'set to allow'}, so rules may miss commands the guard cannot read` })),
];
export default { order: 70, run: async ({ own }) => (own ? [check(), ...await settingChecks(true)] : []) } satisfies CheckModule;
