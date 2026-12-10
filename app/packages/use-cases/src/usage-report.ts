import { isAbsolute, join } from 'node:path';

/** CedarLoom's usage report, report.html in its state folder: in $XDG_STATE_HOME when absolute, else in ~/.local/state. */
export const usageReport = (env: Readonly<Record<string, string | undefined>>, home: string): string => {
  const xdg = env['XDG_STATE_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, '.local', 'state'), 'cedarloom', 'report.html');
};
