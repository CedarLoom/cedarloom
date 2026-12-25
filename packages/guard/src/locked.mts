// The guard as the lock of an administrator runs it (docs/plugins/guard.md#lock-the-guard), in Node built-ins only: hooks/guard/guard.mts
// loads this before the guard. Node.js starts there with an empty environment, so no variable of the session changes how it runs; the
// session's variables come as data.
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';

/** The session id of the call the lock's state plants, which no log keeps (lock.mts). */
export const PROBE = 'cedarloom-probe';

// What leads to the config and the state, which the session may not choose: only guard.sh sets them.
export const PLACES = ['XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'CEDARLOOM_STATE_DIR'];
/**
 * Reads the session's variables, as `env -0` prints them, from the file descriptor fd into process.env, for gh and git, but PLACES as this process got them.
 * @returns the environment the guard reads its config and paths by: the same with the home folder of the system's user database
 */
export function sessionEnv(fd: number): NodeJS.ProcessEnv {
  const own = { ...process.env }, home = userInfo().homedir;
  // Set also where guard.sh sets none, as the HOME of the session would lead elsewhere.
  const places = { XDG_CONFIG_HOME: join(home, '.config'), XDG_STATE_HOME: join(home, '.local', 'state'), CEDARLOOM_STATE_DIR: '', ...Object.fromEntries(PLACES.flatMap((name) => (own[name] ? [[name, own[name]]] : []))) };
  const session = Object.fromEntries(readFileSync(fd, 'utf8').split('\0').filter((line) => line.indexOf('=') > 0).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  for (const name of Object.keys(own)) delete process.env[name];
  Object.assign(process.env, session, places);
  return { ...process.env, HOME: home };
}
