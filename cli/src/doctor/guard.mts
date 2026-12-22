// The guard's newest failure to run, from guard-failure.json in the watcher's state folder (hooks/guard/guard.mts writes it): a failure
// of the last 7 days fails, as each refused a call the session then could not make.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AGENTS } from '@cedarloom/hosts/registry';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { PLUGIN_AGENTS, stateFolder } from '../plugin.mts';
import { HOUR, isObject, printable } from '../values.mts';

const check = (): Check => {
  let failure: unknown;
  try { failure = JSON.parse(readFileSync(join(stateFolder(), 'guard-failure.json'), 'utf8')); } catch { /* none kept */ }
  const at = isObject(failure) && typeof failure['at'] === 'string' ? Date.parse(failure['at']) : Number.NaN;
  if (!isObject(failure) || Number.isNaN(at) || Date.now() - at > 7 * 24 * HOUR) return line('guard', true, 'no guard failure kept on this host in the last 7 days');
  // An agent whose plugin this command installs takes the repair by update; OpenCode's is a clone.
  const clone = AGENTS.some((agent) => agent === failure['agent'] && !Object.hasOwn(PLUGIN_AGENTS, agent));
  return line('guard', false, printable(`the guard could not run on ${String(failure['agent'])} at ${String(failure['at'])} (${String(failure['cause']).slice(0, 200)}) and refused the call: ${clone ? 'git restore . and git pull in the clone of its plugin repair it' : 'cedarloom update repairs an install'}; this check passes 7 days after the last failure`));
};
export default { order: 70, run: ({ own }) => (own ? [check()] : []) } satisfies CheckModule;
