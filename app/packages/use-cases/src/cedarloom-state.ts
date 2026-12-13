import { isAbsolute, join } from 'node:path';

/** CedarLoom's state folder, which holds its usage report and bench runs: in $XDG_STATE_HOME when absolute, else in ~/.local/state. */
export const cedarloomState = (env: Readonly<Record<string, string | undefined>>, home: string): string => {
  const xdg = env['XDG_STATE_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, '.local', 'state'), 'cedarloom');
};
