// The lock an administrator puts on the guard (docs/plugins/guard.md#lock-the-guard), and the guard's newest failure to run, from guard-failure.json in the watcher's state folder (hooks/guard/guard.mts writes it): a failure
// of the last 7 days fails, as each refused a call the session then could not make, until the guard of that agent's install runs again.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type GuardRules, type OwnRule, RULE_ACTIONS, ruleHolds, type RuleId, shippedAnswer } from '@cedarloom/config/guard-rules';
import { guardProblem } from '@cedarloom/hosts/agent/guard-probe';
import { lockedRules } from '@cedarloom/config/guard-lock';
import { LOCK_FOLDER } from '@cedarloom/hosts/host';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { configuredHosts, installOf, PLUGIN_AGENTS, type PluginAgent, pluginScript, resolving, scriptIn, stateFolder } from '../plugin.mts';
import { started } from '../process.mts';
import { HOUR, printable } from '../values.mts';
import { isObject } from '@cedarloom/shared/is-object';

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
const LOCK: Record<Lock['state'], [Check['status'], string]> = {
  locked: ['pass', 'locked'],
  outdated: ['warn', 'locked, with other guard code than the installed plugin: an administrator follows the update steps of cedarloom guard lock'],
  open: ['advice', 'not locked, as the locked settings let the user config switch it off'],
  faulty: ['fail', 'the lock has a fault'],
  none: ['advice', 'not locked, so a setting of the user config switches it off: cedarloom guard lock prints how an administrator locks it'],
};
/** The lock of each agent of the user config that has one, any lock with a fault, the guard rules that are off, let their calls pass or
 *  ask, and how many own rules there are: where the user config is refused, those of the locked settings. probe: runs the lock's hook once with a planted call. */
export async function settingChecks(probe: boolean): Promise<Check[]> {
  // A plugin of another version may know no guard rules, or others.
  const [out, config] = await Promise.all([
    started(process.execPath, [pluginScript('packages/guard/src/lock.mts'), 'state', ...(probe ? ['--probe'] : [])], { timeout: 60_000, killSignal: 'SIGKILL' }),
    resolving().catch(() => ({ guard: lockedRules() })),
  ]);
  const offs = [...looseLines(config.guard?.rules ?? {}), ...ownLine(config.guard?.own ?? [])];
  let locks: Lock[];
  try { locks = JSON.parse(out.stdout) as Lock[]; } catch { return [line('guard-lock', false, `guard: its lock was not read: ${printable(out.stderr.split('\n').find(Boolean) ?? 'no output')}`), ...offs]; }
  const hosts: string[] = configuredHosts();
  // The locked settings decide the rules of every agent, so a fault counts for those without a lock too.
  const used = locks.filter(({ agent, state }) => hosts.includes(agent) || state === 'faulty');
  if (!used.length) return offs;
  if (used.every(({ state }) => state === 'none')) return [{ id: 'guard-lock', status: LOCK.none[0], text: `guard: ${LOCK.none[1]}` }, ...offs];
  return [...used.map(({ agent, state, problems }) => ({ id: `guard-lock:${agent}`, status: LOCK[state][0], text: printable(`guard in ${nameOf(agent)}: ${[LOCK[state][1], ...problems].join('; ')}`) })), ...offs];
}
const nameOf = (agent: string) => PLUGIN_AGENTS[agent as PluginAgent].name;
function looseLines(rules: GuardRules): Check[] {
  const loose = (Object.keys(rules) as RuleId[]).map((id) => ({ id, ...ruleHolds(rules, id) })).filter(({ id, answer }) => answer === 'off' || RULE_ACTIONS.indexOf(answer) > RULE_ACTIONS.indexOf(shippedAnswer(id)));
  const unread = loose.find(({ id, answer }) => id === 'shell-unread' && answer !== 'ask');
  return [
    ...(loose.length ? [{ id: 'guard-rules', status: 'advice' as const, text: printable(`guard: ${loose.length} built-in rule${loose.length === 1 ? '' : 's'} off or set to allow or ask: ${loose.map(({ id, answer, layer }) => `${id} (${answer}, ${layer === 'lock' ? join(LOCK_FOLDER, 'guard.json') : `${layer} config`})`).join(', ')}`) }] : []),
    ...(unread ? [{ id: 'guard-rules:shell-unread', status: 'warn' as const, text: `guard: shell-unread is ${unread.answer === 'off' ? 'off' : 'set to allow'}, so rules may miss commands the guard cannot read` }] : []),
  ];
}
function ownLine(own: OwnRule[]): Check[] {
  const counts = Map.groupBy(own, ({ enabled, action }) => (enabled ? action : 'off'));
  return own.length ? [{ id: 'guard-own-rules', status: 'pass', text: `guard: ${own.length} own rule${own.length === 1 ? '' : 's'} (${[...counts].map(([answer, { length }]) => `${length} ${answer}`).join(', ')}), printed by cedarloom guard list` }] : [];
}
export default { order: 70, run: async ({ own }) => (own ? [check(), ...await settingChecks(true)] : []) } satisfies CheckModule;
