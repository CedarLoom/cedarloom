// CedarLoom's state folder: $XDG_STATE_HOME/cedarloom, else ~/.local/state/cedarloom. The XDG spec ignores a relative XDG_STATE_HOME.
import { readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const stateFolder = (env: NodeJS.ProcessEnv = process.env) => {
  const set = env['XDG_STATE_HOME'];
  return join(set && isAbsolute(set) ? set : join(env['HOME'] || homedir(), '.local', 'state'), 'cedarloom');
};

// Claude Code's projects folders of session transcripts: the config folder's, then each plain job's private home's, where a seatbelt
// worker's CLAUDE_CONFIG_DIR puts its sessions (providers/sandbox/seatbelt.mts). Each folder that exists, once by its real path.
export const claudeProjects = (env: NodeJS.ProcessEnv = process.env): string[] => {
  const jobs = join(stateFolder(env), 'session', 'plain');
  let ids: string[] = [];
  try { ids = readdirSync(jobs).sort(); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const folders = [join(env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'), 'projects'), ...ids.map((id) => join(jobs, id, 'home', '.claude', 'projects'))];
  const real = new Map<string, string>();
  for (const folder of folders) {
    let path: string;
    try { path = realpathSync(folder); } catch { continue; }
    if (!real.has(path)) real.set(path, folder);
  }
  return [...real.values()];
};
