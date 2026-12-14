// CedarLoom's state folder: $XDG_STATE_HOME/cedarloom, else ~/.local/state/cedarloom. The XDG spec ignores a relative XDG_STATE_HOME.
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const stateFolder = (env: NodeJS.ProcessEnv = process.env) => {
  const set = env['XDG_STATE_HOME'];
  return join(set && isAbsolute(set) ? set : join(env['HOME'] || homedir(), '.local', 'state'), 'cedarloom');
};
