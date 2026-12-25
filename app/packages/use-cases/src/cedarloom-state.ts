import { userFolder } from '@cedarloom/shared/state';
import { isAbsolute, join } from 'node:path';

/** CedarLoom's state folder, which holds its usage report and bench runs, as the plugin finds it: $CEDARLOOM_STATE_DIR when absolute, else `cedarloom` in $XDG_STATE_HOME when absolute, else in ~/.local/state. */
export const cedarloomState = (env: Readonly<Record<string, string | undefined>>, home: string): string => {
  const own = env['CEDARLOOM_STATE_DIR'];
  if (own && isAbsolute(own)) return own;
  const xdg = env['XDG_STATE_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, '.local', 'state'), 'cedarloom');
};

/** The user config, as the plugin finds it. */
export const userConfigFile = (env: Readonly<Record<string, string | undefined>>): string =>
  join(userFolder(env), 'cedarloom.json');
