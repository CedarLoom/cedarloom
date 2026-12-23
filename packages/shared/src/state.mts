// CedarLoom's state folder: $CEDARLOOM_STATE_DIR, else $XDG_STATE_HOME/cedarloom, else ~/.local/state/cedarloom. A relative value of
// either is ignored (the XDG spec does so for XDG_STATE_HOME): each process of CedarLoom runs in another folder, which a relative path
// would lead to another state folder from.
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export const stateFolder = (env: NodeJS.ProcessEnv = process.env) => {
  const own = env['CEDARLOOM_STATE_DIR'];
  if (own && isAbsolute(own)) return resolve(own);
  const set = env['XDG_STATE_HOME'];
  return join(set && isAbsolute(set) ? set : join(env['HOME'] || homedir(), '.local', 'state'), 'cedarloom');
};

// The user's CedarLoom config folder by the XDG base directory spec: $XDG_CONFIG_HOME when it is an absolute path, else ~/.config.
export const configHome = (env: Record<string, string | undefined> = process.env) =>
  (env['XDG_CONFIG_HOME'] && isAbsolute(env['XDG_CONFIG_HOME']) ? env['XDG_CONFIG_HOME'] : join(env['HOME'] || homedir(), '.config'));
export const userFolder = (env: Record<string, string | undefined> = process.env) => join(configHome(env), 'cedarloom');
// The files only the owner writes, which the guard keeps from sessions: the user config and the watcher's model overrides.
export const ownerFiles = (env: NodeJS.ProcessEnv = process.env) => [join(userFolder(env), 'cedarloom.json'), join(stateFolder(env), 'watcher', 'overrides.json')];
// The owner's folders, each file below one an owner's file: the user's flow templates, which name commands the watcher runs on this
// machine (a run step) and the instruction files its workers follow, the extension store, whose approvals and grants the
// ext approve and ext grant commands write from their own process, and the hooks' compiled code (packages/shared/src/compile-cache.mts), which the guard runs.
export const ownerFolders = (env: NodeJS.ProcessEnv = process.env) => [join(userFolder(env), 'flows'), join(stateFolder(env), 'extensions'), join(stateFolder(env), 'compile-cache')];

const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };
const isDir = (path: string) => { try { return lstatSync(path).isDirectory(); } catch { return false; } };

// A list of folders that takes a path only when every folder of parts, from a job or profile root down to the path last, is a real
// folder, never a link, and its real path is not in it yet nor the first folder's.
function realFolders(first: string) {
  const seen = new Set([real(first)]);
  const folders: string[] = [];
  const add = (parts: string[]) => {
    if (!parts.every(isDir)) return;
    const leaf = parts.at(-1)!;
    const path = real(leaf);
    if (path === null || seen.has(path)) return;
    seen.add(path);
    folders.push(leaf);
  };
  return { folders, add };
}

