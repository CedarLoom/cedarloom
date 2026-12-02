// The window files, read alike by the plugin's hooks ask.mjs and role-guard.mts. The machine-wide one that /cl-workflow:away writes,
// read by every session of this plugin install: {"awayUntil": <ISO time or SESSION>, "by": "<folder>, process <id>"}. This Claude Code
// process's: {"awayUntil": SESSION} while the plugin option mode started it away, {"answers": true} once /cl-workflow:away off set
// the answer flag, none while here without it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SESSION } from './window.mts';

// One file per Claude Code process (CLAUDE_PID, which it sets for hook commands): /clear and compaction keep the state.
export const windowDir = () => (process.env['CLAUDE_PLUGIN_DATA'] ? join(process.env['CLAUDE_PLUGIN_DATA'], 'ask') : null);
export const processId = () => process.env['CLAUDE_PID'] ?? String(process.ppid);
export const windowFile = () => { const dir = windowDir(); return dir && join(dir, `${processId()}.json`); };
// The role the role guard read at this process's first guarded call, {"role": <string or null>}: it keeps it while the process runs,
// and ask.mjs removes it when a new process or a resumed conversation starts.
export const roleFile = () => { const dir = windowDir(); return dir && join(dir, `role-${processId()}.json`); };

// The plugin option mode, which Claude Code exports only once the option is saved (it does not fill the manifest default for hooks).
export const optionMode = () => process.env['CLAUDE_PLUGIN_OPTION_MODE'];
// Unset is here; any value but here, a typo too, starts away: coming back is one command, a job that waits for an answer is not.
export const startsAway = (mode: string | undefined) => mode !== undefined && mode.trim().toLowerCase() !== 'here';

// A window file's content as { window }, or as { error } when it cannot be read or parsed.
const read = (path: string | null): { window?: { awayUntil?: unknown; answers?: unknown; by?: unknown } | null; error?: NodeJS.ErrnoException } => {
  try {
    return { window: JSON.parse(readFileSync(path ?? '', 'utf8')) };
  } catch (error) {
    return { error: error as NodeJS.ErrnoException };
  }
};

// The end of a window file's away span while it lasts (Infinity until off), else null. No file is here, unless the mode starts
// away (the start could not write it); state it cannot read is away until off.
export function awayEnd(path: string | null, now: number, mode = optionMode()) {
  const { window, error } = read(path);
  if (error) return error.code === 'ENOENT' && !startsAway(mode) ? null : Infinity;
  if (window?.answers === true && Object.keys(window).length === 1) return null;
  const until = window?.awayUntil;
  if (until === SESSION) return Infinity;
  const end = typeof until === 'string' ? Date.parse(until) : NaN;
  // Only the ISO time save() writes is read; any other value is away until off.
  if (Number.isNaN(end) || new Date(end).toISOString() !== until) return Infinity;
  return end > now ? end : null;
}

// Whether /cl-workflow:away off set the answer flag that lets this session write answers into the local question queue.
export const answerFlag = (path: string | null) => read(path).window?.answers === true;

export const machineFile = () => { const dir = windowDir(); return dir && join(dir, 'all.json'); };
// Its end while it lasts, else null: no file is no machine-wide away whatever the mode; one it cannot read is away until off.
export const machineEnd = (now: number) => awayEnd(machineFile(), now, 'here');
// Who set it, as the file names it, else null.
export const machineBy = () => { const by = read(machineFile()).window?.by; return typeof by === 'string' ? by : null; };
