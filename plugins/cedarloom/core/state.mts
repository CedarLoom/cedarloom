// CedarLoom's state folder: $XDG_STATE_HOME/cedarloom, else ~/.local/state/cedarloom. The XDG spec ignores a relative XDG_STATE_HOME.
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const stateFolder = (env: NodeJS.ProcessEnv = process.env) => {
  const set = env['XDG_STATE_HOME'];
  return join(set && isAbsolute(set) ? set : join(env['HOME'] || homedir(), '.local', 'state'), 'cedarloom');
};

// Claude Code's projects folders of session transcripts: first the config folder's, then each plain job's private home's, where a
// seatbelt worker's CLAUDE_CONFIG_DIR puts its sessions (providers/sandbox/seatbelt.mts). The worker writes its home, so a job's
// folder counts only where each part from the job folder down is a real folder, never a link, and not the config folder's real path.
// shortcut: a worker that swaps a part for a link between this check and a read is followed; open each part with O_NOFOLLOW if Node.js gets openat.
export const claudeProjects = (env: NodeJS.ProcessEnv = process.env): [config: string, ...jobs: string[]] => {
  const config = join(env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || homedir(), '.claude'), 'projects');
  const jobs = join(stateFolder(env), 'session', 'plain');
  let ids: string[] = [];
  try { ids = readdirSync(jobs).sort(); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };
  const seen = new Set([real(config)]);
  const folders: string[] = [];
  for (const id of ids) {
    const parts = [join(jobs, id), join(jobs, id, 'home'), join(jobs, id, 'home', '.claude'), join(jobs, id, 'home', '.claude', 'projects')];
    if (!parts.every((part) => { try { return lstatSync(part).isDirectory(); } catch { return false; } })) continue;
    const path = real(parts[3]!);
    if (path === null || seen.has(path)) continue;
    seen.add(path);
    folders.push(parts[3]!);
  }
  return [config, ...folders];
};