// The folder sub names below each plain job's folder, in job order, each with every folder from the job down: the chain realFolders adds.
const jobChains = (env: NodeJS.ProcessEnv, sub: string[]) => {
  const jobs = join(stateFolder(env), 'session', 'plain');
  let ids: string[] = [];
  try { ids = readdirSync(jobs).sort(); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return ids.map((id) => [join(jobs, id), ...sub.map((_, i) => join(jobs, id, ...sub.slice(0, i + 1)))]);
};

// The session profile folders each agent's accounts provider named in its last good reading, with that provider
// (packages/providers/src/accounts/profiles.mts writes them).
export type AccountProfiles = Record<string, { provider: string; folders: string[] }>;
export const accountProfilesFile = (env: NodeJS.ProcessEnv = process.env) => join(stateFolder(env), 'account-profiles.json');
// A missing or unreadable file, or an entry of another shape, names none: the next good reading writes it anew.
export function accountProfiles(env: NodeJS.ProcessEnv = process.env): AccountProfiles {
  let kept: unknown;
  try { kept = JSON.parse(readFileSync(accountProfilesFile(env), 'utf8')); } catch { return {}; }
  return wellFormed(kept);
}
const wellFormed = (kept: unknown): AccountProfiles => Object.fromEntries(Object.entries(kept ?? {}).filter(([, of]) => typeof of?.provider === 'string' && Array.isArray(of.folders) && of.folders.every((folder: unknown) => typeof folder === 'string')));
// Why the usage scan does not read a folder an accounts provider named, null when it does. The folder comes from an extension: it must
// be a plain absolute path to a real folder, never a link, that belongs to the user.
export function profilesRefusal(folder: string): string | null {
  if (!isAbsolute(folder) || resolve(folder) !== folder) return 'not a plain absolute path';
  let stat;
  try { stat = lstatSync(folder); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'does not exist' : 'cannot be read'; }
  if (!stat.isDirectory()) return 'not a real folder';
  return process.getuid && stat.uid !== process.getuid() ? 'belongs to another user' : null;
}
// The folders of agent, each with its refusal; none once their provider's extension is gone from the store.
const profileFolders = (agent: string, env: NodeJS.ProcessEnv) => {
  const kept = accountProfiles(env)[agent];
  return kept && isDir(join(stateFolder(env), 'extensions', kept.provider.split('/')[0]!)) ? kept.folders.map((folder) => ({ folder, why: profilesRefusal(folder) })) : [];
};
// Why claudeProjects skips a folder an accounts provider named, one reason per folder it skips.
export const skippedProfiles = (env: NodeJS.ProcessEnv = process.env): string[] => profileFolders('claude', env).flatMap(({ why }) => why ?? []);

// Claude Code's config folder of each session profile in the folders the accounts provider named, for the cleanup, which must know every
// open session: a profile keeps its own list of them, also where its projects folder is a link to ~/.claude/projects. So this throws
// where a profile could be missed, and counts the folders of a provider whose extension is gone too, as its sessions can still run.
export function claudeProfiles(env: NodeJS.ProcessEnv = process.env): string[] {
  const file = accountProfilesFile(env);
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  let kept: unknown;
  try { kept = JSON.parse(text); } catch { throw new Error(`${file} is no JSON`); }
  const folders = wellFormed(kept)['claude']?.folders;
  if (!folders && (typeof kept !== 'object' || kept === null || 'claude' in kept)) throw new Error(`${file} names no session profiles that can be read`);
  return (folders ?? []).flatMap((folder) => {
    const why = profilesRefusal(folder);
    if (why === 'does not exist') return [];
    if (why !== null) throw new Error(`session profiles in ${folder} not read: ${why}`);
    return readdirSync(folder).map((profile) => join(folder, profile));
  });
}

// Claude Code's projects folders of session transcripts: first the config folder's, then each plain job's private home's, where a
// sandboxed worker's CLAUDE_CONFIG_DIR puts its sessions (packages/providers/src/sandbox/srt.mts), and each session profile's own projects
// folder in the folders the accounts provider named (when not symlinked to ~/.claude/projects). Every folder from the job or profile
// root down must be a real folder, never a link, and deduplicated by real path so shared symlinked histories count once.
// shortcut: a worker that swaps a part for a link between this check and a read is followed; open each part with O_NOFOLLOW if Node.js gets openat.
export const claudeProjects = (env: NodeJS.ProcessEnv = process.env): [config: string, ...jobs: string[]] => {
  const home = env['HOME'] || homedir();
  const config = join(env['CLAUDE_CONFIG_DIR'] || join(home, '.claude'), 'projects');
  const { folders, add } = realFolders(config);
  for (const chain of jobChains(env, ['home', '.claude', 'projects'])) add(chain);
  for (const { folder: root, why } of profileFolders('claude', env)) {
    if (why !== null) continue;
    let profiles: string[] = [];
    try { profiles = readdirSync(root).sort(); } catch (e) { if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e; }
    for (const profile of profiles) add([root, join(root, profile), join(root, profile, 'projects')]);
  }
  return [config, ...folders];
};

// Codex's sessions folders: first CODEX_HOME's, then each plain job's private home's, where a container worker's CODEX_HOME puts its
// sessions (packages/providers/src/sandbox/container.mts), each checked as claudeProjects checks a job's.
export const codexSessions = (env: NodeJS.ProcessEnv = process.env): [config: string, ...jobs: string[]] => {
  const config = join(env['CODEX_HOME'] || join(env['HOME'] || homedir(), '.codex'), 'sessions');
  const { folders, add } = realFolders(config);
  for (const chain of jobChains(env, ['home', '.codex', 'sessions'])) add(chain);
  return [config, ...folders];
};

// Antigravity's CLI folders: first HOME's, then each plain job's private home's, where a container worker's HOME puts its
// conversations (packages/providers/src/sandbox/container.mts), each checked as claudeProjects checks a job's.
export const antigravityFolders = (env: NodeJS.ProcessEnv = process.env): [config: string, ...jobs: string[]] => {
  const config = join(env['HOME'] || homedir(), '.gemini', 'antigravity-cli');
  const { folders, add } = realFolders(config);
  for (const chain of jobChains(env, ['home', '.gemini', 'antigravity-cli'])) add(chain);
  return [config, ...folders];
};
