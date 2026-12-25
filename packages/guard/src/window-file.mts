// The window files of the plugin's hook ask.mts, which the guard reads before it asks. The machine-wide one that the away command writes, in CedarLoom's state folder, read by
// every session on this machine: {"awayUntil": <ISO time or SESSION>, "since": <ISO time the away began>,
// "process": "<id>", "by": "<folder>, process <id>"}. This process's, on a host that names it (packages/hosts process): {"awayUntil": SESSION}
// while the mode setting started it away, {"here": true} while it started here or once the away command's off ended that away.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Host } from '@cedarloom/hosts/host';
import { stateFolder } from '@cedarloom/shared/state';

// Away without a span lasts until off: an end of Infinity, kept as SESSION in the window file.
export const SESSION = 'session';

// One file per process of the host, in the plugin's data folder there: clearing the context and compaction keep the state.
export const windowDir = ({ process }: Host, env: NodeJS.ProcessEnv) => { const data = process && env[process.data]; return data ? join(data, 'ask') : null; };
export const processId = (host: Host, env: NodeJS.ProcessEnv) => (host.process && env[host.process.id]) ?? String(process.ppid);
export const windowFile = (host: Host, env: NodeJS.ProcessEnv) => { const dir = windowDir(host, env); return dir && join(dir, `${processId(host, env)}.json`); };

export const startsAway = (value: string) => value === 'away';

// A window file's content as { window }, or as { error } when it cannot be read or parsed.
const read = (path: string | null): { window?: { awayUntil?: unknown; here?: unknown; by?: unknown; since?: unknown; process?: unknown } | null; error?: NodeJS.ErrnoException } => {
  try {
    return { window: JSON.parse(readFileSync(path ?? '', 'utf8')) };
  } catch (error) {
    return { error: error as NodeJS.ErrnoException };
  }
};

// The end of a window file's away span while it lasts (Infinity until off), else null. No file is here, unless the mode starts
// away (the start could not write it); state it cannot read is away until off.
export function awayEnd(path: string | null, now: number, start = 'here') {
  const { window, error } = read(path);
  if (error) return error.code === 'ENOENT' && !startsAway(start) ? null : Infinity;
  if (window?.here === true && Object.keys(window).length === 1) return null;
  const until = window?.awayUntil;
  if (until === SESSION) return Infinity;
  const end = typeof until === 'string' ? Date.parse(until) : NaN;
  // Only the ISO time save() writes is read; any other value is away until off.
  if (Number.isNaN(end) || new Date(end).toISOString() !== until) return Infinity;
  return end > now ? end : null;
}

export const machineDir = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'away');
export const machineFile = (env: NodeJS.ProcessEnv) => join(machineDir(env), 'all.json');
// Its end while it lasts, else null: no file is no machine-wide away whatever the mode; one it cannot read is away until off.
export const machineEnd = (now: number, env: NodeJS.ProcessEnv) => awayEnd(machineFile(env), now);
// A text field of it (by: who set it, process: the id of the process that set it, since: when the away began, awayUntil), else null.
export const machineText = (key: 'by' | 'since' | 'process' | 'awayUntil', env: NodeJS.ProcessEnv) => { const value = read(machineFile(env)).window?.[key]; return typeof value === 'string' ? value : null; };
