// CedarLoom's state folder: $CEDARLOOM_STATE_DIR, else $XDG_STATE_HOME/cedarloom, else ~/.local/state/cedarloom. A relative value of
// either is ignored (the XDG spec does so for XDG_STATE_HOME): each process of CedarLoom runs in another folder, which a relative path
// would lead to another state folder from.
import { closeSync, constants, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

export const stateFolder = (env: NodeJS.ProcessEnv = process.env) => {
  const own = env['CEDARLOOM_STATE_DIR'];
  if (own && isAbsolute(own)) return resolve(own);
  const set = env['XDG_STATE_HOME'];
  return join(set && isAbsolute(set) ? set : join(env['HOME'] || homedir(), '.local', 'state'), 'cedarloom');
};

// CedarLoom's data folder, which holds the watcher's clones: $XDG_DATA_HOME/cedarloom where that is an absolute path, else ~/.local/share/cedarloom.
export const dataFolder = (env: NodeJS.ProcessEnv = process.env) =>
  join(env['XDG_DATA_HOME'] && isAbsolute(env['XDG_DATA_HOME']) ? env['XDG_DATA_HOME'] : join(env['HOME'] || homedir(), '.local', 'share'), 'cedarloom');

// The folders CedarLoom and its skills package (mishaps) keep in its state folder, with the open-<six characters> ones the app opens a page from. The cleanup offers any
// other folder there for removal (packages/watcher/src/unused-folders.mts), so a new one is named here.
const STATE_FOLDERS = new Set(['app-answers', 'away', 'bench-screen', 'bench-trials', 'compile-cache', 'extension-views', 'extensions', 'inventories', 'mishaps', 'model', 'salvage', 'session', 'watcher']);
export const usedInState = (folder: string) => STATE_FOLDERS.has(folder) || /^open-[A-Za-z0-9]{6}$/.test(folder);

// The user's CedarLoom config folder by the XDG base directory spec: $XDG_CONFIG_HOME when it is an absolute path, else ~/.config.
export const configHome = (env: Record<string, string | undefined> = process.env) =>
  (env['XDG_CONFIG_HOME'] && isAbsolute(env['XDG_CONFIG_HOME']) ? env['XDG_CONFIG_HOME'] : join(env['HOME'] || homedir(), '.config'));
export const userFolder = (env: Record<string, string | undefined> = process.env) => join(configHome(env), 'cedarloom');
// The files only the owner writes, which the guard keeps from sessions: the user config and, of the watcher's state, the model overrides, the usage
// caps, the record of the last worker without a sandbox, which decides whether an owner gate takes an approval, this machine's limits,
// the retries, whose notes a worker's brief holds as the user's words, and what watch remove took out, which watch restore writes back.
export const ownerFiles = (env: NodeJS.ProcessEnv = process.env) => [join(userFolder(env), 'cedarloom.json'), ...['overrides.json', 'caps.json', 'unsandboxed.json', 'host.json', 'retries.json', 'watch-removed.json'].map((name) => join(stateFolder(env), 'watcher', name))];
// The owner's folders, each file below one an owner's file: the user's flow templates, which name commands the watcher runs on this
// machine (a run step) and the instruction files its workers follow, the user's scorers, whose command score.mts runs, the extension store, whose approvals and grants the
// ext approve and ext grant commands write from their own process, the hooks' compiled code (packages/shared/src/compile-cache.mts), which the guard runs,
// and the rules files, which every session reads (packages/config/src/settings-rules.mts).
export const ownerFolders = (env: NodeJS.ProcessEnv = process.env) => [join(userFolder(env), 'flows'), join(stateFolder(env), 'extensions'), join(stateFolder(env), 'compile-cache'), join(userFolder(env), 'rules'), join(userFolder(env), 'scorers')];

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

// The session profile folders each agent's accounts provider named in its last good reading, with that provider, and past, those named
// before, for the cleanup alone (packages/providers/src/accounts/profiles.mts writes them).
export type AccountProfiles = Record<string, { provider: string; folders: string[]; past?: string[] }>;
export const accountProfilesFile = (env: NodeJS.ProcessEnv = process.env) => join(stateFolder(env), 'account-profiles.json');
// A missing or unreadable file, or an entry of another shape, names none: the next good reading writes it anew.
export function accountProfiles(env: NodeJS.ProcessEnv = process.env): AccountProfiles {
  let kept: unknown;
  try { kept = JSON.parse(readFileSync(accountProfilesFile(env), 'utf8')); } catch { return {}; }
  return wellFormed(kept);
}
const wellFormed = (kept: unknown): AccountProfiles => Object.fromEntries(Object.entries(kept ?? {}).filter(([, of]) => typeof of?.provider === 'string'
  && [of.folders, of.past ?? []].every((list) => Array.isArray(list) && list.every((folder: unknown) => typeof folder === 'string'))));
// Why the usage scan does not read a folder an accounts provider named, null when it does. The folder comes from an extension: it must
// be a plain absolute path to a real folder, never a link, that belongs to the user.
export function profilesRefusal(folder: string): string | null {
  if (!isAbsolute(folder) || resolve(folder) !== folder) return 'not a plain absolute path';
  let stat;
  try { stat = lstatSync(folder); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'does not exist' : 'cannot be read'; }
  if (!stat.isDirectory()) return 'not a real folder';
  return process.getuid && stat.uid !== process.getuid() ? 'belongs to another user' : null;
}
// The folders of agent, each with its refusal. The store need not hold their provider's extension: it can be one of CedarLoom's own.
const profileFolders = (agent: string, env: NodeJS.ProcessEnv) => (accountProfiles(env)[agent]?.folders ?? []).map((folder) => ({ folder, why: profilesRefusal(folder) }));
// Why claudeProjects skips a folder an accounts provider named, one reason per folder it skips.
export const skippedProfiles = (env: NodeJS.ProcessEnv = process.env): string[] => profileFolders('claude', env).flatMap(({ why }) => why ?? []);

// Whether provider, Claude's accounts provider of the user config, has named its session profiles; a built-in one has none.
export const profilesNamed = (provider: string, env: NodeJS.ProcessEnv = process.env): boolean => !provider.includes('/') || accountProfiles(env)['claude']?.provider === provider;
// Claude Code's config folder of each session profile, for the cleanup, which must know every open session: a profile keeps its own list
// of them, also where its projects folder is a link to ~/.claude/projects. So it reads past folders too, whose sessions can run on, and
// those of an extension that is gone, and throws where it could miss one: before provider named its folders, and on a list or a folder
// it cannot read. A folder that does not exist holds no open session.
export function claudeProfiles(provider: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const file = accountProfilesFile(env);
  let kept: unknown = {};
  try { kept = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file} not read: ${(e as NodeJS.ErrnoException).code ?? 'no JSON'}`);
  }
  const { claude } = wellFormed(kept);
  if (!claude && (typeof kept !== 'object' || kept === null || Array.isArray(kept) || 'claude' in kept)) throw new Error(`${file} is damaged`);
  if (!profilesNamed(provider, env)) throw new Error(`the accounts provider ${provider} has not named its session profiles yet, which \`cedarloom accounts\` asks it for`);
  return [...claude?.folders ?? [], ...claude?.past ?? []].flatMap((folder) => {
    try { return readdirSync(folder).map((profile) => join(folder, profile)); } catch (e) {
      const { code = '' } = e as NodeJS.ErrnoException;
      if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(code)) return [];
      throw new Error(`the session profiles in ${folder} not read: ${code}`);
    }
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

// The newest write of a Claude Code transcript of worktree (ms) in any config folder's projects folder or a job's (claudeProjects), its sessions' and their subagents'
// (<folder>/<session>.jsonl and <session>/subagents/*.jsonl, the folder named as scan.mts's folderOf names it); null without one.
// That name stands for other paths too (job_a for job-a), so a session whose own transcript names another working folder first is left out.
// shortcut: Codex and Antigravity transcripts are not read, so their exit time is null; read them once it is needed.
export function lastWrite(worktree: string): number | null {
  const dirs = [...configDirs().map((dir) => join(dir, 'projects')), ...claudeProjects().slice(1)];
  let newest: number | null = null;
  for (const dir of dirs) {
    const folder = join(dir, worktree.replace(/[^a-zA-Z0-9]/g, '-'));
    let names: string[];
    try { names = readdirSync(folder, { encoding: 'utf8', recursive: true }); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue; throw e; }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      try {
        const at = statSync(join(folder, name)).mtimeMs;
        if (at > (newest ?? 0) && [null, worktree].includes(firstCwd(join(folder, `${name.split(sep)[0]!.replace(/\.jsonl$/, '')}.jsonl`)))) newest = at;
      } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    }
  }
  return newest;
}
// The first working folder a Claude Code transcript names in its first 64 KiB; null for none there or a transcript that is gone.
function firstCwd(file: string): string | null {
  let fd: number;
  // O_NONBLOCK: a named pipe a worker made must not hold the open.
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  try {
    const head = Buffer.alloc(1 << 16);
    const cwd = /"cwd":("(?:[^"\\]|\\.)*")/.exec(head.toString('utf8', 0, readSync(fd, head)))?.[1];
    return cwd === undefined ? null : JSON.parse(cwd) as string;
  } finally { closeSync(fd); }
}
// Claude Code's config folders of this user: each ~/.claude* and CLAUDE_CONFIG_DIR's.
export const configDirs = () => {
  const set = process.env['CLAUDE_CONFIG_DIR'];
  const dirs = readdirSync(homedir()).filter((name) => name.startsWith('.claude')).map((name) => join(homedir(), name))
    .filter((dir) => { try { return statSync(dir).isDirectory(); } catch { return false; } });
  return set && isAbsolute(set) ? [...dirs, set] : dirs;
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

// Copilot CLI's session folders, one per session id with its event log events.jsonl. A Copilot worker runs in no container, so no job has its own.
export const copilotSessions = (env: NodeJS.ProcessEnv = process.env): string => join(env['COPILOT_HOME'] || join(env['HOME'] || homedir(), '.copilot'), 'session-state');
