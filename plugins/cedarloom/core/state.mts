// CedarLoom's state folder: $XDG_STATE_HOME/cedarloom, else ~/.local/state/cedarloom. The XDG spec ignores a relative XDG_STATE_HOME.
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const stateFolder = (env: NodeJS.ProcessEnv = process.env) => {
  const set = env['XDG_STATE_HOME'];
  return join(set && isAbsolute(set) ? set : join(env['HOME'] || homedir(), '.local', 'state'), 'cedarloom');
};

// Claude Code's projects folders of session transcripts: first the config folder's, then each plain job's private home's, where a
// sandboxed worker's CLAUDE_CONFIG_DIR puts its sessions (providers/sandbox/srt.mts), and each cswap session profile's own projects
// folder (when not symlinked to ~/.claude/projects). Every folder from the job or profile root down must be a real folder, never a
// link, and deduplicated by real path so shared symlinked histories count once.
// shortcut: a worker that swaps a part for a link between this check and a read is followed; open each part with O_NOFOLLOW if Node.js gets openat.
export const claudeProjects = (env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): [config: string, ...jobs: string[]] => {
  const home = env['HOME'] || homedir();
  const config = join(env['CLAUDE_CONFIG_DIR'] || join(home, '.claude'), 'projects');
  const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };
  const isDir = (path: string) => { try { return lstatSync(path).isDirectory(); } catch { return false; } };
  const seen = new Set([real(config)]);
  const folders: string[] = [];
  const add = (parts: string[]) => {
    if (!parts.every(isDir)) return;
    const leaf = parts.at(-1)!;
    const path = real(leaf);
    if (path === null || seen.has(path)) return;
    seen.add(path);
    folders.push(leaf);
  };
  const jobs = join(stateFolder(env), 'session', 'plain');
  let ids: string[] = [];
  try { ids = readdirSync(jobs).sort(); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  for (const id of ids) add([join(jobs, id), join(jobs, id, 'home'), join(jobs, id, 'home', '.claude'), join(jobs, id, 'home', '.claude', 'projects')]);
  const xdgData = env['XDG_DATA_HOME'];
  const cswapRoots = [
    ...(platform === 'linux' ? [join(xdgData && isAbsolute(xdgData) ? xdgData : join(home, '.local', 'share'), 'claude-swap', 'sessions')] : []),
    join(home, '.claude-swap-backup', 'sessions'),
  ];
  for (const root of cswapRoots) {
    let profiles: string[] = [];
    try { profiles = readdirSync(root).sort(); } catch (e) { if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e; }
    for (const profile of profiles) add([root, join(root, profile), join(root, profile, 'projects')]);
  }
  return [config, ...folders];
};
